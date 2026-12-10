import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runOp } from '@/core/ops';
import { createHarness, type Harness } from '../helpers/harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ withIntegration: true });
});
afterAll(async () => h.close());

describe('sample data + read models', () => {
  it('builds the home summary for a manager and a worker', async () => {
    const admin = await runOp(h, h.seed.actors.admin, 'home.summary', {});
    expect(admin.all).not.toBeNull();
    expect(admin.unresolved).toBeGreaterThan(0);
    expect(admin.zones.length).toBeGreaterThanOrEqual(6);
    const worker = await runOp(h, h.seed.actors.worker, 'home.summary', {});
    expect(worker.all).toBeNull();
  });

  it('serves every list/read op without SQL errors', async () => {
    const a = h.seed.actors.admin;
    const today = (await runOp(h, a, 'session.me', {})).today;
    const board = await runOp(h, a, 'improvements.board', {});
    expect(board.columns.map((c) => c.status)).toEqual(['open', 'in_progress', 'review', 'done']);
    const list = await runOp(h, a, 'improvements.list', { q: '通路', overdueOnly: false });
    expect(list.total).toBeGreaterThan(0);
    const first = board.columns[0]?.cards[0];
    if (first) await runOp(h, a, 'improvements.get', { id: first.id });
    await runOp(h, a, 'inspections.list', { ngOnly: true });
    const due = await runOp(h, a, 'improvements.due', { from: '2020-01-01', to: '2099-12-31' });
    expect(due.length).toBeGreaterThan(0);
    expect(due.every((d) => d.status !== 'done' && d.dueDate !== null)).toBe(true);
    expect(due.some((d) => d.overdue) && due.some((d) => !d.overdue)).toBe(true);
    await runOp(h, a, 'occurrences.list', { from: today, to: today });
    await runOp(h, a, 'reports.summary', { from: today.slice(0, 8) + '01', to: today });
    for (const dataset of ['tasks', 'inspections', 'improvements'] as const) {
      const csv = await runOp(h, a, 'reports.export', { from: today.slice(0, 8) + '01', to: today, dataset, format: 'csv' });
      expect(csv.content.charCodeAt(0)).toBe(0xfeff);
    }
    await runOp(h, a, 'photos.byImprovement', {});
    await runOp(h, a, 'reviews.list', {});
    await runOp(h, a, 'templates.list', {});
    await runOp(h, a, 'taskDefs.list', {});
    await runOp(h, a, 'users.list', {});
    await runOp(h, a, 'teams.list', {});
    await runOp(h, a, 'notifications.list', {});
    await runOp(h, a, 'audit.list', {});
    await runOp(h, a, 'kiosk.preview', {});
    await runOp(h, a, 'kiosk.devices', {});
    await runOp(h, a, 'apiTokens.list', {});
    const status = await runOp(h, a, 'integration.status', {});
    expect(status.status).toBe('connected');
    const zone = await runOp(h, a, 'inventory.zone', { zoneId: h.seed.zoneIds['A-01'] as string });
    expect(zone.lines?.data?.[0]?.quantity).toBe(0);
  });
});
