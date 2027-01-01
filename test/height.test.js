import { test } from 'node:test'; import assert from 'node:assert/strict'; import { run, add, field } from './helpers.js'; import { DEFS, W_BY_ID } from '../src/sim/defs.js';
const rich = w => { for (const p of w.players) p.metal = p.energy = 900; }, still = u => { u.fire = u.move = 0; return u; };
test('a radar tower behind a hill is blind beyond it, and on top it sees over', () => {
  const see = (x, h) => { const w = field(h); add(w, 'a_radar', 0, x, 96); const t = still(add(w, 'd_tank', 1, 124, 96)); run(w, 2, () => rich(w)); return w.vis(0, t); };
  assert.equal(see(75, 0), 1, 'open ground'); assert.equal(see(75, 4), 0, 'behind the hill'); assert.equal(see(95, 4), 1, 'on the hill');
});
test('hills do not hide aircraft from radar, or units standing on top', () => {
  const w = field(8); add(w, 'a_radar', 0, 75, 96); const f = still(add(w, 'd_fighter', 1, 118, 96)), t = still(add(w, 'd_tank', 1, 95, 96)); f.flying = true; run(w, 0.4, () => { rich(w); f.x = 118; f.z = 96; f.flying = true; }); assert.ok(w.vis(0, t) >= 1); assert.equal(w.tracked(0, f, w.fk(f.x, f.z)), true);
});
test('radar has no gaps on open ground', () => { const w = field(0), d = DEFS.a_lradar, c = 48, cells = new Set(w.scan(d, c, c, 0)); let miss = 0, all = 0; for (let z = -61; z <= 61; z++) for (let x = -61; x <= 61; x++) if (x * x + z * z < 3600 && c + x >= 0 && c + z >= 0 && c + x < w.fw && c + z < w.fw) { all++; if (!cells.has((c + z) * w.fw + c + x)) miss++; } assert.equal(miss, 0, `${miss} of ${all}`); });
test('guns on high ground reach further down than up', () => {
  const w = field(4), top = still(add(w, 'a_ltower', 0, 99, 96)), low = still(add(w, 'd_ltower', 1, 124, 96)), g = W_BY_ID['a_ltower:0']; assert.ok(Math.abs(w.reach(top, g, low.y) - 28.6) < 0.01); assert.equal(w.reach(low, g, top.y), 26);
  top.fire = 2; low.fire = 2; low.x = 126.8; run(w, 4, () => rich(w)); assert.ok(low.hp < low.def.hp, 'the tower below is hit'); assert.equal(top.hp, top.def.hp, 'and cannot answer');
});
test('shooting uphill does a fifth less damage', () => { const w = field(4), a = add(w, 'a_tank', 0, 80, 96), t = add(w, 'd_fusion', 1, 95, 96), f = add(w, 'd_fusion', 1, 70, 96); w.damage(t, 100, a); w.damage(f, 100, a); assert.equal(Math.round(t.def.hp - t.hp), 80); assert.equal(Math.round(f.def.hp - f.hp), 100); });
test('a cliff stops a tank shell, and artillery lobs over it', () => {
  const w = field(8, 94, 98), t = still(add(w, 'd_solar', 1, 105.5, 96.5)), k = add(w, 'a_tank', 0, 88, 96), a = add(w, 'a_arty', 0, 70, 96); const g = W_BY_ID['a_tank:0'], q = W_BY_ID['a_arty:0'];
  assert.equal(w.clear(k, g, t.x, t.y + 0.8, t.z), false); assert.equal(w.clear(a, q, t.x, t.y + 0.8, t.z), true);
});
test('a blocked gun picks a target it can hit', () => {
  const w = field(8, 94, 98), g = add(w, 'a_ltower', 0, 88, 96), hid = still(add(w, 'd_solar', 1, 102.5, 96.5)), open = still(add(w, 'd_solar', 1, 88.5, 116.5)); add(w, 'a_spy', 0, 102, 100).sp = 0; run(w, 5, () => rich(w)); assert.ok(open.hp < open.def.hp); assert.equal(hid.hp, hid.def.hp); assert.ok(g);
});
