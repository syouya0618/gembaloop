/**
 * Measures (does not judge) what a user feels on representative screens of /app:
 * first load, in-app navigation, and the latency of typical operations. Returns raw numbers;
 * `failures` only contains budget violations that would clearly be a regression.
 */
async (page, base = 'http://localhost:3210') => {
  const steps = [];
  const failures = [];
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const settle = async () => {
    await page.locator('main h1').first().waitFor({ timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('main .skeleton').length === 0, null, { timeout: 20000 });
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.context().clearCookies();
  await page.goto(`${base}/login`);
  await page.evaluate(() => { localStorage.setItem('gl.locale', 'ja'); localStorage.setItem('gl.theme', 'dark'); });
  await page.getByLabel('ログインID').fill('leader@demo.invalid');
  await page.getByLabel('パスワード').fill('demo-password-1234');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.waitForURL(/\/app(\/|$)/);
  await settle();

  // first load (full page load of the app shell + first data), three samples
  const first = [];
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    await page.goto(`${base}/app`);
    await settle();
    const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; const res = performance.getEntriesByType('resource'); return { ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), js: Math.round(res.filter((r) => r.name.includes('/_next/static/') && r.name.endsWith('.js')).reduce((s, r) => s + (r.transferSize || r.encodedBodySize || 0), 0) / 1024), requests: res.length }; });
    first.push({ ready: Date.now() - t0, ...nav });
  }
  const result = { firstLoad: { readyMs: median(first.map((f) => f.ready)), ttfbMs: median(first.map((f) => f.ttfb)), domContentLoadedMs: median(first.map((f) => f.dcl)), jsTransferKB: first[0].js, requests: first[0].requests } };

  // in-app navigation (no full reload): click → heading + data rendered
  const nav = {};
  for (const [label, heading] of [['作業・点検', '作業・点検'], ['是正・改善', '是正・改善'], ['フロアマップ', 'フロアマップ'], ['予定・当番表', '予定・当番表'], ['レポート', 'レポート'], ['ホーム', 'おつかれさまです']]) {
    const t0 = Date.now();
    await page.getByRole('navigation', { name: 'メインメニュー' }).getByRole('link', { name: label }).click();
    await page.getByRole('heading', { level: 1, name: new RegExp(heading) }).waitFor({ timeout: 20000 });
    await page.waitForFunction(() => document.querySelectorAll('main .skeleton').length === 0, null, { timeout: 20000 });
    nav[label] = Date.now() - t0;
  }
  result.navigationMs = nav;
  // returning to a screen shows cached data immediately (stale-while-revalidate)
  const back0 = Date.now();
  await page.getByRole('navigation', { name: 'メインメニュー' }).getByRole('link', { name: '是正・改善' }).click();
  await page.locator('section[aria-label^="未着手"]').waitFor({ timeout: 20000 });
  result.revisitMs = Date.now() - back0;

  // operation latency as seen by the browser (median of 7)
  result.operationMs = await page.evaluate(async () => {
    const csrf = (await (await fetch('/api/v1/auth/state')).json()).data.csrf;
    const call = async (name, body) => { const t = performance.now(); const r = await fetch(`/api/v1/ops/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gl-csrf': csrf }, body: JSON.stringify(body) }); await r.json(); return performance.now() - t; };
    const today = new Date().toISOString().slice(0, 10);
    // `body` may be a function so that every sample of a write is a genuinely new request (not an idempotent replay).
    const med = async (name, body) => { const xs = []; for (let i = 0; i < 7; i++) xs.push(await call(name, typeof body === 'function' ? body() : body)); return Math.round(xs.sort((a, b) => a - b)[3]); };
    const out = {};
    out['home.summary'] = await med('home.summary', {});
    out['improvements.board'] = await med('improvements.board', {});
    out['occurrences.list (14 days)'] = await med('occurrences.list', { from: today, to: new Date(Date.now() + 13 * 86400000).toISOString().slice(0, 10) });
    out['reports.summary (30 days)'] = await med('reports.summary', { from: new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10), to: today });
    out['improvements.create (write)'] = await med('improvements.create', () => ({ title: 'perf probe', clientRequestId: `perf${Math.random().toString(36).slice(2, 12)}${Date.now()}` }));
    return out;
  });

  steps.push(`MEASURED ${JSON.stringify(result)}`);
  if (result.firstLoad.readyMs > 4000) failures.push(`first load took ${result.firstLoad.readyMs} ms (> 4000)`);
  for (const [k, v] of Object.entries(nav)) if (v > 2500) failures.push(`navigation to ${k} took ${v} ms (> 2500)`);
  for (const [k, v] of Object.entries(result.operationMs)) if (v > 1500) failures.push(`${k} took ${v} ms (> 1500)`);
  return { steps, failures, result };
}
