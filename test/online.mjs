// Two real browsers host, join by link, fight and rejoin. Usage: node test/online.mjs <outdir>
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const out = process.argv[2], url = `http://localhost:${process.env.PORT || 8099}/`, b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }), errs = [];
const open = async u => { const c = await b.newContext({ viewport: { width: 1200, height: 760 } }), p = await c.newPage(); p.setDefaultTimeout(6000); p.on('pageerror', e => errs.push(e.stack.slice(0, 300))); await p.goto(u); return p; }, ok = (n, v) => console.log(v ? 'PASS' : 'FAIL', n, v || '');
const a = await open(url); await a.click('text=Play online'); await a.fill('[aria-label="Your name"]', 'Mike'); await a.click('text=Host private game'); const code = await a.locator('.code').textContent(); const c = await open(url + '?game=' + code); await c.fill('[aria-label="Your name"]', 'Friend'); await c.click('text=Join with code'); await c.waitForSelector('.code'); await a.waitForTimeout(300); await a.screenshot({ path: out + '/o1-room.png' }); await a.click('text=Start battle'); await a.waitForSelector('#top'); await c.waitForSelector('#top'); await c.waitForTimeout(1500);
const t = p => p.evaluate(() => __sf.session.world.tick); await c.mouse.click(700, 500, { button: 'right' }); await c.waitForTimeout(3000); ok('orders travel', await a.evaluate(() => { const w = __sf.session.world, u = w.byId.get(w.players[1].com); return Math.hypot(u.x - w.players[1].sx, u.z - w.players[1].sz) > 2; })); const [x, y] = [await t(a), await t(c)]; ok('clocks together', Math.abs(x - y) < 12 && `${x} vs ${y}`);
await a.keyboard.press('Enter'); await a.keyboard.type('hello <b>there</b>'); await a.keyboard.press('Enter'); await c.waitForTimeout(300); ok('chat is plain text', (await c.locator('#chat').textContent()).includes('<b>there</b>')); await c.reload(); await c.waitForSelector('#top'); await c.waitForTimeout(2500); const [m, n] = [await t(a), await t(c)]; ok('reload rejoins and catches up', Math.abs(m - n) < 15 && `${m} vs ${n}`);
// Simulate a visibility transition while the socket stays connected. Playwright
// keeps both pages visible by default, even when focus moves between them.
const before = await c.evaluate(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  document.dispatchEvent(new Event('visibilitychange'));
  return __sf.session.world.tick;
});
await a.mouse.click(700, 400, { button: 'right' });
await a.waitForTimeout(3600);
assert.equal(await t(c), before);
assert.ok(await t(a) > before + 50);
await c.evaluate(() => {
  delete document.hidden;
  document.dispatchEvent(new Event('visibilitychange'));
});
await c.waitForTimeout(1200);
assert.ok(Math.abs(await t(a) - await t(c)) < 12);
console.log('PASS hidden client slept, buffered turns and caught up');
await c.click('text=Menu'); await c.click('text=Surrender'); await c.click('button:text-is("Surrender")'); await a.waitForTimeout(6500); ok('host wins', await a.locator('h2').textContent()); console.log('errors', errs.length, errs[0] || ''); await b.close();
