/**
 * Two paths the other flows do not walk through the UI:
 *  1. a SCHEDULED checklist task with a measured value and a score (number out of range → NG → corrective action,
 *     task marked done by submitting the checklist);
 *  2. a REAL restore (not a dry-run): export → change data → restore through Settings → everyone is signed out →
 *     the state of the backup is back, photos included.
 * Runs against the server API with the sample-data profile. The restore replaces all data of that throw-away server.
 */
async (page, base = 'http://localhost:3210') => {
  const steps = [];
  const failures = [];
  const check = (name, ok, detail = '') => {
    steps.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  };
  const run = String(Date.now()).slice(-6);
  const raw = (name, input = {}) => page.evaluate(async ([n, i]) => { const state = await (await fetch('/api/v1/auth/state')).json(); const r = await fetch(`/api/v1/ops/${n}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gl-csrf': state.data.csrf ?? '' }, body: JSON.stringify(i) }); let body = null; try { body = await r.json(); } catch { /* */ } return { status: r.status, data: body && body.data, error: body && body.error }; }, [name, input]);
  const op = async (name, input) => (await raw(name, input)).data;
  const login = async (who) => {
    await page.context().clearCookies();
    await page.goto(`${base}/login`);
    await page.evaluate(() => { localStorage.setItem('gl.locale', 'ja'); localStorage.setItem('gl.theme', 'dark'); });
    await page.getByLabel('ログインID').fill(who);
    await page.getByLabel('パスワード').fill('demo-password-1234');
    await page.getByRole('button', { name: 'ログイン' }).click();
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20000 });
    await page.locator('main h1').first().waitFor({ timeout: 20000 });
  };
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---------------------------------------------------------------- 1. scheduled equipment check (number + score)
  await login('leader@demo.invalid');
  const today = (await op('session.me')).today;
  const title = '設備の日常点検';
  const before = (await op('occurrences.list', { from: today, to: today })).find((o) => o.title === title);
  let equipmentImprovementId = null;
  if (!before || before.status !== 'planned') {
    steps.push(`SKIP scheduled equipment check (today's task is ${before ? before.status : 'not scheduled'})`);
  } else {
    await page.goto(`${base}/app/tasks`);
    await page.getByRole('button', { name: '全体' }).click();
    const row = page.locator('li', { hasText: title }).first();
    await row.getByRole('button', { name: /点検を(開始|再開)/ }).click();
    await page.waitForURL(/\/app\/inspections\//, { timeout: 20000 });
    const inspectionId = page.url().split('/').pop();
    const panel = page.locator('.hidden.lg\\:block');
    const open = (label) => page.getByRole('button', { name: new RegExp(label) }).first().click();

    await open('異音・異臭がない');
    await panel.getByRole('group', { name: '異音・異臭がない' }).getByRole('button', { name: 'OK', exact: true }).click();
    await open('油圧');
    await panel.getByLabel('油圧 (MPa)').fill('0.82');
    await panel.getByText('NG', { exact: true }).first().waitFor({ timeout: 5000 });
    check('a measured value outside its limits is shown as NG without anyone choosing NG', true);
    await open('安全カバーが閉じている');
    await panel.getByRole('group', { name: '安全カバーが閉じている' }).getByRole('button', { name: 'OK', exact: true }).click();
    await open('周辺の清掃状態');
    await panel.getByRole('group', { name: /周辺の清掃状態/ }).getByRole('button', { name: '4', exact: true }).click();

    await page.getByRole('button', { name: '点検を完了' }).click();
    await panel.getByText('NGの場合はコメントが必要です').waitFor({ timeout: 10000 });
    check('the out-of-range value needs a comment before the check can be completed', true);
    await panel.getByLabel(/コメント・気づき/).fill(`E2E ${run}: 規定値を超過。調整を依頼`);
    await page.getByRole('button', { name: '点検を完了' }).click();
    await page.getByText(/NG 1件を是正・改善に登録しました/).waitFor({ timeout: 15000 });
    await page.getByText(/採点 4\/5/).waitFor({ timeout: 10000 });
    check('summary shows the result counts and the score', true);

    const after = (await op('occurrences.list', { from: today, to: today })).find((o) => o.title === title);
    check('submitting the checklist records the scheduled task as done', after.status === 'done' && after.inspectionId === inspectionId, JSON.stringify({ status: after.status }));
    const detail = await op('inspections.get', { id: inspectionId });
    const raised = detail.raised[0];
    equipmentImprovementId = raised.id;
    const imp = (await op('improvements.get', { id: raised.id })).improvement;
    check('the corrective action is linked to the zone and categorised as equipment', imp.zoneCode === 'B-01' && imp.category === 'equipment' && imp.status === 'open', JSON.stringify({ zone: imp.zoneCode, category: imp.category }));
    await page.goto(`${base}/app/tasks`);
    await page.getByRole('button', { name: '全体' }).click();
    await page.locator('li', { hasText: title }).first().getByText('完了', { exact: true }).waitFor({ timeout: 10000 });
    check('the task list shows the task as done', true);
  }

  // ---------------------------------------------------------------- 2. real backup → change → restore
  await login('admin@demo.invalid');
  const keep = await op('improvements.create', { title: `復元後も残る ${run}`, clientRequestId: `keep${run}0001` });
  const photo = await page.evaluate(async (ownerId) => {
    const c = document.createElement('canvas'); c.width = 96; c.height = 72; const g = c.getContext('2d'); g.fillStyle = '#335544'; g.fillRect(0, 0, 96, 72);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const form = new FormData(); form.set('ownerType', 'improvement'); form.set('ownerId', ownerId); form.set('kind', 'evidence'); form.set('file', blob, 'p.png');
    const csrf = (await (await fetch('/api/v1/auth/state')).json()).data.csrf;
    const up = await (await fetch('/api/v1/attachments', { method: 'POST', headers: { 'x-gl-csrf': csrf }, body: form })).json();
    const bytes = (await (await fetch(`/api/v1/attachments/${up.data.id}`)).arrayBuffer()).byteLength;
    return { id: up.data.id, bytes };
  }, keep.id);
  const backup = await page.evaluate(async () => { const csrf = (await (await fetch('/api/v1/auth/state')).json()).data.csrf; const r = await fetch('/api/v1/backup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-gl-csrf': csrf }, body: JSON.stringify({ action: 'export' }) }); return JSON.stringify((await r.json()).data); });
  check('backup exported with rows and photo files', JSON.parse(backup).tables.improvements.length > 0 && JSON.parse(backup).files.length > 0, `${backup.length} bytes`);

  // data changed after the backup: this must be gone after the restore
  const gone = await op('improvements.create', { title: `復元で消えるはず ${run}`, clientRequestId: `gone${run}0001` });
  // ...and the photo is deleted after the backup, so reading it later proves the restore brought the file back
  const removed = await raw('attachments.delete', { id: photo.id });
  // an ordinary request, cache allowed: the browser fetched this very photo a moment ago, and photos are `no-store`,
  // so it has no copy to answer from and the server's 404 is what the user gets
  const photoGone = await page.evaluate(async (id) => (await fetch(`/api/v1/attachments/${id}`)).status, photo.id);
  check('a photo the browser has just shown is gone as soon as it is deleted (no cached copy)', removed.status === 200 && photoGone === 404, JSON.stringify({ delete: removed.status, get: photoGone }));

  await page.goto(`${base}/app/settings/backup`);
  await page.locator('input[type=file][accept*="json"]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup, 'utf8') });
  await page.getByRole('button', { name: '検証（dry-run）' }).click();
  await page.getByText('検証に成功しました（データは変更されていません）').waitFor({ timeout: 20000 });
  check('dry-run reports success and leaves the newer record in place', (await raw('improvements.get', { id: gone.id })).status === 200);
  const restoreBtn = page.getByRole('button', { name: 'すべて置き換えて復元' });
  check('the destructive button stays disabled until RESTORE is typed', await restoreBtn.isDisabled());
  await page.getByLabel('実行するには RESTORE と入力').fill('RESTORE');
  await restoreBtn.click();
  await page.waitForURL(/\/login/, { timeout: 30000 });
  const stale = await raw('session.me');
  check('after a real restore every session is signed out (old cookie → 401)', stale.status === 401, String(stale.status));

  await login('admin@demo.invalid');
  check('the administrator can sign in again with the credentials from the backup', true);
  check('a record created after the backup is gone', (await raw('improvements.get', { id: gone.id })).status === 404);
  const kept = await raw('improvements.get', { id: keep.id });
  check('a record from the backup is back, with its number', kept.status === 200 && kept.data.improvement.seq === keep.seq);
  const photoAfter = await page.evaluate(async (id) => { const r = await fetch(`/api/v1/attachments/${id}`, { cache: 'no-store' }); return { status: r.status, bytes: (await r.arrayBuffer()).byteLength }; }, photo.id);
  check('its photo, deleted after the backup, is served again with the same size', photoAfter.status === 200 && photoAfter.bytes === photo.bytes, JSON.stringify(photoAfter));
  if (equipmentImprovementId) check('the corrective action raised from the checklist is in the restored data', (await raw('improvements.get', { id: equipmentImprovementId })).status === 200);
  const next = await op('improvements.create', { title: `復元後の新規 ${run}`, clientRequestId: `next${run}0001` });
  check('new records continue the numbering without colliding', next.created === true && next.seq === keep.seq + 1, `seq ${next.seq} after ${keep.seq}`);
  const audit = (await op('audit.list', { pageSize: 20 })).data.map((a) => a.action);
  check('the restore itself is written to the audit log', audit.includes('backup.restore'), audit.slice(0, 5).join(','));

  return { steps, failures };
}
