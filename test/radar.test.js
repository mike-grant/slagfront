import { test } from 'node:test'; import assert from 'node:assert/strict'; import { mk, run, add, field } from './helpers.js';
const W = (o = {}) => mk({ map: 'metalheart', comEnds: false, ...o });
const rich = w => { for (const p of w.players) { p.metal = p.energy = 900; } };
const far = w => { const p = w.players[0]; return [p.sx + 70, p.sz + 20]; };
test('long-range radar sees twice as far as a radar tower, and through jamming close in', () => {
  const see = (set, dx, jam) => { const w = field(0), p = w.players[0]; w.units.filter(u => u.def.key === 'com' && u.owner === 0); if (set) add(w, set, 0, p.sx, p.sz + 6); const t = add(w, 'd_solar', 1, p.sx + dx, p.sz + 6); if (jam) add(w, 'd_jammer', 1, p.sx + dx + 5, p.sz + 6); run(w, 3, () => { rich(w); }); return w.vis(0, t); };
  assert.equal(see('a_radar', 50), 1); assert.equal(see('a_radar', 100), 0); assert.equal(see('a_lradar', 100), 1);
  assert.equal(see('a_radar', 50, true), 0); assert.equal(see('a_lradar', 50, true), 1); assert.equal(see('a_lradar', 100, true), 0);
});
test('radar travels with the walker, truck and plane', () => {
  for (const [k, r] of [['wradar', 60], ['vradar', 78], ['aradar', 100]]) { const w = field(0), p = w.players[0], u = add(w, 'a_' + k, 0, p.sx + 5, p.sz), t = add(w, 'd_solar', 1, p.sx + 5 + r - 6, p.sz); run(w, 3, () => { rich(w); }); assert.equal(w.vis(0, t), 1, k); u.on = false; run(w, 2); if (w.vis(0, t) !== 0) assert.fail(k + ' still sees when off'); }
});
test('a missile battery needs radar, and hits what nobody can see', () => {
  for (const radar of [0, 1]) { const w = W(), [x, z] = far(w), p = w.players[0]; add(w, 'a_battery', 0, p.sx + 6, p.sz + 6); if (radar) add(w, 'a_lradar', 0, p.sx - 6, p.sz + 6); const t = add(w, 'd_fusion', 1, x, z); run(w, 25, () => { rich(w); }); if (radar) { assert.equal(w.vis(0, t), 1); assert.ok(t.hp < t.def.hp, 'damaged'); } else assert.equal(t.hp, t.def.hp, 'untouched'); }
});
test('guided rockets follow a moving target, and lose it when the radar goes', () => {
  const hits = cut => { let n = 0; for (let s = 0; s < 6; s++) { const w = W({ seed: 50 + s }), p = w.players[0], r = add(w, 'a_vradar', 0, p.sx + 4, p.sz + 4); add(w, 'a_launcher', 0, p.sx + 6, p.sz + 4); const t = add(w, 'd_heavytank', 1, p.sx + 66, p.sz + 4); w.command(1, { c: 'patrol', u: [t.id], x: p.sx + 66, z: p.sz + 34 }); let fired = 0; run(w, 30, () => { rich(w); if (w.shots.length && !fired) { fired = 1; if (cut) r.on = false; } return fired && !w.shots.length; }); assert.ok(fired); if (t.hp < t.def.hp) n++; } return n; };
  const on = hits(false), off = hits(true); assert.ok(on >= 5, `locked: ${on} of 6`); assert.ok(off <= 2, `lock lost: ${off} of 6`);
});
test('radar tightens the strategic cannon', () => {
  const miss = set => { const w = W({ seed: 9 }), p = w.players[0], g = add(w, 'a_siege', 0, p.sx + 6, p.sz + 6), t = add(w, 'd_fusion', 1, p.sx + 90, p.sz + 20); t.hp = 1e9; if (set) add(w, 'a_lradar', 0, p.sx - 6, p.sz + 6); else add(w, 'a_radar', 0, t.x - 9, t.z).on = false; w.command(0, { c: 'attack', u: [g.id], id: t.id, x: t.x, z: t.z }); const d = []; const seen = new Set(); run(w, 120, () => { rich(w); t.hp = 1e9; for (const s of w.shots) if (s.src === g.id && !seen.has(s.id)) { seen.add(s.id); d.push(Math.hypot(s.tx - t.x, s.tz - t.z)); } return d.length > 9; }); assert.ok(d.length > 5, 'fired ' + d.length); return d.reduce((a, b) => a + b) / d.length; };
  const a = miss(true), b = miss(false); assert.ok(a < b * 0.7, `with radar ${a.toFixed(1)}, without ${b.toFixed(1)}`);
});
