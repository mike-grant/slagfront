// Battlefield generation. Maps are hand-designed recipes over symmetric noise, so
// every start position is exactly fair, and are rebuilt identically on each client.
import { RNG, fbm, vnoise, hash2, clamp, lerp, smooth, dist } from './math.js';

export const STEP = 4;  // height of one plateau level, in tiles
const B = 4;            // plateaus are cut from square blocks this many tiles across
const LIFT = 1.2;       // where there is water, level 0 stands this far above it

// Rotations that map the battlefield onto itself (2 = 180 degrees, 4 = quarter turns).
function rotations(S, sym) {
  const r = [(x, z) => [x, z], (x, z) => [S - x, S - z]];
  if (sym === 4) r.push((x, z) => [z, S - x], (x, z) => [S - z, x]);
  return r;
}

// `h` gives the plateau level at a point: whole numbers are flat tops, and each step between
// them is a cliff. Coordinates are those of the standard size; large maps stretch the layout
// but keep the hills the same size, so there are more of them.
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
      return v;
    }
  },
  {
    id: 'mesas', name: 'Painted Mesas', size: 256, sym: 4, theme: 'desert', water: -20,
    blurb: 'Wide-open desert flats broken by tall mesas. Made for tank columns.',
    wind: [8, 28], tidal: 0, starts: [[44, 44]], roads: [[[44, 44], [128, 128]], [[44, 44], [128, 50], [212, 44]]],
    h(x, z, n) {
      const m = n(34, 2);
      let v = 0.75 + n(70, 1) * 0.9 + smooth(0.56, 0.66, m) * 2.1;
      return v;
    }
  },
  {
    id: 'divide', name: 'The Frozen Divide', size: 224, sym: 2, theme: 'ice', water: 0,
    blurb: 'A frozen river canyon with a handful of fords. Hold the crossings.',
    wind: [10, 30], tidal: 18, starts: [[36, 112]], roads: [[[36, 112], [112, 112]], [[36, 112], [58, 42], [112, 38], [166, 42]], [[36, 112], [58, 182], [112, 186], [166, 182]]], roadW: 6,
    h(x, z, n) {
      const d = Math.abs(x - 112 + (n(50, 9) - 0.5) * 6);
      let v = 1.6 + n(46, 3) * 1.6 - (1 - smooth(9, 22, d)) * 3.2;
      return v;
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
      return v;
    }
  },
  {
    id: 'crucible', name: 'Cinder Crucible', size: 224, sym: 4, theme: 'lava', water: 0, lava: true,
    blurb: 'Volcanic shelves around a molten core. Geothermal vents everywhere.',
    wind: [2, 12], tidal: 0, starts: [[40, 40]], roads: [[[40, 40], [112, 40], [184, 40]], [[40, 40], [84, 84], [112, 84]]], roadW: 7, geos: 5,
    h(x, z, n, S) {
      const c = dist(x, z, S / 2, S / 2);
      let v = 1.5 + n(38, 4) * 1.5 - (1 - smooth(14, 26, c)) * 4 - smooth(0.58, 0.66, n(32, 11)) * 2.6;
      return v;
    }
  },
  {
    // [x, z, radius, ramp directions as dx,dz pairs]; mirrored for the other side.
    pads: [[62, 62, 8, [-1, 0]], [96, 36, 7, [-1, 0]], [36, 96, 7, [0, -1]], [66, 130, 7, [-1, 0]], [96, 96, 11, [1, 0, -1, 0, 0, 1, 0, -1]]],
    id: 'metalheart', name: 'Metal Heart', size: 192, sym: 2, theme: 'metal', water: -20, allMetal: true,
    blurb: 'A machine world with metal underfoot everywhere. Nine raised gun platforms command the approaches.',
    wind: [2, 10], tidal: 0, starts: [[34, 34]], roads: [[[34, 34], [96, 96]], [[34, 34], [34, 96], [34, 158], [96, 158]]],
    h(x, z, n, S, sym, X, Z) {
      const block = (s, seed) => {
        let v = 0; for (const r of sym) { const [a, b] = r(X, Z); v += hash2(Math.floor(a / s), Math.floor(b / s), seed); } return v / sym.length;
      };
      return (block(24, 5) > 0.62 ? 1 : 0) + (block(12, 9) > 0.72 ? 1 : 0);
    }
  }
];

// Every battlefield also comes in a large size: 1.5 times as wide, 2.25 times the area.
const BIG = 1.5, XL = '-xl';
export const MAPS = [false, true].flatMap(big => RECIPES.map(r => ({ id: r.id + (big ? XL : ''), big, name: r.name, size: r.size * (big ? BIG : 1), players: r.sym, blurb: r.blurb, theme: r.theme, sea: !!r.sea })));
export const sized = (id, big) => id.replace(XL, '') + (big ? XL : '');

export const FEATURES = {
  tree: { name: 'Tree', m: 0, e: 250, hp: 60, block: 1, h: 3 },
  rock: { name: 'Rocks', m: 45, e: 0, hp: 600, block: 1, h: 1.2 },
  scrap: { name: 'Ancient Debris', m: 160, e: 0, hp: 900, block: 1, h: 1.4 },
  wreck: { name: 'Wreckage', m: 0, e: 0, hp: 500, block: 0, h: 1 },
};

const cache = new Map();
export function getMap(id) {
  if (!cache.has(id)) { const M = MAPS.find(m => m.id === id) || MAPS[0]; cache.set(id, build(RECIPES.find(r => r.id === sized(M.id, false)), M.big ? BIG : 1)); }
  return cache.get(id);
}

// Cut the battlefield into plateaus. Returns the level of every grid corner (whole numbers on
// the flat, fractions on ramps) and a test for ground that tanks can reach from the start.
function plateaus(R, S, rots, levelAt, starts, roads, pads, RW, rng) {
  const C = S / B, all = C * C, L = new Float64Array(all), at = (x, z) => z * C + x, inside = (x, z) => x >= 0 && z >= 0 && x < C && z < C, SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const mid = i => [(i % C + 0.5) * B, (Math.floor(i / C) + 0.5) * B], cellOf = (x, z) => at(clamp(Math.floor(x / B), 0, C - 1), clamp(Math.floor(z / B), 0, C - 1)), turn = rots.map(r => i => cellOf(...r(...mid(i))));
  // One side is copied to the others, so nobody gets better ground.
  const lead = Int32Array.from({ length: all }, (_, i) => Math.min(...turn.map(t => t(i)))), mirror = a => { for (let i = 0; i < all; i++) a[i] = a[lead[i]]; };
  for (let i = 0; i < all; i++) if (lead[i] === i) L[i] = Math.max(-2, Math.floor(levelAt(...mid(i)) + 0.5));
  mirror(L);
  // Drop specks and notches that would read as noise rather than hills.
  for (let pass = 0; pass < 3; pass++) {
    const was = L.slice();
    for (let i = 0; i < all; i++) { const x = i % C, z = (i - x) / C, n = []; for (const [a, b] of SIDES) if (inside(x + a, z + b)) n.push(was[at(x + a, z + b)]); for (const v of n) if (v !== was[i] && n.filter(q => q === v).length >= 3) L[i] = v; }
  }
  // Level the bases, run roads between them at whole levels, then clear round the gun platforms.
  const home = R.allMetal ? 0 : clamp(L[cellOf(...starts[0])], R.sea ? 1 : 0, 1), road = new Uint8Array(all);
  for (let i = 0; i < all; i++) { const [x, z] = mid(i); if (starts.some(s => dist(x, z, s[0], s[1]) < (R.sea ? 20 : 22))) L[i] = home; }
  for (const rd of roads) {
    const hs = rd.map(([x, z], i) => (i ? clamp(L[cellOf(x, z)], 0, home + 1) : home));
    for (let i = 0; i < all; i++) {
      const [x, z] = mid(i); let bd = RW + 2;
      for (const r of rots) for (let q = 0; q + 1 < rd.length; q++) {
        const [ax, az] = r(...rd[q]), [bx, bz] = r(...rd[q + 1]), dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1), d = dist(x, z, ax + dx * t, az + dz * t);
        if (d < bd) { bd = d; L[i] = Math.floor(lerp(hs[q], hs[q + 1], t) + 0.5); road[i] = 1; }
      }
    }
  }
  for (let i = 0; i < all; i++) { const [x, z] = mid(i); if (pads.some(q => dist(q.x, q.z, x, z) < q.r + 16)) L[i] = 0; }
  mirror(L); mirror(road);

  // Which flat areas are joined up.
  const area = new Int32Array(all).fill(-1), join = [], find = a => { while (join[a] !== a) a = join[a]; return a; };
  for (let s = 0; s < all; s++) if (area[s] < 0) {
    const id = join.length, stack = [s]; join.push(id); area[s] = id;
    while (stack.length) { const i = stack.pop(), x = i % C, z = (i - x) / C; for (const [a, b] of SIDES) if (inside(x + a, z + b)) { const q = at(x + a, z + b); if (area[q] < 0 && L[q] === L[i]) { area[q] = id; stack.push(q); } } }
  }
  // Every place a ramp two or three blocks wide would fit, climbing one level in two blocks.
  const busy = new Uint8Array(all), slope = new Array(all).fill(null), ramps = [], options = [];
  for (let z = 1; z < C - 1; z++) for (let x = 1; x < C - 1; x++) for (const [dx, dz] of SIDES) for (const wide of [3, 2]) for (const rise of [1, 2]) {
    const len = rise * 2, cells = [], foot = [], top = [], lo = L[at(x, z)]; let ok = true;
    for (let t = 0; t < len + 2 && ok; t++) for (let s = 0; s < wide && ok; s++) {
      const cx = x + dx * t + dz * s, cz = z + dz * t + dx * s; if (cx < 1 || cz < 1 || cx >= C - 1 || cz >= C - 1) { ok = false; break; }
      const i = at(cx, cz), v = L[i];
      if (!t) { ok = v === lo; foot.push(i); } else if (t > len) { ok = v === lo + rise; top.push(i); } else { ok = v >= lo && v <= lo + rise; cells.push(i); }
    }
    if (ok) options.push({ x, z, dx, dz, rise, len, lo, cells, foot, top, key: rng.next() + (rise - 1) * 3 - (wide - 2) * 0.6 - (cells.every(i => road[i]) ? 8 : 0) + (lo < 0 ? 4 : 0) });
  }
  options.sort((a, b) => a.key - b.key);
  const cut = o => { // the same ramp for every player, or none
    const images = turn.map(t => ({ cells: o.cells.map(t), foot: o.foot.map(t), top: o.top.map(t) })), used = new Set();
    for (const g of images) for (const i of [...g.cells, ...g.foot, ...g.top]) { if (busy[i] || used.has(i)) return; used.add(i); }
    for (const i of used) busy[i] = 1;
    images.forEach((g, n) => {
      const r = rots[n], x0 = (o.x + (o.dx > 0 ? 1 : 0)) * B, z0 = (o.z + (o.dz > 0 ? 1 : 0)) * B, [ax, az] = r(x0, z0), [bx, bz] = r(x0 + o.dx, z0 + o.dz), ex = bx - ax, ez = bz - az; let cx = 0, cz = 0;
      for (const i of g.cells) { slope[i] = (x, z) => o.lo + clamp(((x - ax) * ex + (z - az) * ez) / (o.len * B), 0, 1) * o.rise; const [x, z] = mid(i); cx += x; cz += z; }
      ramps.push({ x: cx / g.cells.length, z: cz / g.cells.length, r: o.len * B / 2 + 2 }); join[find(area[g.foot[0]])] = find(area[g.top[0]]);
    });
    return images;
  };
  // First join up everything that can be joined, then add more so few plateaus have a single door.
  const quays = new Uint8Array(all), lay = o => { for (const g of cut(o) || []) for (const i of g.foot) quays[i] = 1; };
  for (const o of options) if (o.lo >= 0 && turn.some(t => find(area[t(o.foot[0])]) !== find(area[t(o.top[0])]))) lay(o);
  for (const o of options) { const [x, z] = mid(o.cells[o.cells.length >> 1]); if (ramps.every(q => dist(q.x, q.z, x, z) > (o.lo < 0 ? 42 : 26))) lay(o); }

  // Corner heights. The higher side owns a shared edge; outer corners are cut off and inner ones
  // filled at 45 degrees, which also turns a staircase of blocks into one straight diagonal cliff.
  const N = S + 1, V = new Float32Array(N * N).fill(-99), quay = new Uint8Array(N * N), get = (x, z) => (inside(x, z) && !slope[at(x, z)] ? L[at(x, z)] : NaN);
  for (let cz = 0; cz < C; cz++) for (let cx = 0; cx < C; cx++) {
    const i = at(cx, cz), me = L[i], f = slope[i];
    for (let j = 0; j <= B; j++) for (let q = 0; q <= B; q++) {
      const x = cx * B + q, z = cz * B + j, k = z * N + x; let v = me;
      if (f) v = f(x, z); else {
        const sx = q < B / 2 ? -1 : 1, sz = j < B / 2 ? -1 : 1, d = (sx < 0 ? q : B - q) + (sz < 0 ? j : B - j), a = get(cx + sx, cz), b = get(cx, cz + sz);
        if (d < 2 && a < me && b < me && get(cx + sx, cz + sz) < me) v = Math.max(a, b); else if (d <= 2 && a > me && b > me) v = Math.min(a, b);
      }
      if (v > V[k]) V[k] = v; if (quays[i]) quay[k] = 1;
    }
  }
  const root = find(area[cellOf(...starts[0])]);
  return { V, quay, ramps, reach: (x, z) => { const i = cellOf(x, z); return !slope[i] && find(area[i]) === root; } };
}

function build(R, scale) {
  const S = R.size * scale, N = S + 1, rots = rotations(S, R.sym), grow = p => p.map(([x, z]) => [x * scale, z * scale]);
  const seed = hash2(S, R.id.length * 31 + R.id.charCodeAt(0), 7) * 100000 | 0, lift = R.water > -10 ? LIFT : 0;
  const noiseAt = (x, z) => (wl, s) => {
    let v = 0;
    for (const r of rots) { const [a, b] = r(x, z); v += fbm(a / wl + 40, b / wl + 40, seed + s * 101, 3); }
    return clamp(0.5 + (v / rots.length - 0.5) * (R.sym === 4 ? 2.6 : 2), 0, 1); // restore contrast lost by averaging
  };
  const raw = (x, z) => R.h(x / scale, z / scale, noiseAt(x, z), R.size, rots, x, z), homes = grow(R.starts), roads = R.roads.map(grow), RW = R.roadW || 5;
  const starts = []; for (const s of homes) for (const r of rots) starts.push(r(s[0], s[1]));

  // Gun platforms: raised octagons with sheer walls and a tank ramp.
  const pads = [];
  for (const [px0, pz0, pr, dirs] of R.pads || []) for (const rot of rots) {
    const px = px0 * scale, pz = pz0 * scale, [cx, cz] = rot(px, pz); if (pads.some(q => dist(q.x, q.z, cx, cz) < 2)) continue;
    const ds = []; for (let i = 0; i < dirs.length; i += 2) { const [ex, ez] = rot(px + dirs[i], pz + dirs[i + 1]); ds.push([ex - cx, ez - cz]); }
    pads.push({ x: cx, z: cz, r: pr, y: STEP, ds });
  }
  // At sea the coast slopes naturally into the water and only the island tops are plateaus.
  const T = plateaus(R, S, rots, (x, z) => (R.sea ? (raw(x, z) > 1.4 ? 1 : 0) : raw(x, z)), starts, roads, pads, RW, new RNG(seed + 7)), steps = T.V, G = new Float32Array(N * N);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const k = z * N + x; let y = steps[k] * STEP + lift;
    if (R.sea && steps[k] <= 0 && !T.quay[k]) { const v = raw(x, z); y = Math.min(y, v * STEP * (v < 0 ? 0.8 : 1.25)); steps[k] = (y - lift) / STEP; }
    if (!R.allMetal) y += (noiseAt(x, z)(13, 31) - 0.5) * 0.4; // just enough swell to catch the light
    G[k] = y;
  }
  for (const q of pads) for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const dx = x - q.x, dz = z - q.z, ax = Math.abs(dx), az = Math.abs(dz), o = Math.max(ax, az, (ax + az) * 0.7071 * 1.08); let y = o <= q.r ? q.y : 0;
    for (const [ex, ez] of q.ds) { const f = dx * ex + dz * ez, side = Math.abs(dx * ez - dz * ex); if (f > 0 && side <= 3 && f > q.r - 1) y = Math.max(y, q.y * clamp(1 - (f - q.r) / 11, 0, 1)); }
    if (y > 0) { G[z * N + x] = y; steps[z * N + x] = y / STEP; }
  }

  const m = {
    pads, steps, ramps: T.ramps, id: sized(R.id, scale > 1), name: R.name, W: S, H: S, N, heights: G, water: R.water, lava: !!R.lava, sea: !!R.sea, theme: R.theme,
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
  const [hx, hz] = homes[0];
  // Home cluster: three rich deposits a short walk from the commander.
  const inx = Math.sign(S / 2 - hx) || 1, inz = Math.sign(S / 2 - hz) || 1;
  for (const [dx, dz] of [[-9.5 * inx, 3.5 * inz], [3.5 * inx, -10.5 * inz], [11.5 * inx, 8.5 * inz]]) addSpots(Math.floor(hx + dx) + 0.5, Math.floor(hz + dz) + 0.5, 100);
  const want = R.sea ? Math.round(7 * scale * scale) : Math.round(S * S / (R.sym * 1050));
  for (let tries = 0, got = 0; tries < 6000 && got < want; tries++) {
    const x = Math.floor(rng.range(6, S - 6)) + 0.5, z = Math.floor(rng.range(6, S - 6)) + 0.5;
    if (!flat(x, z, 2, 0.45) || !R.sea && !T.reach(x, z) || pads.some(q => dist(q.x, q.z, x, z) < q.r + 4)) continue;
    const orbit = rots.map(r => r(x, z));
    if (orbit.some(([a, b], i) => i && dist(a, b, x, z) < 14) || !clearOf(x, z, 14)) continue;
    addSpots(x, z, 70 + rng.int(5) * 10); got++;
  }
  const geos = Math.round((R.geos || (R.sea ? 1 : 2)) * scale);
  for (let tries = 0, got = 0; tries < 4000 && got < geos; tries++) {
    const x = Math.floor(rng.range(8, S - 8)) + 0.5, z = Math.floor(rng.range(8, S - 8)) + 0.5;
    if (pads.some(q => dist(q.x, q.z, x, z) < q.r + 5) || !flat(x, z, 3, 0.5) || !R.sea && !T.reach(x, z) || !clearOf(x, z, 9) || starts.some(s => dist(s[0], s[1], x, z) < 16)) continue;
    if (rots.some((r, i) => { const [a, b] = r(x, z); return i && dist(a, b, x, z) < 12; })) continue;
    for (const r of rots) { const [a, b] = r(x, z); m.geos.push({ x: a, z: b }); } got++;
  }

  // Scenery: forests in noise clumps, rocks near broken ground.
  const used = new Uint8Array(S * S);
  const dens = { green: 0.62, desert: 0.2, ice: 0.42, tropic: 0.55, lava: 0.1, metal: 0 }[R.theme];
  const isRoad = (x, z) => T.ramps.some(q => dist(q.x, q.z, x, z) < q.r + 3) || roads.some(rd => rots.some(r => {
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
