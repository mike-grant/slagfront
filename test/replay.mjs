// Lose a battle, watch how it ended, play on from before it, and find it again after a reload. node test/replay.mjs <dir>; needs a server on PORT (default 8099).
import { chromium } from 'playwright'; import assert from 'node:assert/strict';
const out = process.argv[2] || '.', b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 1440, height: 860 } }), errs = [];
p.on('pageerror', e => errs.push(e.stack)); p.on('console', m => m.type() === 'error' && errs.push(m.text())); await p.goto(`http://localhost:${process.env.PORT || 8099}/`); await p.waitForTimeout(600);
const title = t => p.waitForSelector(`#menu .dlg h2:text-is("${t}")`, { timeout: 30000 }), W = f => p.evaluate(f);
assert.ok(!(await p.isVisible('text=Watch the last ending')));
// Enemy tanks arrive on their own, so everything that happens comes from the battle itself.
await p.evaluate(() => {
  const t = __sf, s = new t.LocalSession({ map: 'greenhaven', seed: 5, comEnds: true, players: [{ name: 'You', faction: 'a', team: 0, start: 0 }, { name: 'Foe', faction: 'd', team: 1, start: 1, ai: 'easy' }] }), w = s.world, c = w.byId.get(w.players[0].com);
  for (let i = 0; i < 9; i++) { const u = w.spawn(t.DEFS.d_tank, 1, c.x + 32 + i % 3 * 3, c.z + 10 + Math.floor(i / 3) * 3, 0, true); w.command(1, { c: 'attack', u: [u.id], id: c.id, x: c.x, z: c.z }); w.command(1, { c: 'fight', u: [u.id], x: c.x, z: c.z }); }
  t.begin(s); s.speed = 2; const walk = setInterval(() => { if (__sf.session !== s || s.world.over) return clearInterval(walk); s.send({ c: 'move', u: [c.id], x: c.x + (s.world.tick % 2 ? 6 : -6), z: c.z + 3 }); }, 700);
});
await title('Defeat'); const real = await W(() => { const w = __sf.session.world; return { over: w.over.tick, hp: w.units.length }; }); await p.screenshot({ path: `${out}/replay-offer.png` });
await p.click('text=Watch the ending'); await p.waitForTimeout(700); assert.match(await p.textContent('#banner'), /Replay, \d+ s before the end/); assert.ok(await W(() => __sf.fogU.reveal.value === 1 && __sf.session.replay && __sf.session.world.tick < __sf.session.replay.end)); await p.screenshot({ path: `${out}/replay.png` }); console.log('replay playing');
await W(() => { __sf.session.speed = 4; }); await title('End of the replay'); const again = await W(() => __sf.session.world.over.tick); assert.equal(again, real.over); console.log('ended on the same tick as the battle did:', again);
await p.click('text=Watch again'); await p.waitForTimeout(400); assert.ok(await W(() => __sf.session.world.tick < 60)); await W(() => { __sf.session.speed = 4; }); await title('End of the replay');
await p.click('text=Play on from here'); await p.waitForTimeout(400); assert.ok(await W(() => !__sf.session.replay && __sf.session.paused && !__sf.session.world.over && __sf.session.world.players[0].alive && __sf.fogU.reveal.value === 0)); await p.keyboard.press('Space'); await p.waitForTimeout(500); assert.ok(await W(() => !__sf.session.paused)); console.log('playing on from before it');
await p.reload(); await p.waitForTimeout(900); const last = p.locator('.big:has-text("Watch the last ending")'); assert.match(await last.textContent(), /defeat at \d+:\d\d/); await last.click(); await p.waitForTimeout(500); assert.ok(await W(() => !!__sf.session.replay)); console.log('still there after a reload');
// Out of a three-way battle that carries on without you.
await p.evaluate(() => { const t = __sf, s = new t.LocalSession({ map: 'mesas', seed: 5, comEnds: true, players: [0, 1, 2].map(i => ({ name: i ? 'Foe ' + i : 'You', faction: i % 2 ? 'd' : 'a', team: i, start: i })) }); t.begin(s); s.send({ c: 'selfd', u: [s.world.players[0].com] }); });
await title('Defeat'); assert.match(await p.textContent('#menu .dlg'), /self-destructed/); assert.ok(await W(() => !__sf.session.world.over)); console.log('told when knocked out of a bigger battle');
console.log('errors', errs.length, errs.slice(0, 3).join('\n')); await b.close(); process.exit(errs.length ? 1 : 0);
