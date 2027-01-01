// The battle simulation. Pure, deterministic and render-free: the same config and
// command stream always produce the same battle, on any machine.
import { PI, TAU, wrap, dsin, dcos, datan2, clamp, dist, RNG } from './math.js';
import { DEFS } from './defs.js';
import { getMap, heightAt, FEATURES, STEP } from './map.js';
import { Pathfinder, SHIP, AMPH, HOP, WALK, foot } from './path.js';
import { AI, LEVELS } from './ai.js';

export const TPS = 20, DT = 1 / TPS;
const HC = 8; // spatial hash cell size
const FOG = 2; // fog cell size
const num = v => typeof v === 'number' && Number.isFinite(v);

const HIGH = 0.1, COVER = 0.8; // extra range per level above the target; damage dealt to a target a level or more above
// Space a unit takes in a transport, or 0 if it cannot ride.
export const slots = d => (!d.mobile || d.air || d.cls === SHIP ? 0 : d.r <= 0.85 ? 1 : d.r <= 1.15 ? 2 : 4);
// Wrecks a salvage walker can bring back.
export const revivable = f => !!(f && f.type === 'wreck' && f.def && DEFS[f.def].mobile && DEFS[f.def].key !== 'com');
const rayCache = new Map();
function rays(r) { // line-of-sight fans, in fog cells
  if (rayCache.has(r)) return rayCache.get(r);
  const out = [], n = Math.max(12, Math.ceil(r * 7));
  for (let i = 0; i < n; i++) {
    const c = dcos(i / n * TAU), s = dsin(i / n * TAU), ray = []; let lx = 0, lz = 0;
    for (let d = 0.5; d <= r; d += 0.5) {
      const x = Math.floor(c * d + 0.5), z = Math.floor(s * d + 0.5);
      if (x !== lx || z !== lz) { ray.push(x, z, d * FOG); lx = x; lz = z; }
    }
    out.push(ray);
  }
  rayCache.set(r, out); return out;
}

export class World {
  constructor(cfg) {
    // cfg: {map, seed, players:[{name,faction,team,ai,slot}], comEnds}
    this.cfg = cfg; this.map = getMap(cfg.map); this.W = this.map.W;
    this.rng = new RNG(cfg.seed); this.tick = 0; this.nextId = 1;
    this.path = new Pathfinder(this.map);
    this.occ = new Int32Array(this.W * this.W); // building footprints, yards included
    this.fgrid = new Int32Array(this.W * this.W);
    this.units = []; this.byId = new Map(); this.features = new Map(); this.shots = [];
    this.ev = []; this.over = null; this.removedF = [];
    this.wind = (this.map.wind[0] + this.map.wind[1]) / 2; this.windT = this.wind; this.windA = 0;
    this.hc = Math.ceil(this.W / HC); this.hHead = new Int32Array(this.hc * this.hc); this.hNext = []; this.hList = [];
    this.pathQ = [];
    let fid = 1;
    for (const f of this.map.features) { const d = FEATURES[f.type]; this.addFeature(fid++, f.type, f.x, f.z, d.m, d.e, d.hp); }
    this.nextF = fid;
    this.players = cfg.players.map((p, i) => ({
      i, name: p.name, faction: p.faction, team: p.team, ai: p.ai || null, human: !p.ai, alive: true,
      metal: 1000, energy: 1000, mStore: 1000, eStore: 1000, mInc: 0, eInc: 0, mUse: 0, eUse: 0, mOut: 0, eOut: 0, rM: 1, rE: 1,
      bonus: p.ai ? (LEVELS[p.ai] || LEVELS.normal).bonus : 1, com: 0,
      stats: { built: 0, lost: 0, kills: 0, metal: 0, energy: 0 }, alert: null
    }));
    this.fw = this.W / FOG; const n = this.fw * this.fw;
    this.nTeams = Math.max(...this.players.map(p => p.team)) + 1;
    this.los = []; this.seen = []; this.rad = []; this.radA = []; this.jam = []; this.son = []; this.det = []; // radA: radar cover against aircraft, which no hill can hide; son, det: where submarines and land mines show
    for (let t = 0; t < this.nTeams; t++) { this.los.push(new Uint8Array(n)); this.seen.push(new Uint8Array(n)); this.rad.push(new Uint8Array(n)); this.radA.push(new Uint8Array(n)); this.jam.push(new Uint8Array(n)); this.son.push(new Uint8Array(n)); this.det.push(new Uint8Array(n)); }
    this.fh = new Float32Array(n);
    for (let z = 0; z < this.fw; z++) for (let x = 0; x < this.fw; x++) this.fh[z * this.fw + x] = Math.max(this.map.water, heightAt(this.map, x * FOG + 1, z * FOG + 1));
    this.players.forEach((p, i) => {
      const s = this.map.starts[cfg.players[i].start ?? i];
      const u = this.spawn(DEFS[p.faction + '_com'], i, s[0], s[1], datan2(this.W / 2 - s[0], this.W / 2 - s[1]), true);
      p.com = u.id; p.sx = s[0]; p.sz = s[1];
      if (p.ai) p.brain = new AI(this, p, p.ai);
    });
    this.rehash(); for (let t = 0; t < this.nTeams; t++) this.updateFog(t);
  }

  // ---- entities ----------------------------------------------------------
  addFeature(id, type, x, z, m, e, hp, extra) {
    const k = Math.floor(z) * this.W + Math.floor(x);
    if (this.fgrid[k]) { const o = this.features.get(this.fgrid[k]); o.m += m; o.m0 += m; return o; }
    const f = { id, type, x, z, m, e, m0: m, e0: e, hp, left: 1, y: heightAt(this.map, x, z), ...extra };
    this.features.set(id, f); this.fgrid[k] = id;
    if (FEATURES[type].block) this.path.setBlock(Math.floor(x), Math.floor(z), -id);
    return f;
  }
  removeFeature(f, how) {
    if (!this.features.delete(f.id)) return;
    const cx = Math.floor(f.x), cz = Math.floor(f.z); this.fgrid[cz * this.W + cx] = 0;
    if (this.path.block[cz * this.W + cx] === -f.id) this.path.setBlock(cx, cz, 0);
    this.ev.push({ t: 'fgone', id: f.id, type: f.type, x: f.x, y: f.y, z: f.z, how });
  }
  ground(x, z) { return heightAt(this.map, x, z); }
  baseY(def, x, z) {
    const g = heightAt(this.map, x, z);
    if (def.cls === SHIP || def.water) return this.map.water;
    if (def.building) {
      const r = def.r - 0.2; return Math.max(g, heightAt(this.map, x - r, z - r), heightAt(this.map, x + r, z - r), heightAt(this.map, x - r, z + r), heightAt(this.map, x + r, z + r));
    }
    return def.air ? Math.max(g, this.map.water) : g;
  }
  spawn(def, owner, x, z, heading, done, facing = 0) {
    const u = {
      id: this.nextId++, def, owner, team: this.players[owner].team, x, z, y: this.baseY(def, x, z), h: heading, vx: 0, vz: 0, sp: 0, facing,
      hp: done ? def.hp : def.hp * 0.05, prog: done ? 1 : 0, orders: [], nano: null, dead: false, kills: 0,
      path: null, pi: 0, gx: 0, gz: 0, hasGoal: false, want: false, waitPath: false, stuck: 0, repath: 0, gaveUp: false,
      fire: 2, move: def.building ? 0 : 1, on: true, cloaked: false, hit: -999, hitBy: 0, atk: null, tgt: 0, hx: x, hz: z, sd: 0, bankT: 0,
      w: def.weapons.map(() => ({ cd: 0, yaw: heading, t: 0, burst: 0, bt: 0, blind: 0 }))
    };
    u.px = x; u.py = u.y; u.pz = z; u.ph = heading;
    if (def.factory) { u.queue = []; u.rally = []; u.cur = 0; u.repeat = false; }
    if (def.stock) { u.stock = 0; u.sp1 = 0; }
    if (def.carry) u.cargo = [];
    if (def.shield) { u.sh = 0; u.down = 0; }
    if (def.extract) u.ore = this.oreAt(x, z);
    if (def.building) this.stampBuilding(u, u.id);
    this.units.push(u); this.byId.set(u.id, u);
    this.ev.push({ t: 'new', id: u.id });
    return u;
  }
  cellsOf(def, x, z) { const x0 = Math.round(x - def.fp / 2), z0 = Math.round(z - def.fp / 2); return [x0, z0]; }
  stampBuilding(u, id) {
    const d = u.def, [x0, z0] = this.cellsOf(d, u.x, u.z), c = (d.fp - 1) / 2;
    for (let j = 0; j < d.fp; j++) for (let i = 0; i < d.fp; i++) {
      this.occ[(z0 + j) * this.W + x0 + i] = id;
      let lane = false;
      if (d.factory) { // open yard running from the middle out through the front
        const [fx, fz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][u.facing], a = (i - c) * fx + (j - c) * fz, b = (i - c) * fz - (j - c) * fx;
        lane = Math.abs(b) <= 1.5 && a >= -1.5;
      }
      if (!lane && !d.trap) this.path.setBlock(x0 + i, z0 + j, id);
    }
  }
  oreAt(x, z) {
    let s = 0; const cx = Math.floor(x), cz = Math.floor(z);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += this.map.metal[clamp(cz + j, 0, this.W - 1) * this.W + clamp(cx + i, 0, this.W - 1)];
    return s / 900 * 2; // a rich deposit gives about 2 metal/s
  }
  snap(def, x, z) { const o = def.fp % 2 ? 0.5 : 0, f = v => (o ? Math.floor(v) + 0.5 : Math.round(v)); return [f(x), f(z)]; }
  // 0 = impossible, 1 = clear, 2 = clear once units move / debris is reclaimed.
  canPlace(def, x, z, owner = -1, margin = 0) {
    const [x0, z0] = this.cellsOf(def, x, z), n = def.fp, W = this.W, m = this.map; let lo = 1e9, hi = -1e9, res = 1;
    if (x0 < 2 || z0 < 2 || x0 + n > W - 2 || z0 + n > W - 2) return 0;
    for (let j = -margin; j < n + margin; j++) for (let i = -margin; i < n + margin; i++) {
      const cx = x0 + i, cz = z0 + j; if (cx < 0 || cz < 0 || cx >= W || cz >= W) return 0;
      const k = cz * W + cx;
      if (this.occ[k]) {
        const o = this.byId.get(this.occ[k]);
        if (!(def.key === 'deepmine' && o && o.def.key === 'mine' && o.owner === owner && o.x === x && o.z === z)) return 0;
      }
      if (j < 0 || i < 0 || i >= n || j >= n) continue;
      if (this.fgrid[k]) res = 2;
    }
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const h = m.heights[(z0 + j) * m.N + x0 + i]; if (h < lo) lo = h; if (h > hi) hi = h; }
    if (def.water) { if (hi > m.water - 1.1 || m.lava) return 0; } else if (lo < m.water - 0.3 || hi - lo > (n > 4 ? 2.4 : 1.7)) return 0;
    if (def.extract && this.oreAt(x, z) < 0.15) return 0;
    if (def.geo && !m.geos.some(g => dist(g.x, g.z, x, z) < 2)) return 0;
    // Keep the doorstep of every factory clear.
    for (const u of this.units) if (u.def.factory && !u.dead && !u.def.builds.every(b => DEFS[b].air)) {
      const [fx, fz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][u.facing], c = u.def.r + 1; if (Math.abs(x - u.x - fx * c) < n / 2 + (fx ? 1 : 1.5) && Math.abs(z - u.z - fz * c) < n / 2 + (fz ? 1 : 1.5)) return 0;
    }
    return res;
  }
  // The way a factory can face here so its units can drive out: `f` if possible, else the
  // next turn that works, or -1. Ground it may stand on can still hold a ledge no tank climbs.
  openFace(def, x, z, f) {
    const cls = def.factory ? DEFS[def.builds[0]].cls : 0; if (!cls) return f;
    for (let t = 0; t < 4; t++) {
      const q = (f + t) % 4, [fx, fz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][q], c = (def.fp - 1) / 2, odd = def.fp % 2 ? 0 : 0.5; let ok = true;
      for (let a = odd - 1; a <= c + 3 && ok; a++) {
        let open = 0;
        for (let b = odd - 1; b <= 1 && ok; b++) {
          const cx = Math.floor(x + fx * a + fz * b), cz = Math.floor(z + fz * a - fx * b), k = cz * this.W + cx;
          if (cx < 1 || cz < 1 || cx >= this.W - 1 || cz >= this.W - 1 || !(this.path.pass[k] & cls) || a > c && this.occ[k]) ok = false; else if (a <= c || !this.fgrid[k]) open++;
        }
        if (!open) ok = false;
      }
      if (ok) return q;
    }
    return -1;
  }

  // ---- spatial hash ------------------------------------------------------
  rehash() {
    this.hHead.fill(-1); this.hList = this.units.filter(u => !u.in); const hc = this.hc;
    if (this.hNext.length < this.hList.length) this.hNext = new Int32Array(this.hList.length * 2 + 64);
    for (let i = this.hList.length - 1; i >= 0; i--) {
      const u = this.hList[i], k = clamp(Math.floor(u.z / HC), 0, hc - 1) * hc + clamp(Math.floor(u.x / HC), 0, hc - 1);
      this.hNext[i] = this.hHead[k]; this.hHead[k] = i;
    }
  }
  near(x, z, r, out) { // live units whose edge is within r
    out.length = 0; const hc = this.hc, R = r + 4;
    const x0 = clamp(Math.floor((x - R) / HC), 0, hc - 1), x1 = clamp(Math.floor((x + R) / HC), 0, hc - 1), z0 = clamp(Math.floor((z - R) / HC), 0, hc - 1), z1 = clamp(Math.floor((z + R) / HC), 0, hc - 1);
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) for (let i = this.hHead[cz * hc + cx]; i >= 0; i = this.hNext[i]) {
      const u = this.hList[i]; if (u.dead) continue;
      const dx = u.x - x, dz = u.z - z, q = r + u.def.r; if (dx * dx + dz * dz <= q * q) out.push(u);
    }
    return out;
  }

  // ---- fog of war --------------------------------------------------------
  updateFog(t) {
    const L = this.los[t], S = this.seen[t], R = this.rad[t], A = this.radA[t], J = this.jam[t], N = this.son[t], D = this.det[t], fw = this.fw, fh = this.fh;
    N.fill(0); D.fill(0); L.fill(0); R.fill(0); A.fill(0); J.fill(0);
    const disc = (G, u, r, v = 1) => {
      const cx = Math.floor(u.x / FOG), cz = Math.floor(u.z / FOG), rr = Math.floor(r / FOG);
      for (let j = Math.max(-rr, -cz); j <= Math.min(rr, fw - 1 - cz); j++) {
        const hw = Math.floor(Math.sqrt(rr * rr - j * j)), a = Math.max(0, cx - hw), b = Math.min(fw - 1, cx + hw);
        G.fill(v, (cz + j) * fw + a, (cz + j) * fw + b + 1);
      }
    };
    for (const u of this.units) {
      if (u.dead || u.in) continue; const d = u.def;
      if (u.team !== t) { continue; }
      if (u.prog < 1) { const k = Math.floor(u.z / FOG) * fw + Math.floor(u.x / FOG); L[k] = S[k] = 1; continue; }
      if (d.air) { disc(L, u, d.sight); } else {
        const cx = Math.floor(u.x / FOG), cz = Math.floor(u.z / FOG), eye = u.y + d.h + 1.2;
        L[cz * fw + cx] = 1;
        for (const ray of rays(Math.round(d.sight / FOG))) {
          let mx = -1e9;
          for (let i = 0; i < ray.length; i += 3) {
            const x = cx + ray[i], z = cz + ray[i + 1]; if (x < 0 || z < 0 || x >= fw || z >= fw) break;
            const k = z * fw + x, s = (fh[k] - eye) / ray[i + 2];
            if (s >= mx - 0.06) L[k] = 1; if (s > mx) mx = s;
          }
        }
      }
      if (d.radar && u.on && this.players[u.owner].rE > 0.3) { disc(A, u, d.radar); if (d.air) disc(R, u, d.radar); else for (const k of this.sweep(u)) R[k] = 1; }
      if (d.detect) disc(D, u, d.detect);
      if (d.sonar && u.on && (!d.eUse || this.players[u.owner].rE > 0.3)) disc(N, u, d.sonar);
      if (d.jam && u.on && this.players[u.owner].rE > 0.3) disc(J, u, d.jam);
    }
    // Powerful sets burn through jamming close in; those cells hold 2.
    for (const u of this.units) if (!u.dead && u.team === t && u.def.pierce && u.prog >= 1 && u.on && this.players[u.owner].rE > 0.3) {
      disc(A, u, u.def.pierce, 2); if (u.def.air) { disc(R, u, u.def.pierce, 2); continue; }
      const cx = Math.floor(u.x / FOG), cz = Math.floor(u.z / FOG), rr = Math.floor(u.def.pierce / FOG);
      for (const k of this.sweep(u)) { const x = k % fw - cx, z = Math.floor(k / fw) - cz; if (x * x + z * z <= rr * rr) R[k] = 2; }
    }
    for (let k = 0; k < L.length; k++) if (L[k]) S[k] = 1;
  }
  // Fog cells a ground radar covers. Plateaus throw shadows, so a set on high ground sees more.
  // Kept until the unit reaches another cell or height.
  sweep(u) {
    const c = this._sw || (this._sw = new Map()), cx = Math.floor(u.x / FOG), cz = Math.floor(u.z / FOG), y = Math.round(u.y * 4) / 4, old = c.get(u.id);
    if (old && old.cx === cx && old.cz === cz && old.y === y) return old.cells;
    if (c.size > 200) for (const id of c.keys()) if (!this.byId.has(id)) c.delete(id);
    const cells = this.scan(u.def, cx, cz, y); c.set(u.id, { cx, cz, y, cells }); return cells;
  }
  scan(def, cx, cz, y) {
    const fw = this.fw, fh = this.fh, eye = y + Math.max(2.6, def.h * 0.8), hit = new Uint8Array(fw * fw), out = [cz * fw + cx]; hit[out[0]] = 1;
    for (const ray of rays(Math.floor(def.radar / FOG))) {
      let mx = -1e9;
      for (let i = 0; i < ray.length; i += 3) {
        const x = cx + ray[i], z = cz + ray[i + 1]; if (x < 0 || z < 0 || x >= fw || z >= fw) break;
        const k = z * fw + x, g = fh[k] - eye; if (!hit[k] && g + 1.5 >= mx * ray[i + 2]) { hit[k] = 1; out.push(k); } // 1.5: the height of something worth finding
        if (g > mx * ray[i + 2]) mx = g / ray[i + 2];
      }
    }
    return out;
  }
  fk(x, z) { return clamp(Math.floor(z / FOG), 0, this.fw - 1) * this.fw + clamp(Math.floor(x / FOG), 0, this.fw - 1); }
  // 2 = in sight, 1 = radar blip, 0 = unknown
  vis(team, u) {
    if (u.team === team) return 2;
    if (u.cloaked || u.in) return 0;
    const k = this.fk(u.x, u.z);
    if (u.def.sub || u.def.trap) return (u.def.sub ? this.son : this.det)[team][k] ? (this.los[team][k] ? 2 : 1) : u.shot && this.tick - u.shot < 60 && this.los[team][k] ? 2 : 0;
    if (this.los[team][k]) return 2;
    return this.tracked(team, u, k) ? 1 : 0;
  }
  tracked(team, u, k) { if (u.def.sub || u.def.trap) return false; const r = (u.flying ? this.radA : this.rad)[team][k]; return r === 2 || r === 1 && !this.jam[u.team][k]; }
  // Radar lock: what guided weapons steer by. Being able to see the target is not enough.
  lock(team, u) { return !u.dead && !u.cloaked && !u.in && this.tracked(team, u, this.fk(u.x, u.z)); }
  losClear(x0, y0, z0, x1, y1, z1) {
    const d = dist(x0, z0, x1, z1), n = Math.floor(d / 1.2);
    for (let i = 1; i < n; i++) { const t = i / n; if (heightAt(this.map, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t) > y0 + (y1 - y0) * t + 0.15) return false; }
    return true;
  }

  // Can this weapon reach the point without hitting the ground first?
  clear(u, wd, x, y, z) {
    if (u.flying || wd.k === 'bomb' || wd.k === 'nuke' || wd.k === 'disrupt' || wd.guided) return true;
    if (wd.k === 'torp') { const d = dist(u.x, u.z, x, z), n = Math.floor(d); for (let i = 1; i < n; i++) if (heightAt(this.map, u.x + (x - u.x) * i / n, u.z + (z - u.z) * i / n) > this.map.water - 0.6) return false; return true; }
    const y0 = u.y + u.def.h * 0.8; if (wd.k !== 'shell') return this.losClear(u.x, y0, u.z, x, y, z);
    const d = dist(u.x, u.z, x, z), up = 4 * Math.max(0.6, d * wd.arc), n = Math.min(48, Math.ceil(d / 1.2));
    for (let i = 1; i < n && d * (1 - i / n) > 1.5; i++) { const t = i / n; if (heightAt(this.map, u.x + (x - u.x) * t, u.z + (z - u.z) * t) > y0 + (y - y0) * t + up * t * (1 - t)) return false; }
    return true;
  }
  // Plateau levels the unit stands above a height, 0 to 2.
  above(u, y) { return u.flying ? 0 : clamp(Math.floor((u.y - y + 1) / STEP), 0, 2); }
  reach(u, wd, y, flying) { return flying ? wd.range : wd.range * (1 + HIGH * this.above(u, y)); }

  // ---- commands ----------------------------------------------------------
  // Commands arrive from the network, so every field is untrusted.
  command(pi, c) {
    const p = this.players[pi]; if (!p || !p.alive || !c || typeof c !== 'object') return;
    if (c.c === 'resign') { this.defeat(p); return; }
    if (!Array.isArray(c.u)) return;
    const seen = new Set(), us = [];
    for (const id of c.u.slice(0, 600)) { const u = this.byId.get(id); if (u && !u.dead && !u.in && u.owner === pi && !seen.has(id)) { seen.add(id); us.push(u); } }
    if (!us.length) return;
    const W = this.W, hasPos = num(c.x) && num(c.z), x = hasPos ? clamp(c.x, 1, W - 1) : 0, z = hasPos ? clamp(c.z, 1, W - 1) : 0;
    const q = !!c.q, tgt = this.byId.get(c.id), live = tgt && !tgt.dead && !tgt.in;
    const give = (u, o) => {
      if (u.def.factory) { if (['move', 'patrol', 'fight', 'guard'].includes(o.t)) { if (!q) u.rally = []; if (u.rally.length < 20) u.rally.push(o); } return; }
      if (!q) this.clearOrders(u);
      if (u.orders.length < 200) u.orders.push(o);
      if (o.t === 'patrol' && u.orders.filter(a => a.t === 'patrol').length === 1) u.orders.push({ t: 'patrol', x: u.x, z: u.z });
    };
    switch (c.c) {
      case 'move': case 'fight': case 'patrol': {
        if (!hasPos) return;
        const mob = us.filter(u => u.def.mobile), slots = this.formation(mob, x, z);
        mob.forEach((u, i) => give(u, { t: c.c, x: slots[i][0], z: slots[i][1] }));
        for (const u of us) if (u.def.factory) give(u, { t: c.c, x, z });
        break;
      }
      case 'attack':
        for (const u of us) {
          if (!u.def.weapons.length) continue;
          if (live && this.vis(p.team, tgt)) { if (tgt.id !== u.id) give(u, { t: 'attack', id: tgt.id }); } else if (hasPos) give(u, { t: 'attack', x, z });
        } break;
      case 'disrupt': if (hasPos) for (const u of us) if (u.def.key === 'com') { if (!q) this.clearOrders(u); if (u.orders[0] && u.orders[0].t === 'disrupt') u.orders.shift(); if (u.orders.length < 200) u.orders.unshift({ t: 'disrupt', x, z, id: live && this.vis(p.team, tgt) ? tgt.id : 0 }); } break;
      case 'guard': if (live && tgt.team === p.team) for (const u of us) if (u !== tgt && (u.def.mobile || u.def.factory)) give(u, { t: 'guard', id: tgt.id }); break;
      case 'repair': if (live && tgt.team === p.team) for (const u of us) if (u.def.bp && !u.def.factory && u !== tgt) give(u, { t: 'repair', id: tgt.id }); break;
      case 'reclaim':
        for (const u of us) if (u.def.bp && !u.def.factory) {
          if (c.f && this.features.has(c.id)) give(u, { t: 'reclaim', id: c.id, f: 1 }); else if (!c.f && live && tgt !== u && tgt.id !== p.com && tgt.owner === pi) give(u, { t: 'reclaim', id: tgt.id });
        } break;
      case 'revive': if (revivable(this.features.get(c.id))) for (const u of us) if (u.def.revive) give(u, { t: 'revive', id: c.id, f: 1 }); break;
      case 'load': { // riders onto the transport clicked, the unit clicked into a selected transport, or everyone selected together
        const own = live && tgt.owner === pi, cs = own && tgt.def.carry ? [tgt] : us.filter(u => u.def.carry), rs = own && !tgt.def.carry ? [tgt] : us.filter(u => slots(u.def) && u.prog >= 1);
        for (const u of cs) { if (!q && !(own && tgt.def.carry)) this.clearOrders(u); else if (own && tgt.def.carry && u.orders.some(o => o.t !== 'load')) this.clearOrders(u); }
        const room = new Map(cs.map(u => [u, this.room(u) - u.orders.reduce((s, o) => { const t = o.t === 'load' && this.byId.get(o.id); return s + (t ? slots(t.def) : 0); }, 0)]));
        for (const r of rs) {
          const n = slots(r.def); if (!n || r.prog < 1 || cs.some(u => u.orders.some(o => o.t === 'load' && o.id === r.id))) continue; let best = null, bd = 1e9;
          for (const u of cs) { const d = dist(u.x, u.z, r.x, r.z); if (u.prog >= 1 && room.get(u) >= n && d < bd) { bd = d; best = u; } }
          if (best) { room.set(best, room.get(best) - n); best.orders.push({ t: 'load', id: r.id }); this.clearOrders(r); }
        } break;
      }
      case 'unload': if (hasPos) for (const u of us) if (u.def.carry) give(u, { t: 'unload', x, z }); break;
      case 'areclaim': { // reclaim everything in a circle
        if (!hasPos || !num(c.r)) return; const r = clamp(c.r, 1, 30), fs = [];
        for (const f of this.features.values()) if (dist(f.x, f.z, x, z) <= r) fs.push(f);
        for (const u of us) if (u.def.bp && !u.def.factory) {
          const l = fs.slice().sort((a, b) => dist(a.x, a.z, u.x, u.z) - dist(b.x, b.z, u.x, u.z) || a.id - b.id).slice(0, 40);
          l.forEach((f, i) => { if (!q && !i) this.clearOrders(u); if (u.orders.length < 200) u.orders.push({ t: 'reclaim', id: f.id, f: 1 }); });
        } break;
      }
      case 'capture': if (live && tgt.team !== p.team && this.vis(p.team, tgt)) for (const u of us) if (u.def.capture) give(u, { t: 'capture', id: tgt.id }); break;
      case 'build': {
        const def = typeof c.d === 'string' && Object.hasOwn(DEFS, c.d) ? DEFS[c.d] : null; if (!def || !def.building || !hasPos) return;
        const [sx, sz] = this.snap(def, x, z); if (!this.canPlace(def, sx, sz, p.i)) return;
        const f = this.openFace(def, sx, sz, num(c.f) ? clamp(Math.floor(c.f), 0, 3) : 0); if (f < 0) return;
        for (const u of us) if (u.def.builds && u.def.builds.includes(def.id) && !u.def.factory) give(u, { t: 'build', d: def.id, x: sx, z: sz, f });
        break;
      }
      case 'queue': { // factory production, n may be negative
        const n = num(c.n) ? clamp(Math.floor(c.n), -50, 50) : 1;
        for (const u of us) if (u.def.factory && u.def.builds.includes(c.d)) {
          const Q = u.queue;
          if (n > 0) { const l = Q[Q.length - 1]; if (l && l.d === c.d) l.n = Math.min(99, l.n + n); else if (Q.length < 40) Q.push({ d: c.d, n }); }
          else {
            let k = -n; for (let i = Q.length - 1; i >= 0 && k > 0; i--) if (Q[i].d === c.d) { const r = Math.min(k, Q[i].n); Q[i].n -= r; k -= r; if (!Q[i].n) Q.splice(i, 1); }
            const cur = this.byId.get(u.cur); if (k > 0 && cur && cur.def.id === c.d && cur.prog < 1) { this.refund(cur); this.kill(cur, null, 'cancel'); u.cur = 0; }
          }
        } break;
      }
      case 'stop': for (const u of us) { this.clearOrders(u); if (u.def.factory) { u.queue = []; } } break;
      case 'fire': for (const u of us) u.fire = clamp(Math.floor(num(c.v) ? c.v : 2), 0, 2); break;
      case 'mstate': for (const u of us) if (u.def.mobile) u.move = clamp(Math.floor(num(c.v) ? c.v : 1), 0, 2); break;
      case 'onoff': for (const u of us) if (u.def.onoff) u.on = !!c.v; break;
      case 'repeat': for (const u of us) if (u.def.factory) u.repeat = !!c.v; break;
      case 'cloak': for (const u of us) if (u.def.cloak) u.cloaked = !!c.v; break;
      case 'selfd': { const any = us.some(u => !u.sd); for (const u of us) u.sd = any ? 5 * TPS : 0; break; }
    }
  }
  // ---- transports --------------------------------------------------------
  room(u) { let n = u.def.carry; for (const id of u.cargo) n -= slots(this.byId.get(id).def); return n; }
  board(u, t) { this.clearOrders(t); t.in = u.id; t.sp = 0; t.tgt = 0; t.cloaked = false; u.cargo.push(t.id); }
  // Standing room for a passenger near (x,z), on the same level if there is any.
  berth(t, x, z) {
    const cls = foot(t.def.cls), P = this.path, W = this.W, buf = this._ub || (this._ub = []), y = this.ground(x, z);
    for (const any of [false, true]) for (let r = 0; r < 8; r += 1.1) for (let i = 0, n = Math.max(1, Math.ceil(r * 4)); i < n; i++) {
      const a = i / n * TAU, X = x + dsin(a) * r, Z = z + dcos(a) * r; if (X < 2 || Z < 2 || X > W - 2 || Z > W - 2 || !P.free(cls, Math.floor(X), Math.floor(Z)) || !any && Math.abs(this.ground(X, Z) - y) > 1.5) continue;
      if (!this.near(X, Z, t.def.r * 0.9, buf).some(o => o !== t && o.def.mobile && !o.def.air)) return [X, Z];
    }
    return null;
  }
  alight(u, t, x, z) { u.cargo = u.cargo.filter(id => id !== t.id); t.in = 0; t.x = t.px = t.hx = x; t.z = t.pz = t.hz = z; t.y = t.py = this.baseY(t.def, x, z); t.h = t.ph = u.h; t.sp = 0; this.halt(t); }
  // Everyone off at once, wherever there is room.
  dump(u) { for (const id of [...u.cargo]) { const t = this.byId.get(id), q = this.berth(t, u.x, u.z) || [u.x, u.z]; this.alight(u, t, q[0], q[1]); } }

  clearOrders(u) { u.orders = []; u.atk = null; u.nano = null; this.halt(u); u.hx = u.x; u.hz = u.z; u.roam = false; }
  formation(us, x, z) {
    if (us.length <= 1) return us.map(() => [x, z]);
    let cx = 0, cz = 0, r = 0; for (const u of us) { cx += u.x; cz += u.z; r = Math.max(r, u.def.r); } cx /= us.length; cz /= us.length;
    let dx = x - cx, dz = z - cz; const L = Math.sqrt(dx * dx + dz * dz) || 1; dx /= L; dz /= L;
    const cols = Math.ceil(Math.sqrt(us.length * 1.6)), gap = r * 2 + 0.7, rows = Math.ceil(us.length / cols);
    // Shorter-ranged units take the front ranks; within a rank, keep left-right order.
    const ord = us.map((u, i) => ({ i, f: u.def.armed ? u.def.weapons[0].range : 99, s: (u.x - cx) * dz - (u.z - cz) * dx })).sort((a, b) => a.f - b.f || a.i - b.i);
    const out = [];
    for (let row = 0; row < rows; row++) {
      const line = ord.slice(row * cols, row * cols + cols).sort((a, b) => a.s - b.s || a.i - b.i);
      line.forEach((o, k) => { const s = (k - (line.length - 1) / 2) * gap, f = ((rows - 1) / 2 - row) * gap; out[o.i] = [clamp(x + dz * s + dx * f, 1, this.W - 1), clamp(z - dx * s + dz * f, 1, this.W - 1)]; });
    }
    return out;
  }

  // ---- movement ----------------------------------------------------------
  halt(u) { u.want = false; u.hasGoal = false; u.path = null; u.waitPath = false; u.gaveUp = false; u.stuck = 0; u.repath = 0; }
  go(u, x, z, tol = 0.7) {
    const d = dist(u.x, u.z, x, z);
    if (d <= tol) { if (u.hasGoal) this.halt(u); return true; }
    if (u.def.building) return false;
    if (!u.hasGoal || Math.abs(u.gx - x) + Math.abs(u.gz - z) > Math.max(1, d * 0.08)) {
      u.hasGoal = true; u.gx = x; u.gz = z; u.gaveUp = false; u.stuck = 0; u.repath = 0;
      if (!u.def.air) this.plan(u);
    }
    if (u.gaveUp) { this.halt(u); return true; }
    u.want = true; return false;
  }
  plan(u) {
    if (dist(u.x, u.z, u.gx, u.gz) < 40 && this.path.line(u.def.cls, u.x, u.z, u.gx, u.gz)) { u.path = [u.gx, u.gz]; u.pi = 0; u.waitPath = false; return; }
    if (!u.waitPath) { u.waitPath = true; this.pathQ.push(u); }
  }
  runPaths() {
    this.path.expanded = 0;
    while (this.pathQ.length && this.path.expanded < 22000) {
      const u = this.pathQ.shift(); if (u.dead || !u.waitPath) continue; u.waitPath = false;
      u.path = this.path.find(u.def.cls, u.x, u.z, u.gx, u.gz); u.pi = 0;
      if (!u.path || !u.path.length) { u.path = null; u.gaveUp = true; }
    }
  }
  canStand(u, x, z) {
    const cx = Math.floor(x), cz = Math.floor(z), P = this.path;
    if (cx < 1 || cz < 1 || cx >= this.W - 1 || cz >= this.W - 1) return false;
    const k = cz * this.W + cx; if (!(P.pass[k] & foot(u.def.cls))) return false;
    if (!P.block[k]) return true;
    return P.block[Math.floor(u.z) * this.W + Math.floor(u.x)] !== 0; // already inside something: let it walk out
  }
  // Jump jets: leap along the current leg of the path to the first place to stand beyond the cliff.
  hop(u) {
    const P = this.path, W = this.W, tx = u.path[u.pi] - u.x, tz = u.path[u.pi + 1] - u.z, L = Math.sqrt(tx * tx + tz * tz); if (L < 0.1) return false; const dx = tx / L, dz = tz / L;
    const cell = s => { const x = Math.floor(u.x + dx * s), z = Math.floor(u.z + dz * s); return x < 1 || z < 1 || x >= W - 1 || z >= W - 1 ? -1 : z * W + x; };
    for (let s = 1; s < 18; s += 0.5) {
      const k = cell(s), q = cell(s + 0.6); if (k < 0 || !(P.pass[k] & HOP)) return false; if (!(P.pass[k] & WALK) || P.block[k] || q < 0 || !(P.pass[q] & WALK)) continue;
      const x = u.x + dx * s, z = u.z + dz * s, y = this.ground(x, z); u.h = datan2(dx, dz); u.jmp = { x: u.x, z: u.z, y: u.y, tx: x, tz: z, ty: y, t: 0, T: 0.7 + s * 0.09, up: 1.6 + Math.abs(y - u.y) * 0.8 };
      this.ev.push({ t: 'jump', id: u.id, x: u.x, y: u.y, z: u.z }); return true;
    }
    return false;
  }
  stepJump(u) {
    const j = u.jmp; j.t = Math.min(1, j.t + DT / j.T); u.x = j.x + (j.tx - j.x) * j.t; u.z = j.z + (j.tz - j.z) * j.t; u.y = j.y + (j.ty - j.y) * j.t + 4 * j.up * j.t * (1 - j.t); if (j.t < 1) return;
    u.jmp = null; u.sp = u.def.speed * 0.5; u.stuck = 0; if (!u.path) return;
    // A corner or goal on the cliff itself is behind us now.
    const X = u.path[u.pi], Z = u.path[u.pi + 1], last = u.pi >= u.path.length - 2;
    if ((X - u.x) * (j.tx - j.x) + (Z - u.z) * (j.tz - j.z) <= 0 || !(this.path.pass[Math.floor(Z) * this.W + Math.floor(X)] & WALK) && dist(u.x, u.z, X, Z) < 5) { if (last) { u.gaveUp = true; u.want = false; } else u.pi += 2; }
  }
  stepGround(u) {
    if (u.jmp) return this.stepJump(u);
    const d = u.def; let goal = 0;
    if (u.want && u.path) {
      let tx = u.path[u.pi], tz = u.path[u.pi + 1], dd = dist(u.x, u.z, tx, tz); const last = u.pi >= u.path.length - 2;
      if (!last && dd < 1.1) { u.pi += 2; tx = u.path[u.pi]; tz = u.path[u.pi + 1]; dd = dist(u.x, u.z, tx, tz); }
      if (last && dd < 0.35) { u.gaveUp = true; u.want = false; } else {
        const diff = wrap(this.steer(u, datan2(tx - u.x, tz - u.z), dd, last) - u.h), mt = d.turn * DT;
        u.h = wrap(u.h + clamp(diff, -mt, mt));
        const a = Math.abs(diff); goal = a > 1.4 ? 0 : d.speed * (1 - a * 0.55);
        if (last && !u.orders[1]) goal = Math.min(goal, Math.sqrt(2 * d.accel * dd) + 0.4);
        if (dd < 1.5 && a > 0.8) goal = Math.min(goal, d.speed * 0.25);
      }
    }
    const ac = d.accel * DT; u.sp += clamp(goal - u.sp, -ac * 2, ac);
    if (u.sp > 0.01) {
      const dx = dsin(u.h) * u.sp * DT, dz = dcos(u.h) * u.sp * DT;
      if (this.canStand(u, u.x + dx, u.z + dz)) { u.x += dx; u.z += dz; }
      else if (d.cls === HOP && u.want && u.path && !(this.path.pass[Math.floor(u.z + dz) * this.W + Math.floor(u.x + dx)] & WALK) && this.hop(u)) return;
      else if (this.canStand(u, u.x + dx, u.z)) { u.x += dx; u.sp *= 0.8; } else if (this.canStand(u, u.x, u.z + dz)) { u.z += dz; u.sp *= 0.8; } else u.sp = 0;
    }
    if (u.want && !u.waitPath) {
      if (this.tick % 10 === u.id % 10) {
        const mv = dist(u.x, u.z, u.lx ?? -9, u.lz ?? -9); u.lx = u.x; u.lz = u.z;
        if (mv < d.speed * 0.5 * 0.18) {
          u.stuck++; const left = dist(u.x, u.z, u.gx, u.gz);
          if (left < 3.5 && u.stuck > 1) u.gaveUp = true; // crowded destination: close enough
          else if (u.stuck > 2) { u.stuck = 0; if (++u.repath > 5) u.gaveUp = true; else { u.waitPath = true; this.pathQ.push(u); } }
        } else if (u.stuck) u.stuck--;
      }
    }
  }
  // Heading that gets round parked and slower vehicles between here and the next waypoint.
  // Tries the straight line first, then ever wider turns, sticking to the side already chosen.
  steer(u, yaw, dd, last) {
    if (u.stuck > 1) return yaw; // boxed in: go straight and nudge through
    const d = u.def, look = Math.min(dd, 3.5 + d.r * 2 + u.sp * 0.5), buf = this._vb || (this._vb = []), obs = [];
    for (const o of this.near(u.x, u.z, look + d.r, buf)) {
      if (o === u || !o.def.mobile || o.prog < 1 || o.flying) continue; const dx = o.x - u.x, dz = o.z - u.z, need = d.r + o.def.r + 0.12;
      if (o.want && o.sp > 0.5 * d.speed && dcos(o.h - yaw) > -0.3) continue; // moving along with us
      if (o.want && dcos(o.h - yaw) <= -0.3 && o.sp > 0.3) continue; // oncoming: both keep right in separate()
      if (last && dist(o.x, o.z, u.path[u.pi], u.path[u.pi + 1]) < need * 0.8 && dd < need + 0.8) { u.gaveUp = true; return yaw; } // somebody is parked on our spot
      if (dx * dx + dz * dz < need * need * 0.7) continue; // already touching: just drive off
      obs.push(dx, dz, need);
    }
    if (!obs.length) { u.side = 0; return yaw; }
    const clear = a => {
      const sx = dsin(a), cz = dcos(a);
      for (let i = 0; i < obs.length; i += 3) { const s = obs[i] * sx + obs[i + 1] * cz; if (s > 0 && s < look + obs[i + 2] && Math.abs(obs[i] * cz - obs[i + 1] * sx) < obs[i + 2] && s - obs[i + 2] < look) return false; }
      return true;
    };
    if (clear(yaw)) { return yaw; }
    const first = u.side || 1, L = Math.min(look, 3 + d.r);
    for (const k of [0.3, 0.6, 0.9, 1.2, 1.5]) for (const s of [first, -first]) { const a = yaw + k * s; if (clear(a) && this.path.line(d.cls, u.x, u.z, u.x + dsin(a) * L, u.z + dcos(a) * L)) { u.side = s; return a; } }
    return yaw;
  }
  // Open ground for a plane to set down on, near where it is.
  pad(u) {
    const r = u.def.r + 0.3, taken = []; for (const o of this.units) if (o !== u && !o.dead && o.def.mobile) { if (o.def.air) { if (!o.want) taken.push(o.pad ? o.pad[0] : o.x, o.pad ? o.pad[1] : o.z, r + o.def.r); } else if (Math.abs(o.x - u.x) < 40 && Math.abs(o.z - u.z) < 40) taken.push(o.x, o.z, r + o.def.r); }
    const ok = (x, z) => {
      if (x < 3 || z < 3 || x > this.W - 3 || z > this.W - 3) return false; const R = Math.ceil(r), cx = Math.floor(x), cz = Math.floor(z);
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const k = clamp(cz + j, 0, this.W - 1) * this.W + clamp(cx + i, 0, this.W - 1); if (this.occ[k] || this.fgrid[k]) return false; }
      if (!(this.path.pass[cz * this.W + cx] & (AMPH | SHIP))) return false;
      for (let i = 0; i < taken.length; i += 3) if (dist(x, z, taken[i], taken[i + 1]) < taken[i + 2]) return false; return true;
    };
    if (ok(u.x, u.z)) return [u.x, u.z];
    for (let q = 2; q < 40; q += 1.5) for (let i = 0, n = Math.ceil(q * 3); i < n; i++) { const a = i / n * TAU + u.id, x = u.x + dsin(a) * q, z = u.z + dcos(a) * q; if (ok(x, z)) return [x, z]; }
    return null;
  }
  // Is the ground under a plane's landing spot still free of buildings and vehicles?
  padFree(u) {
    const [x, z] = u.pad, R = Math.ceil(u.def.r * 0.8), cx = Math.floor(x), cz = Math.floor(z);
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) if (this.occ[clamp(cz + j, 0, this.W - 1) * this.W + clamp(cx + i, 0, this.W - 1)]) return false;
    if (u.flying) for (const o of this.near(x, z, u.def.r, this._gb || (this._gb = []))) if (o !== u && o.def.mobile && !o.flying) return false;
    return true;
  }
  stepAir(u) {
    const d = u.def, m = this.map; let tx = u.gx, tz = u.gz, sp = 0, land = !u.want && !u.low && !(d.bp && u.orders.length); // builders hover while they have work
    if (u.want || !land) u.pad = null;
    else if (!(u.aloft > 0)) {
      if ((!u.pad || (this.tick + u.id) % 10 === 0 && !this.padFree(u)) && (!u.padT || this.tick >= u.padT)) { u.pad = this.pad(u); if (!u.pad) u.padT = this.tick + 40; }
      if (!u.pad) land = false; else if (dist(u.x, u.z, u.pad[0], u.pad[1]) > 0.5) { land = false; tx = u.pad[0]; tz = u.pad[1]; }
    }
    if (u.want || u.pad && !land) {
      const dd = dist(u.x, u.z, tx, tz);
      sp = d.speed; if (d.hover || !u.pass || u.pad) sp = Math.min(sp, Math.max(1.2, dd * Math.min(1.6, d.turn * 0.55))); // slow enough to turn in, not circle
      if (u.breakT > 0) { u.breakT--; sp = d.speed; } else {
        const diff = wrap(datan2(tx - u.x, tz - u.z) - u.h), mt = d.turn * DT; u.h = wrap(u.h + clamp(diff, -mt, mt)); u.bankT = clamp(-diff, -0.7, 0.7);
        if (d.hover && Math.abs(diff) > 1.2) sp *= 0.25;
      }
    } else { u.bankT = 0; if (u.face !== undefined && d.hover) { const diff = wrap(u.face - u.h), mt = d.turn * DT; u.h = wrap(u.h + clamp(diff, -mt, mt)); } }
    if (u.aloft > 0) { u.aloft--; land = false; }
    u.sp += clamp(sp - u.sp, -d.speed * 1.2 * DT, d.speed * 1.0 * DT);
    u.x = clamp(u.x + dsin(u.h) * u.sp * DT, 1, this.W - 1); u.z = clamp(u.z + dcos(u.h) * u.sp * DT, 1, this.W - 1);
    const g = Math.max(heightAt(m, u.x, u.z), m.water), ty = land && u.sp < 1.5 ? g : Math.max(g, heightAt(m, clamp(u.x + dsin(u.h) * 5, 0, this.W), clamp(u.z + dcos(u.h) * 5, 0, this.W))) + d.alt, lw = u.low ? g + (this.occ[Math.floor(u.z) * this.W + Math.floor(u.x)] ? 4 : 0.3) : ty;
    u.y += clamp(lw - u.y, -4 * DT, 6 * DT);
    u.flying = u.y > g + 0.8;
  }
  separate() {
    const buf = this._sb || (this._sb = []);
    for (const u of this.units) {
      if (u.dead || u.in || u.jmp || !u.def.mobile || u.prog < 1) continue;
      const air = !!u.def.air; let px = 0, pz = 0;
      if (air && !u.def.hover && u.want) continue;
      for (const o of this.near(u.x, u.z, u.def.r, buf)) {
        if (o === u || o.jmp || !o.def.mobile || !!o.def.air !== air || o.prog < 1 || air && u.flying !== o.flying) continue;
        let dx = u.x - o.x, dz = u.z - o.z; let d = Math.sqrt(dx * dx + dz * dz); const min = (u.def.r + o.def.r) * 0.92;
        if (d >= min) continue;
        if (d < 0.01) { dx = u.id < o.id ? 0.7 : -0.7; dz = (u.id % 3) - 1; d = 1; }
        let share = 0.5; if (o.want !== u.want) { const p = u.want ? o : u, q = u.want ? u : o, shove = p.team === q.team && (q.stuck > 0 || this.occ[Math.floor(p.z) * this.W + Math.floor(p.x)]) ? 0.75 : 0.06; share = u.want ? 1 - shove : shove; } // parked units hold their ground unless a friend is boxed in
        const w = Math.min(1, share * 2 * o.def.r / u.def.r), f = (min - d) * w * 0.45 / d;
        px += dx * f; pz += dz * f;
        if (u.want && o.want) { px += dz / d * 0.012; pz -= dx / d * 0.012; } // both keep right, so head-on columns slide past
      }
      if (px || pz) {
        const L = Math.sqrt(px * px + pz * pz), k = L > 0.22 ? 0.22 / L : 1; px *= k; pz *= k;
        if (air) { u.x = clamp(u.x + px, 1, this.W - 1); u.z = clamp(u.z + pz, 1, this.W - 1); }
        else if (this.canStand(u, u.x + px, u.z + pz)) { u.x += px; u.z += pz; } else if (this.canStand(u, u.x + px, u.z)) u.x += px; else if (this.canStand(u, u.x, u.z + pz)) u.z += pz;
      }
    }
  }
  // Anyone standing where a wall just went up shuffles to open ground.
  eject(u) {
    const k = Math.floor(u.z) * this.W + Math.floor(u.x); if (!this.path.block[k]) return;
    const q = this.path.nearest(foot(u.def.cls), 0, Math.floor(u.x), Math.floor(u.z), 14); if (q < 0) return;
    const tx = q % this.W + 0.5, tz = Math.floor(q / this.W) + 0.5, d = dist(u.x, u.z, tx, tz) || 1, s = Math.min(d, 2.5 * DT);
    u.x += (tx - u.x) / d * s; u.z += (tz - u.z) / d * s;
  }

  // ---- orders ------------------------------------------------------------
  done(u) { u.orders.shift(); u.atk = null; u.roam = false; this.halt(u); if (!u.orders.length) { u.hx = u.x; u.hz = u.z; } }
  think(u) {
    const d = u.def, low = u.low; u.nano = null; u.want = false; u.pass = false; if (d.carry) u.low = false;
    if (d.factory) return this.thinkFactory(u);
    const o = u.orders[0];
    if (!o) return this.idle(u);
    switch (o.t) {
      case 'move': u.roam = false; if (this.go(u, o.x, o.z, d.air ? 1.2 : 0.7)) this.done(u); break;
      case 'fight': if (d.bp && this.autoWork(u, 10)) break; if (this.engage(u)) break; if (this.go(u, o.x, o.z, d.air ? 2 : 1.5)) this.done(u); break;
      case 'patrol':
        if (d.bp && this.autoWork(u, 14)) break; if (this.engage(u)) break;
        u.pass = true; if (this.go(u, o.x, o.z, d.air ? 3 : 1.5)) { u.orders.push(u.orders.shift()); this.halt(u); } break;
      case 'attack': {
        let t = null;
        if (o.id) { t = this.byId.get(o.id); if (!t || t.dead || t.team === u.team && t.owner !== u.owner || !this.vis(u.team, t)) { this.done(u); break; } }
        const x = t ? t.x : o.x, z = t ? t.z : o.z; u.atk = { id: t ? t.id : 0, x, z };
        if (d.stock) { if (u.w[0].fired) { u.w[0].fired = 0; this.done(u); } break; }
        this.attackMove(u, x, z, t); break;
      }
      case 'disrupt': {
        const t = o.id ? this.byId.get(o.id) : null; if (o.id && (!t || t.dead || !this.vis(u.team, t))) { this.done(u); break; }
        const x = t ? t.x : o.x, z = t ? t.z : o.z, wi = d.weapons.findIndex(w => w.k === 'disrupt'), wd = d.weapons[wi], w = u.w[wi];
        if (dist(u.x, u.z, x, z) > wd.range - 1) { this.go(u, x, z, wd.range - 1.5); break; }
        const yaw = datan2(x - u.x, z - u.z), diff = wrap(yaw - u.h); u.h = wrap(u.h + clamp(diff, -0.35, 0.35));
        const p = this.players[u.owner];
        if (Math.abs(diff) < 0.1 && w.cd <= 0) { if (p.energy >= wd.eCost) { p.energy -= wd.eCost; w.cd = wd.reload; u.cloaked = false; this.fire(u, 0, wd, x, 0, z, null, yaw); this.done(u); } else if (p.human) this.done(u); }
        break;
      }
      case 'guard': {
        const t = this.byId.get(o.id); if (!t || t.dead) { this.done(u); break; }
        if (d.bp) {
          if (t.nano && t.nano.k !== 'c') { // help with whatever they are doing
            const n = t.nano, g = n.f ? this.features.get(n.id) : this.byId.get(n.id);
            if (g && g !== u) { if (this.go(u, g.x, g.z, d.reach + (g.def ? g.def.r : 0))) u.nano = { ...n }; break; }
          }
          if (t.hp < t.def.hp || t.prog < 1) { if (this.go(u, t.x, t.z, d.reach + t.def.r)) u.nano = { k: t.prog < 1 ? 'b' : 'r', id: t.id }; break; }
        }
        if (d.armed && this.tick - t.hit < 60) { const a = this.byId.get(t.hitBy); if (a && !a.dead && this.vis(u.team, a)) u.tgt = a.id; }
        if (d.armed && this.engage(u, t)) break;
        this.go(u, t.x, t.z, t.def.r + d.r + 2.5); break;
      }
      case 'build': this.doBuild(u, o); break;
      case 'repair': {
        const t = this.byId.get(o.id); if (!t || t.dead || (t.prog >= 1 && t.hp >= t.def.hp)) { this.done(u); break; }
        if (this.go(u, t.x, t.z, d.reach + t.def.r)) u.nano = { k: t.prog < 1 ? 'b' : 'r', id: t.id }; break;
      }
      case 'reclaim': {
        const t = o.f ? this.features.get(o.id) : this.byId.get(o.id); if (!t || t.dead) { this.done(u); break; }
        if (this.go(u, t.x, t.z, d.reach + (t.def ? t.def.r : 0))) {
          if (dist(u.x, u.z, t.x, t.z) > d.reach + 4) { this.done(u); break; } // path ended short: unreachable
          u.nano = { k: 'x', id: o.id, f: o.f };
        } break;
      }
      case 'revive': {
        const f = this.features.get(o.id); if (!revivable(f)) { this.done(u); break; }
        if (this.go(u, f.x, f.z, d.reach)) { if (dist(u.x, u.z, f.x, f.z) > d.reach + 4) { this.done(u); break; } u.nano = { k: 'v', id: o.id, f: 1 }; } break;
      }
      case 'load': {
        const t = this.byId.get(o.id); if (!t || t.dead || t.in || t.owner !== u.owner || this.room(u) < slots(t.def)) { this.done(u); break; }
        const q = dist(u.x, u.z, t.x, t.z); if (q < 8 && t.orders.length) this.clearOrders(t); // wait there
        if (!(low && q < 1.6) && !this.go(u, t.x, t.z, 0.8)) break;
        u.low = true; if (!t.jmp && u.y - this.ground(u.x, u.z) < 1) { this.board(u, t); this.done(u); } break;
      }
      case 'unload': {
        if (!u.cargo.length) { this.done(u); break; } if (!(low && dist(u.x, u.z, o.x, o.z) < 2.5) && !this.go(u, o.x, o.z, 1)) break;
        u.low = true; const k = Math.floor(u.z) * this.W + Math.floor(u.x); if (u.y - Math.max(this.map.water, this.ground(u.x, u.z)) > (this.occ[k] ? 4.6 : 1) || (this.tick + u.id) % 6) break;
        const t = this.byId.get(u.cargo[u.cargo.length - 1]), s = this.berth(t, u.x, u.z); if (!s) { this.ev.push({ t: 'noroom', owner: u.owner }); this.done(u); break; }
        this.alight(u, t, s[0], s[1]); break;
      }
      case 'capture': {
        const t = this.byId.get(o.id); if (!t || t.dead || t.team === u.team || !this.vis(u.team, t)) { this.done(u); break; }
        if (this.go(u, t.x, t.z, d.reach + t.def.r)) u.nano = { k: 'c', id: t.id }; break;
      }
      default: this.done(u);
    }
  }
  idle(u) {
    const d = u.def;
    if (d.armed && d.mobile && u.fire > 0) { if (this.engage(u)) return; if (u.roam && this.go(u, u.hx, u.hz, 2)) u.roam = false; }
  }
  bestRange(u, t) { let r = 0; for (const w of u.def.weapons) if (t && t.def.sub ? w.deep : !w.manual && !w.onlyAir && !w.onlySub) r = Math.max(r, w.range); return r || (u.def.weapons[0] ? u.def.weapons[0].range : 0); }
  // Move into firing position. Used by explicit attacks and by engage().
  attackMove(u, x, z, t) {
    const d = u.def, dd = dist(u.x, u.z, x, z), tr = t ? t.def.r : 0;
    if (d.building || u.move === 0 && !u.orders.length) return;
    if (d.air && !d.hover) { // strafing run: overfly, extend, come round again
      u.pass = true; u.aloft = 40; const bomb = d.weapons[0].k === 'bomb';
      if (!(u.breakT > 0)) { if (dd < (bomb ? 1.8 : 6)) u.breakT = bomb ? 34 : 24; }
      this.go(u, x, z, -1); return;
    }
    if (d.air) u.aloft = 40;
    const R = this.bestRange(u, t) * (1 + (t && t.flying ? 0 : HIGH * this.above(u, t ? t.y : this.ground(x, z)))) * (d.air ? 0.8 : 0.93) + tr, w = u.w[0], mn = d.weapons[0].minRange || 0;
    if (dd > R || (w && w.blind > 2 && dd > 4)) { this.go(u, x, z, w && w.blind > 2 ? 3 : R - 0.5); return; }
    if (dd < mn && dd > 0.1) { this.go(u, clamp(u.x + (u.x - x) / dd * mn, 2, this.W - 2), clamp(u.z + (u.z - z) / dd * mn, 2, this.W - 2), 1); return; }
    this.halt(u); if (d.air) u.face = datan2(x - u.x, z - u.z);
    else if (d.weapons[0].fixed || d.cls !== SHIP && !d.turretless && dd > 1 && d.cat === 'walker') { const diff = wrap(datan2(x - u.x, z - u.z) - u.h); if (Math.abs(diff) > 0.9) u.h = wrap(u.h + clamp(diff, -d.turn * DT, d.turn * DT)); }
  }
  engage(u, lead) {
    const d = u.def; if (!d.armed || u.fire === 0 || u.move === 0) return false;
    let t = this.byId.get(u.tgt);
    const leash = u.move === 2 ? 90 : 14 + this.bestRange(u);
    const deep = d.weapons.find(w => w.deep), bad = !t || t.dead || t.team === u.team || !this.vis(u.team, t) || !this.canHit(t.def.sub && deep || d.weapons[0], t);
    if (bad || (this.tick + u.id) % 12 === 0) {
      if (bad) t = null;
      if ((this.tick + u.id) % 6 === 0) { t = this.findTarget(u, d.weapons[0], Math.max(d.sight, this.bestRange(u)) + (d.air ? 6 : 0)) || deep && deep.onlySub && this.findTarget(u, deep, d.sonar); u.tgt = t ? t.id : 0; }
    }
    if (!t || u.fire === 1 && this.tick - u.hit > 100) return false;
    const [ax, az] = lead ? [lead.x, lead.z] : [u.hx, u.hz];
    if ((!u.orders.length || lead) && dist(t.x, t.z, ax, az) > leash) { u.tgt = 0; return false; }
    if (!u.orders.length) u.roam = true;
    this.attackMove(u, t.x, t.z, t); return true;
  }
  canHit(w, t) {
    if (w.manual) return false; const fly = !!(t.def.air && t.flying);
    if (t.def.sub || w.onlySub) return !!w.deep && !!t.def.sub; if (w.k === 'torp') return !fly && (t.def.cls === SHIP || !!t.def.water);
    if (fly) return !!w.air; return !w.onlyAir && !(t.def.cls === AMPH && this.map.water - t.y > 3 && w.k === 'beam');
  }
  // With `now`, only what the weapon could hit from where it stands.
  findTarget(u, w, range, now) {
    const buf = this._tb || (this._tb = []); let best = null, bs = 1e9;
    for (const t of this.near(u.x, u.z, range, buf)) {
      if (t.team === u.team || t.def.inert || !this.canHit(w, t)) continue; const v = this.vis(u.team, t); if (!v || w.needLock && !this.lock(u.team, t)) continue;
      const d = dist(u.x, u.z, t.x, t.z); if (w.minRange && d < w.minRange) continue;
      let s = d; if (!t.def.armed) s += 10; if (t.prog < 1) s += 6; if (w.air === 2 && t.flying) s -= 40; if (t.id === u.hitBy) s -= 3; if (v === 1) s += 4;
      if (w.eCost > 60 && t.def.hp < 400) s += 8;
      if (s < bs && (!now || d <= this.reach(u, w, t.y, t.flying) + t.def.r && (t.flying || this.clear(u, w, t.x, t.y + t.def.h * 0.5, t.z)))) { bs = s; best = t; }
    }
    return best;
  }
  autoWork(u, r) { // patrolling builders mend, finish and salvage
    let t = u.job ? (u.job.f ? this.features.get(u.job.id) : this.byId.get(u.job.id)) : null;
    if (t && (t.dead || (!u.job.f && t.prog >= 1 && t.hp >= t.def.hp))) t = null;
    if (!t) {
      u.job = null; if ((this.tick + u.id) % 10) return false;
      let bd = 1e9; if (u.def.revive) for (const f of this.features.values()) if (revivable(f)) { const d = dist(u.x, u.z, f.x, f.z); if (d < r && d < bd) { bd = d; u.job = { id: f.id, f: 1, v: 1 }; t = f; } }
      if (t) return true; const buf = this._wb || (this._wb = []);
      for (const o of this.near(u.x, u.z, r, buf)) if (o !== u && o.team === u.team && (o.prog < 1 || o.hp < o.def.hp)) { const f = this.units.find(q => q.cur === o.id); if (f) continue; const d = dist(u.x, u.z, o.x, o.z); if (d < bd) { bd = d; u.job = { id: o.id }; t = o; } }
      if (!t) { const W = this.W, cx = Math.floor(u.x), cz = Math.floor(u.z); for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const x = cx + i, z = cz + j; if (x < 0 || z < 0 || x >= W || z >= W) continue; const id = this.fgrid[z * W + x]; if (!id) continue; const f = this.features.get(id); if (f.m <= 0) continue; const d = i * i + j * j; if (d < bd) { bd = d; u.job = { id, f: 1 }; t = f; } } }
      if (!t) return false;
    }
    if (this.go(u, t.x, t.z, u.def.reach + (t.def ? t.def.r : 0))) {
      if (dist(u.x, u.z, t.x, t.z) > u.def.reach + 5) { u.job = null; return false; }
      u.nano = u.job.f ? { k: u.job.v ? 'v' : 'x', id: t.id, f: 1 } : { k: t.prog < 1 ? 'b' : 'r', id: t.id };
    }
    return true;
  }
  doBuild(u, o) {
    const def = DEFS[o.d], d = u.def;
    if (o.id) {
      const t = this.byId.get(o.id); if (!t || t.dead || t.prog >= 1) { this.done(u); return; }
      if (this.go(u, t.x, t.z, d.reach + def.r)) u.nano = { k: 'b', id: t.id }; return;
    }
    if (!this.go(u, o.x, o.z, d.reach + def.r - 0.5)) return;
    if (dist(u.x, u.z, o.x, o.z) > d.reach + def.r + 3) { this.done(u); return; } // could not get there
    const k = this.occ[Math.floor(o.z) * this.W + Math.floor(o.x)], ex = k ? this.byId.get(k) : null;
    if (ex && ex.def === def && ex.team === u.team && ex.x === o.x && ex.z === o.z) { if (ex.prog >= 1) this.done(u); else o.id = ex.id; return; }
    const ok = this.canPlace(def, o.x, o.z, u.owner);
    if (!ok) { this.done(u); return; }
    if (def.factory) { const f = this.openFace(def, o.x, o.z, o.f); if (f < 0) { this.done(u); return; } o.f = f; }
    const [x0, z0] = this.cellsOf(def, o.x, o.z);
    if (ok === 2) for (let j = 0; j < def.fp; j++) for (let i = 0; i < def.fp; i++) { const f = this.fgrid[(z0 + j) * this.W + x0 + i]; if (f) { u.nano = { k: 'x', id: f, f: 1 }; return; } }
    // Ask loiterers to clear the site.
    const buf = this._bb || (this._bb = []); let busy = false;
    for (const t of this.near(o.x, o.z, def.r * 1.2, buf)) {
      if (def.trap || !t.def.mobile || (t.def.air && t !== u)) continue;
      if (Math.abs(t.x - o.x) > def.r + t.def.r * 0.6 || Math.abs(t.z - o.z) > def.r + t.def.r * 0.6) continue;
      busy = true;
      if (t.team === u.team && !t.want) {
        let dx = t.x - o.x, dz = t.z - o.z; const L = Math.sqrt(dx * dx + dz * dz); if (L < 0.1) { dx = 1; dz = 0; } else { dx /= L; dz /= L; }
        const s = def.r * 1.45 + t.def.r + 1, nx = clamp(o.x + dx * s, 2, this.W - 2), nz = clamp(o.z + dz * s, 2, this.W - 2);
        if (t === u) { this.go(u, nx, nz, 0.5); } else if (!t.orders.length) t.orders.push({ t: 'move', x: nx, z: nz });
      }
    }
    o.wait = (o.wait || 0) + 1;
    if (busy && o.wait < 160) return;
    if (def.key === 'deepmine' && ex && ex.def.key === 'mine' && ex.owner === u.owner) { this.refund(ex); this.kill(ex, null, 'cancel'); }
    const b = this.spawn(def, u.owner, o.x, o.z, o.f * PI / 2, false, o.f); o.id = b.id;
    u.nano = { k: 'b', id: b.id };
  }
  thinkFactory(u) {
    if (u.prog < 1) return;
    let c = this.byId.get(u.cur);
    if (u.cur && (!c || c.dead)) { u.cur = 0; c = null; }
    if (c && c.prog >= 1) { // roll out
      const [fx, fz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][u.facing], ex = u.x + fx * (u.def.r + 3), ez = u.z + fz * (u.def.r + 3);
      c.orders = [{ t: 'move', x: ex, z: ez }];
      if (u.rally.length) c.orders.push(...u.rally.map(r => ({ ...r })));
      else { const k = u.made = (u.made || 0) + 1, a = (k % 5 - 2) * 2.4, b = Math.floor(k / 5) % 4 * 2.4 + 5; c.orders.push({ t: 'move', x: clamp(ex + fz * a + fx * b, 2, this.W - 2), z: clamp(ez - fx * a + fz * b, 2, this.W - 2) }); }
      u.cur = 0; this.players[u.owner].stats.built++; this.ev.push({ t: 'built', id: c.id, owner: u.owner });
      if (c.def.air) c.aloft = 60; return;
    }
    if (!c && u.queue.length) {
      const buf = this._fb || (this._fb = []);
      for (const t of this.near(u.x, u.z, 1.4, buf)) if (t.def.mobile && !(t.def.air && t.y > u.y + 3)) { if (t.owner === u.owner && !t.orders.length) { const [fx, fz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][u.facing]; t.orders.push({ t: 'move', x: u.x + fx * (u.def.r + 5), z: u.z + fz * (u.def.r + 5) }); } return; }
      const q = u.queue[0], def = DEFS[q.d];
      c = this.spawn(def, u.owner, u.x, u.z, u.facing * PI / 2, false); if (def.air) c.y = u.y + 0.6; u.cur = c.id;
      if (--q.n <= 0) u.queue.shift();
      if (u.repeat) { const l = u.queue[u.queue.length - 1]; if (l && l.d === def.id) l.n++; else u.queue.push({ d: def.id, n: 1 }); }
    }
    if (c) u.nano = { k: 'b', id: c.id };
  }

  // ---- economy -----------------------------------------------------------
  // Everything streams. Total demand is weighed against stock + income and all
  // consumers slow down together when a resource runs dry.
  economy() {
    const P = this.players;
    for (const p of P) { p.dM = 0; p.dE = 0; p.dX = 0; p.iM = 0; p.iE = 0; p.sM = 0; p.sE = 0; }
    for (const u of this.units) {
      if (u.dead) continue; const d = u.def, p = P[u.owner];
      if (u.prog >= 1) {
        if (d.mStore) p.sM += d.mStore; if (d.eStore) p.sE += d.eStore;
        let e = d.eMake || 0; if (d.wind) e += this.wind; if (d.tidal) e += this.map.tidal;
        p.iE += e; if (d.mMake) p.iM += d.mMake;
        if (d.eUse && u.on) { if (d.extract) p.dX += d.eUse * DT; else p.dE += d.eUse * DT; } if (u.cloaked) p.dE += d.cloak * DT;
        if (d.stock && u.stock < d.stock.max) { p.dM += d.stock.m / d.stock.t * DT; p.dE += d.stock.e / d.stock.t * DT; }
      }
      const n = u.nano;
      if (n && u.prog >= 1) {
        if (n.k === 'b') { const t = this.byId.get(n.id); if (t && t.prog < 1) { const k = d.bp / t.def.bt * DT; p.dM += t.def.m * k; p.dE += t.def.e * k; } }
        else if (n.k === 'r') { const t = this.byId.get(n.id); if (t) p.dE += t.def.e * 0.25 * d.bp / t.def.bt * DT; } else if (n.k === 'v') { const f = this.features.get(n.id); if (f) { const t = DEFS[f.def]; p.dE += t.e * 0.5 * d.bp / t.bt * DT; } } else if (n.k === 'c') p.dE += 80 * DT;
      }
    }
    for (const p of P) {
      p.iM *= p.bonus; p.iE *= p.bonus;
      const have = p.energy + p.iE * DT; p.rX = p.dX > 0 ? Math.min(1, have / p.dX) : 1; // mines are powered first, so a shortage cannot choke off metal as well
      p.rE = p.dE > 0 ? Math.min(1, Math.max(0, have - p.dX) / p.dE) : 1;
      p.useM = 0; p.useE = 0;
    }
    for (const u of this.units) { // extraction depends on power
      if (u.dead || u.prog < 1 || !u.on) continue; const d = u.def, p = P[u.owner];
      if (d.extract) p.iM += u.ore * d.extract * p.rX * p.bonus; if (d.convert) p.iM += d.convert * p.rE * p.bonus;
    }
    for (const p of P) p.rM = p.dM > 0 ? Math.min(1, (p.metal + p.iM * DT) / p.dM) : 1;
    for (const u of this.units) {
      if (u.dead || u.prog < 1) continue; const d = u.def, p = P[u.owner], r = Math.min(p.rM, p.rE);
      if (d.eUse && u.on) p.useE += d.eUse * DT * (d.extract ? p.rX : p.rE); if (u.cloaked) { p.useE += d.cloak * DT * p.rE; if (p.rE < 0.5) u.cloaked = false; }
      if (d.stock && u.stock < d.stock.max) { const k = r / d.stock.t * DT; p.useM += d.stock.m * k; p.useE += d.stock.e * k; u.sp1 += k; if (u.sp1 >= 1) { u.sp1 = 0; u.stock++; this.ev.push({ t: 'stock', id: u.id, owner: u.owner }); } }
      if (d.regen && u.hp < d.hp) u.hp = Math.min(d.hp, u.hp + d.regen * DT);
      if (u.nano) this.applyNano(u, p, r);
    }
    for (const p of P) {
      p.mStore = Math.max(100, p.sM); p.eStore = Math.max(100, p.sE);
      p.metal = clamp(p.metal + p.iM * DT - p.useM, 0, p.mStore); p.energy = clamp(p.energy + p.iE * DT - p.useE, 0, p.eStore);
      p.stats.metal += p.iM * DT; p.stats.energy += p.iE * DT;
      p.mInc += (p.iM - p.mInc) * 0.1; p.eInc += (p.iE - p.eInc) * 0.1; p.mOut = (p.mOut || 0) * 0.9 + p.useM * TPS * 0.1; p.eOut = (p.eOut || 0) * 0.9 + p.useE * TPS * 0.1; // really spent, as opposed to wanted
      p.mUse += (p.dM * TPS - p.mUse) * 0.1; p.eUse += ((p.dE + p.dX) * TPS - p.eUse) * 0.1;
    }
  }
  applyNano(u, p, r) {
    const n = u.nano, d = u.def, t = n.f ? this.features.get(n.id) : this.byId.get(n.id); if (!t || t.dead) return;
    u.nanoOn = this.tick;
    if (n.k === 'b') {
      if (t.prog >= 1) return; const k = Math.min(1 - t.prog, d.bp / t.def.bt * DT * r);
      p.useM += t.def.m * k; p.useE += t.def.e * k; t.prog += k; t.hp = Math.min(t.def.hp, t.hp + t.def.hp * 0.95 * k);
      if (t.prog >= 1 - 1e-9) { t.prog = 1; t.hx = t.x; t.hz = t.z; if (t.def.building) { this.players[t.owner].stats.built++; this.ev.push({ t: 'built', id: t.id, owner: t.owner }); } }
    } else if (n.k === 'r') { const k = d.bp / t.def.bt * DT * p.rE; p.useE += t.def.e * 0.25 * k; t.hp = Math.min(t.def.hp, t.hp + t.def.hp * k); }
    else if (n.k === 'v') {
      const q = DEFS[t.def], k = d.bp / q.bt * DT * p.rE; p.useE += q.e * 0.5 * k; t.rv = (t.rv || 0) + k; if (t.rv < 1) return;
      const nu = this.spawn(q, u.owner, t.x, t.z, t.h, true); nu.hp = q.hp * Math.max(0.2, 0.6 * t.left); this.removeFeature(t, 'revive'); p.stats.built++; this.ev.push({ t: 'built', id: nu.id, owner: u.owner });
    }
    else if (n.k === 'x') {
      const work = n.f ? 60 + t.m0 * 3 + t.e0 * 0.5 : 60 + t.def.bt * 0.45, k = Math.min(n.f ? t.left : 9, d.bp * DT / work);
      if (n.f) { t.left -= k; p.metal = Math.min(p.mStore, p.metal + t.m0 * k); p.energy = Math.min(p.eStore, p.energy + t.e0 * k); t.m = t.m0 * t.left; if (t.left <= 1e-6) this.removeFeature(t, 'reclaim'); }
      else { const was = t.hp; t.hp -= t.def.hp * k; const got = Math.min(was, t.def.hp * k) / t.def.hp; p.metal = Math.min(p.mStore, p.metal + t.def.m * got * t.prog); if (t.hp <= 0) this.kill(t, null, 'cancel'); }
    } else if (n.k === 'c') {
      p.useE += 80 * DT * p.rE; t.cap = (t.cap || 0) + d.bp * DT * p.rE / (300 + t.def.bt * 0.6 + t.hp * 0.3);
      if (t.def.key === 'com') t.cap = 0;
      if (t.cap >= 1) { this.players[t.owner].stats.lost++; t.cap = 0; t.owner = u.owner; t.team = u.team; if (t.cargo) this.dump(t); this.clearOrders(t); if (t.queue) { t.queue = []; t.rally = []; } this.ev.push({ t: 'capture', id: t.id, owner: u.owner }); }
    }
  }
  refund(u) { const p = this.players[u.owner]; p.metal = Math.min(p.mStore, p.metal + u.def.m * u.prog); }

  // ---- weapons -----------------------------------------------------------
  arm(u) {
    const d = u.def, p = this.players[u.owner];
    for (let i = 0; i < d.weapons.length; i++) {
      const wd = d.weapons[i], w = u.w[i]; if (w.cd > 0) w.cd -= DT;
      if (wd.manual) {
        if (wd.k === 'nuke' && u.atk && w.cd <= 0 && u.stock > 0) { u.stock--; w.cd = wd.reload; w.fired = 1; this.fire(u, i, wd, u.atk.x, this.ground(u.atk.x, u.atk.z), u.atk.z, null, 0); }
        continue;
      }
      if (w.burst > 0) { w.bt -= DT; if (w.bt <= 0) { const t = this.byId.get(w.t); w.burst--; w.bt = wd.gap; if (t && !t.dead) { w.ax = t.x; w.ay = t.y + t.def.h * 0.5; w.az = t.z; } this.fire(u, i, wd, w.ax, w.ay, w.az, t && !t.dead ? t : null, w.yaw); } continue; }
      // Choose a target: the ordered one if this gun can reach it, else the best nearby.
      let t = null, gx = 0, gz = 0, have = false;
      const inR = (x, z, r, y, fly) => { const q = dist(u.x, u.z, x, z); return q <= this.reach(u, wd, y, fly) + r && !(wd.minRange && q < wd.minRange); };
      if (u.atk) {
        if (u.atk.id) { const a = this.byId.get(u.atk.id); if (a && !a.dead && this.canHit(wd, a) && inR(a.x, a.z, a.def.r, a.y, a.flying) && (!wd.needLock || this.lock(u.team, a))) { t = a; have = true; } }
        else if (!wd.onlyAir && !wd.needLock && inR(u.atk.x, u.atk.z, 0, this.ground(u.atk.x, u.atk.z))) { gx = u.atk.x; gz = u.atk.z; have = true; }
      }
      if (!have && u.fire > 0) {
        t = this.byId.get(w.t);
        if (!t || t.dead || t.team === u.team || !this.canHit(wd, t) || !inR(t.x, t.z, t.def.r, t.y, t.flying) || !this.vis(u.team, t) || w.blind > 2 || wd.needLock && !this.lock(u.team, t)) t = null;
        if (!t || (this.tick + u.id) % 20 === 0) { if ((this.tick + u.id + i) % 5 === 0) { t = this.findTarget(u, wd, wd.range * (1 + HIGH * 2), true); if (t && t.id === w.t && w.blind > 2) t = null; if (t) w.blind = 0; } }
        if (t && u.fire === 1 && this.tick - u.hit > 100) t = null;
        have = !!t;
      }
      w.t = t ? t.id : 0;
      if (!have) { if (!wd.fixed) { const diff = wrap(u.h - w.yaw); w.yaw = wrap(w.yaw + clamp(diff, -wd.turn * DT * 0.5, wd.turn * DT * 0.5)); } continue; }
      let ax = gx, az = gz, ay = have && !t ? Math.max(this.map.water, this.ground(gx, gz)) : 0;
      if (t) {
        const lead = wd.k === 'bolt' || wd.k === 'shell' || wd.k === 'flame' ? dist(u.x, u.z, t.x, t.z) / wd.speed * 0.85 : 0;
        const vx = (t.x - t.px) * TPS, vz = (t.z - t.pz) * TPS; ax = t.x + vx * lead; az = t.z + vz * lead; ay = t.y + t.def.h * 0.5;
      }
      const yaw = datan2(ax - u.x, az - u.z);
      if (wd.fixed) w.yaw = u.h; else w.yaw = wrap(w.yaw + clamp(wrap(yaw - w.yaw), -wd.turn * DT, wd.turn * DT));
      if (w.cd > 0 || Math.abs(wrap(yaw - w.yaw)) > (wd.tol || 0.12)) continue;
      if (wd.k === 'bomb' && !u.flying) continue;
      if (wd.eCost && p.energy < wd.eCost) continue;
      if (!(t && t.flying) && !this.clear(u, wd, ax, ay, az)) { w.blind++; w.cd = 0.25; continue; }
      w.blind = 0; if (wd.eCost) p.energy -= wd.eCost;
      u.cloaked = false; w.cd = wd.reload * (1 - Math.min(5, Math.floor(u.kills / 5)) * 0.05); w.ax = ax; w.ay = ay; w.az = az;
      if (wd.burst) { w.burst = wd.burst - 1; w.bt = wd.gap; }
      this.fire(u, i, wd, ax, ay, az, t, w.yaw);
    }
  }
  fire(u, i, wd, x, y, z, t, yaw) {
    if (u.def.sub) u.shot = this.tick;
    const d = u.def, my = u.y + (wd.k === 'bomb' ? -0.2 : d.h * 0.8), off = d.building ? Math.min(1.2, d.r * 0.6) : d.r * 0.8;
    const mx = u.x + (wd.k === 'bomb' || wd.k === 'nuke' ? 0 : dsin(yaw) * off), mz = u.z + (wd.k === 'bomb' || wd.k === 'nuke' ? 0 : dcos(yaw) * off);
    this.ev.push({ t: 'fire', id: u.id, i, k: wd.k, x: mx, y: my, z: mz, w: wd.id, tx: x, ty: y, tz: z, s: this.nextId }); // s: the shot this becomes
    if (wd.k === 'beam' || wd.k === 'arc') {
      if (t) this.damage(t, wd.dmg, u); else this.blast(x, y, z, 1, wd.dmg, u, false);
      return;
    }
    // Told to hit a patch of ground: use whatever radar is tracking there.
    if (!t && (wd.guided || wd.lockSpread)) { let bd = 5; for (const o of this.near(x, z, 4, [])) if (o.team !== u.team && !o.def.inert && this.canHit(wd, o) && this.lock(u.team, o)) { const q = dist(o.x, o.z, x, z) - o.def.r; if (q < bd) { bd = q; t = o; } } }
    const s = { id: this.nextId++, wd, k: wd.k, src: u.id, owner: u.owner, team: u.team, x: mx, y: my, z: mz, vx: 0, vy: 0, vz: 0, g: 0, ttl: 6, tid: t ? t.id : 0, tx: x, ty: y, tz: z };
    s.px = mx; s.py = my; s.pz = mz;
    if (wd.guided && !(t && this.lock(u.team, t))) { s.tid = 0; const q = wd.spread || 0; x += this.rng.range(-q, q); z += this.rng.range(-q, q); s.tx = x; s.tz = z; } // no lock: fired blind
    const dx = x - mx, dy = y - my, dz = z - mz, hd = Math.sqrt(dx * dx + dz * dz) || 0.01;
    if (wd.k === 'shell' || wd.k === 'nuke') {
      let ex = 0, ez = 0; const sp = (wd.lockSpread && t && this.lock(u.team, t) ? wd.lockSpread : wd.spread || 0.5) * (0.3 + hd / wd.range * 0.7); if (wd.k === 'shell') { ex = this.rng.range(-sp, sp); ez = this.rng.range(-sp, sp); }
      s.tx += ex; s.tz += ez; const T = Math.max(0.35, hd / wd.speed + (wd.k === 'nuke' ? 6 : 0)), ap = wd.k === 'nuke' ? 45 : Math.max(0.6, hd * wd.arc); s.g = 8 * ap / (T * T);
      s.vx = (dx + ex) / T; s.vz = (dz + ez) / T; s.vy = dy / T + 0.5 * s.g * T; s.ttl = T + 0.6;
    } else if (wd.k === 'bomb') { s.vx = dsin(u.h) * u.sp * 0.75; s.vz = dcos(u.h) * u.sp * 0.75; s.vy = -2; s.g = 14; }
    else if (wd.k === 'torp') { s.y = s.py = this.map.water - 0.25; s.vx = dx / hd * wd.speed; s.vz = dz / hd * wd.speed; s.ttl = wd.range * 1.5 / wd.speed; }
    else if (wd.k === 'disrupt') { s.vx = dsin(yaw) * wd.speed; s.vz = dcos(yaw) * wd.speed; s.ttl = wd.range / wd.speed; s.hits = {}; }
    else {
      const L = Math.sqrt(hd * hd + dy * dy), j = wd.k === 'bolt' ? 0.03 : wd.k === 'flame' ? 0.09 : 0;
      s.vx = dx / L * wd.speed; s.vy = dy / L * wd.speed; s.vz = dz / L * wd.speed;
      if (j) { const a = this.rng.range(-j, j), vx = s.vx; s.vx += s.vz * a; s.vz -= vx * a; }
      if (wd.cruise) { s.vx *= 0.45; s.vz *= 0.45; s.vy = wd.speed * 0.85; s.ttl = wd.range / wd.speed * 2 + 3; } else if (wd.k === 'msl') { s.vy += wd.speed * 0.25; s.ttl = Math.max(wd.range, hd) / wd.speed * 1.6; } else s.ttl = (Math.max(wd.range, hd) + 2) / wd.speed;
    }
    this.shots.push(s);
  }
  // Shield generators. Returns the domes that are up.
  domes() {
    const out = [];
    for (const u of this.units) {
      const d = u.def.shield; if (!d || u.dead || u.prog < 1) continue; const p = this.players[u.owner];
      if (!u.on || p.rE < 0.6) { u.up = false; continue; } // needs most of its power to hold
      if (u.down > 0) { if (--u.down === 0) u.sh = d.max * 0.3; } else u.sh = Math.min(d.max, u.sh + d.regen * p.rE * DT);
      if (u.up = u.down <= 0) out.push(u);
    }
    return out;
  }
  // Did this shot just cross into an enemy dome? Anything fired from inside is already past it.
  soak(s, D) {
    for (const u of D) {
      if (!u.up || u.team === s.team) continue; const R = u.def.shield.r, r2 = R * R, out = (x, y, z) => (x - u.x) * (x - u.x) + (y - u.y) * (y - u.y) + (z - u.z) * (z - u.z) > r2;
      if (!out(s.px, s.py, s.pz) || out(s.x, s.y, s.z)) continue;
      u.sh -= s.wd.dmg; u.hitS = this.tick; this.ev.push({ t: 'soak', id: u.id, x: s.x, y: s.y, z: s.z, d: s.wd.dmg });
      if (u.sh <= 0) { u.sh = 0; u.up = false; u.down = u.def.shield.down * TPS; this.ev.push({ t: 'shdown', id: u.id, owner: u.owner, x: u.x, y: u.y, z: u.z }); }
      return true;
    }
    return false;
  }
  stepShots() {
    const buf = this._pb || (this._pb = []), m = this.map, D = this.domes();
    for (const s of this.shots) {
      s.px = s.x; s.py = s.y; s.pz = s.z; s.ttl -= DT; const wd = s.wd;
      if (s.k === 'msl') {
        const t = this.byId.get(s.tid); if (t && !t.dead && (!wd.guided || this.lock(s.team, t))) { s.tx = t.x; s.ty = t.y + t.def.h * 0.5; s.tz = t.z; }
        const cruise = wd.cruise && dist(s.x, s.z, s.tx, s.tz) > wd.cruise * 1.1; // fly over the hills, then dive
        const dx = s.tx - s.x, dy = (cruise ? this.ahead(s.x, s.z, s.tx, s.tz) + wd.cruise : s.ty) - s.y, dz = s.tz - s.z, L = cruise ? Math.sqrt(Math.min(144, dx * dx + dz * dz) + dy * dy) || 1 : Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, H = cruise ? Math.min(1, 12 / dist(s.x, s.z, s.tx, s.tz)) : 1, k = wd.track * (wd.cruise && !cruise ? 1.8 : 1);
        s.vx += (dx * H / L * wd.speed - s.vx) * k; s.vy += (dy / L * wd.speed - s.vy) * k; s.vz += (dz * H / L * wd.speed - s.vz) * k;
      }
      if (s.k === 'nuke' && !s.shot) this.tryIntercept(s);
      s.vy -= s.g * DT; s.x += s.vx * DT; s.y += s.vy * DT; s.z += s.vz * DT;
      if (s.dead) continue;
      if (D.length && (s.k === 'shell' || s.k === 'msl' || s.k === 'bolt' || s.k === 'flame') && this.soak(s, D)) { s.dead = true; continue; }
      const g = Math.max(heightAt(m, s.x, s.z), m.water);
      if (s.k === 'torp') {
        const t = this.byId.get(s.tid); if (t && !t.dead) { const d = dist(s.x, s.z, t.x, t.z) || 1, k = 0.14; s.vx += ((t.x - s.x) / d * wd.speed - s.vx) * k; s.vz += ((t.z - s.z) / d * wd.speed - s.vz) * k; }
        let v = null; for (const o of this.near(s.x, s.z, 0.4, buf)) if (!v && o.team !== s.team && (o.def.sub || this.canHit(wd, o)) && !(wd.onlySub && !o.def.sub)) v = o;
        if (v || s.ttl <= 0 || heightAt(m, s.x, s.z) > m.water - 0.5) { s.dead = true; this.ev.push({ t: 'hit', k: 'torp', x: s.x, y: m.water, z: s.z, w: wd.id, water: true }); if (v) this.damage(v, wd.dmg, this.byId.get(s.src), s.owner); }
        continue;
      }
      if (s.k === 'disrupt') {
        s.y = g + 0.9;
        for (const t of this.near(s.x, s.z, 1.1, buf)) if (t.id !== s.src && !s.hits[t.id] && !(t.flying)) { s.hits[t.id] = 1; this.damage(t, wd.dmg, this.byId.get(s.src), s.owner); }
        const f = this.fgrid[clamp(Math.floor(s.z), 0, this.W - 1) * this.W + clamp(Math.floor(s.x), 0, this.W - 1)]; if (f) this.removeFeature(this.features.get(f), 'burn');
        if (s.ttl <= 0 || s.x < 0 || s.z < 0 || s.x > this.W || s.z > this.W) s.dead = true;
        continue;
      }
      let hit = s.y <= g || s.ttl <= 0, vic = null;
      if (!hit && s.k !== 'nuke' && !(s.k === 'shell' && s.vy > 0)) {
        const mx = (s.x + s.px) / 2, mz = (s.z + s.pz) / 2, my = (s.y + s.py) / 2; let bd = 1e9;
        for (const t of this.near(mx, mz, 0.35, buf)) if (t.team !== s.team && !t.def.sub && !(t.def.trap && t.id !== s.tid) && (my > t.y - 0.6 && my < t.y + t.def.h + 0.5 || s.y > t.y - 0.4 && s.y < t.y + t.def.h + 0.4)) { const q = dist(t.x, t.z, mx, mz); if (q < bd) { bd = q; vic = t; } }
        if (vic) hit = true;
      }
      if (!hit) continue;
      s.dead = true; const src = this.byId.get(s.src);
      this.ev.push({ t: 'hit', k: s.k, x: s.x, y: Math.max(s.y, g), z: s.z, w: wd.id, water: g === m.water && heightAt(m, s.x, s.z) < m.water });
      if (wd.aoe) this.blast(s.x, Math.max(s.y, g), s.z, wd.aoe, wd.dmg, src, s.k === 'nuke', s.owner, vic, wd); else if (vic) this.damage(vic, wd.dmg * this.mul(wd, vic), src, s.owner);
    }
    this.shots = this.shots.filter(s => !s.dead);
  }
  // Highest ground just ahead on the way from (x,z) to (tx,tz).
  ahead(x, z, tx, tz) { const d = dist(x, z, tx, tz) || 1, q = i => Math.max(this.map.water, heightAt(this.map, clamp(x + (tx - x) / d * i, 1, this.W - 1), clamp(z + (tz - z) / d * i, 1, this.W - 1))); return Math.max(q(0), q(6), q(12)); }
  mul(wd, t) { return wd && wd.vsGround && !t.flying ? wd.vsGround : 1; }
  blast(x, y, z, aoe, dmg, src, all, owner = src ? src.owner : -1, direct = null, wd = null) {
    const team = owner >= 0 ? this.players[owner].team : -1, list = this.near(x, z, aoe, []);
    for (const t of list) {
      if (!all && (t.team === team || t.def.sub)) continue;
      if (Math.abs(t.y + t.def.h * 0.5 - y) > aoe + t.def.h) continue; if (!all && t.flying && !(wd && wd.air)) continue;
      const q = Math.max(0, dist(x, z, t.x, t.z) - t.def.r * 0.8), f = t === direct ? 1 : 1 - 0.75 * Math.min(1, q / aoe);
      // Something blowing up as it dies (no weapon) can maul a Commander but not finish it, or killing one Commander would cost you your own.
      this.damage(t, all && !wd && t.def.key === 'com' ? Math.min(dmg * f, t.hp - t.def.hp * 0.1) : dmg * f * this.mul(wd, t), src, owner, all);
    }
    const r = Math.ceil(aoe), W = this.W;
    if (dmg > 60) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      if (i * i + j * j > aoe * aoe) continue; const cx = Math.floor(x) + i, cz = Math.floor(z) + j; if (cx < 0 || cz < 0 || cx >= W || cz >= W) continue;
      const id = this.fgrid[cz * W + cx]; if (id) { const f = this.features.get(id); f.hp -= dmg * 0.6; if (f.hp <= 0) this.removeFeature(f, 'burn'); }
    }
  }
  tryIntercept(s) {
    if (s.vy > 0) return;
    for (const u of this.units) if (!u.dead && u.def.anti && u.prog >= 1 && u.stock > 0 && u.team !== s.team && dist(u.x, u.z, s.tx, s.tz) < u.def.anti) {
      u.stock--; s.shot = s.dead = true; this.ev.push({ t: 'intercept', x: s.x, y: s.y, z: s.z, fx: u.x, fy: u.y, fz: u.z }); return;
    }
  }
  damage(t, dmg, src, owner = src ? src.owner : -1, flat) {
    if (t.dead || t.in || dmg <= 0) return;
    if (src && !flat && !src.flying && !t.flying && this.above(t, src.y)) dmg *= COVER;
    if (t.prog < 1) dmg *= 1.3; if (src) dmg *= 1 + Math.min(5, Math.floor(src.kills / 5)) * 0.04;
    t.hp -= dmg; t.hit = this.tick; if (src && src.team !== t.team) t.hitBy = src.id;
    const p = this.players[t.owner];
    if (src && src.team !== t.team && (!p.alert || this.tick - p.alert.t > 20)) p.alert = { x: t.x, z: t.z, t: this.tick, id: t.id, by: src.id };
    // Idle units answer fire even from beyond their own sight.
    if (src && src.team !== t.team && !t.orders.length && t.def.mobile && t.def.armed && t.move && !t.tgt && this.vis(t.team, src)) t.tgt = src.id;
    if (t.hp <= 0) this.kill(t, owner >= 0 ? owner : null, 'dead', src);
  }
  kill(u, by, how, src) {
    if (u.dead) return; const d = u.def, p = this.players[u.owner];
    if (u.cargo && u.cargo.length) { if (u.flying && how !== 'cancel') for (const id of [...u.cargo]) this.kill(this.byId.get(id), by, how, src); else this.dump(u); }
    u.dead = true; u.nano = null; if (u.in) { const c = this.byId.get(u.in); if (c) c.cargo = c.cargo.filter(id => id !== u.id); }
    if (d.building) this.stampBuilding(u, 0);
    const c = u.cur && this.byId.get(u.cur); if (c && !c.dead && c.prog < 1) this.kill(c, by, 'cancel');
    this.ev.push({ t: 'die', id: u.id, def: d.id, owner: u.owner, x: u.x, y: u.y, z: u.z, h: u.h, how: u.in ? 'cargo' : how, vx: dsin(u.h) * u.sp, vz: dcos(u.h) * u.sp, flying: !!u.flying, prog: u.prog });
    if (how === 'cancel') return;
    p.stats.lost++;
    if (by !== null && by !== undefined && this.players[by].team !== u.team) { this.players[by].stats.kills++; if (src && !src.dead) { src.kills++; } }
    if (u.prog >= 1) {
      if (d.boom) this.blast(u.x, u.y, u.z, d.boom.aoe, d.boom.dmg, null, true, u.owner); else if (d.building && !d.inert && !d.trap) this.blast(u.x, u.y, u.z, d.r + 1.5, 60, null, true, u.owner);
      const over = -u.hp / d.hp, wet = this.ground(u.x, u.z) < this.map.water - 1;
      if (over < 0.8 && !u.flying && !u.in && !wet && d.m >= 15 && how !== 'selfd' && !d.inert) this.addFeature(this.nextF++, 'wreck', u.x, u.z, Math.round(d.m * (over < 0.3 ? 0.55 : 0.3)), 0, d.hp * 0.6 + 100, { r: d.r, h: u.h, def: d.id });
    }
    if (d.key === 'com' && u.id === p.com) {
      this.ev.push({ t: 'comdead', owner: u.owner, by: by ?? -1, src: src ? src.def.id : '', how: u.in ? 'cargo' : how, x: u.x, z: u.z });
      if (this.cfg.comEnds) { this.defeat(p); this.checkVictory(); } // settled at once: whatever blows up next cannot change the result
    }
  }
  defeat(p) {
    if (!p.alive || this.over) return; p.alive = false; this.ev.push({ t: 'defeat', owner: p.i });
    let n = 0; for (const u of this.units) if (u.owner === p.i && !u.dead) u.sd = 10 + (n++ * 7) % 60; // bases go up in a rolling chain
  }

  // ---- main step ---------------------------------------------------------
  step(cmds) {
    this.tick++; const T = this.tick;
    for (const u of this.units) { u.px = u.x; u.py = u.y; u.pz = u.z; u.ph = u.h; }
    if (cmds) for (const [p, c] of cmds) { try { this.command(p, c); } catch (e) { console.error('command ignored', e); } } // one bad order must not void the rest
    for (const p of this.players) if (p.brain && p.alive && !this.over) p.brain.tick();
    if (T % 300 === 1) this.windT = this.rng.range(this.map.wind[0], this.map.wind[1]);
    this.wind += (this.windT - this.wind) * 0.01; this.windA += 0.0006;
    this.rehash();
    for (let t = 0; t < this.nTeams; t++) if (T % 6 === t % 6) this.updateFog(t);
    for (let i = 0, n = this.units.length; i < n; i++) {
      const u = this.units[i]; if (u.dead) continue;
      if (u.sd > 0 && --u.sd === 0) { u.hp = Math.min(u.hp, 0); this.kill(u, null, 'selfd'); continue; }
      if (u.in) { const c = this.byId.get(u.in); u.x = c.x; u.y = c.y; u.z = c.z; u.h = c.h; continue; }
      if (u.def.trap && u.prog >= 1) { if ((T + u.id) % 3 === 0) this.spring(u); continue; }
      if (u.prog < 1) { u.nano = null; if (u.def.building && T % 20 === u.id % 20 && T - u.hit > 400) { /* abandoned frames persist, as in the original */ } continue; }
      this.think(u);
      if (u.def.cloak && u.cloaked && T % 5 === 0) for (const t of this.near(u.x, u.z, 4, this._cb || (this._cb = []))) if (t.team !== u.team) { u.cloaked = false; break; }
    }
    this.runPaths();
    for (const u of this.units) {
      if (u.dead || u.in || !u.def.mobile || u.prog < 1) continue;
      if (u.def.air) this.stepAir(u); else { this.stepGround(u); this.eject(u); }
    }
    this.separate();
    for (const u of this.units) if (!u.dead && !u.in && !u.jmp && u.def.mobile && !u.def.air && u.prog >= 1) u.y = u.def.cls === SHIP ? this.map.water : this.ground(u.x, u.z);
    this.economy();
    for (let i = 0; i < this.units.length; i++) { const u = this.units[i]; if (!u.dead && !u.in && u.prog >= 1 && u.def.weapons.length) this.arm(u); }
    this.stepShots();
    let gone = false; for (const u of this.units) if (u.dead) { this.byId.delete(u.id); gone = true; }
    if (gone) this.units = this.units.filter(u => !u.dead);
    if (T % 10 === 0) this.checkVictory();
  }
  // A land mine goes off under the first enemy to tread on it.
  spring(u) {
    const d = u.def.trap; for (const t of this.near(u.x, u.z, d.r, this._mb || (this._mb = []))) if (t.team !== u.team && t.def.mobile && !t.def.air && !t.jmp && t.prog >= 1) { this.blast(u.x, u.y + 0.5, u.z, d.aoe, d.dmg, u, false, u.owner, t); this.kill(u, null, 'trap'); return; }
  }
  checkVictory() {
    if (this.over) return;
    for (const p of this.players) if (p.alive && !this.units.some(u => u.owner === p.i && !u.def.inert && !u.def.trap)) { p.alive = false; this.ev.push({ t: 'defeat', owner: p.i }); }
    const teams = new Set(this.players.filter(p => p.alive).map(p => p.team)), all = new Set(this.players.map(p => p.team));
    if (all.size > 1 && teams.size <= 1) { this.over = { team: teams.size ? [...teams][0] : -1, tick: this.tick }; this.ev.push({ t: 'over', team: this.over.team }); }
  }
  hash() { // cheap state fingerprint for desync detection
    let h = this.tick | 0; const f = v => { h = Math.imul(h ^ (Math.round(v * 4096) | 0), 16777619); h ^= h >>> 13; };
    for (const u of this.units) { f(u.id); f(u.x); f(u.z); f(u.hp); f(u.prog); f(u.h); } for (const p of this.players) { f(p.metal); f(p.energy); } f(this.rng.s / 65536); f(this.shots.length);
    return h >>> 0;
  }
}
