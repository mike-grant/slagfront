import { World } from '../src/sim/world.js';
import { DEFS } from '../src/sim/defs.js';
export const mk = (o = {}) => new World({ map: 'greenhaven', seed: 11, comEnds: true, players: [{ name: 'A', faction: 'a', team: 0 }, { name: 'B', faction: 'd', team: 1 }], ...o });
export const run = (w, secs, f) => { for (let i = 0; i < secs * 20; i++) { w.step(); w.ev.length = 0; if (f && f()) return true; } return false; };
export const com = (w, p = 0) => w.byId.get(w.players[p].com);
export const add = (w, id, p, x, z) => w.spawn(DEFS[id], p, x, z, 0, true);
// A flat field with one plateau, 4 high unless told otherwise, over x 90 to 100.
export const field = (h = 4, x0 = 90, x1 = 100) => {
  const w = mk({ map: 'metalheart', comEnds: false }), m = w.map = { ...w.map, heights: new Float32Array(w.map.heights.length) };
  for (let z = 0; z < m.N; z++) for (let x = x0; x <= x1; x++) m.heights[z * m.N + x] = h;
  for (let z = 0; z < w.fw; z++) for (let x = 0; x < w.fw; x++) w.fh[z * w.fw + x] = w.ground(x * 2 + 1, z * 2 + 1);
  for (const p of w.players) { const c = com(w, p.i); c.fire = 0; c.x = c.px = p.i ? 180 : 10; c.z = c.pz = p.i ? 180 : 10; c.y = 0; } return w;
};
