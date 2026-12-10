/**
 * The small-site path of docs/operations/backup-restore(.ja).md, end to end, between TWO installations:
 *   source (sample data)  →  Settings → Backup → "Download backup"
 *   target (empty: no users, no records, no photo files)  →  first-run setup with a provisional administrator
 *          →  Settings → Backup → choose file → dry-run → type RESTORE → restore  →  everyone signed out
 * Then the photos are fetched again on the target by a user who may see them and compared, as bytes, with what the
 * SOURCE had stored (the re-encoded image), not with the files that were uploaded. A user of another team is refused.
 *
 * Needs a second, empty server: opts.target (its origin, on a different host name so cookies are not shared) and
 * opts.setupCode (its GL_SETUP_CODE). Synthetic data only. Which photo store is in use (files under GL_DATA_DIR/blobs,
 * the default, or GL_BLOB_STORE=db) is decided by how the two servers were started; the flow is the same.
 */
async (page, base = 'http://localhost:3210', opts = {}) => {
  const steps = [];
  const failures = [];
  const check = (name, ok, detail = '') => {
    steps.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  };
  const target = opts.target;
  if (!target || !opts.setupCode) return { steps: ['SKIP restore into a new installation (no empty target server was given)'], failures };
  const run = String(Date.now()).slice(-6);
  const PASSWORD = 'demo-password-1234';
  const raw = (name, input = {}) => page.evaluate(async ([n, i]) => { const state = await (await fetch('/api/v1/auth/state')).json(); const r = await fetch(`/api/v1/ops/${n}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gl-csrf': state.data.csrf ?? '' }, body: JSON.stringify(i) }); let body = null; try { body = await r.json(); } catch { /* */ } return { status: r.status, data: body && body.data }; }, [name, input]);
  const op = async (name, input) => (await raw(name, input)).data;
  const login = async (origin, who, password = PASSWORD) => {
    await page.context().clearCookies();
    await page.goto(`${origin}/login`);
    await page.evaluate(() => { localStorage.setItem('gl.locale', 'ja'); localStorage.setItem('gl.theme', 'dark'); });
    await page.getByLabel('ログインID').fill(who);
    await page.getByLabel('パスワード').fill(password);
    await page.getByRole('button', { name: 'ログイン' }).click();
    await page.waitForURL(/\/app(\/|$)/, { timeout: 20000 });
    await page.locator('main h1').first().waitFor({ timeout: 20000 });
  };
  /** What the server serves for a photo, as seen by the signed-in browser: status, cache header, size and SHA-256 of the bytes. */
  const fetchPhoto = (id) => page.evaluate(async (pid) => {
    const r = await fetch(`/api/v1/attachments/${pid}`);
    const buf = await r.arrayBuffer();
    const sha = r.ok ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf))).map((b) => b.toString(16).padStart(2, '0')).join('') : null;
    return { status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), bytes: buf.byteLength, sha };
  }, id);
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---------------------------------------------------------------- source: two different pictures on a restricted zone
  await login(base, 'takahashi@demo.invalid'); // logistics team: the only team that may see zone B-03
  const zone = (await op('zones.list', {})).find((z) => z.code === 'B-03');
  const imp = await op('improvements.create', { title: `復元確認 前後写真 ${run}`, zoneId: zone.id, clientRequestId: `newinst${run}0001` });
  const uploaded = await page.evaluate(async (ownerId) => {
    const sha256 = async (buf) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf))).map((b) => b.toString(16).padStart(2, '0')).join('');
    const csrf = (await (await fetch('/api/v1/auth/state')).json()).data.csrf;
    // invented pictures, clearly different from each other: a cluttered "before" and a tidy "after"
    const draw = (kind) => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d');
      const grad = g.createLinearGradient(0, 0, 640, 480);
      grad.addColorStop(0, kind === 'before' ? '#5a3b1c' : '#1c4a5a'); grad.addColorStop(1, kind === 'before' ? '#b9792f' : '#3fb28f');
      g.fillStyle = grad; g.fillRect(0, 0, 640, 480);
      g.fillStyle = kind === 'before' ? '#2b1a0a' : '#e9f7f1';
      if (kind === 'before') for (let i = 0; i < 14; i++) g.fillRect(30 + i * 43, 120 + ((i * 53) % 230), 60, 34);
      else for (let i = 0; i < 4; i++) g.fillRect(70 + i * 135, 300, 100, 100);
      g.font = '28px sans-serif'; g.fillText(kind === 'before' ? 'BEFORE (synthetic)' : 'AFTER (synthetic)', 30, 50);
      return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.95));
    };
    const out = {};
    for (const kind of ['before', 'after']) {
      const blob = await draw(kind);
      const form = new FormData(); form.set('ownerType', 'improvement'); form.set('ownerId', ownerId); form.set('kind', kind); form.set('file', blob, `${kind}.jpg`);
      const up = await (await fetch('/api/v1/attachments', { method: 'POST', headers: { 'x-gl-csrf': csrf }, body: form })).json();
      out[kind] = { id: up.data.id, inputBytes: blob.size, inputSha: await sha256(await blob.arrayBuffer()) };
    }
    return out;
  }, imp.id);
  const stored = { before: await fetchPhoto(uploaded.before.id), after: await fetchPhoto(uploaded.after.id) };
  check('source: both photos are stored and served to a member of the zone’s team', stored.before.status === 200 && stored.after.status === 200 && stored.before.type === 'image/jpeg', JSON.stringify({ before: stored.before.bytes, after: stored.after.bytes }));
  check('source: what is stored is the re-encoded image, not the uploaded file', stored.before.sha !== uploaded.before.inputSha && stored.after.sha !== uploaded.after.inputSha, JSON.stringify({ inputBytes: [uploaded.before.inputBytes, uploaded.after.inputBytes], storedBytes: [stored.before.bytes, stored.after.bytes] }));
  check('source: the before and after pictures are different pictures', stored.before.sha !== stored.after.sha && uploaded.before.inputSha !== uploaded.after.inputSha);
  await login(base, 'tanaka@demo.invalid'); // manufacturing team
  check('source: a user of another team is refused both photos', (await fetchPhoto(uploaded.before.id)).status === 404 && (await fetchPhoto(uploaded.after.id)).status === 404);

  // ---------------------------------------------------------------- source: Settings → Backup → Download backup
  await login(base, 'admin@demo.invalid');
  await page.goto(`${base}/app/settings/backup`);
  const downloading = page.waitForEvent('download', { timeout: 30000 });
  await page.getByRole('button', { name: 'バックアップをダウンロード' }).click();
  const download = await downloading;
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  const file = Buffer.concat(chunks);
  const parsed = JSON.parse(file.toString('utf8'));
  check('backup file downloaded from the settings screen', /^gemba-loop-backup-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()) && parsed.tables.improvements.some((r) => r.id === imp.id) && parsed.files.length >= 2, `${download.suggestedFilename()}, ${file.length} bytes, ${parsed.files.length} photo files`);
  const sourceInstance = (await op('org.get', {})).instanceId;

  // ---------------------------------------------------------------- target: an empty installation
  await page.context().clearCookies();
  await page.goto(`${target}/setup`);
  await page.evaluate(() => { localStorage.setItem('gl.locale', 'ja'); localStorage.setItem('gl.theme', 'dark'); });
  const before = await page.evaluate(async () => (await (await fetch('/api/v1/auth/state')).json()).data);
  check('target: a fresh installation that still needs its first-run setup', before.needsSetup === true && new URL(target).host !== new URL(base).host, JSON.stringify({ needsSetup: before.needsSetup, target: new URL(target).host }));
  const provisional = { login: `provisional-${run}@demo.invalid`, password: `provisional-${run}-password` };
  await page.reload();
  await page.getByLabel('セットアップコード').fill(opts.setupCode);
  await page.getByLabel('組織・拠点名').fill('復元先（空の環境）');
  await page.getByLabel('管理者の名前').fill('仮の管理者');
  await page.getByLabel('ログインID（メールアドレスなど）').fill(provisional.login);
  await page.getByLabel('パスワード（10文字以上）').fill(provisional.password);
  await page.getByLabel('パスワード（確認）').fill(provisional.password);
  await page.getByRole('button', { name: '管理者を作成して開始' }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 30000 });
  await page.locator('main h1').first().waitFor({ timeout: 20000 });
  const empty = { users: (await op('users.list', {})).length, improvements: (await op('improvements.list', {})).total, zones: (await op('zones.list', {})).length, photo: (await fetchPhoto(uploaded.before.id)).status };
  check('target: no records, no zones, no photo before the restore (only the provisional administrator)', empty.users === 1 && empty.improvements === 0 && empty.zones === 0 && empty.photo === 404, JSON.stringify(empty));

  // ---------------------------------------------------------------- target: Settings → Backup → restore (guide steps 1–5)
  await page.goto(`${target}/app/settings/backup`);
  await page.locator('input[type=file][accept*="json"]').setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/json', buffer: file });
  await page.getByRole('button', { name: '検証（dry-run）' }).click();
  await page.getByText('検証に成功しました（データは変更されていません）').waitFor({ timeout: 30000 });
  check('target: the dry-run reports the backup and changes nothing', (await op('improvements.list', {})).total === 0 && (await page.getByText(/写真 \d+件/).count()) > 0 && (await page.getByText(/写真ファイルが \d+ 件不足/).count()) === 0);
  await page.getByLabel('実行するには RESTORE と入力').fill('RESTORE');
  await page.getByRole('button', { name: 'すべて置き換えて復元' }).click();
  await page.waitForURL(/\/login/, { timeout: 30000 });
  check('target: everyone is signed out after the restore', (await raw('session.me')).status === 401);
  const provisionalLogin = await page.evaluate(async (p) => (await fetch('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p) })).status, provisional);
  check('target: the provisional administrator no longer exists', provisionalLogin === 401, String(provisionalLogin));

  // ---------------------------------------------------------------- target: fetch again as people from the backup
  await login(target, 'takahashi@demo.invalid');
  const restored = { before: await fetchPhoto(uploaded.before.id), after: await fetchPhoto(uploaded.after.id) };
  check('target: the before photo is byte-identical to what the source had stored', restored.before.status === 200 && restored.before.sha === stored.before.sha && restored.before.bytes === stored.before.bytes, JSON.stringify({ bytes: restored.before.bytes, sha: (restored.before.sha || '').slice(0, 16) }));
  check('target: the after photo is byte-identical to what the source had stored', restored.after.status === 200 && restored.after.sha === stored.after.sha && restored.after.bytes === stored.after.bytes, JSON.stringify({ bytes: restored.after.bytes, sha: (restored.after.sha || '').slice(0, 16) }));
  check('target: neither is the uploaded file, and they are not swapped', restored.before.sha !== uploaded.before.inputSha && restored.after.sha !== uploaded.after.inputSha && restored.before.sha !== restored.after.sha);
  check('target: photos stay uncacheable', restored.before.cache === 'private, no-store' && restored.after.cache === 'private, no-store', String(restored.before.cache));
  const list = await op('attachments.list', { ownerType: 'improvement', ownerId: imp.id });
  check('target: the record keeps its number, zone and which photo is "before" and which is "after"', JSON.stringify(list.map((a) => [a.id, a.kind]).sort()) === JSON.stringify([[uploaded.before.id, 'before'], [uploaded.after.id, 'after']].sort()) && (await op('improvements.get', { id: imp.id })).improvement.seq === imp.seq && (await op('improvements.get', { id: imp.id })).improvement.zoneCode === 'B-03');
  await page.goto(`${target}/app/improvements/${imp.id}`);
  await page.waitForFunction(() => Array.from(document.querySelectorAll('img')).filter((i) => i.src.includes('/api/v1/attachments/') && i.complete && i.naturalWidth > 0).length >= 2, null, { timeout: 20000 });
  check('target: both pictures are displayed on the improvement', true);

  await login(target, 'tanaka@demo.invalid');
  const other = { before: await fetchPhoto(uploaded.before.id), after: await fetchPhoto(uploaded.after.id), record: (await raw('improvements.get', { id: imp.id })).status };
  check('target: a user of another team is refused the photos and the record', other.before.status === 404 && other.after.status === 404 && other.record === 404 && other.before.cache === 'no-store', JSON.stringify({ before: other.before.status, after: other.after.status, record: other.record }));
  await page.context().clearCookies();
  check('target: without a session the photo is refused', (await fetchPhoto(uploaded.before.id)).status === 401);

  await login(target, 'admin@demo.invalid');
  check('target: it is the same installation identity, and the restore is in its audit log', (await op('org.get', {})).instanceId === sourceInstance && (await op('audit.list', { pageSize: 20 })).data.some((a) => a.action === 'backup.restore'));

  return { steps, failures, facts: { improvementId: imp.id, photos: { before: { id: uploaded.before.id, inputSha: uploaded.before.inputSha, storedSha: stored.before.sha, storedBytes: stored.before.bytes }, after: { id: uploaded.after.id, inputSha: uploaded.after.inputSha, storedSha: stored.after.sha, storedBytes: stored.after.bytes } } } };
}
