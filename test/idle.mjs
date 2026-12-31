// Production build on PORT. Verify sleep, wake and the two drawing budgets.
import assert from 'node:assert/strict';
import { chromium, firefox } from 'playwright';

for (const engine of [chromium, firefox]) {
  const browser = await engine.launch(engine === chromium ? { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] } : {});
  try {
    const p = await browser.newPage();
    await p.goto('http://localhost:' + (process.env.PORT || 8099));
    await p.evaluate(() => {
      const r = __sf.renderer, frame = r.frame;
      window.draws = 0;
      r.frame = function (...args) { window.draws++; return frame.apply(this, args); };
    });
    const count = () => p.evaluate(() => window.draws);
    const rate = async () => {
      const first = await count();
      await p.waitForTimeout(1000);
      return await count() - first;
    };
    assert.equal(await rate(), 0, 'menu');
    await p.click('text=Skirmish');
    await p.click('text=Start battle');
    await p.waitForTimeout(2500);
    const base = await rate();
    assert.ok(base > 0 && base <= 62, 'base ' + base);
    await p.keyboard.press('Space');
    await p.waitForTimeout(1200);
    assert.equal(await rate(), 0, 'idle pause');
    const x = await p.evaluate(() => __sf.renderer.focus.x);
    await p.keyboard.down('ArrowRight');
    const pan = await rate();
    await p.keyboard.up('ArrowRight');
    assert.ok(pan > 0 && pan <= 62 && await p.evaluate(() => __sf.renderer.focus.x) > x);
    await p.mouse.wheel(0, 350);
    await p.waitForTimeout(1500);
    assert.equal(await rate(), 0, 'back to sleep after zoom');
    await p.click('text=Menu');
    await p.getByLabel('Graphics').selectOption('saver');
    await p.getByRole('button', { name: 'Resume' }).click();
    await p.waitForTimeout(500);
    const saver = await rate();
    assert.ok(saver > 0 && saver <= 32 && saver < base * 0.7, 'saver ' + saver);
    await p.click('text=Menu');
    await p.click('text=Save and quit');
    await p.waitForSelector('.title');
    assert.equal(await rate(), 0, 'returned to menu');
    console.log(engine.name(), { base, pan, saver }, 'PASS');
  } finally { await browser.close(); }
}
