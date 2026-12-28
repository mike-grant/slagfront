import { World } from '../src/sim/world.js';
import { DEFS } from '../src/sim/defs.js';
export const mk = (o = {}) => new World({ map: 'greenhaven', seed: 11, comEnds: true, players: [{ name: 'A', faction: 'a', team: 0 }, { name: 'B', faction: 'd', team: 1 }], ...o });
export const run = (w, secs, f) => { for (let i = 0; i < secs * 20; i++) { w.step(); w.ev.length = 0; if (f && f()) return true; } return false; };
export const com = (w, p = 0) => w.byId.get(w.players[p].com);
export const add = (w, id, p, x, z) => w.spawn(DEFS[id], p, x, z, 0, true);
