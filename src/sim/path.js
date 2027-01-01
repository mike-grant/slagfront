// Grid A* with per-class connectivity labels, so impossible goals are snapped to
// reachable ground up front instead of flooding the map.
import { clamp } from './math.js';
export const WALK = 1, TANK = 2, AMPH = 4, SHIP = 8, HOP = 16; // HOP: walks, and jumps any cliff in the way
export const foot = cls => (cls === HOP ? WALK : cls); // ground a class can stand on, as opposed to cross
const CLS = [WALK, TANK, AMPH, SHIP, HOP];
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DZ = [0, 0, 1, -1, 1, -1, 1, -1];

export class Pathfinder {
  constructor(map) {
    const S = this.S = map.W, n = S * S, N = map.N, G = map.heights;
    this.pass = new Uint8Array(n);
    this.block = new Int32Array(n); // >0 building id, <0 feature
    this.near = new Uint8Array(n);  // count of blocked neighbours (extra cost)
    for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
      const i = z * N + x, a = G[i], b = G[i + 1], c = G[i + N], d = G[i + N + 1];
      const hi = Math.max(a, b, c, d), lo = Math.min(a, b, c, d), s = hi - lo, depth = map.water - lo;
      let p = 0;
      if (x > 0 && z > 0 && x < S - 1 && z < S - 1) {
        if (s < 1.15 && depth < 1.2) p |= WALK;
        if (s < 10 && depth < 1.2) p |= HOP;
        if (s < 0.8 && depth < 0.8) p |= TANK;
        if (s < 1.3 && !(map.lava && depth > 1)) p |= AMPH;
        if (map.water - hi > 1.1 && !map.lava) p |= SHIP;
      }
      this.pass[z * S + x] = p;
    }
    this.comp = {};
    const stack = new Int32Array(n);
    for (const c of CLS) {
      const L = this.comp[c] = new Int32Array(n); let id = 0;
      for (let s = 0; s < n; s++) {
        if (L[s] || !(this.pass[s] & c)) continue;
        id++; let sp = 0; stack[sp++] = s; L[s] = id;
        while (sp) {
          const k = stack[--sp];
          for (let d = 0; d < 4; d++) { const q = k + DX[d] + DZ[d] * S; if (!L[q] && (this.pass[q] & c)) { L[q] = id; stack[sp++] = q; } }
        }
      }
    }
    this.g = new Float64Array(n); this.stamp = new Uint32Array(n); this.closed = new Uint32Array(n); this.from = new Int32Array(n);
    this.heapF = new Float64Array(n * 4); this.heapN = new Int32Array(n * 4); this.gen = 0; this.expanded = 0;
  }
  setBlock(cx, cz, id) {
    const S = this.S, k = cz * S + cx, was = this.block[k];
    if (was === id) return;
    this.block[k] = id;
    const d = (id ? 1 : 0) - (was ? 1 : 0);
    if (d) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const x = cx + i, z = cz + j; if (x >= 0 && z >= 0 && x < S && z < S) this.near[z * S + x] += d;
    }
  }
  free(cls, cx, cz) {
    if (cx < 0 || cz < 0 || cx >= this.S || cz >= this.S) return false;
    const k = cz * this.S + cx; return (this.pass[k] & cls) !== 0 && this.block[k] === 0;
  }
  // Nearest open cell to (cx,cz) in component `comp` (0 = any).
  nearest(cls, comp, cx, cz, maxR = 400) {
    const S = this.S, L = this.comp[cls];
    const ok = (x, z) => x >= 0 && z >= 0 && x < S && z < S && L[z * S + x] !== 0 && (!comp || L[z * S + x] === comp) && !this.block[z * S + x];
    cx = clamp(cx, 0, S - 1); cz = clamp(cz, 0, S - 1);
    if (ok(cx, cz)) return cz * S + cx;
    for (let r = 1; r < Math.min(maxR, S); r++) {
      this.expanded += r; // ring scans count against the per-tick path budget
      let best = -1, bd = 1e9;
      for (let i = -r; i <= r; i++) for (const [x, z] of [[cx + i, cz - r], [cx + i, cz + r], [cx - r, cz + i], [cx + r, cz + i]]) {
        if (ok(x, z)) { const d = (x - cx) * (x - cx) + (z - cz) * (z - cz); if (d < bd) { bd = d; best = z * S + x; } }
      }
      if (best >= 0) return best;
    }
    return -1;
  }
  // Straight-line walkability, sampled finely enough not to skip cells.
  line(cls, x0, z0, x1, z1) {
    const dx = x1 - x0, dz = z1 - z0, L = Math.sqrt(dx * dx + dz * dz), n = Math.ceil(L * 2.5);
    if (!n) return true;
    const ox = -dz / L * 0.45, oz = dx / L * 0.45;
    for (let i = 0; i <= n; i++) {
      const x = x0 + dx * i / n, z = z0 + dz * i / n;
      if (!this.free(cls, Math.floor(x + ox), Math.floor(z + oz)) || !this.free(cls, Math.floor(x - ox), Math.floor(z - oz))) return false;
    }
    return true;
  }
  find(cls, x0, z0, x1, z1, limit = Math.max(30000, this.S * this.S >> 1)) {
    const S = this.S, L = this.comp[cls];
    this.expanded += 50;
    let s = Math.floor(z0) * S + Math.floor(x0);
    if (!L[s] || this.block[s]) { s = this.nearest(cls, 0, Math.floor(x0), Math.floor(z0), 14); if (s < 0) return null; }
    const goal = this.nearest(cls, L[s], Math.floor(x1), Math.floor(z1));
    if (goal < 0) return null;
    const exact = goal === Math.floor(z1) * S + Math.floor(x1);
    const gx = goal % S, gz = (goal - gx) / S, { g, stamp, closed, from, pass, block, near, heapF: F, heapN: H } = this;
    const gen = ++this.gen; let hn = 0;
    const push = (f, k) => {
      let i = hn++;
      while (i > 0) { const p = (i - 1) >> 1; if (F[p] <= f) break; F[i] = F[p]; H[i] = H[p]; i = p; }
      F[i] = f; H[i] = k;
    };
    const h = k => { const x = k % S, z = (k - x) / S, dx = Math.abs(x - gx), dz = Math.abs(z - gz); return (dx > dz ? dx + 0.41421 * dz : dz + 0.41421 * dx) * 1.001; };
    g[s] = 0; stamp[s] = gen; from[s] = -1; push(h(s), s);
    let best = s, bh = h(s), count = 0;
    while (hn > 0) {
      const k = H[0]; hn--;
      if (hn > 0) {
        const f = F[hn], v = H[hn]; let i = 0;
        for (;;) { let c = 2 * i + 1; if (c >= hn) break; if (c + 1 < hn && F[c + 1] < F[c]) c++; if (F[c] >= f) break; F[i] = F[c]; H[i] = H[c]; i = c; }
        F[i] = f; H[i] = v;
      }
      if (closed[k] === gen) continue; closed[k] = gen;
      if (k === goal) { best = k; break; }
      if (++count > limit) break;
      const hk = h(k); if (hk < bh) { bh = hk; best = k; }
      for (let d = 0; d < 8; d++) {
        const q = k + DX[d] + DZ[d] * S;
        if (closed[q] === gen || !(pass[q] & cls) || block[q]) continue;
        if (d > 3) { const a = k + DX[d], b = k + DZ[d] * S; if (!(pass[a] & cls) || block[a] || !(pass[b] & cls) || block[b]) continue; }
        const c = g[k] + (d > 3 ? 1.41421 : 1) * (1 + (near[q] ? 0.8 : 0));
        if (stamp[q] !== gen || c < g[q]) { g[q] = c; stamp[q] = gen; from[q] = k; push(c + h(q), q); }
      }
    }
    this.expanded += count;
    const cells = []; for (let k = best; k >= 0; k = from[k]) cells.push(k); cells.reverse();
    // String-pull into waypoints.
    const px = i => cells[i] % S + 0.5, pz = i => Math.floor(cells[i] / S) + 0.5, out = [];
    let i = 0, cx = x0, cz = z0;
    while (i < cells.length - 1) {
      let j = i + 1, step = 1;
      while (i + step < cells.length && this.line(cls, cx, cz, px(i + step), pz(i + step))) { j = i + step; step *= 2; }
      for (step >>= 1; step >= 1; step >>= 1) if (j + step < cells.length && this.line(cls, cx, cz, px(j + step), pz(j + step))) j += step;
      out.push(px(j), pz(j)); cx = px(j); cz = pz(j); i = j;
    }
    if (exact && best === goal) { if (out.length) { out[out.length - 2] = x1; out[out.length - 1] = z1; } else out.push(x1, z1); }
    return out;
  }
}
