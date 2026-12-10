/**
 * Connectivity loss on /app: work recorded while the server is unreachable is kept on the device, shown as
 * "not sent" (never as saved), resent automatically when the connection returns — exactly once — and wiped on logout.
 */
async (page, base = 'http://localhost:3210') => {
  const steps = [];
  const failures = [];
  const check = (name, ok, detail = '') => {
    steps.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  };
  const run = String(Date.now()).slice(-6);
  const op = (name, input = {}) => page.evaluate(async ([n, i]) => { const csrf = (await (await fetch('/api/v1/auth/state')).json()).data.csrf; const r = await fetch(`/api/v1/ops/${n}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-gl-csrf': csrf }, body: JSON.stringify(i) }); return (await r.json()).data; }, [name, input]);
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
  const context = page.context();
  try {
    // a leader schedules a one-tap task for the worker, today
    await login('leader@demo.invalid');
    const me = await op('session.me');
    const worker = (await op('users.list', {})).find((u) => u.name === '田中');
    const title = `オフライン確認 ${run}`;
    await op('taskDefs.save', { title, kind: 'other', recurrence: { freq: 'daily' }, startDate: me.today, onClosed: 'run', rotation: [worker.id] });

    await login('tanaka@demo.invalid');
    const row = page.locator('li', { hasText: title }).first();
    await row.waitFor({ timeout: 15000 });

    await context.setOffline(true);
    await page.getByText('オフラインです。').waitFor({ timeout: 10000 });
    check('offline banner explains what still works', true);
    await row.getByRole('button', { name: '完了' }).click();
    await page.getByText('端末に保存しました（未送信）').first().waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /未送信 1/ }).waitFor({ timeout: 10000 });
    check('completion recorded offline is shown as "not sent", not as saved', (await row.getByText('完了', { exact: true }).count()) <= 1 && (await page.evaluate(() => JSON.parse(localStorage.getItem('gl.outbox') || '[]').length)) === 1);

    // a new finding while offline
    await page.getByRole('navigation', { name: 'メインメニュー' }).getByRole('link', { name: '是正・改善' }).click();
    await page.getByRole('link', { name: /指摘・改善を登録/ }).click();
    await page.getByLabel('タイトル（必須）').fill(`オフラインで登録 ${run}`);
    await page.getByRole('button', { name: '登録する' }).click();
    await page.getByRole('button', { name: /未送信 2/ }).waitFor({ timeout: 10000 });
    check('a finding registered offline is queued too', true);

    // back online: resent automatically, each exactly once
    await context.setOffline(false);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('gl.outbox') || '[]').length === 0, null, { timeout: 20000 });
    check('queue is flushed automatically when the connection returns', (await page.getByRole('button', { name: /未送信/ }).count()) === 0);
    const occ = (await op('occurrences.list', { from: me.today, to: me.today })).find((o) => o.title === title);
    check('the task is now recorded on the server', occ && occ.status === 'done', JSON.stringify(occ && occ.status));
    const created = await op('improvements.list', { q: `オフラインで登録 ${run}` });
    check('the finding exists exactly once (idempotent resend)', created.total === 1, String(created.total));

    const myId = (await op('session.me')).user.id;
    const leaderId = (await op('users.list', {})).find((u) => u.name.startsWith('鈴木')).id;

    // shared tablet: a record parked by ANOTHER user is neither shown in detail nor sent under my name
    const foreign = `別ユーザーの未送信 ${run}`;
    await page.evaluate(([uid, title, rid]) => { localStorage.setItem('gl.outbox', JSON.stringify([{ id: 'foreign', userId: uid, name: 'improvements.create', input: { title, clientRequestId: rid }, label: title, queuedAt: new Date().toISOString(), problem: null }])); }, [leaderId, foreign, `foreign${run}0001`]);
    await page.reload();
    await page.locator('main h1').first().waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: '他ユーザーの未送信あり' }).waitFor({ timeout: 10000 });
    await page.waitForTimeout(1500);
    const stillParked = await page.evaluate(() => JSON.parse(localStorage.getItem('gl.outbox') || '[]').length);
    check('a record parked by another user is not submitted under my name', stillParked === 1 && (await op('improvements.list', { q: foreign })).total === 0, `parked=${stillParked}`);
    check('…and its content is not listed for me', (await page.getByText(foreign).count()) === 0);

    // a server-side rejection of MY record is kept visible instead of being dropped silently
    await page.evaluate(([uid, id]) => { const all = JSON.parse(localStorage.getItem('gl.outbox') || '[]'); all.push({ id: 'probe', userId: uid, name: 'occurrences.complete', input: { id }, label: '存在しない作業', queuedAt: new Date().toISOString(), problem: null }); localStorage.setItem('gl.outbox', JSON.stringify(all)); }, [myId, '00000000-0000-4000-8000-000000000000']);
    await page.reload();
    await page.locator('main h1').first().waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: /未送信 1/ }).click();
    await page.getByText('送信できません').waitFor({ timeout: 15000 });
    check('a rejected item stays listed with its reason until the user discards it', true);
    await page.getByRole('button', { name: '破棄', exact: true }).click();
    await page.getByText('未送信の記録はありません。').waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: '閉じる' }).first().click();

    // logout: asks before discarding my unsent records, then removes mine (and local drafts) but keeps the other user's
    await page.evaluate((uid) => { const all = JSON.parse(localStorage.getItem('gl.outbox') || '[]'); all.push({ id: 'x', userId: uid, name: 'improvements.create', input: { title: 'left behind', clientRequestId: 'leftbehind0001' }, label: 'left behind', queuedAt: new Date().toISOString(), problem: { kind: 'rejected', message: 'x' } }); localStorage.setItem('gl.outbox', JSON.stringify(all)); localStorage.setItem('gl.draft.test', '{}'); }, myId);
    await page.reload();
    await page.locator('main h1').first().waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: /アカウント/ }).click();
    await page.getByText('この端末に未送信の記録が 1 件あります。').waitFor({ timeout: 10000 });
    check('logout warns before discarding unsent records (no plain "sign out" button)', (await page.getByRole('button', { name: 'ログアウト', exact: true }).count()) === 0);
    await page.getByRole('button', { name: '未送信 1 件を破棄してログアウト' }).click();
    await page.waitForURL(/\/login/);
    const left = await page.evaluate(() => ({ items: JSON.parse(localStorage.getItem('gl.outbox') || '[]').map((i) => i.id), drafts: Object.keys(localStorage).filter((k) => k.startsWith('gl.draft.')) }));
    check('logout removes my unsent records and local drafts; the other user’s parked record stays', left.items.join(',') === 'foreign' && left.drafts.length === 0, JSON.stringify(left));
    await page.evaluate(() => localStorage.removeItem('gl.outbox'));
  } finally {
    await context.setOffline(false);
  }
  return { steps, failures };
}
