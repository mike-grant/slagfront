// Skirmish opponent. Runs inside the simulation, so AI players work identically in
// single player and in online matches. It plays by the same rules and build costs; only
// its income (`bonus`) and its appetite differ by level.
import { DEFS } from './defs.js';
import { slots, revivable } from './world.js';
import { dist, dsin, dcos, datan2, clamp } from './math.js';
import { TANK, SHIP, foot } from './path.js';

// mines: most extractors after T minutes. cons: most builders. wave: metal value of the first
// attack, multiplied by `grow` each time up to `cap`, at least `gap` seconds apart and never
// before `first`. raid: send only that much and keep the rest at home. army: stop building
// units beyond this value. guns: heavy towers and batteries. t2: income wanted per advanced plant.
export const LEVELS = {
  easy: { bonus: 0.6, mines: T => Math.min(12, 4 + T * 0.4), cons: 3, wave: 250, grow: 1.12, cap: 1300, gap: 150, first: 420, raid: true, army: T => Math.min(5000, 600 + T * 110), guns: 2, t2: 24, disrupt: 0.3, silo: false, siege: false },
  normal: { bonus: 0.7, mines: () => 30, cons: 9, wave: 700, grow: 1.2, cap: 2500, gap: 120, first: 0, army: () => 1e9, guns: 6, t2: 24, disrupt: 0.3, silo: false, siege: true },
  hard: { bonus: 1.15, mines: () => 30, cons: 9, wave: 800, grow: 1.35, cap: 9000, gap: 45, first: 0, army: () => 1e9, guns: 6, t2: 16, disrupt: 1, silo: true, siege: true },
};

export class AI {
  constructor(w, p, level) {
    this.w = w; this.p = p; this.level = level; this.wave = this.L.wave;
    this.claims = new Map(); this.danger = []; this.sites = new Map(); this.nextWave = 0; this.attackers = new Set(); this.waves = 0; this.mined = 0;
  }
  get L() { return LEVELS[this.level] || LEVELS.normal; }
  id(k) { return this.p.faction + '_' + k; }
  cmd(us, c) { this.w.command(this.p.i, { ...c, u: us.map(u => u.id) }); }
  tick() {
    const w = this.w, p = this.p, T = w.tick, off = p.i * 5;
    if ((T + off) % 20) return;
    if (!this.init) this.setup();
    const mine = this.mine = w.units.filter(u => u.owner === p.i && !u.dead);
    const c = this.count = {}, fin = this.fin = {};
    for (const u of mine) { c[u.def.key] = (c[u.def.key] || 0) + 1; if (u.prog >= 1) fin[u.def.key] = (fin[u.def.key] || 0) + 1; for (const o of u.orders) if (o.t === 'build' && !o.id) { const k = DEFS[o.d].key; c[k] = (c[k] || 0) + 1; } }
    this.builders = mine.filter(u => u.def.bp && !u.def.factory && !u.def.revive && u.def.key !== 'layer' && u.prog >= 1);
    this.army = mine.filter(u => u.def.mobile && u.def.armed && u.prog >= 1 && u.def.key !== 'com');
    this.enemyAir = w.units.some(u => u.team !== p.team && u.def.air && u.def.armed && w.vis(p.team, u)) || this.enemyAir;
    this.subs = this.subs || w.units.some(u => u.team !== p.team && u.def.sub && w.vis(p.team, u));
    // A site shot down as soon as it is laid sits under enemy guns: leave that spot alone for a while.
    for (const b of this.builders) {
      const o = b.orders[0], s = this.sites.get(b.id);
      if (s && !o && dist(b.x, b.z, s.x, s.z) < 16 && w.canPlace(DEFS[s.d], s.x, s.z, p.i) === 1) this.danger.push({ x: s.x, z: s.z, t: T + 20 * 120 });
      if (o && o.t === 'build') this.sites.set(b.id, { d: o.d, x: o.x, z: o.z }); else this.sites.delete(b.id);
    }
    for (const b of this.builders) if (!b.orders.length) this.assign(b); else this.watchdog(b);
    for (const f of mine) if (f.def.factory && f.prog >= 1) this.produce(f);
    this.commander();
    if ((T + off) % 60 === 0) { this.fight(); this.support(); }
    for (const s of mine) if (s.def.key === 'silo' && s.stock > 0 && !s.orders.length) { const t = this.pickTarget(s.x, s.z, true); if (t) this.cmd([s], { c: 'attack', x: t.x, z: t.z }); }
  }
  setup() {
    this.init = true; const w = this.w, p = this.p, P = w.path;
    this.bx = p.sx; this.bz = p.sz;
    const en = w.players.filter(q => q.team !== p.team), cell = q => Math.floor(q.sz) * w.W + Math.floor(q.sx);
    this.landWar = en.some(q => P.comp[TANK][cell(q)] === P.comp[TANK][cell(p)]);
    let ex = w.W / 2, ez = w.W / 2; if (en.length) { let b = null, bd = 1e9; for (const q of en) { const d = dist(q.sx, q.sz, p.sx, p.sz); if (d < bd) { bd = d; b = q; } } ex = b.sx; ez = b.sz; }
    this.dir = datan2(ex - p.sx, ez - p.sz);
    const windy = (w.map.wind[0] + w.map.wind[1]) / 2; this.useWind = windy > 13;
    this.lab = w.map.W < 200 || w.rng.next() < 0.5 ? 'wplant' : 'vplant';
  }
  watchdog(b) { // unstick builders whose job has stalled for a long time
    const o = b.orders[0]; if (b.lastO !== o) { b.lastO = o; b.oT = this.w.tick; }
    if (o.t === 'guard' && this.w.tick - b.oT > 20 * 25 || this.w.tick - b.oT > 20 * 90 && !b.nano) this.cmd([b], { c: 'stop' });
  }
  build(b, key, x, z, f = 0) {
    const d = this.id(key); if (!b.def.builds.includes(d)) return false;
    this.cmd([b], { c: 'build', d, x, z, f }); const ok = b.orders.length > 0; if (ok) this.count[key] = (this.count[key] || 0) + 1; return ok;
  }
  // Spiral out from (x,z) for a legal site with breathing room.
  site(key, x, z, maxR = 34, margin = 1) {
    const w = this.w, def = DEFS[this.id(key)], fac = def.factory;
    for (let r = def.water ? 6 : 5; r <= maxR; r += 2.5) {
      const n = Math.floor(r * 1.6), a0 = w.rng.next() * 6.283;
      for (let i = 0; i < n; i++) {
        const a = a0 + i / n * 6.283, [sx, sz] = w.snap(def, x + dsin(a) * r, z + dcos(a) * r);
        if (!w.canPlace(def, sx, sz, this.p.i, fac ? 3 : margin)) continue;
        if (!def.extract && (this.onOre(sx, sz, def.r) || w.map.ramps.some(q => dist(q.x, q.z, sx, sz) < q.r + def.r))) continue; // never wall in our own army
        if (fac) { const f = w.openFace(def, sx, sz, this.facing(sx, sz)); if (f < 0) continue; const [fx, fz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][f], ox = Math.floor(sx + fx * (def.r + 4)), oz = Math.floor(sz + fz * (def.r + 4)); if (!def.water && !w.path.free(TANK, ox, oz) || def.water && !w.path.free(SHIP, ox, oz)) continue; return [sx, sz, f]; }
        return [sx, sz, 0];
      }
    }
    return null;
  }
  // The highest nearby ground this builder can get to, or nothing if it is all flat.
  high(b, key, R) {
    const w = this.w, def = DEFS[this.id(key)], cell = (x, z) => Math.floor(z) * w.W + Math.floor(x), comp = w.path.comp[b.def.cls], home = w.ground(this.bx, this.bz); let best = null, bs = 2.5;
    for (let r = 5; r <= R; r += 3) for (let i = 0, n = Math.floor(r * 1.4); i < n; i++) {
      const [x, z] = w.snap(def, this.bx + dsin(i / n * 6.283) * r, this.bz + dcos(i / n * 6.283) * r); if (x < 2 || z < 2 || x > w.W - 2 || z > w.W - 2) continue;
      const s = w.ground(x, z) - home - r * 0.02; if (s <= bs || comp && comp[cell(x, z)] !== comp[cell(b.x, b.z)] || w.canPlace(def, x, z, this.p.i, 1) !== 1 || this.onOre(x, z, def.r) || w.map.ramps.some(q => dist(q.x, q.z, x, z) < q.r + def.r)) continue;
      bs = s; best = [x, z, 0];
    }
    return best;
  }
  facing(x, z) { const w = this.w.W / 2, dx = w - x, dz = w - z; return Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 1 : 3) : (dz > 0 ? 0 : 2); }
  onOre(x, z, r) { return !this.w.map.allMetal && this.w.map.spots.some(s => Math.abs(s.x - x) < r + 2 && Math.abs(s.z - z) < r + 2); }
  spot(b, key, maxD) {
    const w = this.w, T = w.tick, def = DEFS[this.id(key)]; let best = null, bs = 1e9;
    w.map.spots.forEach((s, i) => {
      const home = dist(s.x, s.z, this.bx, this.bz), d = dist(s.x, s.z, b.x, b.z);
      if (b.def.key === 'com' && home > maxD || (this.claims.get(i) || 0) > T) return;
      if (this.danger.some(q => q.t > T && dist(q.x, q.z, s.x, s.z) < 16)) return;
      const score = d + home * 0.35; if (score >= bs || !w.canPlace(def, s.x, s.z, this.p.i)) return;
      if (!b.def.air) { const P = w.path, k = P.nearest(b.def.cls, 0, Math.floor(s.x), Math.floor(s.z), 6), m = P.comp[b.def.cls][Math.floor(b.z) * w.W + Math.floor(b.x)]; if (k < 0 || m && P.comp[b.def.cls][k] !== m) return; }
      bs = score; best = [s, i];
    });
    return best;
  }
  assign(b) {
    const w = this.w, p = this.p, c = this.count, has = k => b.def.builds.includes(this.id(k)), n = k => c[k] || 0, com = b.def.key === 'com';
    const labs = n('wplant') + n('vplant') + n('aplant') + n('shipyard'), mex = n('mine') + n('deepmine');
    const near = (key, x = this.bx, z = this.bz, R = 34) => { const s = this.site(key, x, z, R); return s ? this.build(b, key, ...s) : false; }, up = (key, R) => { const s = this.high(b, key, R); return s ? this.build(b, key, ...s) : false; };
    const eLow = p.eInc < p.eUse * 1.05 && p.energy < p.eStore * 0.5 || p.eInc < 40 + mex * 14;
    const mFull = p.metal > p.mStore * 0.6;
    // Pool effort on anything big already in progress nearby.
    const big = this.mine.find(u => u.prog < 1 && u.def.building && u.def.m > 400 && dist(u.x, u.z, b.x, b.z) < 45);
    const rich = p.metal > 250 || p.mUse < p.mInc * 1.1; // never start luxuries while the factories are starving
    if (big && (big.def.factory && !this.anyLab() || rich && (com || w.rng.next() < 0.6))) return this.cmd([b], { c: 'repair', id: big.id });
    if (n('mine') < 2 && has('mine')) { if (this.mex(b)) return; }
    if (n('solar') + n('wind') < 2 && has('solar') && this.power(b)) return;
    if (!labs) { const k = this.landWar ? this.lab : 'aplant'; if (has(k) && near(k)) return; }
    // What only advanced builders can make comes before the upkeep anyone can do.
    if (p.metal > 150 && has('lradar') && !n('lradar') && p.mInc > 14 && (up('lradar', 34) || near('lradar', this.bx, this.bz, 26))) return;
    if (eLow && this.power(b)) return;
    if (p.metal > 200 && this.L.guns > 2 && this.fin.lradar && has('battery') && p.mInc > 18 && n('battery') < (rich && n('fusion') ? 2 : 1) && near('battery', this.bx + dsin(this.dir) * 10, this.bz + dcos(this.dir) * 10, 20)) return;
    if (rich && has('shield') && this.L.guns > 2 && p.mInc > 14 && p.eInc > p.eUse + 70 && n('shield') < (p.mInc > 25 ? 2 : 1) && near('shield', this.bx + dsin(this.dir) * 9 * n('shield'), this.bz + dcos(this.dir) * 9 * n('shield'), 16)) return;
    if (rich && has('deepmine') && p.eInc > 500 && n('deepmine') < 6) { const m = this.mine.find(u => u.def.key === 'mine' && u.prog >= 1 && dist(u.x, u.z, this.bx, this.bz) < 70); if (m && this.build(b, 'deepmine', m.x, m.z)) return; }
    if (has('mine') && mex < this.L.mines(w.tick / 1200) && !(com && mex >= 5 && w.rng.next() < 0.5) && this.mex(b)) return;
    if (rich && has('fusion') && p.mInc > 14 && n('fusion') < 4 && near('fusion')) return;
    if (rich && this.anyLab()) {
      const t2 = ['awplant', 'avplant', 'aaplant'].filter(has); const nT2 = n('awplant') + n('avplant') + n('aaplant');
      if (t2.length && p.mInc > this.L.t2 + nT2 * 18 && nT2 < 3 && near(t2[w.rng.int(t2.length)])) return;
    }
    if (n('radar') < 1 + Math.floor(mex / 10) && has('radar') && (up('radar', 34) || near('radar', this.bx, this.bz, 22))) return;
    if (this.enemyAir && has('aa') && n('aa') < 3 + mex / 4 && near('aa', this.bx, this.bz, 24)) return;
    if (rich && has('ltower') && n('ltower') < Math.min(8, Math.floor(mex / 2)) && w.rng.next() < 0.6) {
      const ms = this.mine.filter(u => u.def.extract && u.prog >= 1); const m = ms[w.rng.int(ms.length)];
      if (m && dist(m.x, m.z, b.x, b.z) < 70) { const s = this.site('ltower', m.x + dsin(this.dir) * 3, m.z + dcos(this.dir) * 3, 10, 0); if (s && this.build(b, 'ltower', ...s)) return; }
    }
    if (rich && labs < 1 + Math.floor(p.mInc / 6) && labs < 6) {
      const o = this.landWar ? ['vplant', 'wplant', 'aplant'] : ['shipyard', 'aplant', 'wplant', 'aplant'], k = o.find(k => !n(k)) || o[w.rng.int(o.length)]; if (has(k) && near(k, this.bx, this.bz, 44)) return;
    }
    // Fortify the nearest gun platform on our side of the map.
    if (rich && w.map.pads.length && n('htower') + n('plasma') < this.L.guns && labs) { const g = w.map.pads.filter(q => dist(q.x, q.z, this.bx, this.bz) < 80 && !this.danger.some(d => dist(d.x, d.z, q.x, q.z) < 14)).sort((a, q) => dist(a.x, a.z, this.bx, this.bz) - dist(q.x, q.z, this.bx, this.bz)); for (const q of g) for (const k of p.mInc > 10 ? ['plasma', 'htower'] : ['htower']) if (has(k) && this.mine.filter(u => u.def.armed && u.def.building && dist(u.x, u.z, q.x, q.z) < q.r).length < 2) for (const [ox, oz] of [[0, 0], [-4, 0], [4, 0], [0, 4], [0, -4]]) { const [x, z] = w.snap(DEFS[this.id(k)], q.x + ox, q.z + oz); if (w.canPlace(DEFS[this.id(k)], x, z, p.i, 1) && this.build(b, k, x, z)) return; } }
    if (mFull && has('htower') && n('htower') < Math.min(4, this.L.guns) && near('htower', this.bx + dsin(this.dir) * 16, this.bz + dcos(this.dir) * 16, 16)) return;
    if (mFull && has('plasma') && n('plasma') < this.L.guns / 2 && p.mInc > 10 && near('plasma', this.bx + dsin(this.dir) * 8, this.bz + dcos(this.dir) * 8, 18)) return;
    if (rich && this.L.siege && has('siege') && p.mInc > 25 && !n('siege') && near('siege')) return;
    if (rich && has('silo') && p.mInc > 32 && !n('silo') && this.L.silo && near('silo')) return;
    if (has('sonar') && this.subs && n('sonar') < 2 && near('sonar', this.bx, this.bz, 44)) return;
    if (rich && has('antinuke') && p.mInc > 25 && !n('antinuke') && near('antinuke')) return;
    if (has('mstore') && p.mInc > 8 && mFull && n('mstore') < 2 && near('mstore')) return;
    if (has('estore') && n('estore') < 1 && p.eInc > 200 && near('estore')) return;
    if (has('maker') && p.energy > p.eStore * 0.85 && p.eInc > p.eUse + 80 && n('maker') < 12 && near('maker')) return;
    // Nothing pressing: salvage wreckage, else help the nearest factory.
    let f = null, bd = 40; for (const q of w.features.values()) if (q.m > 20) { const d = dist(q.x, q.z, b.x, b.z); if (d < bd) { bd = d; f = q; } }
    if (f && p.metal < p.mStore * 0.8) return this.cmd([b], { c: 'reclaim', id: f.id, f: 1 });
    const fac = this.mine.filter(u => u.def.factory && u.prog >= 1).sort((a, q) => dist(a.x, a.z, b.x, b.z) - dist(q.x, q.z, b.x, b.z) || a.id - q.id)[0];
    if (fac && dist(fac.x, fac.z, b.x, b.z) < 60) { this.cmd([b], { c: 'guard', id: fac.id }); b.guardT = w.tick; }
  }
  anyLab() { return this.fin.wplant || this.fin.vplant || this.fin.aplant || this.fin.shipyard; }
  mex(b) { const s = this.spot(b, 'mine', 48); if (!s) return false; this.claims.set(s[1], this.w.tick + 20 * 40); return this.build(b, 'mine', s[0].x, s[0].z); }
  power(b) {
    const w = this.w, has = k => b.def.builds.includes(this.id(k)), go = (k, x, z, R) => { const s = this.site(k, x, z, R); return s ? this.build(b, k, ...s) : false; };
    if (has('geo') && this.p.mInc > 8 && this.p.metal > 100) for (const g of w.map.geos) if (dist(g.x, g.z, b.x, b.z) < 60 && !this.danger.some(q => q.t > w.tick && dist(q.x, q.z, g.x, g.z) < 12)) { const [x, z] = w.snap(DEFS[this.id('geo')], g.x, g.z); if (w.canPlace(DEFS[this.id('geo')], x, z, this.p.i) && this.build(b, 'geo', x, z)) return true; }
    if (has('fusion') && this.p.mInc > 14 && this.p.metal > 250 && (this.count.fusion || 0) < 4 && go('fusion', this.bx, this.bz, 40)) return true;
    if (has('tidal') && w.map.tidal > 18 && w.rng.next() < 0.5 && go('tidal', this.bx, this.bz, 40)) return true;
    const k = this.useWind && has('wind') && w.rng.next() < 0.7 ? 'wind' : 'solar'; return has(k) && go(k, this.bx, this.bz, 40);
  }
  produce(f) {
    if (f.queue.length || f.cur) return; const w = this.w, c = this.count, n = k => c[k] || 0, p = this.p;
    const can = f.def.builds.map(b => DEFS[b].key), cons = this.builders.length - 1, wantCons = Math.min(this.L.cons, 2 + Math.floor((n('mine') + n('deepmine')) / 3));
    const con = can.find(k => k.endsWith('con')); let k = null;
    const t2 = f.def.tier === 2;
    if (con && (t2 ? n(con) < 2 : cons < wantCons && n(con) < (this.landWar ? 5 : 6))) k = con;
    else if (p.metal < 60 && p.mInc < 2 || this.army.reduce((s, u) => s + u.def.m, 0) > this.L.army(w.tick / 1200)) return;
    else {
      const mix = { wplant: [['light', 5], ['rocket', 3], ['lobber', 3], ['jumper', this.landWar ? 1.5 : 3], ['flak', this.enemyAir ? 3 : 0.4], ['runner', w.tick < 6000 ? 1.5 : 0.1]], vplant: [['raider', 3], ['tank', 5], ['arty', 1.5], ['layer', w.map.ramps.length && !n('layer') && this.L.guns > 2 ? 1 : 0], ['sam', this.enemyAir ? 3 : 0.6], ['scout', w.tick < 6000 ? 1 : 0.1]],
        aplant: [['fighter', 2 + (this.enemyAir ? 2 : 0)], ['bomber', this.landWar ? 2 : 4], ['spy', n('spy') < 1 ? 2 : 0], ['lifter', !this.landWar && n('lifter') < 2 && this.army.some(u => this.afoot(u)) ? 4 : 0]], shipyard: [['skiff', 2], ['destroyer', 4], ['sub', 2], ['cruiser', p.mInc > 10 ? 2 : 0]],
        awplant: [['wradar', n('wradar') < 1 && this.army.length > 5 ? 3 : 0], ['assault', 3], ['bruiser', 4], ['gunner', 2], ['salvager', n('salvager') < 1 ? 1.5 : 0]], avplant: [['vradar', n('vradar') < 1 && this.army.length > 5 ? 3 : 0], ['heavytank', 5], ['launcher', 1.5]], aaplant: [['aradar', n('aradar') < 1 ? 3 : 0], ['gunship', 4], ['hbomber', 2]] }[f.def.key];
      if (f.def.key === 'aplant' && this.landWar && n('fighter') + n('bomber') > 12) return;
      let s = 0; for (const m of mix) s += m[1]; let r = w.rng.next() * s; for (const m of mix) { r -= m[1]; if (r <= 0) { k = m[0]; break; } } k = k || mix[0][0];
    }
    this.cmd([f], { c: 'queue', d: this.id(k), n: 1 });
  }
  commander() {
    const w = this.w, u = w.byId.get(this.p.com); if (!u || u.dead) return;
    const e = w.near(u.x, u.z, 15, []).filter(t => t.team !== u.team && w.vis(u.team, t) && !t.flying && !t.def.inert && t.def.m >= 40).sort((a, b) => b.def.m - a.def.m || a.id - b.id)[0];
    if (e && this.p.energy >= 500 && (this.L.disrupt === 1 || w.rng.next() < this.L.disrupt)) { const o = u.orders[0]; if (!o || o.t !== 'disrupt') this.cmd([u], { c: 'disrupt', x: e.x, z: e.z, id: e.id, q: 1 }); return; }
    if (u.hp < u.def.hp * 0.45 && w.tick - u.hit < 60 && dist(u.x, u.z, this.bx, this.bz) > 14) this.cmd([u], { c: 'move', x: this.bx, z: this.bz });
  }
  pickTarget(x, z, rich, base) {
    const w = this.w; let best = null, bs = 1e9;
    for (const u of w.units) {
      if (u.team === this.p.team || u.dead || u.def.inert || u.def.trap || !(u.def.building || u.def.key === 'com')) continue;
      let s = dist(u.x, u.z, x, z); if (rich) s = -u.def.m; else if (!base) { if (u.def.extract) s -= 25; if (u.def.factory) s -= 10; if (u.def.armed && u.def.building) s += 12; } if (s < bs) { bs = s; best = u; }
    }
    return best;
  }
  fight() {
    const w = this.w, p = this.p, T = w.tick; this.danger = this.danger.filter(d => d.t > T);
    if (p.alert && T - p.alert.t < 60) {
      const a = p.alert, home = this.mine.some(u => u.def.building && dist(u.x, u.z, a.x, a.z) < 14);
      if (home) { const d = this.army.filter(u => !this.attackers.has(u.id) && dist(u.x, u.z, a.x, a.z) < 90 && (!u.orders.length || u.orders[0].t !== 'fight')); if (d.length) this.cmd(d, { c: 'fight', x: a.x, z: a.z }); }
      else this.danger.push({ x: a.x, z: a.z, t: T + 20 * 60 });
    }
    // Scouts and spy planes wander.
    for (const u of this.army.concat(this.mine.filter(u => u.def.key === 'spy' && u.prog >= 1))) if ((u.def.key === 'spy' || u.def.key === 'runner' || u.def.key === 'scout') && !u.orders.length) { const s = w.map.spots[w.rng.int(w.map.spots.length)]; this.cmd([u], { c: 'move', x: s.x, z: s.z }); }
    // Radar crews follow the attack; the radar plane circles over the front.
    for (const u of this.mine) if (u.def.mobile && u.def.radar && u.prog >= 1 && !u.orders.length) {
      if (u.def.air) { this.cmd([u], { c: 'patrol', x: clamp(this.bx + dsin(this.dir) * 45, 4, w.W - 4), z: clamp(this.bz + dcos(this.dir) * 45, 4, w.W - 4) }); continue; }
      const f = this.army.find(a => this.attackers.has(a.id) && a.def.cls === u.def.cls) || this.army.find(a => a.def.cls === u.def.cls); if (f) this.cmd([u], { c: 'guard', id: f.id });
    }
    const main = this.army.filter(u => !u.in && (!this.afoot(u) || this.attackers.has(u.id)) && u.def.key !== 'runner' && u.def.key !== 'scout' && u.def.key !== 'fighter');
    for (const id of [...this.attackers]) { const u = w.byId.get(id); if (!u || u.dead) this.attackers.delete(id); }
    // Attackers with nothing left to do pick the next victim.
    const idle = main.filter(u => this.attackers.has(u.id) && !u.orders.length);
    for (const u of idle.slice(0, 40)) { const t = this.pickTarget(u.x, u.z); if (t) this.strike([u], t); }
    const pool = main.filter(u => !this.attackers.has(u.id)), val = pool.reduce((s, u) => s + u.def.m, 0);
    const rx = clamp(this.bx + dsin(this.dir) * 20, 4, w.W - 4), rz = clamp(this.bz + dcos(this.dir) * 20, 4, w.W - 4);
    if (val >= this.wave && T > this.nextWave && T > this.L.first * 20) {
      // Raids mostly walk at the enemy base and its defences; every third goes hunting for mines.
      const foe = this.L.raid && this.waves % 3 !== 2 && w.players.filter(q => q.team !== p.team && q.alive).sort((a, b) => dist(a.sx, a.sz, rx, rz) - dist(b.sx, b.sz, rx, rz) || a.i - b.i)[0];
      const t = foe ? this.pickTarget(foe.sx, foe.sz, false, true) : this.pickTarget(rx, rz); if (!t) return;
      let left = this.L.raid ? this.wave : 1e9; const go = pool.filter(u => left > 0 && (left -= u.def.m, true));
      this.strike(go, t); for (const u of go) this.attackers.add(u.id);
      this.waves++; this.wave = Math.min(this.L.cap, this.wave * this.L.grow); this.nextWave = T + 20 * this.L.gap;
    } else { const g = pool.filter(u => !u.orders.length && dist(u.x, u.z, rx, rz) > 14 && !u.def.air); if (g.length) this.cmd(g, { c: 'move', x: rx, z: rz }); }
    const fs = this.army.filter(u => u.def.key === 'fighter' && !u.orders.length); if (fs.length) { this.cmd(fs, { c: 'patrol', x: rx, z: rz }); }
  }
  // Stuck on our own island: these only fight where a transport sets them down.
  afoot(u) { return !this.landWar && !u.def.air && u.def.cls !== SHIP; }
  // Minelayers, salvagers and transports.
  support() {
    const w = this.w, p = this.p;
    for (const u of this.mine) {
      if (u.dead || u.prog < 1 || u.orders.length || u.in) continue;
      if (u.def.key === 'layer') { // seed the nearer ramps, a few at a time
        const rs = w.map.ramps.filter(r => { const d = dist(r.x, r.z, this.bx, this.bz); return d > 22 && d < 80; }); if (!rs.length || this.mined >= 24 || p.metal < 200) continue;
        const r = rs[w.rng.int(rs.length)]; for (let i = 0; i < 4; i++) this.cmd([u], { c: 'build', d: this.id('trap'), x: r.x + w.rng.range(-r.r, r.r) * 0.7, z: r.z + w.rng.range(-r.r, r.r) * 0.7, q: 1 }); this.mined += u.orders.length;
      } else if (u.def.revive) {
        let b = null, bd = 70; for (const f of w.features.values()) if (revivable(f)) { const d = dist(f.x, f.z, u.x, u.z); if (d < bd && !this.danger.some(q => dist(q.x, q.z, f.x, f.z) < 16)) { bd = d; b = f; } }
        if (b) this.cmd([u], { c: 'revive', id: b.id }); else { const f = this.mine.find(q => q.def.factory && q.prog >= 1); if (f) this.cmd([u], { c: 'guard', id: f.id }); }
      } else if (u.def.carry) this.ferry(u);
    }
    for (const u of this.mine) if (u.def.revive && u.orders[0] && u.orders[0].t === 'guard' && (w.tick + p.i) % 600 < 60) this.cmd([u], { c: 'stop' }); // look for wrecks again
  }
  ferry(u) {
    const w = this.w;
    if (!u.cargo.length) {
      let left = u.def.carry; const go = []; for (const t of this.army) if (this.afoot(t) && !t.in && !t.orders.length && !this.attackers.has(t.id) && dist(t.x, t.z, this.bx, this.bz) < 70 && slots(t.def) <= left) { go.push(t); left -= slots(t.def); }
      if (left > u.def.carry / 2) return; this.cmd([u, ...go], { c: 'load' }); return;
    }
    const t = this.pickTarget(u.x, u.z); if (!t) return; // set down short of the target, on our side of it
    const a = datan2(u.x - t.x, u.z - t.z), cls = foot(w.byId.get(u.cargo[0]).def.cls); let at = null;
    for (const k of [0, 0.6, -0.6, 1.2, -1.2, 2, -2, 3]) { const x = clamp(t.x + dsin(a + k) * 17, 4, w.W - 4), z = clamp(t.z + dcos(a + k) * 17, 4, w.W - 4); if (w.path.free(cls, Math.floor(x), Math.floor(z))) { at = [x, z]; break; } }
    if (!at) return; for (const id of u.cargo) this.attackers.add(id);
    this.cmd([u], { c: 'unload', x: at[0], z: at[1] }); this.cmd([u], { c: 'move', x: this.bx, z: this.bz, q: 1 });
  }
  strike(us, t) {
    const bomb = us.filter(u => u.def.air && !u.def.hover), rest = us.filter(u => !bomb.includes(u));
    if (bomb.length) this.cmd(bomb, { c: this.w.vis(this.p.team, t) ? 'attack' : 'fight', x: t.x, z: t.z, id: t.id }); if (rest.length) this.cmd(rest, { c: 'fight', x: t.x, z: t.z });
  }
}
