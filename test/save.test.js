import test from 'node:test'; import assert from 'node:assert/strict'; import { World } from '../src/sim/world.js'; import { freeze, thaw } from '../src/save.js'; import { mk, run, com } from './helpers.js';
const ai = (map, n) => new World({ map, seed: 21, comEnds: false, players: Array.from({ length: n }, (_, i) => ({ name: 'P' + i, faction: i % 2 ? 'd' : 'a', team: i, ai: 'hard' })) });
for (const [map, n] of [['mesas', 4], ['straits', 2], ['metalheart', 2]]) test(`a restored ${map} battle plays on exactly like the original`, () => {
  const a = ai(map, n); for (let i = 0; i < 8000; i++) { a.step(); a.ev.length = 0; }
  const b = thaw(structuredClone(freeze(a))); assert.equal(b.hash(), a.hash()); assert.ok(a.units.length > 40);
  for (let i = 1; i <= 3000; i++) { a.step(); b.step(); a.ev.length = b.ev.length = 0; if (i % 250 === 0) assert.equal(b.hash(), a.hash(), `tick +${i}`); }
});
test('a save is a copy, and keeps your orders', () => { const w = mk(), c = com(w); w.command(0, { c: 'build', u: [c.id], d: 'a_wplant', x: 46.5, z: 36.5 }); run(w, 5); const s = freeze(w), h = w.hash(); run(w, 20); const r = thaw(s); assert.equal(r.hash(), h); run(r, 20); assert.equal(r.hash(), w.hash()); assert.ok(r.byId.get(c.id) === r.units.find(u => u.id === c.id)); });
