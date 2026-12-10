/**
 * Visual + accessibility sweep of the demo at the four reference viewports in both themes.
 * For every screen: no unintended horizontal overflow, no serious / critical axe-core violation (WCAG 2 A/AA),
 * interactive targets large enough on touch layouts, and a screenshot (written to `shots` when given).
 * `opts.shots` — directory for screenshots; `opts.only` — optional viewport name filter.
 */
async (page, base = 'http://localhost:3210', opts = {}) => {
  const steps = [];
  const failures = [];
  const check = (name, ok, detail = '') => {
    steps.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  };
  const shots = opts.shots ?? null;
  const VIEWPORTS = [
    { name: 'desktop-1440x900', width: 1440, height: 900, routes: ['', '/tasks', '/improvements', '/improvements?view=list', '/map', '/schedule', '/schedule/calendar', '/records', '/reports', '/settings/users', '/settings/integration', '/signage'] },
    { name: 'ipad-820x1180', width: 820, height: 1180, routes: ['', '/improvements', '/schedule', '/map'] },
    { name: 'ipad-1180x820', width: 1180, height: 820, routes: ['', '/tasks', '/improvements'] },
    { name: 'phone-390x844', width: 390, height: 844, routes: ['', '/tasks', '/improvements', '/improvements/new', '/map', '/schedule', '/reports', '/settings/help'] },
  ].filter((v) => !opts.only || v.name.startsWith(opts.only));
  const slug = (r) => (r === '' ? 'home' : r.replace(/^\//, '').replace(/[/?=]/g, '-'));

  await page.goto(`${base}/demo`);
  await page.locator('main h1').first().waitFor({ timeout: 30000 });

  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => { localStorage.setItem('gl.theme', t); localStorage.setItem('gl.locale', 'ja'); }, theme);
      for (const route of vp.routes) {
        const id = `${vp.name} ${theme} ${slug(route)}`;
        await page.goto(`${base}/demo${route}`);
        await page.locator('main h1').first().waitFor({ timeout: 30000 });
        await page.waitForFunction(() => document.querySelectorAll('main .skeleton').length === 0, null, { timeout: 15000 }).catch(() => undefined);
        await page.waitForTimeout(250);

        const layout = await page.evaluate(() => {
          const doc = document.documentElement;
          const overflow = doc.scrollWidth - doc.clientWidth;
          // elements wider than the viewport that are NOT inside an intended scroll container
          const offenders = [];
          for (const el of document.querySelectorAll('main *')) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.right <= doc.clientWidth + 1) continue;
            if (el.closest('.scroll-x') || el.closest('svg')) continue;
            offenders.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`);
            if (offenders.length >= 3) break;
          }
          const small = [];
          if (matchMedia('(max-width: 1023px)').matches) {
            for (const el of document.querySelectorAll('main button, main a.btn, main select, main input:not([type=checkbox]):not([type=file]), nav a, nav button')) {
              const r = el.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) continue;
              if (r.height < 36) small.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 20)}" ${Math.round(r.height)}px`);
            }
          }
          return { overflow, offenders, small: small.slice(0, 5), theme: doc.dataset.theme };
        });
        check(`${id}: theme applied`, layout.theme === theme);
        check(`${id}: no horizontal overflow`, layout.overflow <= 1 && layout.offenders.length === 0, `scroll +${layout.overflow}px ${layout.offenders.join(', ')}`);
        check(`${id}: touch targets >= 36px`, layout.small.length === 0, layout.small.join(' | '));

        if (!(await page.evaluate(() => Boolean(window.axe)))) await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
        const axe = await page.evaluate(async () => {
          const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
          return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target.join(' ')} — ${(v.nodes[0].failureSummary || '').split('\n')[1] || ''}`.slice(0, 260));
        });
        check(`${id}: axe-core WCAG A/AA (serious + critical)`, axe.length === 0, axe.join(' || '));

        if (shots) await page.screenshot({ path: `${shots}/${vp.name}-${theme}-${slug(route)}.png`, fullPage: vp.width < 1000 ? false : true });
      }
    }
  }
  return { steps, failures };
}
