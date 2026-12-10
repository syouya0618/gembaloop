/**
 * End-to-end flow in /demo (in-browser database, no account, no server API).
 * Proves the demo is the same application: the same loop works with the same rules — including role
 * boundaries — and that nothing leaves the browser.
 */
async (page, base = 'http://localhost:3210') => {
  const steps = [];
  const failures = [];
  const check = (name, ok, detail = '') => {
    steps.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  };
  const origin = new URL(base).origin;
  const apiCalls = [];
  const external = [];
  const onRequest = (r) => {
    const u = new URL(r.url());
    if (u.origin !== origin && !['data:', 'blob:'].includes(u.protocol)) external.push(r.url());
    else if (u.pathname.startsWith('/api/')) apiCalls.push(u.pathname);
  };
  page.on('request', onRequest);
  const persona = async (name) => {
    await page.getByLabel('役割を切替').selectOption({ label: name });
    await page.getByRole('button', { name: 'アカウント' }).getByText(name.split(' — ')[0]).waitFor({ timeout: 10000 });
  };
  const go = async (path) => {
    await page.goto(`${base}/demo${path}`);
    await page.locator('main h1').first().waitFor({ timeout: 30000 });
  };

  try {
    // fresh demo database
    await page.goto(`${base}/robots.txt`);
    await page.evaluate(async () => {
      localStorage.clear();
      localStorage.setItem('gl.locale', 'ja');
      localStorage.setItem('gl.theme', 'dark');
      const dbs = await indexedDB.databases();
      await Promise.all(dbs.map((d) => new Promise((res) => { const r = indexedDB.deleteDatabase(d.name); r.onsuccess = r.onerror = r.onblocked = () => res(null); })));
    });
    apiCalls.length = 0;
    await go('');
    check('demo starts without an account and labels itself as synthetic, in-browser data', await page.getByText('合成データ・このブラウザ内のみ保存。サーバーへは送信されません。').isVisible());

    // worker: unscheduled check with one NG
    await persona('田中 — 作業者');
    await go('/settings/users');
    check('a worker does not get the user administration (same role rules as production)', (await page.getByRole('heading', { name: 'ユーザー', exact: true }).count()) === 0);
    await go('/tasks');
    await page.getByLabel('区画・設備').selectOption({ label: 'A-03 検査' });
    await page.getByLabel('チェックリスト', { exact: true }).selectOption({ label: '5S巡回（作業エリア）' });
    await page.getByRole('button', { name: '開始', exact: true }).click();
    await page.waitForURL(/\/demo\/inspections\//, { timeout: 20000 });
    const panel = page.locator('.hidden.lg\\:block');
    const answer = async (label, result, comment) => {
      await page.getByRole('button', { name: new RegExp(label) }).first().click();
      await panel.getByRole('group', { name: label }).getByRole('button', { name: result, exact: true }).click();
      if (comment) await panel.getByLabel(/コメント・気づき/).fill(comment);
    };
    await answer('通路に物が置かれていない', 'OK');
    await answer('作業台が整理されている', 'OK');
    await answer('床にごみ・油汚れがない', 'OK');
    await answer('表示・ラベルが分かりやすい', 'NG');
    await page.getByRole('button', { name: '点検を完了' }).click();
    await panel.getByText('NGの場合はコメントが必要です').waitFor({ timeout: 10000 });
    check('NG without the required comment is refused in the demo as well', true);
    await panel.getByLabel(/コメント・気づき/).fill('ラベルが色あせて読めない');
    await page.getByRole('button', { name: '点検を完了' }).click();
    await page.getByText(/NG 1件を是正・改善に登録しました/).waitFor({ timeout: 15000 });
    await page.getByRole('link', { name: /登録された是正・改善 #\d+/ }).click();
    await page.waitForURL(/\/demo\/improvements\/[0-9a-f-]{36}$/);
    const improvementPath = new URL(page.url()).pathname.replace('/demo', '');

    // photo: before picture through the same pipeline (re-encoded in the browser)
    const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 80; c.height = 60; const g = c.getContext('2d'); g.fillStyle = '#665544'; g.fillRect(0, 0, 80, 60); return c.toDataURL('image/png').split(',')[1]; });
    await page.locator('input[type=file]').first().setInputFiles({ name: 'before.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.getByText('写真を追加しました').waitFor({ timeout: 15000 });
    await page.locator('img[alt="改善前（Before）"]').first().waitFor({ timeout: 10000 });
    check('a photo can be attached in the demo (kept in the browser database)', true);

    await page.getByRole('button', { name: '→ 対応中' }).click();
    await page.getByRole('button', { name: '変更する' }).click();
    await page.getByText('「対応中」に変更しました').waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: '→ 確認待ち' }).click();
    await page.getByLabel('対応内容（必須）').fill('ラベルを貼り替えた');
    await page.getByRole('button', { name: '変更する' }).click();
    await page.getByText('「確認待ち」に変更しました').waitFor({ timeout: 10000 });
    check('worker cannot confirm own work in the demo either', (await page.getByRole('button', { name: '→ 完了' }).count()) === 0);

    // leader confirms
    await persona('鈴木（リーダー） — リーダー');
    await page.getByRole('button', { name: '→ 完了' }).click();
    await page.getByRole('button', { name: '変更する' }).click();
    await page.getByText('「完了」に変更しました').waitFor({ timeout: 10000 });
    check('leader confirmed: the loop is closed', true);

    // the next inspection of the same zone shows what happened before (same item NG → recurrence)
    await persona('山本 — 作業者');
    await go('/tasks');
    await page.getByLabel('区画・設備').selectOption({ label: 'A-03 検査' });
    await page.getByLabel('チェックリスト', { exact: true }).selectOption({ label: '5S巡回（作業エリア）' });
    await page.getByRole('button', { name: '開始', exact: true }).click();
    await page.waitForURL(/\/demo\/inspections\//, { timeout: 20000 });
    await answer('通路に物が置かれていない', 'OK');
    await answer('作業台が整理されている', 'OK');
    await answer('床にごみ・油汚れがない', 'OK');
    await answer('表示・ラベルが分かりやすい', 'NG', 'また読めなくなっている');
    await page.getByRole('button', { name: '点検を完了' }).click();
    await page.getByRole('link', { name: /登録された是正・改善 #\d+/ }).click();
    await page.getByText('再発元').waitFor({ timeout: 10000 });
    check('the same NG after a closed action is linked as a recurrence', (await page.getByText('再発', { exact: true }).count()) > 0);

    // floor map: move a zone with the keyboard, save, see it persisted
    await persona('鈴木（リーダー） — リーダー');
    await go('/map');
    await page.getByRole('button', { name: '区画を編集' }).click();
    const editor = page.getByRole('application', { name: 'フロアマップ編集' });
    const before = await editor.locator('rect').nth(0).getAttribute('x');
    await editor.locator('rect').nth(0).dispatchEvent('pointerdown', { clientX: 0, clientY: 0, pointerId: 1 });
    await editor.dispatchEvent('pointerup', { pointerId: 1 });
    await editor.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.getByRole('button', { name: 'マップを保存' }).click();
    await page.getByText('マップを保存しました').waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: '区画を編集' }).click();
    const after = await page.getByRole('application', { name: 'フロアマップ編集' }).locator('rect').nth(0).getAttribute('x');
    check('zone moved on the map with the keyboard and saved', Number(after) !== Number(before), `${before} → ${after}`);

    // QR alternative: typing the printed code opens the zone
    await go('/map');
    await page.getByRole('link', { name: /A-01/ }).first().click();
    await page.getByRole('button', { name: 'QRを表示' }).click();
    const code = (await page.locator('#qr-print .font-mono').innerText()).trim();
    check('QR label shows a typable code and an image', /^[A-Z0-9]{10}$/.test(code) && (await page.locator('#qr-print img').count()) === 1, code);
    await go('/tasks');
    await page.getByRole('button', { name: 'QR・コード' }).click();
    await page.getByLabel('QRの下に印字されたコード').fill(code.toLowerCase());
    await page.getByRole('button', { name: '開く', exact: true }).click();
    await page.getByRole('heading', { name: /A-01/ }).waitFor({ timeout: 10000 });
    check('manual code entry opens the zone when a camera is unavailable', true);
    check('mock integration: count figures with 0 kept apart from "not counted"', (await page.getByText('模擬連携').count()) > 0 && (await page.getByText('0 pcs').count()) === 1);

    // schedule: preview before saving, then publish
    await go('/schedule/defs');
    await page.getByRole('button', { name: '追加' }).click();
    await page.getByLabel('作業名').fill('デモ用の新しい清掃');
    await page.getByRole('button', { name: '4週間分をプレビュー' }).click();
    await page.getByText('プレビュー（今日から4週間・まだ保存されていません）').waitFor({ timeout: 10000 });
    check('schedule preview is shown before anything is saved', true);
    await page.getByRole('button', { name: 'キャンセル' }).click();
    await go('/schedule');
    const publish = page.getByRole('button', { name: /未公開 \d+件を公開/ });
    if ((await publish.count()) > 0) {
      await publish.click();
      await page.getByText('表示中の期間を公開しました').waitFor({ timeout: 10000 });
      check('unpublished rota published by the leader', (await page.getByRole('button', { name: /未公開 \d+件を公開/ }).count()) === 0);
    }

    // reports + export work offline in the browser
    await go('/reports');
    await page.getByText('日別の実施率').waitFor();
    const download = page.waitForEvent('download', { timeout: 15000 });
    await page.getByRole('button', { name: 'CSV' }).nth(2).click();
    const file = await download;
    check('CSV export is produced in the demo', /gemba-loop-improvements-.*\.csv$/.test(file.suggestedFilename()), file.suggestedFilename());

    // data persists across a reload (IndexedDB), and reset restores the sample
    await go(improvementPath);
    check('demo data survives a reload', await page.getByText('ラベルを貼り替えた').first().isVisible());

    check('the demo made no call to the server API', apiCalls.length === 0, apiCalls.slice(0, 5).join(', '));
    check('the demo contacted no other host', external.length === 0, external.slice(0, 5).join(', '));
  } finally {
    page.off('request', onRequest);
  }
  return { steps, failures };
}
