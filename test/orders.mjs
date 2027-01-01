// Loads, flies, unloads, mines and salvages with a real mouse. node test/orders.mjs <dir>; needs a server on PORT (default 8099).
import { chromium } from 'playwright'; import assert from 'node:assert/strict';
const out = process.argv[2] || '.', b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 1440, height: 860 } }), errs = [];
p.on('pageerror', e => errs.push(e.stack)); p.on('console', m => m.type() === 'error' && errs.push(m.text())); await p.goto(`http://localhost:${process.env.PORT || 8099}/`); await p.waitForTimeout(600);
await p.evaluate(() => {
  const t = __sf, s = new t.LocalSession({ map: 'metalheart', seed: 5, comEnds: false, players: [{ name: 'You', faction: 'a', team: 0, start: 0 }, { name: 'Foe', faction: 'd', team: 1, start: 1 }] }), w = s.world, P = w.players[0], X = P.sx, Z = P.sz, add = (k, x, z, o = 0) => w.spawn(t.DEFS[k], o, x, z, 0, true);
  w.units[0].x = w.units[0].px = X - 14; window.T = { lift: add('a_lifter', X - 6, Z), tank: add('a_tank', X, Z), walk: add('a_light', X + 4, Z), lay: add('a_layer', X - 2, Z + 8), sal: add('a_salvager', X + 8, Z + 6), foe: add('d_raider', X + 12, Z + 6, 1) };
  for (const u of Object.values(T)) u.fire = 0; w.kill(T.foe, 0, 'dead'); t.begin(s); setInterval(() => { P.metal = P.energy = 900; }, 50); t.renderer.focus.set(X + 2, 0, Z + 5); t.renderer.dist = t.renderer.distT = 46; s.speed = 3;
});
await p.waitForTimeout(900);
const at = f => p.evaluate(f => { const r = __sf.renderer, q = new Function('T', 'w', 'return ' + f)(T, __sf.session.world); return r.project(q.x, (q.y ?? 0) + (q.def?.h || 0) * 0.45, q.z); }, f), click = async (f, o) => { const [x, y] = await at(f); await p.mouse.move(x, y); await p.mouse.click(x, y, o); }, until = (f, ms = 25000) => p.waitForFunction(f => new Function('T', 'w', 'return ' + f)(T, __sf.session.world), f, { timeout: ms });
// Right-click a transport with riders selected.
await click('T.tank'); await p.keyboard.down('Shift'); await click('T.walk'); await p.keyboard.up('Shift'); assert.equal(await p.evaluate(() => __sf.hud.sel.size), 2); await click('T.lift', { button: 'right' }); await until('T.lift.cargo.length===2'); console.log('boarded with a right-click');
// The Unload button, then a click on the ground.
await until('!T.lift.flying'); await click('T.lift'); await p.screenshot({ path: `${out}/orders-loaded.png` }); await p.click('#orders >> text=Unload'); await click('({x:w.players[0].sx+10,y:w.ground(w.players[0].sx+10,w.players[0].sz+12),z:w.players[0].sz+12})'); await until('T.lift.cargo.length===0'); assert.ok(await p.evaluate(() => !T.tank.in && Math.hypot(T.tank.x - __sf.session.world.players[0].sx - 10, T.tank.z - __sf.session.world.players[0].sz - 12) < 9)); console.log('unloaded where clicked');
// Shift-drag a row of mines from the build menu.
await click('T.lay'); await p.click('#builds button'); const a = await at('({x:T.lay.x-3,y:T.lay.y,z:T.lay.z+3})'), c = await at('({x:T.lay.x+9,y:T.lay.y,z:T.lay.z+3})'); await p.keyboard.down('Shift'); await p.mouse.move(a[0], a[1]); await p.mouse.down(); await p.mouse.move(c[0], c[1], { steps: 5 }); await p.mouse.up(); await p.keyboard.up('Shift'); await p.keyboard.press('Escape'); await until('w.units.filter(u=>u.def.trap&&u.prog>=1).length>=4'); console.log('laid a row of mines:', await p.evaluate(() => __sf.session.world.units.filter(u => u.def.trap).length));
// Right-click a wreck with a salvage walker.
await click('T.sal'); await click('[...w.features.values()].find(f=>f.def)', { button: 'right' }); await until('T.sal.orders[0]?.t==="revive"', 5000); await until('w.units.some(u=>u.owner===0&&u.def.key==="raider")'); console.log('revived an enemy wreck'); await p.screenshot({ path: `${out}/orders.png` });
console.log('errors', errs.length, errs.slice(0, 3).join('\n')); await b.close(); process.exit(errs.length ? 1 : 0);
