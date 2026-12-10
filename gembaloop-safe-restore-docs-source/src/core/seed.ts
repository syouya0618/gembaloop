/**
 * Synthetic sample data ("Demo Plant"). Everything here is invented: no real people, places or photos.
 * Used by /demo, by the E2E environment (`GL_SEED_SAMPLE=1`) and by tests.
 * Current-state records are created through the same ops the UI uses, so the sample can never bypass a business rule;
 * only the past (which ops rightly refuse to create) is written directly.
 */
import { FIXTURE_ORIGIN } from './adapters';
import { SYSTEM, type Queryable } from './db';
import { floorScene } from './demo/png';
import { addDays, todayIn, type Day } from './domain/dates';
import { planOccurrences } from './domain/recurrence';
import { evaluateInspection, type Actor, type Answer, type Role, type TemplateItem } from './domain/rules';
import { runOp, withCtx, type Runtime } from './ops';
import { loadOrg } from './ops/kit';
import { addAttachment } from './ops/records';
import { loadCalendar, reconcileAll, type TaskDefRow } from './ops/schedule';

export type DemoPersona = 'admin' | 'leader' | 'worker' | 'worker2' | 'worker3' | 'viewer';

export interface SeedResult {
  actors: Record<DemoPersona, Actor>;
  zoneIds: Record<string, string>;
}

const PEOPLE: { key: DemoPersona; login: string; name: string; role: Role }[] = [
  { key: 'admin', login: 'admin@demo.invalid', name: '佐藤（管理者）', role: 'admin' },
  { key: 'leader', login: 'leader@demo.invalid', name: '鈴木（リーダー）', role: 'leader' },
  { key: 'worker', login: 'tanaka@demo.invalid', name: '田中', role: 'worker' },
  { key: 'worker2', login: 'yamamoto@demo.invalid', name: '山本', role: 'worker' },
  { key: 'worker3', login: 'takahashi@demo.invalid', name: '高橋', role: 'worker' },
  { key: 'viewer', login: 'guest@demo.invalid', name: '見学ゲスト', role: 'viewer' },
];

const check = (key: string, label: string, extra: Partial<TemplateItem> = {}): TemplateItem => ({ key, label, type: 'check', required: true, commentOnNg: true, photoOnNg: false, ...extra });

let reqSeq = 0;
const rid = () => `seed-${String(++reqSeq).padStart(6, '0')}-${Math.random().toString(36).slice(2, 10)}`;

export async function seedDemo(rt: Runtime, opts: { now?: Date; withIntegration?: boolean } = {}): Promise<SeedResult> {
  const now = opts.now ?? new Date();
  const meta = { now };

  // ---- people & organisation (system context: there is no admin yet)
  const actors = {} as Record<DemoPersona, Actor>;
  const today = await rt.db.tx(SYSTEM, async (q) => {
    await q.query(`update gl.org set name = $1, setup_completed_at = now(), version = version + 1`, ['デモ工場 / Demo Plant']);
    for (const p of PEOPLE) {
      const row = (await q.query<{ id: string }>(`insert into gl.users (login, name, role) values ($1, $2, $3) returning id`, [p.login, p.name, p.role]))[0];
      actors[p.key] = { id: (row as { id: string }).id, role: p.role, name: p.name };
    }
    return todayIn((await loadOrg(q)).timezone, now);
  });
  const { admin, leader, worker, worker2, worker3 } = actors;
  const op = runOp;

  const make = await op(rt, admin, 'teams.save', { name: '製造チーム', memberIds: [leader.id, worker.id, worker2.id] }, meta);
  await op(rt, admin, 'teams.save', { name: '物流チーム', memberIds: [worker3.id] }, meta);

  // ---- floor map & zones (layout follows the wireframe: two rows of three areas)
  const map = await op(rt, admin, 'maps.save', { name: '第1工場 1F', width: 1200, height: 700 }, meta);
  const zoneDefs: { code: string; name: string; kind: 'area' | 'equipment'; shape: unknown; parent?: string }[] = [
    { code: 'A-01', name: '作業エリア', kind: 'area', shape: { type: 'rect', x: 40, y: 40, w: 340, h: 260 } },
    { code: 'A-02', name: '組立', kind: 'area', shape: { type: 'rect', x: 400, y: 40, w: 340, h: 260 } },
    { code: 'A-03', name: '検査', kind: 'area', shape: { type: 'rect', x: 760, y: 40, w: 400, h: 260 } },
    { code: 'B-01', name: '設備エリア', kind: 'area', shape: { type: 'rect', x: 40, y: 340, w: 340, h: 320 } },
    { code: 'B-02', name: '資材置場', kind: 'area', shape: { type: 'poly', points: [[400, 340], [740, 340], [740, 560], [620, 660], [400, 660]] } },
    { code: 'B-03', name: '出荷', kind: 'area', shape: { type: 'rect', x: 760, y: 340, w: 400, h: 320 } },
    { code: 'EQ-01', name: 'プレス機 1号', kind: 'equipment', shape: { type: 'rect', x: 56, y: 584, w: 120, h: 64 }, parent: 'B-01' },
    { code: 'EQ-02', name: 'コンプレッサー', kind: 'equipment', shape: null, parent: 'B-01' },
  ];
  const zoneIds: Record<string, string> = {};
  const shapes: { id: string; version: number; shape: unknown }[] = [];
  for (const z of zoneDefs) {
    const saved = await op(rt, admin, 'zones.save', { code: z.code, name: z.name, kind: z.kind, parentId: z.parent ? (zoneIds[z.parent] ?? null) : null, mapId: z.shape ? map.id : null }, meta);
    zoneIds[z.code] = saved.id;
    if (z.shape) shapes.push({ id: saved.id, version: saved.version, shape: z.shape });
  }
  await op(rt, admin, 'zones.saveShapes', { mapId: map.id, shapes: shapes as never }, meta);
  // B-03 (shipping) is restricted to the logistics team to demonstrate zone/team scoping.
  const teams = await op(rt, admin, 'teams.list', {}, meta);
  const logistics = teams.find((t) => t.name === '物流チーム');
  const b03 = (await op(rt, admin, 'zones.list', { includeInactive: true }, meta)).find((z) => z.code === 'B-03');
  if (logistics && b03) await op(rt, admin, 'zones.save', { id: b03.id, version: b03.version, code: b03.code, name: b03.name, kind: 'area', mapId: map.id, teamIds: [logistics.id] }, meta);
  void make;

  // ---- checklist templates
  const items5s: TemplateItem[] = [
    check('aisle', '通路に物が置かれていない'),
    check('bench', '作業台が整理されている'),
    check('floor', '床にごみ・油汚れがない', { photoOnNg: false }),
    check('labels', '表示・ラベルが分かりやすい'),
    check('tools', '工具が定位置にある', { required: false }),
  ];
  const itemsEq: TemplateItem[] = [
    check('noise', '異音・異臭がない'),
    { key: 'pressure', label: '油圧', type: 'number', required: true, commentOnNg: true, photoOnNg: false, unit: 'MPa', min: 0.4, max: 0.7 },
    check('cover', '安全カバーが閉じている'),
    { key: 'clean', label: '周辺の清掃状態', type: 'score', required: true, commentOnNg: false, photoOnNg: false, maxScore: 5 },
  ];
  const t5s = await op(rt, leader, 'templates.save', { name: '5S巡回（作業エリア）', category: '5s', body: { items: items5s, settings: { autoRaiseOnNg: true } } }, meta);
  await op(rt, leader, 'templates.publish', { id: t5s.id, version: t5s.version }, meta);
  const tEq = await op(rt, leader, 'templates.save', { name: '始業前 設備点検', category: 'equipment', body: { items: itemsEq, settings: { autoRaiseOnNg: true } } }, meta);
  await op(rt, leader, 'templates.publish', { id: tEq.id, version: tEq.version }, meta);

  // ---- recurring work
  const start = addDays(today, -21);
  const workers = [worker.id, worker2.id, worker3.id];
  const defInputs = [
    { title: '5Sパトロール', kind: 'inspection' as const, templateId: t5s.id, zoneId: zoneIds['A-01'], recurrence: { freq: 'weekly' as const, weekdays: [1, 2, 3, 4, 5] }, startTime: '08:30', rotation: workers },
    { title: '設備の日常点検', kind: 'inspection' as const, templateId: tEq.id, zoneId: zoneIds['B-01'], recurrence: { freq: 'daily' as const }, startTime: '10:00', rotation: [worker2.id, leader.id] },
    { title: '通路・床の清掃', kind: 'cleaning' as const, zoneId: zoneIds['A-02'], recurrence: { freq: 'daily' as const }, startTime: '13:00', rotation: workers },
    { title: '資材置場の整理', kind: 'cleaning' as const, zoneId: zoneIds['B-02'], recurrence: { freq: 'weekly' as const, weekdays: [2, 5] }, startTime: '15:00', rotation: [worker3.id, worker.id], autoPublish: false },
    { title: '月次 安全パトロール', kind: 'other' as const, zoneId: null, recurrence: { freq: 'monthly' as const, monthDay: 1 }, onClosed: 'next' as const, rotation: [leader.id] },
  ];
  for (const d of defInputs) await op(rt, leader, 'taskDefs.save', { ...d, startDate: start }, meta);
  await op(rt, leader, 'calendar.set', { day: addDays(today, 9), kind: 'holiday', name: '設備メンテナンス休業' }, meta);

  // ---- the past two weeks (written directly: ops never create history)
  await rt.db.tx(SYSTEM, async (q) => {
    const org = await loadOrg(q);
    const defs = (await q.query<Record<string, unknown>>(`select id, title, kind, template_id, zone_id, recurrence, start_date, end_date, on_closed, assignees_per, rotation, auto_publish from gl.task_defs`)).map(
      (r) => ({ id: r.id, title: r.title, kind: r.kind, templateId: r.template_id, zoneId: r.zone_id, recurrence: r.recurrence, startDate: r.start_date, endDate: r.end_date, onClosed: r.on_closed, assigneesPer: r.assignees_per, rotation: r.rotation }) as TaskDefRow,
    );
    const yesterday = addDays(today, -1);
    for (const def of defs) {
      const cal = await loadCalendar(q, org, def.startDate, yesterday);
      const plan = planOccurrences(def, def.startDate, yesterday, cal, -1).filter((p) => p.day >= addDays(today, -14));
      for (const p of plan) {
        // Deterministic gaps so the reports show honest "not recorded" entries.
        const gap = (p.seq * 7 + def.title.length) % 11;
        const status = gap === 0 ? 'planned' : gap === 5 && def.kind === 'cleaning' ? 'skipped' : 'done';
        const doneBy = p.assignees[0] ?? null;
        let inspectionId: string | null = null;
        if (status === 'done' && def.templateId) inspectionId = await pastInspection(q, def, p.day, doneBy, def.templateId === t5s.id ? items5s : itemsEq, p.seq);
        const occ = (await q.query<{ id: string }>(
          `insert into gl.occurrences (task_def_id, day, seq, status, published, completed_at, completed_by, inspection_id, note)
           values ($1, $2, $3, $4, true, $5, $6, $7, $8) returning id`,
          [def.id, p.day, p.seq, status, status === 'done' ? `${p.day}T01:${String(10 + (p.seq % 40)).padStart(2, '0')}:00Z` : null, status === 'done' ? doneBy : null, inspectionId, status === 'skipped' ? 'ライン停止のため' : ''],
        ))[0] as { id: string };
        for (const u of p.assignees) await q.query(`insert into gl.occurrence_assignees (occurrence_id, user_id) values ($1, $2)`, [occ.id, u]);
      }
    }
    await reconcileAll(q, org, today);
  });

  // ---- corrective actions in every stage (through ops, so the state machine and reviewer separation apply)
  const z = (code: string) => zoneIds[code] ?? null;
  const create = (actor: Actor, input: Record<string, unknown>) => op(rt, actor, 'improvements.create', { clientRequestId: rid(), ...input } as never, meta);
  const move = async (actor: Actor, id: string, to: 'in_progress' | 'review' | 'done' | 'open', extra: Record<string, unknown> = {}) => {
    const cur = await op(rt, actor, 'improvements.get', { id }, meta);
    return op(rt, actor, 'improvements.transition', { id, version: cur.improvement.version, to, ...extra }, meta);
  };

  await create(leader, { title: 'B-02 資材置場の区画線が消えかけている', description: 'フォークリフト通路との境界が分かりにくい。', priority: 'high', category: 'safety', zoneId: z('B-02'), assigneeId: worker3.id, dueDate: addDays(today, -2) });
  await create(worker, { title: 'A-03 表示ラベルの更新', priority: 'medium', category: '5s', zoneId: z('A-03'), dueDate: addDays(today, 3) });
  await create(worker2, { title: '休憩エリア：ごみ分別の表示を明確に', priority: 'low', category: 'environment', zoneId: null });

  const spill = await create(leader, { title: 'B-01 こぼれ対策トレーの設置', description: 'プレス機 1号 周辺に油受けを追加する。', priority: 'medium', category: 'equipment', zoneId: z('B-01'), assigneeId: worker2.id, dueDate: addDays(today, 2) });
  await move(worker2, spill.id, 'in_progress');

  const tools = await create(leader, { title: 'A-02 工具の定置化（形跡管理）', priority: 'medium', category: '5s', zoneId: z('A-02'), assigneeId: worker.id, dueDate: addDays(today, 1), shareTitle: true });
  await move(worker, tools.id, 'in_progress');
  await withCtx(rt, worker, async (ctx) => {
    await addAttachment(ctx, { ownerType: 'improvement', ownerId: tools.id, kind: 'before', bytes: floorScene(0.9, 11), mime: 'image/png' });
    await addAttachment(ctx, { ownerType: 'improvement', ownerId: tools.id, kind: 'after', bytes: floorScene(0.1, 12), mime: 'image/png' });
  }, meta);
  await move(worker, tools.id, 'review', { actionTaken: '工具ボードを設置し、形跡シートで定位置を表示した。' });

  const aisle = await create(worker3, { title: 'A-01 通路の確保（台車の仮置き禁止）', priority: 'high', category: 'safety', zoneId: z('A-01'), assigneeId: worker.id, dueDate: addDays(today, -6) });
  await move(worker, aisle.id, 'in_progress');
  await withCtx(rt, worker, async (ctx) => {
    await addAttachment(ctx, { ownerType: 'improvement', ownerId: aisle.id, kind: 'before', bytes: floorScene(0.8, 21), mime: 'image/png' });
    await addAttachment(ctx, { ownerType: 'improvement', ownerId: aisle.id, kind: 'after', bytes: floorScene(0, 22), mime: 'image/png' });
  }, meta);
  await move(worker, aisle.id, 'review', { actionTaken: '台車置場を白線で区画し、通路側の仮置きをなくした。' });
  await move(leader, aisle.id, 'done', { note: '現場で確認。1週間後に再確認する。' });

  const freq = await create(leader, { title: 'B-02 清掃頻度の見直し', priority: 'low', category: 'efficiency', zoneId: z('B-02'), assigneeId: worker3.id });
  await move(worker3, freq.id, 'in_progress');
  await move(worker3, freq.id, 'review', { actionTaken: '週2回から毎日5分の清掃に変更。' });
  await move(leader, freq.id, 'done', { note: '効果を確認。' });

  // A recurrence of the closed aisle issue: visible in reports and on the next inspection.
  await create(worker2, { title: 'A-01 通路に台車が置かれている（再発）', priority: 'high', category: 'safety', zoneId: z('A-01'), recurrenceOf: aisle.id, dueDate: addDays(today, 1) });

  // Spread creation dates so period reports and lead times look like real history.
  await rt.db.tx(SYSTEM, async (q) => {
    await q.query(`update gl.improvements set created_at = now() - make_interval(days => 6 + (seq % 9))`);
    await q.query(`update gl.improvements set completed_at = created_at + make_interval(days => 2 + (seq % 3)) where status = 'done'`);
  });

  // ---- today: one routine task is already recorded
  const todays = await op(rt, worker, 'occurrences.list', { from: today, to: today }, meta);
  const cleaning = todays.find((o) => o.kind === 'cleaning' && o.published);
  if (cleaning) await op(rt, worker, 'occurrences.complete', { id: cleaning.id, clientRequestId: rid() }, meta);

  // ---- plans & retrospectives
  await op(rt, leader, 'reviews.save', { kind: 'plan', title: '今月の重点：通路と表示', periodStart: `${today.slice(0, 7)}-01`, periodEnd: null, body: { goals: '通路の仮置きゼロ、表示ラベルの更新完了', wentWell: '', problems: '', nextActions: 'A-01 / B-02 を毎日パトロール' } }, meta);
  await op(rt, leader, 'reviews.save', { kind: 'retro', title: '先月の振り返り', periodStart: null, periodEnd: addDays(today, -7), body: { goals: '清掃の定着', wentWell: '清掃の実施率が上がった', problems: '通路の台車が再発', nextActions: '台車置場の区画を見直す' } }, meta);

  // ---- mock Inventory Hub connection (replays the shared contract fixtures; no network)
  if (opts.withIntegration) {
    const tokenEnc = await rt.env.secrets.encrypt('demo-fixture-token-not-a-secret');
    await rt.db.tx({ userId: admin.id, role: 'admin' }, async (q) => {
      await q.query(`insert into gl.connections (kind, origin, link_origin, token_enc, status, updated_by) values ('inventory-hub', $1, $1, $2, 'untested', $3)`, [FIXTURE_ORIGIN, tokenEnc, admin.id]);
    });
    await op(rt, admin, 'integration.test', {}, meta);
    await op(rt, leader, 'zoneLinks.add', { zoneId: zoneIds['A-01'] as string, locationId: 'loc-a01' }, meta);
    await op(rt, worker, 'refs.add', { improvementId: tools.id, locationId: 'loc-a01', itemId: 'item-001' }, meta);
  }
  return { actors, zoneIds };
}

async function pastInspection(q: Queryable, def: TaskDefRow, day: Day, userId: string | null, items: TemplateItem[], seq: number): Promise<string> {
  const v = (await q.query<{ id: string }>(`select v.id from gl.template_versions v join gl.templates t on t.id = v.template_id and v.version = t.current_version where t.id = $1`, [def.templateId]))[0] as { id: string };
  const answers: Answer[] = items.map((it, idx) => {
    const ng = (seq + idx) % 13 === 0;
    if (it.type === 'number') return { itemKey: it.key, result: null, num: ng ? 0.82 : 0.55, comment: ng ? '規定値を超過。調整を依頼。' : '' };
    if (it.type === 'score') return { itemKey: it.key, result: null, num: 3 + ((seq + idx) % 3), comment: '' };
    return { itemKey: it.key, result: ng ? 'ng' : 'ok', num: null, comment: ng ? '要対応。次回までに是正する。' : '' };
  });
  const { summary, results } = evaluateInspection(items, answers, {});
  const at = `${day}T01:${String(10 + (seq % 40)).padStart(2, '0')}:00Z`;
  const row = (await q.query<{ id: string }>(
    `insert into gl.inspections (template_id, template_version_id, zone_id, status, summary, started_by, started_at, submitted_by, submitted_at)
     values ($1, $2, $3, 'submitted', $4::text::jsonb, $5, $6, $5, $6) returning id`,
    [def.templateId, v.id, def.zoneId, JSON.stringify({ ...summary, results }), userId, at],
  ))[0] as { id: string };
  for (const a of answers) await q.query(`insert into gl.inspection_answers (inspection_id, item_key, result, num, comment) values ($1, $2, $3, $4, $5)`, [row.id, a.itemKey, a.result, a.num, a.comment]);
  return row.id;
}
