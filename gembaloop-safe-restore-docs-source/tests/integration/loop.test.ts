import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { floorScene } from '@/core/demo/png';
import { addDays } from '@/core/domain/dates';
import { AppError } from '@/core/errors';
import { runOp, withCtx } from '@/core/ops';
import { addAttachment, readAttachment } from '@/core/ops/records';
import { createHarness, type Harness } from '../helpers/harness';

let h: Harness;
let today: string;
beforeAll(async () => {
  h = await createHarness();
  today = (await runOp(h, h.seed.actors.admin, 'session.me', {})).today;
});
afterAll(async () => h.close());

const fail = async (p: Promise<unknown>): Promise<AppError> => p.then(() => { throw new Error('expected a failure'); }, (e: unknown) => { if (e instanceof AppError) return e; throw e; });
let n = 0;
const rid = () => `loop-test-${String(++n).padStart(4, '0')}`;
const tpl = async (name: string) => (await runOp(h, h.seed.actors.admin, 'templates.list', {})).find((t) => t.name.includes(name))!;
const ok = (keys: string[], over: Record<string, { result?: 'ok' | 'ng' | 'na' | null; num?: number | null; comment?: string }> = {}) => keys.map((itemKey) => ({ itemKey, result: 'ok' as 'ok' | 'ng' | 'na' | null, num: null as number | null, comment: '', ...over[itemKey] }));

describe('inspection → NG → corrective action → review → next inspection', () => {
  it('runs the whole loop with evidence, de-duplication and carry-over', async () => {
    const { worker, worker2, leader } = h.seed.actors;
    const zoneId = h.seed.zoneIds['A-03'] as string;
    const t5s = await tpl('5S巡回');

    // start is idempotent on the client request id (double tap / retry)
    const clientRequestId = rid();
    const s1 = await runOp(h, worker, 'inspections.start', { templateId: t5s.id, zoneId, clientRequestId });
    const s2 = await runOp(h, worker, 'inspections.start', { templateId: t5s.id, zoneId, clientRequestId });
    expect(s2).toEqual({ id: s1.id, resumed: true });
    let d = await runOp(h, worker, 'inspections.get', { id: s1.id });
    const keys = d.items.map((i) => i.key);

    // an incomplete checklist cannot be submitted; "not answered" is reported, never counted as OK
    const incomplete = await fail(runOp(h, worker, 'inspections.submit', { id: s1.id, version: d.inspection.version, answers: [{ itemKey: 'aisle', result: 'ok' }] }));
    expect(incomplete.code).toBe('VALIDATION');
    expect((incomplete.detail?.problems as { itemKey: string; problem: string }[]).map((p) => `${p.itemKey}:${p.problem}`)).toEqual(['bench:missing', 'floor:missing', 'labels:missing']);
    // the failed submit rolled back completely: still a draft with no stored answers
    d = await runOp(h, worker, 'inspections.get', { id: s1.id });
    expect(d.inspection.status).toBe('draft');
    expect(d.answers).toEqual([]);

    // NG without the required comment is rejected
    const noComment = await fail(runOp(h, worker, 'inspections.submit', { id: s1.id, version: d.inspection.version, answers: ok(keys, { floor: { result: 'ng' } }) }));
    expect((noComment.detail?.problems as { problem: string }[])[0]?.problem).toBe('comment_required');

    // save a draft, then a stale save is a conflict (optimistic concurrency)
    const saved = await runOp(h, worker, 'inspections.saveDraft', { id: s1.id, version: d.inspection.version, answers: ok(keys, { floor: { result: 'ng', comment: '油汚れあり' } }) });
    const stale = await fail(runOp(h, worker, 'inspections.saveDraft', { id: s1.id, version: d.inspection.version, answers: [] }));
    expect(stale.code).toBe('CONFLICT');
    expect(stale.detail?.currentVersion).toBe(saved.version);

    // someone else (a worker) cannot edit this person's checklist
    expect((await fail(runOp(h, worker2, 'inspections.saveDraft', { id: s1.id, version: saved.version, answers: [] }))).code).toBe('FORBIDDEN');

    // submit: the NG becomes exactly one corrective action that points back to its evidence
    const done = await runOp(h, worker, 'inspections.submit', { id: s1.id, version: saved.version });
    expect(done.summary).toMatchObject({ ok: 4, ng: 1, unanswered: 0 });
    expect(done.raised).toHaveLength(1);
    const raisedAgain = await runOp(h, worker, 'inspections.raise', { id: s1.id, itemKey: 'floor' });
    expect(raisedAgain).toMatchObject({ id: done.raised[0]!.id, created: false });
    const imp = await runOp(h, worker, 'improvements.get', { id: done.raised[0]!.id });
    expect(imp.source).toMatchObject({ inspectionId: s1.id, itemLabel: '床にごみ・油汚れがない', comment: '油汚れあり' });
    expect(imp.improvement).toMatchObject({ status: 'open', zoneId, recurrenceOf: null });
    expect((await fail(runOp(h, worker, 'inspections.submit', { id: s1.id, version: done.version }))).code).toBe('INVALID_STATE');

    // corrective action: worker picks it up (auto-assigned), needs a description before review
    const started = await runOp(h, worker, 'improvements.transition', { id: imp.improvement.id, version: imp.improvement.version, to: 'in_progress' });
    expect((await runOp(h, worker, 'improvements.get', { id: imp.improvement.id })).improvement.assigneeId).toBe(worker.id);
    expect((await fail(runOp(h, worker, 'improvements.transition', { id: imp.improvement.id, version: started.version, to: 'review' }))).detail?.reason).toBe('needs_action');
    const inReview = await runOp(h, worker, 'improvements.transition', { id: imp.improvement.id, version: started.version, to: 'review', actionTaken: '清掃し、オイルパンを設置' });
    // reviewer separation: the assignee cannot confirm their own work, a leader can
    expect((await fail(runOp(h, worker, 'improvements.transition', { id: imp.improvement.id, version: inReview.version, to: 'done' }))).code).toBe('FORBIDDEN');
    const closed = await runOp(h, leader, 'improvements.transition', { id: imp.improvement.id, version: inReview.version, to: 'done', note: '確認済み' });
    const final = await runOp(h, leader, 'improvements.get', { id: imp.improvement.id });
    expect(final.improvement).toMatchObject({ status: 'done', reviewedBy: leader.id, reviewNote: '確認済み' });
    expect(final.events.map((e) => e.kind)).toEqual(['create', 'status', 'status', 'status']);
    expect(final.improvement.completedAt).not.toBeNull();

    // next inspection of the same zone: the same item NG again is linked as a recurrence
    const next = await runOp(h, worker2, 'inspections.start', { templateId: t5s.id, zoneId, clientRequestId: rid() });
    const nd = await runOp(h, worker2, 'inspections.get', { id: next.id });
    const again = await runOp(h, worker2, 'inspections.submit', { id: next.id, version: nd.inspection.version, answers: ok(keys, { floor: { result: 'ng', comment: 'また汚れている' } }) });
    const rec = await runOp(h, worker2, 'improvements.get', { id: again.raised[0]!.id });
    expect(rec.improvement.recurrenceOf).toBe(imp.improvement.id);
    expect(rec.previous?.id).toBe(imp.improvement.id);
    // …and a third inspection shows the still-open recurrence as carry-over
    const third = await runOp(h, worker, 'inspections.start', { templateId: t5s.id, zoneId, clientRequestId: rid() });
    const carry = (await runOp(h, worker, 'inspections.get', { id: third.id })).carryOver;
    expect(carry.find((c) => c.id === rec.improvement.id)).toMatchObject({ recurrence: true, sameTemplate: true });
    await runOp(h, worker, 'inspections.discard', { id: third.id });

    // reopening a closed item is a leader decision and is counted
    expect((await fail(runOp(h, worker, 'improvements.transition', { id: imp.improvement.id, version: closed.version, to: 'in_progress' }))).code).toBe('FORBIDDEN');
    await runOp(h, leader, 'improvements.transition', { id: imp.improvement.id, version: closed.version, to: 'in_progress', note: '再発のため再開' });
    expect((await runOp(h, leader, 'improvements.get', { id: imp.improvement.id })).improvement).toMatchObject({ status: 'in_progress', reopenedCount: 1, completedAt: null });
  });

  it('keeps the template version a checklist started with, and records corrections with their reason', async () => {
    const { leader, worker } = h.seed.actors;
    const t = await runOp(h, leader, 'templates.save', { name: 'Version pin', category: 'safety', body: { items: [{ key: 'one', label: 'First', type: 'check' }] } });
    await runOp(h, leader, 'templates.publish', { id: t.id, version: t.version });
    const started = await runOp(h, worker, 'inspections.start', { templateId: t.id, clientRequestId: rid() });

    // the template changes while the checklist is running
    const cur = (await runOp(h, leader, 'templates.get', { id: t.id })).template;
    const edited = await runOp(h, leader, 'templates.save', { id: t.id, version: cur.version, name: 'Version pin', category: 'safety', body: { items: [{ key: 'one', label: 'First (changed)', type: 'check' }, { key: 'two', label: 'Second', type: 'check' }] } });
    expect((await runOp(h, leader, 'templates.publish', { id: t.id, version: edited.version })).publishedVersion).toBe(2);

    const d = await runOp(h, worker, 'inspections.get', { id: started.id });
    expect(d.inspection.templateVersion).toBe(1);
    expect(d.items.map((i) => i.label)).toEqual(['First']);
    const sub = await runOp(h, worker, 'inspections.submit', { id: started.id, version: d.inspection.version, answers: [{ itemKey: 'one', result: 'ok' }] });
    // a new checklist uses the new version
    const fresh = await runOp(h, worker, 'inspections.start', { templateId: t.id, clientRequestId: rid() });
    expect((await runOp(h, worker, 'inspections.get', { id: fresh.id })).items).toHaveLength(2);

    // correction: needs a reason, keeps before/after, can raise a new NG
    expect((await fail(runOp(h, worker, 'inspections.correct', { id: started.id, version: sub.version, reason: '', answers: [{ itemKey: 'one', result: 'ng', comment: 'x' }] }))).code).toBe('VALIDATION');
    const corr = await runOp(h, worker, 'inspections.correct', { id: started.id, version: sub.version, reason: '入力ミス', answers: [{ itemKey: 'one', result: 'ng', comment: '実際は破損あり' }] });
    expect(corr.summary.ng).toBe(1);
    expect(corr.raised).toHaveLength(1);
    const after = await runOp(h, worker, 'inspections.get', { id: started.id });
    expect(after.revisions).toHaveLength(1);
    expect(after.revisions[0]).toMatchObject({ reason: '入力ミス' });
    expect((after.revisions[0]!.before as { answers: { result: string }[] }).answers[0]!.result).toBe('ok');
    // submitted records cannot be deleted
    expect((await fail(runOp(h, worker, 'inspections.discard', { id: started.id }))).code).toBe('INVALID_STATE');
  });

  it('improvement edits: idempotent create, optimistic concurrency, worker boundaries', async () => {
    const { worker, worker2, leader } = h.seed.actors;
    const clientRequestId = rid();
    const a = await runOp(h, worker, 'improvements.create', { title: 'Idempotent', clientRequestId });
    const b = await runOp(h, worker, 'improvements.create', { title: 'Idempotent (retry)', clientRequestId });
    expect(b).toEqual({ id: a.id, seq: a.seq, created: false });
    expect((await runOp(h, worker, 'improvements.list', { q: 'Idempotent' })).total).toBe(1);

    // ticket numbers are gapless and globally unique: a refused (rolled back) request burns no number,
    // and someone who cannot see the newest item (team-restricted zone) still gets the next number
    const hiddenFromWorker = await runOp(h, h.seed.actors.worker3, 'improvements.create', { title: 'in B-03', zoneId: h.seed.zoneIds['B-03'] as string, clientRequestId: rid() });
    expect(hiddenFromWorker.seq).toBe(a.seq + 1);
    expect((await fail(runOp(h, worker, 'improvements.create', { title: 'refused', zoneId: h.seed.zoneIds['B-03'] as string, clientRequestId: rid() }))).code).toBe('FORBIDDEN');
    expect((await runOp(h, worker, 'improvements.create', { title: 'next number', clientRequestId: rid() })).seq).toBe(a.seq + 2);

    const v1 = (await runOp(h, worker, 'improvements.get', { id: a.id })).improvement;
    const base = { id: a.id, title: v1.title, description: '', priority: 'medium' as const, category: '5s' as const, zoneId: null, dueDate: null, shareTitle: false, actionTaken: '' };
    const upd = await runOp(h, worker, 'improvements.update', { ...base, version: v1.version, assigneeId: worker.id, dueDate: addDays(today, 3) });
    const conflict = await fail(runOp(h, leader, 'improvements.update', { ...base, version: v1.version, assigneeId: null, title: 'stale write' }));
    expect(conflict.code).toBe('CONFLICT');
    expect((await runOp(h, worker, 'improvements.get', { id: a.id })).improvement.title).toBe('Idempotent');
    // another worker may neither edit it nor assign it to a third person
    expect((await fail(runOp(h, worker2, 'improvements.update', { ...base, version: upd.version, assigneeId: worker.id, title: 'hijack' }))).code).toBe('FORBIDDEN');
    expect((await fail(runOp(h, worker, 'improvements.update', { ...base, version: upd.version, assigneeId: worker2.id }))).code).toBe('FORBIDDEN');
    const ev = (await runOp(h, worker, 'improvements.get', { id: a.id })).events.filter((e) => e.kind === 'update');
    expect(Object.keys((ev[0]!.detail as { changes: object }).changes).sort()).toEqual(['assigneeId', 'dueDate']);
    // overdue flag and ordering: no due date is never "overdue"
    await runOp(h, leader, 'improvements.update', { ...base, version: upd.version, assigneeId: worker.id, dueDate: addDays(today, -1) });
    const list = await runOp(h, worker, 'improvements.list', { overdueOnly: true });
    expect(list.data.every((r) => r.overdue && r.dueDate !== null)).toBe(true);
    expect(list.data.some((r) => r.id === a.id)).toBe(true);
    const board = await runOp(h, worker, 'improvements.board', {});
    const open = board.columns[0]!.cards;
    expect(open[0]!.overdue).toBe(true);
    expect(open.findIndex((c) => c.dueDate === null && !c.overdue)).toBeGreaterThan(open.findIndex((c) => c.overdue));
  });
});

describe('photos', () => {
  it('accepts real images only, enforces ownership, and hides them with the zone', async () => {
    const { worker, worker2, worker3, leader } = h.seed.actors;
    const imp = await runOp(h, worker, 'improvements.create', { title: 'Photo owner', assigneeId: worker.id, clientRequestId: rid() });
    const png = floorScene(0.5, 3, 40, 30);
    const att = await withCtx(h, worker, (c) => addAttachment(c, { ownerType: 'improvement', ownerId: imp.id, kind: 'before', bytes: png, mime: 'image/png' }));
    expect(att).toMatchObject({ kind: 'before', mime: 'image/png', size: png.byteLength });

    // content is checked by magic bytes: a script renamed to .png is rejected whatever the declared type says
    const fake = new TextEncoder().encode('<script>alert(1)</script>');
    expect((await fail(withCtx(h, worker, (c) => addAttachment(c, { ownerType: 'improvement', ownerId: imp.id, kind: 'after', bytes: fake, mime: 'image/png' })))).code).toBe('VALIDATION');
    expect((await fail(withCtx(h, worker, (c) => addAttachment(c, { ownerType: 'improvement', ownerId: imp.id, kind: 'after', bytes: new Uint8Array(0), mime: 'image/png' })))).code).toBe('VALIDATION');
    const huge = new Uint8Array(10 * 1024 * 1024 + 1);
    huge.set(png.subarray(0, 8));
    expect((await fail(withCtx(h, worker, (c) => addAttachment(c, { ownerType: 'improvement', ownerId: imp.id, kind: 'after', bytes: huge, mime: 'image/png' })))).code).toBe('VALIDATION');

    // someone unrelated cannot attach to or delete from this record; the uploader and leaders can
    expect((await fail(withCtx(h, worker2, (c) => addAttachment(c, { ownerType: 'improvement', ownerId: imp.id, kind: 'after', bytes: png, mime: 'image/png' })))).code).toBe('FORBIDDEN');
    expect((await fail(runOp(h, worker2, 'attachments.delete', { id: att.id }))).code).toBe('FORBIDDEN');
    expect((await fail(withCtx(h, worker, (c) => addAttachment(c, { ownerType: 'map', ownerId: imp.id, kind: 'background', bytes: png, mime: 'image/png' })))).code).toBe('FORBIDDEN');
    const read = await withCtx(h, worker2, (c) => readAttachment(c, att.id));
    expect(read.bytes.byteLength).toBe(png.byteLength);

    // a photo in a team-restricted zone is unreadable for people outside that team
    const restricted = await runOp(h, worker3, 'improvements.create', { title: 'B-03 photo', zoneId: h.seed.zoneIds['B-03'] as string, assigneeId: worker3.id, clientRequestId: rid() });
    const secret = await withCtx(h, worker3, (c) => addAttachment(c, { ownerType: 'improvement', ownerId: restricted.id, kind: 'evidence', bytes: png, mime: 'image/png' }));
    expect((await fail(withCtx(h, worker, (c) => readAttachment(c, secret.id)))).code).toBe('NOT_FOUND');
    expect((await withCtx(h, worker3, (c) => readAttachment(c, secret.id))).mime).toBe('image/png');

    await runOp(h, leader, 'attachments.delete', { id: att.id });
    expect(await runOp(h, worker, 'attachments.list', { ownerType: 'improvement', ownerId: imp.id })).toEqual([]);
    const events = (await runOp(h, worker, 'improvements.get', { id: imp.id })).events.filter((e) => e.kind === 'attach');
    expect(events).toHaveLength(2); // added + removed, both in the history
  });
});
