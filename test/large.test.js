import { test } from 'node:test'; import assert from 'node:assert/strict'; import { World } from '../src/sim/world.js'; import { MAPS, getMap, sized } from '../src/sim/map.js';
const game = map => new World({ map, seed: 5, comEnds: true, players: Array.from({ length: getMap(map).starts.length }, (_, i) => ({ name: 'P' + i, faction: i & 1 ? 'd' : 'a', team: i, ai: 'hard' })) });
test('every battlefield has a large version with over twice the ground', () => {
  for (const m of MAPS.filter(m => !m.big)) { const id = sized(m.id, true), a = getMap(m.id), b = getMap(id); assert.notEqual(id, m.id); assert.equal(sized(id, false), m.id); assert.equal(a.starts.length, b.starts.length); assert.ok(b.W * b.H > a.W * a.H * 2, id); assert.ok(b.spots.length > a.spots.length, id); }
});
test('AI armies can cross a large map and win', () => { const w = game('metalheart-xl'); while (!w.over && w.tick < 36000) { w.step(); w.ev.length = 0; } assert.ok(w.over && w.over.team >= 0, 'somebody won'); });
test('large games stay identical on two machines', () => { const a = game('mesas-xl'), b = game('mesas-xl'); for (let i = 1; i <= 5000; i++) { a.step(); b.step(); a.ev.length = b.ev.length = 0; if (i % 1000 === 0) assert.equal(a.hash(), b.hash(), `tick ${i}`); } });
