/**
 * End-to-end flow against the REAL server API (/app) with the sample-data profile.
 * A flow file is one async function `(page, base) => ({ steps, failures })` so that the very same code runs
 *  - in `pnpm test:e2e` (tests/e2e/flows.spec.ts wraps every flow), and
 *  - in any Playwright driver that can only execute a page function.
 * Covers: auth boundary, CSRF, the inspection → NG → corrective action → review loop with a photo,
 * role separation, optimistic concurrency, signage pairing, the Open Factory Link provider, backup dry-run.
 */
async (page, base = 'http://localhost:3210') => {
  const steps = [];
  const failures = [];
  const check = (name, ok, detail = '') => {
    steps.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  };
  const PW = 'demo-password-1234';
  const api = (path, init = {}) => page.evaluate(async ([p, i]) => { const r = await fetch(p, { credentials: 'same-origin', ...i }); let body = null; try { body = await r.json(); } catch { /* not json */ } return { status: r.status, body, headers: Object.fromEntries(r.headers.entries()) }; }, [path, init]);
  const post = (path, body, headers = {}) => api(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const csrf = async () => (await api('/api/v1/auth/state')).body.data.csrf;
  const op = async (name, input = {}) => post(`/api/v1/ops/${name}`, input, { 'x-gl-csrf': await csrf() });
  const login = async (who) => {
    await page.context().clearCookies();
    await page.goto(`${base}/login`);
    await page.evaluate(() => { localStorage.setItem('gl.locale', 'ja'); localStorage.setItem('gl.theme', 'dark'); });
    await page.getByLabel('ログインID').fill(who);
    await page.getByLabel('パスワード').fill(PW);
    await page.getByRole('button', { name: 'ログイン' }).click();
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20000 });
    await page.locator('main h1').first().waitFor({ timeout: 20000 });
  };
  // A real PNG, drawn by the browser itself (no binary fixture in the repository).
  const makePng = () => page.evaluate(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; const g = c.getContext('2d'); g.fillStyle = '#7a4a2a'; g.fillRect(0, 0, 64, 48); g.fillStyle = '#222'; g.beginPath(); g.arc(30, 30, 12, 0, 7); g.fill(); return c.toDataURL('image/png').split(',')[1]; });
  const run = String(Date.now()).slice(-6);

  // ---------------------------------------------------------------- auth boundary
  await page.context().clearCookies();
  await page.goto(`${base}/app/improvements`);
  check('unauthenticated /app is redirected to /login with a safe next', /\/login\?next=%2Fapp%2Fimprovements/.test(page.url()), page.url());
  const anon = await post('/api/v1/ops/home.summary', {});
  check('API without a session → 401 with error envelope', anon.status === 401 && anon.body?.error?.code === 'UNAUTHORIZED', JSON.stringify(anon.body));
  const badLogin = await post('/api/v1/auth/login', { login: 'tanaka@demo.invalid', password: 'wrong-password-000' });
  check('wrong password → 401, no cookie', badLogin.status === 401 && (await page.context().cookies()).every((c) => c.name !== 'gl_session'));
  const health = await api('/api/v1/health');
  check('health endpoint answers ok', health.status === 200 && health.body?.status === 'ok');
  const headers = await page.goto(`${base}/login`).then((r) => r.headers());
  check('CSP with nonce + frame-ancestors none + nosniff on pages', /script-src 'self' 'nonce-/.test(headers['content-security-policy'] || '') && /frame-ancestors 'none'/.test(headers['content-security-policy']) && headers['x-content-type-options'] === 'nosniff');

  // ---------------------------------------------------------------- worker: inspection with NG + photo
  await login('tanaka@demo.invalid');
  const cookie = (await page.context().cookies()).find((c) => c.name === 'gl_session');
  check('session cookie is httpOnly + SameSite=Lax', Boolean(cookie) && cookie.httpOnly === true && cookie.sameSite === 'Lax');
  const noCsrf = await post('/api/v1/ops/home.summary', {});
  check('authenticated call WITHOUT the CSRF header → 403', noCsrf.status === 403, String(noCsrf.status));
  const cross = await post('/api/v1/ops/home.summary', {}, { 'x-gl-csrf': 'forged-token' });
  check('forged CSRF token → 403', cross.status === 403);
  const forbidden = await op('users.invite', { login: 'x@demo.invalid', name: 'X', role: 'admin' });
  check('worker calling an admin operation → 403 FORBIDDEN', forbidden.status === 403 && forbidden.body?.error?.code === 'FORBIDDEN');
  const strict = await op('zones.list', { includeInactive: false, role: 'admin' });
  check('unknown input field → 400 VALIDATION', strict.status === 400 && strict.body?.error?.code === 'VALIDATION');

  // Re-runnable: a draft left by an earlier, interrupted run would be resumed, so discard own drafts first.
  for (const d of (await op('inspections.list', { status: 'draft', mine: true, pageSize: 50 })).body.data.data) await op('inspections.discard', { id: d.id });

  await page.goto(`${base}/app/tasks`);
  await page.getByLabel('区画・設備').selectOption({ label: 'A-02 組立' });
  await page.getByLabel('チェックリスト', { exact: true }).selectOption({ label: '5S巡回（作業エリア）' });
  await page.getByRole('button', { name: '開始', exact: true }).click();
  await page.waitForURL(/\/app\/inspections\//, { timeout: 20000 });
  const inspectionId = page.url().split('/').pop();
  await page.getByRole('heading', { name: /5S巡回/ }).waitFor();

  // submitting an empty checklist must be refused and say which items are missing
  await page.getByRole('button', { name: '点検を完了' }).click();
  await page.getByText(/件の項目を確認してください/).first().waitFor({ timeout: 10000 });
  const panel = page.locator('.hidden.lg\\:block');
  await panel.getByText('未入力です（必須）').first().waitFor({ timeout: 10000 });
  check('incomplete checklist is refused (unanswered is not OK)', (await page.getByText('下書き', { exact: true }).count()) > 0);

  const answer = async (label, result, comment) => {
    await page.getByRole('button', { name: new RegExp(label) }).first().click();
    await panel.getByRole('group', { name: label }).getByRole('button', { name: result, exact: true }).click();
    if (comment) await panel.getByLabel(/コメント・気づき/).fill(comment);
  };
  await answer('通路に物が置かれていない', 'OK');
  await answer('作業台が整理されている', 'OK');
  await answer('表示・ラベルが分かりやすい', 'OK');
  await answer('工具が定位置にある', '対象外');
  await answer('床にごみ・油汚れがない', 'NG', `E2E ${run}: 油のしみあり`);
  await page.getByRole('button', { name: '下書き保存' }).click();
  await page.getByText('サーバーに保存済み').waitFor({ timeout: 10000 });
  check('draft saved state is shown only after the server confirmed', true);

  // photo upload: real PNG accepted, a renamed script rejected
  const chooser = panel.locator('input[type=file]');
  await chooser.setInputFiles({ name: 'spill.png', mimeType: 'image/png', buffer: Buffer.from(await makePng(), 'base64') });
  await page.getByText('写真を追加しました').waitFor({ timeout: 15000 });
  const photoStatus = await page.evaluate(async (id) => { const r = await fetch(`/api/v1/ops/attachments.list`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-gl-csrf': (await (await fetch('/api/v1/auth/state')).json()).data.csrf }, body: JSON.stringify({ ownerType: 'inspection', ownerId: id }) }); const list = (await r.json()).data; const img = await fetch(`/api/v1/attachments/${list[0].id}`); return { n: list.length, mime: list[0].mime, status: img.status, type: img.headers.get('content-type'), cache: img.headers.get('cache-control'), nosniff: img.headers.get('x-content-type-options') }; }, inspectionId);
  check('photo stored and served privately (re-encoded PNG, private + no-store, nosniff)', photoStatus.n === 1 && photoStatus.status === 200 && photoStatus.type === 'image/png' && photoStatus.cache === 'private, no-store' && photoStatus.nosniff === 'nosniff', JSON.stringify(photoStatus));
  await chooser.setInputFiles({ name: 'evil.png', mimeType: 'image/png', buffer: Buffer.from('<script>alert(1)</script>') });
  await page.getByText('写真は JPEG / PNG / WebP のみ登録できます').waitFor({ timeout: 15000 });
  check('a non-image disguised as .png is rejected', true);

  await page.getByRole('button', { name: '点検を完了' }).click();
  await page.getByText(/点検を完了しました。NG 1件を是正・改善に登録しました/).waitFor({ timeout: 15000 });
  await page.getByText(/提出済み（サーバーに保存）/).waitFor({ timeout: 10000 });
  check('checklist submitted, NG registered as a corrective action', true);
  const raisedLink = page.getByRole('link', { name: /登録された是正・改善 #\d+/ });
  await raisedLink.waitFor({ timeout: 10000 });
  await raisedLink.click();
  await page.waitForURL(/\/app\/improvements\/[0-9a-f-]{36}$/);
  const improvementId = page.url().split('/').pop();
  await page.getByRole('link', { name: /元の点検/ }).waitFor();
  check('corrective action links back to its source inspection (evidence kept)', await page.getByText(/E2E .*油のしみあり/).first().isVisible());

  // start work → request review (needs the action taken)
  await page.getByRole('button', { name: '→ 対応中' }).click();
  await page.getByRole('button', { name: '変更する' }).click();
  await page.getByText('「対応中」に変更しました').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: '→ 確認待ち' }).click();
  const confirm = page.getByRole('button', { name: '変更する' });
  check('review cannot be requested without describing the action', await confirm.isDisabled());
  await page.getByLabel('対応内容（必須）').fill(`E2E ${run}: 清掃してオイルパンを設置`);
  await confirm.click();
  await page.getByText('「確認待ち」に変更しました').waitFor({ timeout: 10000 });
  check('worker has no "done" action on own work (reviewer separation)', (await page.getByRole('button', { name: '→ 完了' }).count()) === 0);
  const selfConfirm = await op('improvements.get', { id: improvementId }).then((r) => op('improvements.transition', { id: improvementId, version: r.body.data.improvement.version, to: 'done' }));
  check('…and the API refuses it as well (403)', selfConfirm.status === 403, JSON.stringify(selfConfirm.body?.error));

  // optimistic concurrency: a stale version is a 409 conflict and changes nothing
  const cur = (await op('improvements.get', { id: improvementId })).body.data.improvement;
  const stale = await op('improvements.update', { id: improvementId, version: cur.version - 1, title: 'stale write', description: '', priority: 'medium', category: '5s', zoneId: cur.zoneId, assigneeId: cur.assigneeId, dueDate: null, shareTitle: false, actionTaken: cur.actionTaken });
  check('stale update → 409 CONFLICT with the current version', stale.status === 409 && stale.body?.error?.detail?.currentVersion === cur.version, JSON.stringify(stale.body?.error));

  // one-tap routine task + idempotent retry
  const today = (await op('session.me')).body.data.today;
  const twoWeeksAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 14 * 86400000).toISOString().slice(0, 10);
  const occ = (await op('occurrences.list', { from: twoWeeksAgo, to: today })).body.data; // includes late records of missed routine work
  const simple = occ.find((o) => !o.templateId && o.status === 'planned');
  if (simple) {
    const a = await op('occurrences.complete', { id: simple.id, clientRequestId: `e2e${run}complete` });
    const b = await op('occurrences.complete', { id: simple.id, clientRequestId: `e2e${run}complete` });
    check('one-tap completion is idempotent on retry', a.status === 200 && b.status === 200 && b.body.data.already === true);
  } else steps.push('SKIP one-tap completion (no open routine task left today)');

  // logout clears the session
  await page.getByRole('button', { name: 'アカウント' }).click();
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await page.waitForURL(/\/login/);
  const after = await post('/api/v1/ops/home.summary', {});
  check('after logout the API is closed again (401)', after.status === 401);

  // ---------------------------------------------------------------- leader: review and confirm
  await login('leader@demo.invalid');
  await page.goto(`${base}/app/improvements/${improvementId}`);
  await page.getByRole('button', { name: '→ 完了' }).click();
  await page.getByLabel('確認結果').fill('現場で確認。問題なし。');
  await page.getByRole('button', { name: '変更する' }).click();
  await page.getByText('「完了」に変更しました').waitFor({ timeout: 10000 });
  await page.getByText(/確認待ち → 完了/).waitFor({ timeout: 10000 });
  const history = await page.locator('ol').last().innerText();
  check('history shows the whole trail (register → in progress → review → done)', (history.match(/状態を変更/g) || []).length === 3 && history.includes('登録'), history.replace(/\n/g, ' | ').slice(0, 200));
  await page.goto(`${base}/app/improvements`);
  await page.locator('section[aria-label^="完了"]').getByText(/A-02: 床にごみ・油汚れがない/).first().waitFor({ timeout: 10000 });
  check('kanban shows the item in the "done" column', true);
  // keyboard path on the board: move a card with the select (no drag needed)
  const openCard = page.locator('section[aria-label^="未着手"] li').first();
  const moved = await openCard.locator('a').first().innerText();
  await openCard.locator('select').selectOption('in_progress');
  await page.getByRole('button', { name: '変更する' }).click();
  await page.locator('section[aria-label^="対応中"]').getByText(moved.replace(/^#\d+\s*/, '')).first().waitFor({ timeout: 10000 });
  check('kanban card can be moved without drag and drop (keyboard / touch)', true);
  const leaderAdmin = await op('org.get');
  check('leader cannot read organisation admin settings (403)', leaderAdmin.status === 403);

  // ---------------------------------------------------------------- admin: signage pairing, provider API, backup dry-run
  await login('admin@demo.invalid');
  const pair = (await op('kiosk.pair', { name: `E2E display ${run}` })).body.data;
  check('pairing code issued (8 chars)', /^[A-Z0-9]{8}$/.test(pair.code));
  // A separate browser context = a separate device. (Drivers with a single persistent context fall back to a new tab.)
  const browser = page.context().browser();
  const kiosk = browser ? await browser.newContext() : null;
  const kp = kiosk ? await kiosk.newPage() : await page.context().newPage();
  await kp.goto(`${base}/kiosk`);
  await kp.getByLabel(/ペアリングコード/).fill('WRONG123');
  await kp.getByRole('button', { name: 'ペアリング', exact: true }).click();
  await kp.getByRole('alert').waitFor({ timeout: 10000 });
  check('a wrong pairing code is refused', true);
  await kp.getByLabel(/ペアリングコード/).fill(pair.code);
  await kp.getByRole('button', { name: 'ペアリング', exact: true }).click();
  await kp.getByText('本日の完了率').waitFor({ timeout: 20000 });
  const boardText = await kp.locator('body').innerText();
  check('paired display shows the board without names and marks it live', boardText.includes('ライブ') && boardText.includes('掲示モードでは氏名と写真を表示しません') && !boardText.includes('田中'));
  const kioskApi = await kp.evaluate(async () => ({ ops: (await fetch('/api/v1/ops/home.summary', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, board: (await fetch('/api/v1/kiosk/board')).status }));
  if (kiosk) check('the display has no user session (ops API 401) but can read its board (200)', kioskApi.ops === 401 && kioskApi.board === 200, JSON.stringify(kioskApi));
  else check('the display can read its board (200)', kioskApi.board === 200);
  const devices = (await op('kiosk.devices')).body.data;
  await op('kiosk.revoke', { id: devices.find((d) => d.name === `E2E display ${run}`).id });
  check('revoked display loses access immediately (401)', (await kp.evaluate(async () => (await fetch('/api/v1/kiosk/board')).status)) === 401);
  await (kiosk ? kiosk.close() : kp.close());

  // Open Factory Link provider (server-to-server style: Bearer token, no cookie)
  const instance = '11111111-1111-4111-8111-111111111111';
  await op('integration.test', {});
  const token = (await op('apiTokens.create', { name: 'Synthetic E2E provider', inventoryInstanceId: instance })).body.data;
  const ofl = async (path, auth) => { const r = await page.request.get(`${base}/api/v1/integrations/open-factory${path}`, { headers: auth ? { authorization: `Bearer ${auth}` } : {}, failOnStatusCode: false }); let body = null; try { body = await r.json(); } catch { /* */ } return { status: r.status(), body, headers: r.headers() }; };
  const noAuth = await ofl('/capabilities');
  check('provider: no token → 401 contract error (capabilities too)', noAuth.status === 401 && noAuth.body?.error?.code === 'UNAUTHORIZED' && typeof noAuth.body.error.requestId === 'string');
  const caps = await ofl('/capabilities', token.token);
  check('provider: capabilities', caps.status === 200 && caps.body.data.product === 'gemba-loop' && caps.body.data.contractVersion === 1 && caps.body.data.scopes.includes('improvement:read') && caps.headers['cache-control'] === 'no-store', JSON.stringify(caps.body));
  const issues = await ofl(`/issues?inventoryInstanceId=${instance}&locationId=loc-a01`, token.token);
  check('provider: issues for a linked location (contract shape, shared titles only)', issues.status === 200 && issues.body.total >= 1 && issues.body.data.every((i) => ['open', 'in_progress', 'review', 'done'].includes(i.status) && typeof i.title === 'string' && /Z$/.test(i.updatedAt)) && issues.body.page === 1 && issues.body.pageSize === 50, JSON.stringify(issues.body).slice(0, 300));
  check('provider: missing instance → 400', (await ofl('/issues?locationId=loc-a01', token.token)).status === 400);
  check('provider: missing location and item → 400', (await ofl(`/issues?inventoryInstanceId=${instance}`, token.token)).status === 400);
  check('provider: empty result keeps the list envelope', JSON.stringify((await ofl(`/issues?inventoryInstanceId=${instance}&locationId=nope`, token.token)).body) === JSON.stringify({ data: [], page: 1, pageSize: 50, total: 0 }));
  const postTry = await page.request.post(`${base}/api/v1/integrations/open-factory/issues`, { headers: { authorization: `Bearer ${token.token}` }, data: {}, failOnStatusCode: false });
  check('provider is GET only (POST → 405)', postTry.status() === 405, String(postTry.status()));
  await op('apiTokens.revoke', { id: token.id });
  check('provider: revoked token → 401', (await ofl('/capabilities', token.token)).status === 401);

  // backup: export + dry-run restore leaves everything in place
  const backup = await post('/api/v1/backup', { action: 'export' }, { 'x-gl-csrf': await csrf() });
  const dry = await post('/api/v1/backup', { action: 'restore', dryRun: true, data: backup.body.data }, { 'x-gl-csrf': await csrf() });
  check('backup export + dry-run restore succeed and change nothing', backup.status === 200 && dry.status === 200 && dry.body.data.dryRun === true && dry.body.data.counts.improvements >= 9 && (await op('improvements.get', { id: improvementId })).status === 200, JSON.stringify(dry.body?.data?.counts ?? dry.body).slice(0, 200));
  const noConfirm = await post('/api/v1/backup', { action: 'restore', dryRun: false, data: backup.body.data }, { 'x-gl-csrf': await csrf() });
  check('a real restore without typing RESTORE is refused', noConfirm.status === 400);

  // QR label target: public code redirects into the app, which resolves it after login
  const zone = (await op('zones.list', {})).body.data.find((z) => z.code === 'A-01');
  await page.goto(`${base}/q/${zone.qrCode}`);
  await page.waitForURL(new RegExp(`/app/zones/${zone.id}$`), { timeout: 15000 });
  await page.getByRole('heading', { name: /A-01/ }).waitFor();
  check('QR code URL opens the zone page for a signed-in user', true);

  return { steps, failures };
}
