// node dev/shoot-fx.cjs [query] [out.png] [fullPage]
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
(async () => {
  const q = process.argv[2] || '', out = process.argv[3] || '/root/kadr-shots/fx-sheet.png';
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text()); });
  p.on('pageerror', e => console.log('[pageerror]', e.message));
  await p.goto('http://localhost:5173/dev/fx.html' + q);
  await p.waitForFunction(() => window.__fxReport && window.__fxReport.panelsDone, null, { timeout: 240000 });
  const rep = await p.evaluate(() => window.__fxReport);
  console.log(JSON.stringify({ count: rep.count, errors: rep.errors }, null, 1));
  if (process.argv[5]) await p.evaluate(process.argv[5]);
  await p.waitForTimeout(+(process.argv[6] || 300));
  if (process.argv[4] === 'panels') await (await p.$('#panelSection')).screenshot({ path: out });
  else await p.screenshot({ path: out, fullPage: process.argv[4] !== 'viewport' });
  await b.close();
})();
