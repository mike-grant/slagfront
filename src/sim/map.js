// Battlefield generation. Maps are hand-designed recipes over symmetric noise, so
// every start position is exactly fair, and are rebuilt identically on each client.
import { RNG, fbm, vnoise, hash2, clamp, lerp, smooth, dist } from './math.js';

const LEVEL = 4; // height of one plateau step, in tiles

// Plateau shaping: `ramp` 0 = sheer cliff between levels, 1 = drivable slope.
function terrace(v, ramp) {
  const l = Math.floor(v), f = v - l;
  return l + lerp(smooth(0.42, 0.58, f), f, ramp);
}

// Rotations that map the battlefield onto itself (2 = 180 degrees, 4 = quarter turns).
function rotations(S, sym) {
  const r = [(x, z) => [x, z], (x, z) => [S - x, S - z]];
  if (sym === 4) r.push((x, z) => [z, S - x], (x, z) => [S - z, x]);
  return r;
}

const RECIPES = [
  {
    id: 'greenhaven', name: 'Greenhaven Pass', size: 192, sym: 2, theme: 'green', water: 0,
    blurb: 'Two green basins split by a ridge. Three passes, three choke points.',
    wind: [4, 20], tidal: 14, starts: [[36, 36]], roads: [[[36, 36], [96, 96]], [[36, 36], [40, 100], [44, 148]], [[36, 36], [100, 40], [148, 44]]],
    h(x, z, n) {
      const d = Math.abs(x + z - 192) / 1.4142;
      const along = Math.abs(x - z) / 1.4142;
      const pass = Math.max(1 - smooth(6, 16, along), 1 - smooth(6, 16, Math.abs(along - 74)));
      let v = 0.8 + n(40, 1) * 1.5 + (1 - smooth(8, 24, d)) * 2.4 * (1 - pass);
      v -= (1 - smooth(5, 15, dist(x, z, 66, 82))) * 2.6 + (1 - smooth(5, 15, dist(192 - x, 192 - z, 66, 82))) * 2.6;
      return terrace(v, smooth(0.45, 0.6, n(22, 5))) * LEVEL;
    }
  },
  {
    id: 'mesas', name: 'Painted Mesas', size: 256, sym: 4, theme: 'desert', water: -20,
    blurb: 'Wide-open desert flats broken by tall mesas. Made for tank columns.',
    wind: [8, 28], tidal: 0, starts: [[44, 44]], roads: [[[44, 44], [128, 128]], [[44, 44], [128, 50], [212, 44]]],
    h(x, z, n) {
      const m = n(34, 2);
      let v = 0.75 + n(70, 1) * 0.9 + smooth(0.56, 0.66, m) * 2.1;
      return terrace(v, smooth(0.42, 0.55, n(26, 7))) * LEVEL + n(9, 4) * 0.5;
    }
  },
  {
    id: 'divide', name: 'The Frozen Divide', size: 224, sym: 2, theme: 'ice', water: 0,
    blurb: 'A frozen river canyon with a handful of fords. Hold the crossings.',
    wind: [10, 30], tidal: 18, starts: [[36, 112]], roads: [[[36, 112], [112, 112]], [[36, 112], [58, 42], [112, 38], [166, 42]], [[36, 112], [58, 182], [112, 186], [166, 182]]], roadW: 6,
    h(x, z, n) {
      const d = Math.abs(x - 112 + (n(50, 9) - 0.5) * 6);
      let v = 1.6 + n(46, 3) * 1.6 - (1 - smooth(9, 22, d)) * 3.2;
      return terrace(v, smooth(0.45, 0.62, n(24, 6))) * LEVEL;
    }
  },
  {
    id: 'straits', name: 'Coral Straits', size: 256, sym: 4, theme: 'tropic', water: 0, sea: true,
    blurb: 'Four home islands and a rich central atoll. Win the sea or win the sky.',
    wind: [6, 22], tidal: 26, starts: [[52, 52]], roads: [],
    h(x, z, n, S) {
      let v = -2.6 + (n(30, 2) - 0.5) * 2.2;
      const wob = (n(18, 8) - 0.5) * 16;
      const fx = Math.min(x, S - x), fz = Math.min(z, S - z);
      v = Math.max(v, 1.9 - smooth(24, 48, dist(fx, fz, 52, 52) + wob) * 4.4);
      const c = dist(x, z, S / 2, S / 2) + wob;
      v = Math.max(v, 1.7 - smooth(14, 32, c) * 4.2);
      const iso = Math.min(dist(fx, z, 34, S / 2), dist(x, fz, S / 2, 34)) + wob;
      v = Math.max(v, 1.4 - smooth(6, 20, iso) * 4);
      return v * LEVEL * (v < 0 ? 0.8 : 0.75);
    }
  },
  {
    id: 'crucible', name: 'Cinder Crucible', size: 224, sym: 4, theme: 'lava', water: 0, lava: true,
    blurb: 'Volcanic shelves around a molten core. Geothermal vents everywhere.',
    wind: [2, 12], tidal: 0, starts: [[40, 40]], roads: [[[40, 40], [112, 40], [184, 40]], [[40, 40], [84, 84], [112, 84]]], roadW: 7, geos: 5,
    h(x, z, n, S) {
      const c = dist(x, z, S / 2, S / 2);
      let v = 1.5 + n(38, 4) * 1.5 - (1 - smooth(14, 26, c)) * 4 - smooth(0.58, 0.66, n(32, 11)) * 2.6;
      return terrace(v, smooth(0.42, 0.58, n(22, 3))) * LEVEL;
    }
  },
  {
    // [x, z, radius, ramp directions as dx,dz pairs]; mirrored for the other side.
    pads: [[62, 62, 8, [-1, 0]], [96, 36, 7, [-1, 0]], [36, 96, 7, [0, -1]], [66, 130, 7, [-1, 0]], [96, 96, 11, [1, 0, -1, 0, 0, 1, 0, -1]]],
    id: 'metalheart', name: 'Metal Heart', size: 192, sym: 2, theme: 'metal', water: -20, allMetal: true,
    blurb: 'A machine world with metal underfoot everywhere. Nine raised gun platforms command the approaches.',
    wind: [2, 10], tidal: 0, starts: [[34, 34]], roads: [[[34, 34], [96, 96]], [[34, 34], [34, 96], [34, 158], [96, 158]]],
    h(x, z, n, S, sym) {
      const block = (s, seed) => {
        let v = 0; for (const r of sym) { const [a, b] = r(x, z); v += hash2(Math.floor(a / s), Math.floor(b / s), seed); } return v / sym.length;
      };
      return (block(24, 5) > 0.62 ? 1 : 0) * LEVEL + (block(12, 9) > 0.72 ? 1 : 0) * 2.4;
    }
  }
];

export const MAPS = RECIPES.map(r => ({ id: r.id, name: r.name, size: r.size, players: r.sym, blurb: r.blurb, theme: r.theme, sea: !!r.sea }));

export const FEATURES = {
  tree: { name: 'Tree', m: 0, e: 250, hp: 60, block: 1, h: 3 },
  rock: { name: 'Rocks', m: 45, e: 0, hp: 600, block: 1, h: 1.2 },
  scrap: { name: 'Ancient Debris', m: 160, e: 0, hp: 900, block: 1, h: 1.4 },
  wreck: { name: 'Wreckage', m: 0, e: 0, hp: 500, block: 0, h: 1 },
};

const cache = new Map();
export function getMap(id) {
  if (!cache.has(id)) cache.set(id, build(RECIPES.find(r => r.id === id) || RECIPES[0]));
  return cache.get(id);
}

function build(R) {
  const S = R.size, N = S + 1, rots = rotations(S, R.sym);
  const seed = hash2(S, R.id.length * 31 + R.id.charCodeAt(0), 7) * 100000 | 0;
  const noiseAt = (x, z) => (wl, s) => {
    let v = 0;
    for (const r of rots) { const [a, b] = r(x, z); v += fbm(a / wl + 40, b / wl + 40, seed + s * 101, 3); }
    return clamp(0.5 + (v / rots.length - 0.5) * (R.sym === 4 ? 2.6 : 2), 0, 1); // restore contrast lost by averaging
  };
  const H = new Float32Array(N * N);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) H[z * N + x] = R.h(x, z, noiseAt(x, z), S, rots);

  // Flatten the bases, then grade roads so every start is reachable by tank.
  const at = (x, z) => H[clamp(Math.round(z), 0, S) * N + clamp(Math.round(x), 0, S)];
  const starts = [];
  for (const s of R.starts) for (const r of rots) starts.push(r(s[0], s[1]));
  const baseY = Math.max(R.water + 3, at(R.starts[0][0], R.starts[0][1]));
  for (const [sx, sz] of starts) for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const k = 1 - smooth(14, R.sea ? 24 : 27, dist(x, z, sx, sz));
    if (k > 0) H[z * N + x] = lerp(H[z * N + x], baseY, k);
  }
  const RW = R.roadW || 5;
  for (const road of R.roads) {
    const hs = road.map(([x, z], i) => (i === 0 ? baseY : clamp(at(x, z), R.water + 1.6, baseY + 5)));
    for (const r of rots) {
      const pts = road.map(p => r(p[0], p[1]));
      const best = new Float32Array(N * N).fill(1e9), hy = new Float32Array(N * N);
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - 16)), x1 = Math.min(S, Math.ceil(Math.max(ax, bx) + 16));
        const z0 = Math.max(0, Math.floor(Math.min(az, bz) - 16)), z1 = Math.min(S, Math.ceil(Math.max(az, bz) + 16));
        for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
          const t = clamp(((x - ax) * dx + (z - az) * dz) / L, 0, 1), d = dist(x, z, ax + dx * t, az + dz * t), k = z * N + x;
          if (d < best[k]) { best[k] = d; hy[k] = lerp(hs[i], hs[i + 1], t); }
        }
      }
      for (let k = 0; k < N * N; k++) if (best[k] < 16) H[k] = lerp(H[k], hy[k], 1 - smooth(RW, RW + 7, best[k]));
    }
  }
  // Average over the rotations so overlapping roads stay perfectly symmetric.
  const G = new Float32Array(N * N);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    let v = 0; for (const r of rots) { const [a, b] = r(x, z); v += H[b * N + a]; }
    G[z * N + x] = v / rots.length;
  }

  // Gun platforms: raised octagons with sheer walls and a tank ramp.
  const pads = [], PH = 5;
  for (const [px, pz, pr, dirs] of R.pads || []) for (const rot of rots) {
    const [cx, cz] = rot(px, pz); if (pads.some(q => dist(q.x, q.z, cx, cz) < 2)) continue;
    const ds = []; for (let i = 0; i < dirs.length; i += 2) { const [ex, ez] = rot(px + dirs[i], pz + dirs[i + 1]); ds.push([ex - cx, ez - cz]); }
    pads.push({ x: cx, z: cz, r: pr, y: PH, ds });
  }
  for (const q of pads) for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { // clear flat ground around it first
    const d = dist(x, z, q.x, q.z), k = 1 - smooth(q.r + 13, q.r + 20, d); if (k > 0) G[z * N + x] = lerp(G[z * N + x], 0, k);
  }
  for (const q of pads) for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const dx = x - q.x, dz = z - q.z, ax = Math.abs(dx), az = Math.abs(dz), o = Math.max(ax, az, (ax + az) * 0.7071 * 1.08); let y = o <= q.r ? q.y : 0;
    for (const [ex, ez] of q.ds) { const f = dx * ex + dz * ez, side = Math.abs(dx * ez - dz * ex); if (f > 0 && side <= 3 && f > q.r - 1) y = Math.max(y, q.y * clamp(1 - (f - q.r) / 11, 0, 1)); }
    if (y > 0) G[z * N + x] = y;
  }

  const m = {
    pads, id: R.id, name: R.name, W: S, H: S, N, heights: G, water: R.water, lava: !!R.lava, sea: !!R.sea, theme: R.theme,
    wind: R.wind, tidal: R.tidal, starts, allMetal: !!R.allMetal, metal: new Uint8Array(S * S), spots: [], geos: [], features: [], seed
  };
  // Opponents take opposite corners first.
  m.starts = R.sym === 4 ? [starts[0], starts[1], starts[2], starts[3]] : starts;

  const slopeAt = (x, z) => {
    const i = Math.floor(z) * N + Math.floor(x), a = G[i], b = G[i + 1], c = G[i + N], d = G[i + N + 1];
    return Math.max(a, b, c, d) - Math.min(a, b, c, d);
  };
  const flat = (x, z, r, lim) => {
    if (x < r + 3 || z < r + 3 || x > S - r - 3 || z > S - r - 3) return false;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      if (slopeAt(x + i, z + j) > lim || G[Math.floor(z + j) * N + Math.floor(x + i)] < m.water + 0.4) return false;
    }
    return true;
  };
  const rng = new RNG(seed + 99);
  const paint = (x, z, v) => {
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const d = Math.sqrt(i * i + j * j); if (d > 2.3) continue;
      const k = (Math.floor(z) + j) * S + Math.floor(x) + i;
      m.metal[k] = Math.max(m.metal[k], Math.round(v * (d > 1.6 ? 0.5 : 1)));
    }
  };
  const addSpots = (x, z, v) => { for (const r of rots) { const [a, b] = r(x, z); m.spots.push({ x: a, z: b, v }); paint(a, b, v); } };
  const clearOf = (x, z, d) => m.spots.every(s => dist(s.x, s.z, x, z) > d) && m.geos.every(s => dist(s.x, s.z, x, z) > d);
  if (R.allMetal) m.metal.fill(60);
  const [hx, hz] = R.starts[0];
  // Home cluster: three rich deposits a short walk from the commander.
  const inx = Math.sign(S / 2 - hx) || 1, inz = Math.sign(S / 2 - hz) || 1;
  for (const [dx, dz] of [[-9.5 * inx, 3.5 * inz], [3.5 * inx, -10.5 * inz], [11.5 * inx, 8.5 * inz]]) addSpots(Math.floor(hx + dx) + 0.5, Math.floor(hz + dz) + 0.5, 100);
  const want = R.sea ? 7 : Math.round(S * S / (R.sym * 1050));
  for (let tries = 0, got = 0; tries < 6000 && got < want; tries++) {
    const x = Math.floor(rng.range(6, S - 6)) + 0.5, z = Math.floor(rng.range(6, S - 6)) + 0.5;
    if (!flat(x, z, 2, 0.45) || pads.some(q => dist(q.x, q.z, x, z) < q.r + 4)) continue;
    const orbit = rots.map(r => r(x, z));
    if (orbit.some(([a, b], i) => i && dist(a, b, x, z) < 14) || !clearOf(x, z, 14)) continue;
    addSpots(x, z, 70 + rng.int(5) * 10); got++;
  }
  const geos = R.geos || (R.sea ? 1 : 2);
  for (let tries = 0, got = 0; tries < 4000 && got < geos; tries++) {
    const x = Math.floor(rng.range(8, S - 8)) + 0.5, z = Math.floor(rng.range(8, S - 8)) + 0.5;
    if (pads.some(q => dist(q.x, q.z, x, z) < q.r + 5) || !flat(x, z, 3, 0.5) || !clearOf(x, z, 9) || starts.some(s => dist(s[0], s[1], x, z) < 16)) continue;
    if (rots.some((r, i) => { const [a, b] = r(x, z); return i && dist(a, b, x, z) < 12; })) continue;
    for (const r of rots) { const [a, b] = r(x, z); m.geos.push({ x: a, z: b }); } got++;
  }

  // Scenery: forests in noise clumps, rocks near broken ground.
  const used = new Uint8Array(S * S);
  const dens = { green: 0.62, desert: 0.2, ice: 0.42, tropic: 0.55, lava: 0.1, metal: 0 }[R.theme];
  const isRoad = (x, z) => R.roads.some(rd => rots.some(r => {
    for (let i = 0; i + 1 < rd.length; i++) {
      const [ax, az] = r(...rd[i]), [bx, bz] = r(...rd[i + 1]), dx = bx - ax, dz = bz - az;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
      if (dist(x, z, ax + dx * t, az + dz * t) < RW + 1) return true;
    } return false;
  }));
  for (let z = 3; z < S - 3; z++) for (let x = 3; x < S - 3; x++) {
    if (used[z * S + x]) continue;
    const r0 = hash2(x, z, seed + 3), y = G[z * N + x];
    if (y < m.water + 0.5 || slopeAt(x, z) > 0.8) continue;
    const forest = noiseAt(x, z)(20, 21);
    let type = null;
    if (r0 < dens * smooth(0.55, 0.75, forest) * 0.55) type = 'tree';
    else if (r0 > 0.9965) type = R.theme === 'metal' ? 'scrap' : 'rock';
    if (!type) continue;
    if (pads.some(q => dist(q.x, q.z, x, z) < q.r + 13) || starts.some(s => dist(s[0], s[1], x, z) < 20) || !clearOf(x, z, 4.5) || isRoad(x, z)) continue;
    for (const r of rots) {
      const [a, b] = r(x + 0.5, z + 0.5), k = Math.floor(b) * S + Math.floor(a);
      if (!used[k]) { used[k] = 1; m.features.push({ type, x: a, z: b }); }
    }
  }
  return m;
}

export function heightAt(m, x, z) {
  x = clamp(x, 0, m.W - 0.001); z = clamp(z, 0, m.H - 0.001);
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, i = iz * m.N + ix, h = m.heights;
  const a = h[i], b = h[i + 1], c = h[i + m.N], d = h[i + m.N + 1];
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
