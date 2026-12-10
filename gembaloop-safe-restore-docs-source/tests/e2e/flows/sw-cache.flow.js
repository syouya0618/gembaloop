/**
 * The service worker's Cache Storage is a second place a response could be kept, independent of the HTTP cache and
 * of `Cache-Control: no-store`. This flow looks into it directly:
 *  - after an authenticated photo was displayed on a page the worker controls, NO cache holds any /api/ response;
 *  - what the worker is meant to keep is there (static assets, the data-free /app shell), so the listing is real;
 *  - offline, a reload still opens the app from that shell, says plainly that the server is unreachable, and neither
 *    the photo nor any record comes out of a cache;
 *  - a checklist draft typed before the connection dropped is kept on the device and is shown again afterwards.
 * Synthetic data only.
 */
async (page, base = 'http://localhost:3210') => {
  const steps = [];
  const failures = [];
  const check = (name, ok, detail = '') => {
    steps.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  };
  const run = String(Date.now()).slice(-6);
  const context = page.context();
  const raw = (name, input = {}) => page.evaluate(async ([n, i]) => { const state = await (await fetch('/api/v1/auth/state')).json(); const r = await fetch(`/api/v1/ops/${n}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gl-csrf': state.data.csrf ?? '' }, body: JSON.stringify(i) }); let body = null; try { body = await r.json(); } catch { /* */ } return { status: r.status, data: body && body.data }; }, [name, input]);
  const op = async (name, input) => (await raw(name, input)).data;
  /** Every request URL in every cache of this origin, as path + query. */
  const cached = () => page.evaluate(async () => { const out = []; for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) { const u = new URL(req.url); out.push(u.pathname + u.search); } return out; });
  await page.setViewportSize({ width: 1440, height: 900 });

  try {
    await context.clearCookies();
    await page.goto(`${base}/login`);
    await page.evaluate(() => { localStorage.setItem('gl.locale', 'ja'); localStorage.setItem('gl.theme', 'dark'); });
    await page.getByLabel('ログインID').fill('tanaka@demo.invalid');
    await page.getByLabel('パスワード').fill('demo-password-1234');
    await page.getByRole('button', { name: 'ログイン' }).click();
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20000 });
    await page.locator('main h1').first().waitFor({ timeout: 20000 });

    // the page must be controlled by the worker, otherwise nothing below says anything about it
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await page.locator('main h1').first().waitFor({ timeout: 20000 });
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 20000 });
    check('the page is controlled by the service worker', await page.evaluate(() => navigator.serviceWorker.controller.scriptURL.endsWith('/sw.js')));

    // an authenticated photo, displayed by the application itself
    const imp = await op('improvements.create', { title: `SW確認 ${run}`, clientRequestId: `swcache${run}0001` });
    const photoId = await page.evaluate(async (ownerId) => {
      const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'); g.fillStyle = '#7a2f4f'; g.fillRect(0, 0, 320, 240); g.fillStyle = '#f2e9d0'; g.fillRect(40, 60, 240, 120);
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      const form = new FormData(); form.set('ownerType', 'improvement'); form.set('ownerId', ownerId); form.set('kind', 'evidence'); form.set('file', blob, 'p.png');
      const csrf = (await (await fetch('/api/v1/auth/state')).json()).data.csrf;
      return (await (await fetch('/api/v1/attachments', { method: 'POST', headers: { 'x-gl-csrf': csrf }, body: form })).json()).data.id;
    }, imp.id);
    const photoPath = `/api/v1/attachments/${photoId}`;
    const seen = [];
    const onResponse = (r) => { if (new URL(r.url()).pathname === photoPath) seen.push({ status: r.status(), viaWorker: r.fromServiceWorker() }); };
    page.on('response', onResponse);
    await page.goto(`${base}/app/improvements/${imp.id}`);
    await page.waitForFunction((p) => Array.from(document.querySelectorAll('img')).some((i) => i.src.endsWith(p) && i.complete && i.naturalWidth > 0), photoPath, { timeout: 20000 });
    await page.evaluate((p) => fetch(p).then((r) => r.arrayBuffer()), photoPath);
    page.off('response', onResponse);
    check('the photo was displayed on the controlled page, served by the server (not by the worker)', seen.length >= 2 && seen.every((s) => s.status === 200 && s.viaWorker === false), JSON.stringify(seen));

    const urls = await cached();
    const api = urls.filter((u) => u.startsWith('/api/'));
    check('no cache holds the photo or any other API response', api.length === 0 && !urls.includes(photoPath) && (await page.evaluate((p) => caches.match(p).then((r) => r === undefined), photoPath)), `${urls.length} cached entries, ${api.length} under /api/`);
    const statics = urls.filter((u) => u.startsWith('/_next/static/')).length;
    check('what the worker is meant to keep is there: static assets and the data-free /app shell', statics > 0 && urls.includes('/app') && urls.every((u) => u === '/app' || u === '/demo' || /^\/(_next\/static|icons|pglite)\//.test(u)), `${statics} static, shell ${urls.includes('/app')}, other: ${urls.filter((u) => !/^\/(_next\/static|icons|pglite)\//.test(u)).join(' ')}`);
    const shellHtml = await page.evaluate(() => caches.match('/app').then((r) => (r ? r.text() : '')));
    check('the cached shell is a real page and contains no record data', shellHtml.length > 1000 && !shellHtml.includes(`SW確認 ${run}`) && !shellHtml.includes('田中') && !shellHtml.includes('tanaka@'), `${shellHtml.length} characters`);

    // a checklist draft typed while the connection is still there, saved to the device when it is not
    for (const d of (await op('inspections.list', { status: 'draft', mine: true, pageSize: 50 })).data) await op('inspections.discard', { id: d.id });
    await page.goto(`${base}/app/tasks`);
    await page.getByLabel('区画・設備').selectOption({ label: 'A-02 組立' });
    await page.getByLabel('チェックリスト', { exact: true }).selectOption({ label: '5S巡回（作業エリア）' });
    await page.getByRole('button', { name: '開始', exact: true }).click();
    await page.waitForURL(/\/app\/inspections\//, { timeout: 20000 });
    const inspectionUrl = page.url();
    const inspectionId = inspectionUrl.split('/').pop();
    await page.getByRole('heading', { name: /5S巡回/ }).waitFor();
    const panel = page.locator('.hidden.lg\\:block');
    const note = `下書き確認 ${run}`;

    await context.setOffline(true);
    await page.getByText('オフラインです。').waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /床にごみ・油汚れがない/ }).first().click();
    await panel.getByRole('group', { name: '床にごみ・油汚れがない' }).getByRole('button', { name: 'NG', exact: true }).click();
    await panel.getByLabel(/コメント・気づき/).fill(note);
    await page.getByRole('button', { name: '下書き保存' }).click();
    await page.getByText('端末に保存（未送信）').waitFor({ timeout: 10000 });
    const kept = await page.evaluate((id) => ({ draft: localStorage.getItem(`gl.draft.${id}`) || '', outbox: JSON.parse(localStorage.getItem('gl.outbox') || '[]').map((i) => i.name) }), inspectionId);
    check('offline: the draft is kept on the device and shown as "not sent"', kept.draft.includes(note) && kept.outbox.join(',') === 'inspections.saveDraft', JSON.stringify(kept.outbox));

    // reload with no network at all: the shell comes from the worker's cache
    const nav = await page.reload({ waitUntil: 'domcontentloaded' });
    check('offline reload: the document comes from the service worker’s cache, not from the network', nav !== null && nav.status() === 200 && nav.fromServiceWorker() === true, nav ? `${nav.status()} fromServiceWorker=${nav.fromServiceWorker()}` : 'no response');
    await page.getByText('起動できませんでした').waitFor({ timeout: 20000 });
    const offlineScreen = await page.evaluate(() => document.body.innerText);
    check('offline reload: the app opens and says the server cannot be reached (no record is shown from a cache)', offlineScreen.includes('起動できませんでした') && !offlineScreen.includes(note) && !offlineScreen.includes('5S巡回'), offlineScreen.replace(/\s+/g, ' ').slice(0, 120));
    const offlinePhoto = await page.evaluate((p) => fetch(p).then((r) => `answered ${r.status}`, (e) => `failed: ${e.name}`), photoPath);
    check('offline: the photo cannot be read from anywhere on the device', offlinePhoto.startsWith('failed'), offlinePhoto);
    const stillKept = await page.evaluate((id) => ({ draft: (localStorage.getItem(`gl.draft.${id}`) || '').length > 0, outbox: JSON.parse(localStorage.getItem('gl.outbox') || '[]').length }), inspectionId);
    check('offline reload: the draft and the unsent record are still on the device', stillKept.draft && stillKept.outbox === 1, JSON.stringify(stillKept));

    // connection back: the draft is shown again and the queued save is sent
    await context.setOffline(false);
    await page.goto(inspectionUrl);
    await page.getByRole('heading', { name: /5S巡回/ }).waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: /床にごみ・油汚れがない/ }).first().click();
    await page.waitForFunction((n) => Array.from(document.querySelectorAll('textarea, input')).some((el) => el.value === n), note, { timeout: 15000 });
    check('back online: the draft typed before is displayed again (result and comment)', (await panel.getByRole('group', { name: '床にごみ・油汚れがない' }).getByRole('button', { name: 'NG', exact: true }).getAttribute('aria-pressed')) === 'true');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('gl.outbox') || '[]').length === 0, null, { timeout: 20000 });
    const server = await op('inspections.get', { id: inspectionId });
    check('back online: the queued draft reached the server once', JSON.stringify(server.answers).includes(note), `${server.inspection.status}`);

    const after = await cached();
    check('after all of this the caches still hold no API response', after.filter((u) => u.startsWith('/api/')).length === 0, `${after.length} cached entries`);
    await op('inspections.discard', { id: inspectionId });
  } finally {
    await context.setOffline(false);
  }
  return { steps, failures };
}
