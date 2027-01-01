// Procedural unit models. Each def becomes a few rigid parts (body, turrets, legs,
// spinners); the renderer instances every part, so hundreds of units stay cheap.
import * as THREE from 'three';
import { DEFS } from '../sim/defs.js';

const PAL = { // Accord: pale ceramic over graphite, cyan light. Dominion: near-black gunmetal, ember light.
  a: { hull: 0xa9b1b8, hull2: 0x626c75, dark: 0x24292e, gun: 0x4a525a, glow: 0x59d2ff },
  d: { hull: 0x706e74, hull2: 0x4a484f, dark: 0x202024, gun: 0x3a383e, glow: 0xff7a2a },
};
const TEAM = -1;

// Sculpted plate: a plan outline [x, z] carried up through rings [height, scaleX, scaleZ, shiftZ].
// The last ring gets a machined bevel. axis 'x' lays it on its side, so the outline reads [z, y].
function loft(pts, rings, { bevel = 0.05, axis = 'y', round = false } = {}) {
  let A = 0; const n = pts.length; for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; A += p[0] * q[1] - q[0] * p[1]; } if (A < 0) pts = [...pts].reverse(); // counter-clockwise in x,z
  const R = rings.map(([y, sx = 1, sz = sx, dz = 0]) => pts.map(p => [p[0] * sx, y, p[1] * sz + dz])), inset = (ring, b, y) => ring.map((p, i) => { const a = ring[(i + n - 1) % n], c = ring[(i + 1) % n], e = [p[0] - a[0], p[2] - a[2]], f = [c[0] - p[0], c[2] - p[2]], le = Math.hypot(...e) || 1, lf = Math.hypot(...f) || 1, nx = -(e[1] / le + f[1] / lf), nz = e[0] / le + f[0] / lf, L = Math.hypot(nx, nz) || 1, k = b / Math.max(0.5, L / 2); return [p[0] + nx / L * k, y, p[2] + nz / L * k]; });
  const flags = R.map(() => 0); if (bevel) { const top = R[R.length - 1], y = top[0][1]; for (const p of top) p[1] = y - bevel * 0.7; R.push(inset(top, bevel, y)); flags.push(1); const y0 = R[0][0][1], base = R[0].map(p => [...p]); for (const p of R[0]) p[1] = y0 + bevel * 0.5; R.unshift(inset(base, bevel * 0.5, y0)); flags.unshift(0); }
  const P = [], N = [], F = [], up = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], q = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], L = Math.hypot(...q) || 1; return q.map(t => t / L); };
  const tri = (a, b, c, f, na, nb, nc) => { const q = na ? null : up(a, b, c); P.push(...a, ...b, ...c); N.push(...(na || q), ...(nb || q), ...(nc || q)); F.push(f, f, f); };
  for (let k = 0; k < R.length - 1; k++) for (let i = 0; i < n; i++) { const j = (i + 1) % n, a = R[k][i], b = R[k][j], c = R[k + 1][j], d = R[k + 1][i], f = flags[k + 1]; if (round) { const q = up(a, d, c), m = (p, o) => { const l = Math.hypot(p[0], p[2]) || 1, h = Math.hypot(q[0], q[2]); return [p[0] / l * h, q[1], p[2] / l * h]; }; tri(a, d, c, f, m(a), m(d), m(c)); tri(a, c, b, f, m(a), m(c), m(b)); } else { tri(a, d, c, f); tri(a, c, b, f); } }
  const cap = THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p[0], p[1])), []), T = R[R.length - 1], B0 = R[0]; for (const [i, j, k] of cap) { const o = up(T[i], T[j], T[k])[1] > 0; tri(T[i], T[o ? j : k], T[o ? k : j], 0); tri(B0[i], B0[o ? k : j], B0[o ? j : k], 0); }
  if (axis === 'x') for (const q of [P, N]) for (let i = 0; i < q.length; i += 3) { const [x, y, z] = [q[i], q[i + 1], q[i + 2]]; q[i] = y; q[i + 1] = z; q[i + 2] = x; }
  const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); G.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); G.setAttribute('edge', new THREE.Float32BufferAttribute(F, 1)); return G;
}
const sym = half => [...half, ...half.filter(p => p[0] > 1e-4).map(p => [-p[0], p[1]]).reverse()]; // right half, front to back
const cut = (w, d, c = 0.22) => { const x = w / 2, z = d / 2, k = Math.min(w, d) * c; return sym([[x - k, z], [x, z - k], [x, -z + k], [x - k, -z]]); }; // box plan with clipped corners

class Kit {
  constructor(f, seed = 1, plain = false) { this.seed = seed; this.plain = plain; this.f = f; this.c = PAL[f]; this.parts = {}; this.cur = null; this.part('body'); }
  part(name, x = 0, y = 0, z = 0) { this.cur = this.parts[name] || (this.parts[name] = { name, pivot: [x, y, z], pos: [], nor: [], col: [], aux: [] }); return this; }
  // A gun cradle: what `draw` adds tilts about (0, y, z) on the current turret, and slides back
  // when it fires. Coordinates stay those of the turret. `el` is the elevation it is drawn at.
  aim(y, z, el, draw) {
    const t = this.cur; if (t.name[0] !== 't') { draw(); return this; }
    const q = this.part('gun' + t.name.slice(6), t.pivot[0], t.pivot[1] + y, t.pivot[2] + z).cur; q.off ||= [0, y, z]; q.el ??= el; q.muz ||= []; q.parent = t.name; draw(); this.cur = t; return this;
  }
  // Where shots leave the barrel, in turret coordinates.
  muz(x, y, z, mirror) { const q = this.cur; if (q.muz) for (const s of mirror ? [1, -1] : [1]) q.muz.push([x * s, y - q.off[1], z - q.off[2]]); return this; }
  rnd() { this.seed = (this.seed * 16807 + 11) % 2147483647; return this.seed / 2147483647; }
  add(geo, col, o = {}) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (o.rx || o.ry || o.rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(o.rx || 0, o.ry || 0, o.rz || 0)));
    g.translate(o.x || 0, o.y || 0, o.z || 0); if (!o.smooth && !g.attributes.edge) g.computeVertexNormals();
    const p = g.attributes.position.array, n = g.attributes.normal.array, c = new THREE.Color(col === TEAM ? 0xffffff : col), P = this.cur, ed = g.attributes.edge, [ox, oy, oz] = P.off || [0, 0, 0];
    for (let i = 0; i < p.length; i += 3) { P.pos.push(p[i] - ox, p[i + 1] - oy, p[i + 2] - oz); P.nor.push(n[i], n[i + 1], n[i + 2]); const w = ed && ed.array[i / 3] && !o.glow ? 1 : 0, j = 1 + w * 0.22, k = w * 0.018; P.col.push(c.r * j + k, c.g * j + k, c.b * j + k); P.aux.push((col === TEAM ? 1 : 0) + w * 2, o.glow || 0); } // +2 marks a bevel, which wears to bare steel
    if (o.mirror) { const m = { ...o, mirror: false, x: -(o.x || 0), ry: -(o.ry || 0), rz: -(o.rz || 0) }; this.add(geo.userData.make(), col, m); }
    return this;
  }
  mk(make) { const g = make(); g.userData.make = make; return g; }
  // Sculpted plate placed at x, y, z. Mirroring flips the outline too.
  plate(pts, rings, x, y, z, col, o = {}) {
    const g = loft(pts, rings, o); this.add(g, col, { ...o, mirror: false, x, y, z });
    if (o.mirror) this.add(loft(o.axis === 'x' ? pts : pts.map(p => [-p[0], p[1]]), rings, o), col, { ...o, mirror: false, x: o.axis === 'x' ? -x - (rings[rings.length - 1][0] + rings[0][0]) : -x, y, z, ry: -(o.ry || 0), rz: -(o.rz || 0) }); return this;
  }
  // Box with clipped corners and an optional tapered top (tx, tz scale it; sz shifts it forward).
  box(w, h, d, x, y, z, col, o = {}) {
    const mn = Math.min(w, h, d), big = !this.plain && mn > 0.09 && Math.min(w, d) > 0.16, tx = o.tx ?? 1, tz = o.tz ?? 1, sz = o.sz || 0;
    this.add(this.mk(() => {
      if (big) return loft(cut(w, d, o.cut ?? (Math.min(w, d) > 0.6 ? 0.16 : 0.2)), [[-h / 2], [h / 2, tx, tz, sz]], { bevel: Math.min(0.1, mn * 0.16) });
      const g = new THREE.BoxGeometry(w, h, d).toNonIndexed(), p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * tx); p.setZ(i, p.getZ(i) * tz + sz); } return g;
    }), col, { ...o, x, y: y + h / 2, z });
    // Large flat roofs get one inset deck and a vent, laid out on the centre line.
    const c = this.c, tw = w * tx, td = d * tz; if (big && !o.bare && !o.mirror && !o.rx && !o.ry && !o.rz && tw * td > 1.6 && (col === c.hull || col === c.hull2)) { this.box(tw * 0.62, 0.05, td * 0.62, x, y + h, z + sz, col === c.hull ? c.hull2 : c.hull, { bare: 1 }); for (let i = -1; i < 2; i++) this.box(tw * 0.26, 0.03, td * 0.05, x, y + h + 0.05, z + sz - td * (0.16 + i * 0.075), c.dark, { bare: 1 }); }
    return this;
  }
  cyl(r0, r1, h, x, y, z, col, o = {}) {
    const n = Math.max(o.n || 18, 3), N = this.distant ? Math.min(n, r0 > 0.45 ? 12 : 7) : n >= 10 ? Math.max(n, r0 > 0.6 ? 32 : 16) : n, bv = Math.min(0.07, h * 0.18, Math.max(r0, r1) * 0.14), ok = !this.distant && r1 > 0.04 && r0 > 0.02;
    return this.add(this.mk(() => ok ? loft(Array.from({ length: N }, (_, i) => { const a = (i + 0.5) / N * 6.283185; return [Math.cos(a) * r0, Math.sin(a) * r0]; }), [[-h / 2], [h / 2, r1 / r0]], { bevel: bv, round: N >= 10 }) : new THREE.CylinderGeometry(r1, r0, h, this.distant ? N : Math.max(n, 8)).toNonIndexed()), col, { smooth: !ok, ...o, x, y: y + (o.rx || o.rz ? 0 : h / 2), z });
  }
  tube(r, len, x, y, z, col, o = {}) { const e = o.rx ?? Math.PI / 2; return this.cyl(r, o.r1 ?? r, len, x, y + Math.cos(e) * len / 2, z + Math.sin(e) * len / 2, col, { n: 12, ...o, rx: e }); }
  // Artillery piece: sleeve, recoil ring, tapering barrel and muzzle brake, raised by `el` radians.
  gun(r, len, x, y, z, el = 0, o = {}) {
    if (this.cur.name[0] === 't') return this.aim(y, z, el, () => this.gun(r, len, x, y, z, el, o));
    this.muz(x, y + Math.sin(el) * len, z + Math.cos(el) * len, o.mirror);
    const c = this.c, rx = Math.PI / 2 - el, at = (t, q, l, col, x1 = {}) => this.tube(r * q, len * l, x, y + Math.sin(el) * len * t, z + Math.cos(el) * len * t, col, { rx, mirror: o.mirror, ...x1 });
    at(0, 0.95, 0.97, c.gun, { r1: r * 0.78 }); at(0, 1.6, 0.34, c.hull2, { r1: r * 1.35, n: 8 }); at(0.36, 1.2, 0.2, c.dark, { r1: r * 1.05 }); at(0.85, 1.32, 0.14, c.dark, { n: 8 }); at(0.985, 0.7, 0.02, 0x050505); return this;
  }
  ball(r, x, y, z, col, o = {}) { return this.add(this.mk(() => { const g = new THREE.SphereGeometry(r, o.n || 14, o.m || 10); if (o.sy) g.scale(1, o.sy, 1); return g.toNonIndexed(); }), col, { smooth: true, ...o, x, y, z }); }
  finish(def) {
    const parts = Object.values(this.parts).filter(p => p.pos.length).map(p => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(p.nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(p.col, 3)); g.setAttribute('aAux', new THREE.Float32BufferAttribute(p.aux, 2));
      return { name: p.name, pivot: p.pivot, off: p.off, el: p.el, muz: p.muz, parent: p.parent, geo: g };
    });
    let top = 0; for (const p of Object.values(this.parts)) for (let i = 1; i < p.pos.length; i += 3) top = Math.max(top, p.pos[i] + p.pivot[1]);
    return { parts, top: Math.max(top, def.h) };
  }
}

// ---- shared bodies --------------------------------------------------------
// Reverse-jointed walker legs: thigh forward, shin back, splayed toes.
function legs(k, w, h, t, foot = 1.5) {
  const c = k.c, a = k.f === 'a';
  for (const s of [-1, 1]) {
    k.part(s < 0 ? 'legL' : 'legR', s * w, h, 0); const X = { axis: 'x', bevel: t * 0.12 }, half = t * 0.5;
    k.cyl(t * 0.55, t * 0.55, t * 1.1, 0, 0, 0, c.gun, { rz: Math.PI / 2 });
    k.plate([[-0.42 * t, 0.12 * h], [0.5 * t, 0.1 * h], [1.15 * t, -0.42 * h], [0.75 * t, -0.52 * h], [0.1 * t, -0.42 * h]], [[-half], [half]], 0, 0, 0, c.hull2, X);
    k.plate([[0.2 * t, 0.02 * h], [0.62 * t, 0.05 * h], [1.3 * t, -0.36 * h], [1.0 * t, -0.44 * h]], [[-half * 0.75], [half * 0.75]], 0, 0, t * 0.1, a ? c.hull : TEAM, X);
    k.cyl(t * 0.34, t * 0.34, t * 1.2, 0, -h * 0.46, t * 0.85, c.dark, { rz: Math.PI / 2 });
    k.plate([[1.05 * t, -0.42 * h], [0.55 * t, -0.42 * h], [-0.42 * t, -0.86 * h], [0.1 * t, -0.9 * h]], [[-half * 0.72], [half * 0.72]], 0, 0, 0, c.hull, X).tube(t * 0.09, h * 0.4, t * 0.3, -h * 0.86, t * 0.3, c.gun, { rx: 0.42, mirror: true });
    k.plate(sym([[0.18 * t, foot * t * 0.75], [0.6 * t, foot * t * 0.62], [0.5 * t, -0.1 * t], [0.36 * t, -foot * t * 0.55]]), [[0], [h * 0.13, 0.72, 0.7]], 0, -h, 0, c.hull2, { bevel: t * 0.08 }).box(t * 0.5, h * 0.1, t * 0.5, 0, -h * 0.93, -t * 0.12, c.dark, { bare: 1 });
  }
}
function walker(k, o) {
  const c = k.c, s = o.s || 1, hip = 0.78 * s, W = (o.w || 0.75) * s, H = (o.h || 0.6) * s, a = k.f === 'a', B = 0.035 * s;
  legs(k, 0.29 * s * (o.stance || 1), hip, 0.22 * s * (o.leg || 1));
  k.part('body').box(W * 0.6, 0.18 * s, 0.42 * s, 0, hip - 0.1 * s, 0, c.dark, { tx: 1.1 }).box(W * 0.24, 0.24 * s, 0.14 * s, 0, hip - 0.16 * s, 0.22 * s, c.hull2, { tx: 1.3, bare: 1 });
  k.part('turret0', 0, hip + 0.06 * s, 0); k.cyl(W * 0.3, W * 0.26, 0.1 * s, 0, 0, 0, c.gun);
  if (a) { // sloped cockpit wedge
    k.box(W * 0.8, H * 0.86, 0.5 * s, 0, 0.05 * s, 0, c.dark, { tx: 0.9, tz: 0.9, bare: 1 });
    k.plate([[0.07 * W, 0.36 * s], [0.26 * W, 0.4 * s], [0.5 * W, 0.18 * s], [0.52 * W, -0.16 * s], [0.38 * W, -0.32 * s], [0.07 * W, -0.32 * s]], [[H * 0.34, 0.94, 0.86], [H * 0.62, 1, 1], [H * 0.98, 0.92, 0.84, -0.02 * s]], 0, 0.05 * s, 0, c.hull, { mirror: true, bevel: B });
    k.plate([[0.1 * W, 0.34 * s], [0.4 * W, 0.24 * s], [0.4 * W, 0], [0.1 * W, 0]], [[0, 0.8, 0.8], [H * 0.3, 1, 1]], 0, 0.05 * s, 0, c.hull2, { mirror: true, bevel: B * 0.7 });
    k.plate([[0.17 * W, 0.2 * s], [0.38 * W, 0.08 * s], [0.38 * W, -0.2 * s], [0.17 * W, -0.2 * s]], [[0], [0.03 * s, 0.94]], 0, H * 0.98 + 0.05 * s, -0.03 * s, TEAM, { mirror: true, bevel: 0.01 * s });
    k.plate(sym([[0.05 * s, 0.2 * s], [0.12 * s, 0.08 * s], [0.1 * s, -0.16 * s]]), [[0], [0.14 * s], [0.24 * s, 0.6, 0.6, -0.03 * s]], 0, H * 0.88, 0.14 * s, c.hull, { bevel: 0.02 * s }).box(0.16 * s, 0.045 * s, 0.05 * s, 0, H * 0.88 + 0.09 * s, 0.29 * s, c.glow, { glow: 2.2, bare: 1 }).cyl(0.014 * s, 0.008 * s, 0.42 * s, W * 0.26, H, -0.2 * s, c.gun);
  } else { // hunched, prow-chested brute
    k.box(W * 0.9, H * 0.9, 0.56 * s, 0, 0.04 * s, 0, c.dark, { tx: 0.9, tz: 0.9, bare: 1 });
    k.plate([[0.06 * W, 0.44 * s], [0.3 * W, 0.46 * s], [0.6 * W, 0.2 * s], [0.62 * W, -0.16 * s], [0.44 * W, -0.38 * s], [0.06 * W, -0.36 * s]], [[H * 0.4, 0.92, 0.84], [H * 0.66, 1, 1], [H * 1.04, 0.94, 0.86, -0.04 * s]], 0, 0.04 * s, 0, c.hull, { mirror: true, bevel: B });
    k.plate([[0.08 * W, 0.42 * s], [0.42 * W, 0.28 * s], [0.42 * W, 0], [0.08 * W, 0]], [[0, 0.74, 0.76], [H * 0.36, 1, 1]], 0, 0.04 * s, 0, c.hull2, { mirror: true, bevel: B * 0.7 });
    k.plate([[0.2 * W, 0.24 * s], [0.46 * W, 0.08 * s], [0.46 * W, -0.06 * s], [0.2 * W, 0.06 * s]], [[0], [0.03 * s]], 0, H * 1.04 + 0.04 * s, 0, TEAM, { mirror: true, bevel: 0.01 * s }).box(W * 0.26, 0.03 * s, 0.16 * s, W * 0.31, H * 1.04 + 0.04 * s, -0.2 * s, c.dark, { mirror: true });
    k.plate(sym([[0.09 * s, 0.24 * s], [0.15 * s, 0.05 * s], [0.12 * s, -0.2 * s]]), [[0], [0.12 * s], [0.2 * s, 0.7, 0.66, -0.03 * s]], 0, H * 0.84, 0.24 * s, c.hull2, { bevel: 0.02 * s }).box(0.07 * s, 0.04 * s, 0.05 * s, 0.06 * s, H * 0.84 + 0.07 * s, 0.45 * s, c.glow, { mirror: true, glow: 2.6, ry: 0.35 }); for (const q of [-1, 0, 1]) k.box(W * 0.07, H * 0.16, 0.04 * s, q * W * 0.13, H * 0.26, 0.38 * s, c.dark);
  }
  // Power pack with a pair of exhausts.
  k.box(W * 0.6, H * 0.66, 0.24 * s, 0, H * 0.24, -0.4 * s, c.hull2, { tx: 0.8, bare: 1 }).cyl(0.055 * s, 0.065 * s, 0.26 * s, W * 0.2, H * 0.85, -0.45 * s, c.dark, { mirror: true, rx: -0.4 }).box(W * 0.34, 0.05 * s, 0.03 * s, 0, H * 0.52, -0.52 * s, c.glow, { glow: 0.9 });
  const ax = W / 2 + 0.15 * s, ay = H * 0.66;
  k.cyl(0.11 * s, 0.11 * s, 0.24 * s, ax - 0.1 * s, ay, 0, c.gun, { mirror: true, rz: Math.PI / 2 });
  k.plate(a ? [[-0.15 * s, 0.17 * s], [0.12 * s, 0.24 * s], [0.18 * s, 0.05 * s], [0.14 * s, -0.22 * s], [-0.13 * s, -0.18 * s]] : [[-0.15 * s, 0.28 * s], [0.1 * s, 0.34 * s], [0.24 * s, 0.02 * s], [0.12 * s, -0.24 * s], [-0.15 * s, -0.2 * s]], [[0, 0.86], [0.13 * s, 1], [0.26 * s, 0.5, 0.66]], ax + 0.03 * s, ay, 0, TEAM, { mirror: true, bevel: B * 0.8 }).box(0.16 * s, 0.24 * s, 0.2 * s, ax, ay - 0.24 * s, 0, c.hull2, { mirror: true });
  const g = o.gun, gy = ay - 0.24 * s;
  if (g === 'mg') k.aim(gy, 0, 0, () => { k.muz(ax, gy + 0.02 * s, 0.88 * s, 1).box(0.19 * s, 0.2 * s, 0.52 * s, ax, gy - 0.1 * s, 0.18 * s, c.gun, { mirror: true, tz: 0.8 }); for (const q of [-0.05, 0.05]) k.tube(0.028 * s, 0.46 * s, ax + q * s, gy + 0.02 * s, 0.4 * s, c.dark, { mirror: true }); });
  if (g === 'laser') k.aim(gy, 0, 0, () => k.muz(ax, gy, 0.8 * s, 1).box(0.18 * s, 0.2 * s, 0.56 * s, ax, gy - 0.1 * s, 0.18 * s, c.gun, { mirror: true, tz: 0.8 }).tube(0.055 * s, 0.32 * s, ax, gy, 0.42 * s, c.dark, { mirror: true }).tube(0.03 * s, 0.4 * s, ax, gy, 0.4 * s, 0xff5544, { mirror: true, glow: 1.2 }));
  if (g === 'rocket') k.aim(ay + 0.25 * s, 0, 0, () => { k.muz(ax + 0.04 * s, ay + 0.29 * s, 0.5 * s, 1).plate([[-0.42 * s, 0], [-0.36 * s, 0.34 * s], [0.4 * s, 0.38 * s], [0.46 * s, 0.05 * s], [0.3 * s, -0.03 * s]], [[-0.17 * s], [0.17 * s]], ax + 0.04 * s, ay + 0.1 * s, 0, c.hull, { axis: 'x', bevel: 0.03 * s }).plate([[-0.42 * s, 0], [-0.36 * s, 0.34 * s], [0.4 * s, 0.38 * s], [0.46 * s, 0.05 * s], [0.3 * s, -0.03 * s]], [[-0.17 * s], [0.17 * s]], -ax - 0.04 * s, ay + 0.1 * s, 0, c.hull, { axis: 'x', bevel: 0.03 * s }); for (const i of [-0.07, 0.07]) for (const j of [-0.07, 0.07]) k.tube(0.048 * s, 0.1 * s, ax + (0.04 + i) * s, ay + (0.29 + j) * s, 0.4 * s, 0xd9d2c0, { mirror: true, r1: 0.015 }); });
  if (g === 'plasma') k.gun(0.1 * s, 0.95 * s, ax, gy + 0.04 * s, 0, 0.12, { mirror: true });
  if (g === 'aa') k.aim(ay + 0.2 * s, 0, 0.45, () => { for (const q of [0, 0.22]) k.muz(ax + 0.03, ay + (0.32 + q) * s, 0.4 * s, 1).box(0.18 * s, 0.17 * s, 0.68 * s, ax + 0.03, ay + (0.05 + q) * s, 0, c.hull, { mirror: true, rx: -0.45 }).tube(0.055 * s, 0.14 * s, ax + 0.03, ay + (0.26 + q) * s, 0.27 * s, 0xf0e6c0, { mirror: true, r1: 0.01, rx: 1.12 }); });
  if (g === 'big') k.box(0.5 * s, 0.36 * s, 0.7 * s, 0, H * 0.9, -0.22 * s, c.hull2, { tx: 0.8 }).gun(0.12 * s, 1.75 * s, 0, H * 0.9 + 0.2 * s, -0.1 * s, 0.22);
  if (g === 'nano') nano(k, ax, gy - 0.1 * s, 0.1 * s, s);
}
function nano(k, x, y, z, s) { k.box(0.16 * s, 0.18 * s, 0.4 * s, x, y, z, k.c.gun, { mirror: true }).tube(0.09 * s, 0.22 * s, x, y + 0.09 * s, z + 0.18 * s, 0x4fd6ff, { mirror: true, r1: 0.04 * s, glow: 1 }); }

function tracks(k, W, L, h) {
  const c = k.c, a = k.f === 'a', w = W * 0.24, x = W * 0.5 - w, prof = [[-0.5 * L, h * 0.62], [-0.4 * L, h * 0.04], [0.36 * L, 0], [0.5 * L, h * 0.52], [0.46 * L, h * 0.86], [-0.46 * L, h * 0.92]];
  for (const q of [x, -x - w]) k.plate(prof, [[0], [w]], q, 0, 0, c.dark, { axis: 'x', bevel: 0.03 });
  const n = Math.round(L / (k.distant ? 0.34 : 0.17)); for (let i = 0; i <= n; i++) { const t = i / n - 0.5; k.box(w * 0.94, 0.03, 0.075, x + w / 2, h * 0.88, t * L * 0.9, c.gun, { mirror: true }); }
  for (let i = 0; i < 4; i++) { const t = (i + 0.5) / 4; k.box(w * 0.94, 0.03, 0.08, x + w / 2, h * (0.05 + t * 0.5), L * (0.37 + t * 0.12), c.gun, { mirror: true, rx: 0.9 }); }
  // Coloured fenders flank the turret, leaving the moving tread visible between them.
  for (const end of [-1, 1]) {
    const z = L * .305 * end, offset = x + w * .5;
    k.box(w * 1.04, .105, L * .275, offset, h * .94, z, TEAM, { mirror: true, tx: .86, tz: .84 });
    k.box(w * .86, .022, .048, offset, h * .94 + .105, z + L * .055 * end, a ? c.hull : c.dark, { mirror: true });
    k.box(w * .45, .048, .04, offset, h * .99, z + L * .13 * end, end > 0 ? c.glow : 0xff4c1e, { mirror: true, glow: 1.55 });
  }
  // Skirt armour: split plates, front one raked.
  const e = x + w - 0.02, sk = (pts, col) => { for (const q of [e, -e - 0.07]) k.plate(pts, [[0], [0.07]], q, 0, 0, col, { axis: 'x', bevel: 0.02 }); };
  sk([[0.47 * L, h * 0.92], [0.38 * L, h * 0.4], [0.16 * L, h * 0.3], [0.13 * L, h * 1.0]], a ? c.hull : c.hull2); sk([[0.11 * L, h * 1.0], [0.14 * L, h * 0.3], [-0.16 * L, h * 0.3], [-0.16 * L, h * 1.0]], TEAM); sk([[-0.18 * L, h * 1.0], [-0.18 * L, h * 0.3], [-0.4 * L, h * 0.4], [-0.47 * L, h * 0.94]], a ? c.hull : c.hull2);
}
function tank(k, o) {
  const c = k.c, W = o.W || 1.5, L = o.L || 2.1, h = o.th || 0.42, a = k.f === 'a';
  if (o.wheels) {
    for (const z of [-0.34, 0, 0.34]) k.cyl(0.25, 0.25, 0.2, W * 0.44, 0.25, z * L, c.dark, { rz: Math.PI / 2, mirror: true, n: 18 }).cyl(0.13, 0.11, 0.24, W * 0.44, 0.25, z * L, c.hull2, { rz: Math.PI / 2, mirror: true, n: 8 });
    k.plate(sym([[W * 0.14, L * 0.54], [W * 0.36, L * 0.3], [W * 0.38, -L * 0.4], [W * 0.26, -L * 0.5]]), [[0, 0.8, 0.86], [0.16, 1, 1], [0.32, 0.72, 0.74, -L * 0.06]], 0, 0.24, 0, c.hull, { bevel: 0.03 }).plate(sym([[W * 0.08, L * 0.12], [W * 0.17, 0], [W * 0.17, -L * 0.3]]), [[0], [0.05, 0.85]], 0, 0.55, 0, TEAM, { bevel: 0.015 }).box(W * 0.4, 0.05, 0.05, 0, 0.42, L * 0.45, 0xfff2c8, { glow: 0.9 });
  } else {
    tracks(k, W, L, h); const x = W * 0.3;
    k.plate(sym(a ? [[x * 0.45, L * 0.52], [x, L * 0.4], [x, -L * 0.42], [x * 0.8, -L * 0.48]] : [[x * 0.95, L * 0.5], [x, L * 0.36], [x, -L * 0.44], [x * 0.75, -L * 0.5]]), [[0, 1, 0.8], [h * 0.45, 1, 1], [h * 1.05, a ? 0.86 : 0.95, 0.78, -L * 0.04]], 0, h * 0.25, 0, c.hull, { bevel: 0.035 });
    k.plate(sym(a ? [[0.02, L * 0.46], [x * 0.5, L * 0.22], [x * 0.42, L * 0.16], [0.02, L * 0.36]] : [[x * 0.2, L * 0.4], [x * 0.3, L * 0.2], [x * 0.12, L * 0.2]]).slice(0), [[0], [0.04]], 0, h * 0.98, -0.02, TEAM, { bevel: 0.012 });
    k.box(0.16, 0.05, 0.05, x * 0.72, h * 0.9, L * 0.4, 0xfff2c8, { mirror: true, glow: 1.1 }).box(x * 1.2, 0.04, L * 0.16, 0, h * 1.3, -L * 0.33, c.dark); for (let i = 0; i < 3; i++) k.box(x * 1.05, 0.03, 0.03, 0, h * 1.3 + 0.03, -L * (0.28 + i * 0.05), c.gun); k.box(0.1, 0.05, 0.04, x * 0.7, h * 0.95, -L * 0.47, c.glow, { mirror: true, glow: 1.4 });
  }
  const y = o.wheels ? 0.56 : h * 1.3;
  k.part('turret0', 0, y, o.tz || 0); const t = o.t || 0.8, g = o.gs || 1; k.cyl(t * 0.4, t * 0.4, 0.07, 0, -0.03, 0, c.dark);
  const shell = (w, l, hh, top = 0.66) => k.plate(sym(a ? [[w * 0.16, l * 0.62], [w * 0.5, l * 0.16], [w * 0.52, -l * 0.18], [w * 0.36, -l * 0.52]] : [[w * 0.3, l * 0.5], [w * 0.56, l * 0.32], [w * 0.5, -l * 0.3], [w * 0.38, -l * 0.55]]), [[0, 0.86, 0.86], [hh * 0.42, 1, 1], [hh, top, top, -l * 0.05]], 0, 0.02, -0.03, c.hull, { bevel: 0.03 * Math.min(1.6, g) });
  if (o.gun === 'cannon') {
    const hh = 0.42 * g; shell(t * 1.06, t * 1.32, hh, a ? 0.6 : 0.72);
    k.plate(a ? [[0.02, t * 0.3], [t * 0.13, t * 0.16], [t * 0.1, -t * 0.5], [0.02, -t * 0.56]] : [[0, t * 0.26], [t * 0.12, t * 0.2], [t * 0.12, -t * 0.42], [0, -t * 0.42]], [[0], [0.05 * g, 0.92]], t * 0.12, hh + 0.01, -t * 0.02, TEAM, { mirror: true, bevel: 0.012 }).cyl(t * 0.12, t * 0.1, 0.07 * g, 0, hh, -t * 0.22, c.dark).box(t * 0.09, 0.07 * g, 0.05, t * 0.03, hh + 0.05 * g, -t * 0.08, c.glow, { glow: 1.6 });
    k.box(t * 0.05, 0.02, t * 1.0, 0, hh + 0.012, -t * 0.1, c.dark, { bare: 1 }).plate(a ? [[t * 0.3, t * 0.52], [t * 0.62, t * 0.12], [t * 0.62, -t * 0.22], [t * 0.46, -t * 0.22], [t * 0.44, t * 0.12]] : [[t * 0.36, t * 0.62], [t * 0.68, t * 0.42], [t * 0.62, -t * 0.12], [t * 0.46, -t * 0.12], [t * 0.44, t * 0.36]], [[0, 0.97, 0.97], [hh * 0.36, 1, 1], [hh * 0.62, 0.93, 0.93]], 0, 0.05 * g, 0, c.hull2, { mirror: true, bevel: 0.02 * g });
    for (let i = 0; i < 3; i++) k.tube(0.028 * g, 0.09 * g, t * (0.5 - i * 0.05), 0.3 * g, t * (0.02 + i * 0.09), c.dark, { mirror: true, rx: 0.9 });
    k.box(t * 0.62, 0.2 * g, t * 0.26, 0, 0.12 * g, -t * 0.72, c.hull2, { bare: 1 }).box(t * 0.44, 0.24 * g, t * 0.26, 0, 0.07 * g, t * 0.5, c.hull2, { tx: 0.8, bare: 1 }).cyl(0.01, 0.006, 0.7 * g, -t * 0.3, hh * 0.9, -t * 0.5, c.gun);
    const n = o.n || 1; for (let i = 0; i < n; i++) k.gun(0.062 * g, (o.bl || 1.1) + 0.2, n > 1 ? (i - (n - 1) / 2) * 0.3 * g : 0, 0.2 * g, t * 0.5, 0.03);
  } else if (o.gun === 'light') { shell(t, t * 1.3, 0.26); k.box(t * 0.3, 0.04, t * 0.42, 0, 0.27, -0.06, TEAM).gun(0.038, 0.72, t * 0.2, 0.13, t * 0.36, 0, { mirror: true }); }
  else if (o.gun === 'arty') k.plate(sym([[t * 0.5, t * 0.5], [t * 0.55, -t * 0.4], [t * 0.36, -t * 0.7]]), [[0], [0.2, 0.92]], 0, 0, -0.1, c.hull2, { bevel: 0.03 }).plate([[-0.62, 0.1], [0.32, 0.1], [0.12, 0.62], [-0.4, 0.72]], [[-0.06], [0.06]], t * 0.4, 0, -0.1, c.hull, { axis: 'x', bevel: 0.02 }).plate([[-0.62, 0.1], [0.32, 0.1], [0.12, 0.62], [-0.4, 0.72]], [[-0.06], [0.06]], -t * 0.4, 0, -0.1, c.hull, { axis: 'x', bevel: 0.02 }).gun(0.115, 2.2, 0, 0.42, -0.5, 0.42).box(t * 0.17, 0.05, 0.5, t * 0.4, 0.69, -0.25, TEAM, { mirror: true, rx: 0.2 }).tube(0.05, 0.7, t * 0.16, 0.24, -0.3, c.gun, { mirror: true, rx: 1.15 });
  else if (o.gun === 'missile') { k.box(0.42, 0.34, 0.5, 0, 0, 0, c.hull2, { tx: 0.8 }).box(0.44, 0.16, 0.06, 0, 0.62, -0.2, c.glow, { glow: 0.5 }).box(0.5, 0.24, 0.1, 0, 0.58, -0.26, c.hull2); k.aim(0.4, -0.1, 0.3, () => { k.muz(t * 0.38, 0.66, 0.6, 1).box(t * 0.42, 0.42, 1.05, t * 0.38, 0.22, 0, c.hull, { mirror: true, rx: -0.3 }).box(t * 0.34, 0.06, 0.6, t * 0.38, 0.66, -0.13, TEAM, { mirror: true, rx: -0.3 }); for (const i of [-0.09, 0.09]) for (const j of [-0.09, 0.09]) k.tube(0.065, 0.12, t * 0.38 + i, 0.58 + j, 0.48, 0xe9dfc4, { mirror: true, rx: 1.27, r1: 0.02 }); }); }
  else if (o.gun === 'launcher') { k.box(0.6, 0.36, 0.6, 0, 0, -0.25, c.dark).aim(0.35, -0.5, 0.42, () => { k.box(1.15, 0.5, 1.6, 0, 0.35, -0.15, c.hull, { rx: -0.42, bare: 1 }).box(1.0, 0.06, 0.9, 0, 0.86, -0.36, TEAM, { rx: -0.42 }).tube(0.07, 0.75, 0.3, 0.15, 0.1, c.gun, { mirror: true, rx: 0.9 }); for (const i of [-0.4, -0.133, 0.133, 0.4]) for (const j of [0, 0.23]) k.muz(i, 0.85 + j * 0.9, 0.7 - j * 0.4).tube(0.1, 0.06, i, 0.8 + j * 0.9, 0.62 - j * 0.4, 0x0c0b0a, { rx: 1.15 }).tube(0.07, 0.1, i, 0.8 + j * 0.9, 0.6 - j * 0.4, 0xd8482e, { rx: 1.15, r1: 0.02 }); }); }
  else if (o.gun === 'nano') { shell(t * 1.05, t * 1.2, 0.4); k.box(t * 0.5, 0.06, t * 0.3, 0, 0.42, -0.1, TEAM); nano(k, t * 0.46, 0.18, 0.25, 1.3); k.tube(0.05, 0.8, 0, 0.42, 0, 0xffb52a, { rx: 0.9 }); }
}
function plane(k, o) {
  const c = k.c, L = o.L, W = o.W, a = k.f === 'a', y = 0.12, ch = (o.chord || 0.34) * L, f = L * 0.1, e = o.eng || 1;
  k.plate(sym([[0.012 * L, L * 0.66], [f * 0.5, L * 0.36], [f, L * 0.05], [f * 1.05, -L * 0.34], [f * 0.7, -L * 0.5]]), [[0, 0.7, 0.92], [L * 0.05, 1, 1], [L * 0.12, 0.5, 0.8, -L * 0.03]], 0, y - L * 0.02, 0, c.hull, { bevel: L * 0.012 });
  k.plate(sym([[0.01, L * 0.38], [f * 0.36, L * 0.26], [f * 0.36, L * 0.08], [0.02, L * 0.02]]), [[0], [L * 0.06, 0.5, 0.72, -L * 0.01]], 0, y + L * 0.07, 0, a ? 0x0b2a3c : 0x3a1606, { bevel: L * 0.01, glow: 0.25 });
  const wing = a ? [[f * 0.8, ch * 0.75], [W * 0.5, -ch * 0.62], [W * 0.5, -ch * 0.86], [W * 0.3, -ch * 0.62], [f * 0.8, -ch * 0.8]] : [[f * 0.8, ch * 0.35], [W * 0.38, ch * 0.22], [W * 0.5, ch * 0.72], [W * 0.46, -ch * 0.25], [W * 0.2, -ch * 0.62], [f * 0.8, -ch * 0.7]]; // Accord delta, Dominion forward sweep
  k.plate(wing, [[0], [0.07]], 0, y + L * 0.02, -L * 0.08, a ? c.hull : c.hull2, { mirror: true, bevel: 0.022 });
  k.plate(a ? [[W * 0.36, -ch * 0.08], [W * 0.5, -ch * 0.62], [W * 0.5, -ch * 0.86], [W * 0.38, -ch * 0.7]] : [[W * 0.36, ch * 0.18], [W * 0.5, ch * 0.72], [W * 0.46, -ch * 0.25], [W * 0.36, -ch * 0.38]], [[0], [0.03]], 0, y + L * 0.02 + 0.065, -L * 0.08, TEAM, { mirror: true, bevel: 0.01 });
  k.plate([[-L * 0.52, L * 0.24], [-L * 0.42, L * 0.24], [-L * 0.28, 0], [-L * 0.48, 0]], [[-0.025], [0.025]], f * 0.75, y + L * 0.05, 0, TEAM, { axis: 'x', bevel: 0.01 }).plate([[-L * 0.52, L * 0.24], [-L * 0.42, L * 0.24], [-L * 0.28, 0], [-L * 0.48, 0]], [[-0.025], [0.025]], -f * 0.75, y + L * 0.05, 0, TEAM, { axis: 'x', bevel: 0.01 });
  for (let i = 0; i < e; i++) { const x = f * 0.62 + i * W * 0.15; k.tube(L * 0.05, L * 0.3, x, y + L * 0.02, -L * 0.64, c.dark, { mirror: true }).tube(L * 0.036, 0.05, x, y + L * 0.02, -L * 0.665, a ? 0x66ccff : 0xffaa55, { mirror: true, glow: 1.8 }); if (i) k.box(L * 0.12, L * 0.09, L * 0.34, x, y, -L * 0.2, c.hull2, { mirror: true, tz: 0.8 }); }
  if (o.pods) k.cyl(W * 0.12, W * 0.12, 0.18, W * 0.34, 0.06, 0.1, c.hull2, { mirror: true, n: 24 }).cyl(W * 0.092, W * 0.092, 0.05, W * 0.34, 0.215, 0.1, c.dark, { mirror: true, n: 24 }).cyl(W * 0.04, W * 0.04, 0.05, W * 0.34, 0.24, 0.1, c.glow, { mirror: true, glow: 1.2 });
  if (o.nano) nano(k, L * 0.12, -0.08, L * 0.15, 1.3);
  if (o.guns) { k.part('turret0', 0, 0, L * 0.25); k.box(0.3, 0.2, 0.4, 0, -0.15, 0, c.dark).aim(-0.05, 0, 0, () => k.muz(0.1, -0.05, 0.72, 1).tube(0.05, 0.6, 0.1, -0.05, 0.1, c.gun, { mirror: true })); }
}
function hull(k, L, W, h) {
  const c = k.c, p = sym([[0.02 * W, L * 0.54], [W * 0.26, L * 0.34], [W * 0.46, L * 0.08], [W * 0.5, -L * 0.2], [W * 0.4, -L * 0.47]]);
  k.plate(p, [[0, 0.7, 0.9], [h * 0.45, 0.9, 0.97], [h, 1, 1]], 0, -h * 0.35, 0, c.hull, { bevel: 0.05 }).plate(p, [[0], [h * 0.14]], 0, h * 0.18, 0, TEAM, { bevel: 0.02 }).plate(p, [[0], [0.05]], 0, h * 0.63, -L * 0.01, c.hull2, { bevel: 0.02 });
  k.plate(sym([[W * 0.1, L * 0.36], [W * 0.3, L * 0.1], [W * 0.36, -L * 0.2], [W * 0.28, -L * 0.42]]), [[0], [0.05]], 0, h * 0.68, 0, c.dark, { bevel: 0.015 });
}
function gunTurret(k, name, x, y, z, s, n = 2, len = 1.3) {
  k.part(name, x, y, z).plate(sym([[0.24 * s, 0.52 * s], [0.44 * s, 0.2 * s], [0.42 * s, -0.4 * s], [0.26 * s, -0.55 * s]]), [[0], [0.2 * s, 1, 1], [0.42 * s, 0.66, 0.7, -0.04 * s]], 0, 0, 0, k.c.hull, { bevel: 0.03 * s }).box(0.3 * s, 0.04 * s, 0.4 * s, 0, 0.42 * s, -0.08 * s, TEAM);
  for (let i = 0; i < n; i++) k.gun(0.065 * s, len * s, (i - (n - 1) / 2) * 0.28 * s, 0.22 * s, 0.35 * s, 0.1);
}
// Foundation: clipped deck with a dark plinth and a running light on each corner.
function pad(k, w, h = 0.35) { const c = k.c; k.box(w * 1.02, h + 1.1, w * 1.02, 0, -1.2, 0, c.dark, { cut: 0.2, bare: 1 }).box(w * 0.94, 0.14, w * 0.94, 0, h - 0.12, 0, c.hull2, { cut: 0.2, bare: 1 }); for (const z of [-1, 1]) k.box(w * 0.1, 0.03, 0.05, w * 0.36, h + 0.01, z * w * 0.36, c.glow, { mirror: true, ry: z * 0.785, glow: 1.1 }); }
// Curved mesh antenna with a feed horn, facing +z.
function dish(k, s, c) {
  for (let i = -3; i <= 3; i++) k.box(0.3 * s, (1.05 - Math.abs(i) * 0.09) * s, 0.07 * s, i * 0.28 * s, -0.5 * s, (Math.abs(i) ** 1.7) * 0.05 * s, Math.abs(i) === 2 ? TEAM : c.hull, { ry: -i * 0.17, bare: 1 });
  k.box(1.9 * s, 0.08 * s, 0.08 * s, 0, -0.04 * s, -0.07 * s, c.gun).tube(0.035 * s, 0.75 * s, 0, -0.3 * s, 0, c.gun, { rx: -0.25 }).box(0.2 * s, 0.16 * s, 0.14 * s, 0, -0.2 * s, 0.72 * s, c.glow, { glow: 1.5 });
}
function lab(k, o = {}) {
  const c = k.c, adv = o.adv, h = o.h || 2.4, a = k.f === 'a';
  k.box(7, 1.35, 7, 0, -1.2, 0, c.dark, { cut: 0.1, bare: 1 });
  const side = a ? [[-3.1, 0], [-3.1, h * 0.7], [-2.2, h], [0.7, h], [2.6, h * 0.42], [2.9, 0]] : [[-3.1, 0], [-3.2, h * 0.86], [-2.6, h], [1.4, h * 0.94], [2.3, h * 0.75], [2.9, 0]];
  for (const q of [1, -1]) { const X = (x, w) => q > 0 ? x : -x - w; // sloping side halls
    k.plate(side, [[0], [1.5]], X(1.75, 1.5), 0.1, 0, c.hull, { axis: 'x', bevel: 0.09 }).plate(side.map(([z, y]) => [z * 0.92, y * 0.9]), [[0], [0.22]], X(3.2, 0.22), 0.1, 0, c.hull2, { axis: 'x', bevel: 0.05 });
    k.box(0.9, 0.08, 2.4, q * 2.5, h + 0.08, -0.85, TEAM).box(0.07, 0.07, 4.3, q * 1.73, h * 0.36, -0.3, c.glow, { glow: 1.3 }).box(0.26, 0.24, 0.4, q * 1.62, h * 0.66, 0.2, c.gun).tube(0.07, 0.3, q * 1.48, h * 0.72, 0.2, 0x4fd6ff, { ry: -q * 1.2, glow: 1.2 }); }
  k.plate(sym([[2, 0.75], [2, -0.6], [1.5, -0.95]]), [[0], [h * 0.55], [h * 0.86, 0.86, 0.6, -0.1]], 0, 0.1, -2.5, c.hull2, { bevel: 0.08 }).box(3.2, 0.06, 4.6, 0, 0.14, 0.7, 0x15181b, { bare: 1 }).box(1.6, 0.1, 0.1, 0, h * 0.5, -1.72, c.glow, { glow: 1.2 });
  for (let i = 0; i < 4; i++) k.box(0.7 - i * 0.1, 0.03, 0.09, 0, 0.21, 0.4 + i * 0.75, 0xffb52a, { glow: 0.7 });
  for (const z of [-2.1, -1.5]) k.cyl(0.24, 0.2, 0.5, 2.55, h * 0.95, z - 0.3, c.dark, { mirror: true });
  if (adv) k.box(1.1, 0.8, 1.3, 2.5, h, 0, c.hull2, { mirror: true, tx: 0.6, tz: 0.6 }).cyl(0.08, 0.04, 2.2, 0, h * 0.75, -2.6, c.gun).ball(0.16, 0, h * 0.75 + 2.2, -2.6, c.glow, { glow: 1.8 });
}

// ---- the catalogue ---------------------------------------------------------
const B = {
  com(k) {
    const c = k.c, a = k.f === 'a'; legs(k, 0.42, 1.15, 0.38, 1.4);
    k.part('body').box(0.9, 0.24, 0.6, 0, 1.05, 0, c.dark).box(0.4, 0.34, 0.2, 0, 0.98, 0.32, c.hull2, { tx: 1.3, bare: 1 });
    k.part('turret0', 0, 1.3, 0);
    k.plate(sym(a ? [[0.2, 0.6], [0.58, 0.3], [0.66, -0.15], [0.42, -0.45]] : [[0.14, 0.68], [0.66, 0.34], [0.74, -0.15], [0.5, -0.48]]), [[0, 0.62, 0.66], [0.42, 1, 1], [0.72, 0.96, 0.9, -0.04], [0.98, 0.56, 0.5, -0.1]], 0, 0, 0, c.hull, { bevel: 0.05 });
    k.plate([[0.05, 0.42], [0.3, 0.16], [0.42, -0.2], [0.2, -0.26], [0.05, 0.1]], [[0], [0.05, 0.94]], 0, 0.84, -0.03, TEAM, { mirror: true, bevel: 0.015, rx: 0.12 }).cyl(0.13, 0.11, 0.08, 0, 0.5, 0.52, c.glow, { rx: 1.35, glow: 2, n: 6 }).cyl(0.18, 0.18, 0.06, 0, 0.49, 0.5, c.dark, { rx: 1.35, n: 6 });
    k.plate(sym([[0.09, 0.26], [0.2, 0.08], [0.17, -0.2]]), [[0], [0.2, 1], [0.34, 0.55, 0.6, -0.04]], 0, 0.92, 0.02, c.hull2, { bevel: 0.03 }).box(0.3, 0.06, 0.07, 0, 1.03, 0.2, c.glow, { glow: 2.2, bare: 1 });
    k.box(0.8, 0.8, 0.36, 0, 0.12, -0.55, c.dark, { tx: 0.8, bare: 1 }).cyl(0.1, 0.12, 0.42, 0.28, 0.86, -0.62, c.hull2, { mirror: true, rx: -0.4 }).box(0.4, 0.06, 0.04, 0, 0.55, -0.72, c.glow, { glow: 1.3 });
    k.plate([[-0.26, 0.34], [0.14, 0.46], [0.34, 0.06], [0.22, -0.38], [-0.22, -0.32]], [[0, 0.84], [0.24, 1], [0.46, 0.52, 0.66]], 0.96, 0.46, 0, TEAM, { mirror: true, bevel: 0.04 }).box(0.28, 0.5, 0.32, 0.95, 0, 0.05, c.hull2, { mirror: true });
    k.aim(0.05, 0, 0, () => k.muz(0.95, 0.05, 1.28).box(0.36, 0.36, 0.9, 0.95, -0.14, 0.38, c.hull, { tz: 0.8 }).tube(0.14, 0.45, 0.95, 0.05, 0.78, c.dark, { n: 8 }).tube(0.09, 0.06, 0.95, 0.05, 1.21, 0xffa52a, { glow: 2.2 }));
    k.box(0.3, 0.3, 0.7, -0.95, -0.1, 0.32, c.hull, { tz: 0.8 }).tube(0.1, 0.4, -0.95, 0.06, 0.62, 0x4fd6ff, { r1: 0.05, glow: 1.3 });
    k.cyl(0.025, 0.012, 0.8, 0.35, 0.85, -0.5, c.gun, { mirror: true });
  },
  mine(k) { const c = k.c; pad(k, 2.9, 0.3); k.cyl(1.0, 0.75, 0.7, 0, 0.3, 0, c.hull, { n: k.f === 'a' ? 10 : 6 }); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.785; k.box(0.3, 0.55, 0.3, Math.cos(a) * 1.15, 0.2, Math.sin(a) * 1.15, TEAM); } k.part('spin', 0, 1, 0).box(1.7, 0.14, 0.3, 0, 0, 0, c.gun).box(0.3, 0.14, 1.7, 0, 0, 0, c.gun).cyl(0.3, 0.2, 0.4, 0, 0.02, 0, c.dark).ball(0.14, 0, 0.46, 0, c.glow, { glow: 1 }); },
  deepmine(k) { B.mine(k); const c = k.c; k.part('body').box(0.5, 1.9, 0.5, 1.05, 0.2, 1.05, c.hull2, { tx: 0.6, tz: 0.6 }).box(0.5, 1.9, 0.5, -1.05, 0.2, 1.05, c.hull2, { tx: 0.6, tz: 0.6 }).box(0.5, 1.9, 0.5, 1.05, 0.2, -1.05, c.hull2, { tx: 0.6, tz: 0.6 }).box(0.5, 1.9, 0.5, -1.05, 0.2, -1.05, c.hull2, { tx: 0.6, tz: 0.6 }).cyl(0.5, 0.5, 0.1, 0, 0.95, 0, 0xff8a2a, { glow: 1.2 }); },
  solar(k) {
    const c = k.c; pad(k, 3.4, 0.2); k.cyl(0.8, 0.5, 0.8, 0, 0.2, 0, c.hull2, { n: 8 }).ball(0.34, 0, 1.05, 0, c.glow, { glow: 0.8 });
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2, s = Math.sin(a), q = Math.cos(a); const o = { ry: a }; const t = new THREE.BoxGeometry(2.3, 0.1, 1.45); t.rotateX(-0.42); t.rotateY(a); t.translate(s * 1.5, 0.75, q * 1.5); k.add(t, 0x0b1f4a); for (let j = -1; j < 2; j++) { const l = new THREE.BoxGeometry(0.03, 0.02, 1.4); l.translate(j * 0.6, 0.06, 0); l.rotateX(-0.42); l.rotateY(a); l.translate(s * 1.5, 0.75, q * 1.5); k.add(l, 0x7f9cc8); } const f = new THREE.BoxGeometry(2.45, 0.08, 1.6); f.rotateX(-0.42); f.rotateY(a); f.translate(s * 1.5, 0.68, q * 1.5); k.add(f, c.hull); const b = new THREE.BoxGeometry(2.45, 0.13, 0.16); b.rotateY(a); b.translate(s * 2.22, 1.08, q * 2.22); k.add(b, TEAM); }
  },
  wind(k) { const c = k.c; pad(k, 2, 0.25); k.cyl(0.28, 0.12, 4.4, 0, 0.2, 0, c.hull, { n: 8 }).box(0.9, 0.3, 0.9, 0, 0.25, 0, TEAM, { tx: 0.6, tz: 0.6 }); k.part('yaw', 0, 4.6, 0).box(0.34, 0.34, 0.9, 0, -0.17, -0.1, c.hull2).box(0.05, 0.5, 0.4, 0, 0, -0.65, TEAM); k.part('rotor', 0, 4.6, 0.42).ball(0.17, 0, 0, 0, c.dark); for (let i = 0; i < 3; i++) { const g = new THREE.BoxGeometry(0.26, 1.7, 0.05); g.translate(0, 0.95, 0); g.rotateZ(i * Math.PI * 2 / 3); k.add(g, 0xdfe4e8); } },
  tidal(k) { const c = k.c; k.box(2.6, 1.5, 2.6, 0, -1, 0, c.hull2, { tx: 0.85, tz: 0.85 }).box(2.1, 0.15, 2.1, 0, 0.5, 0, TEAM).cyl(0.6, 0.5, 0.8, 0, 0.6, 0, c.hull); k.part('spin', 0, 1.4, 0).box(2.8, 0.2, 0.25, 0, 0, 0, c.gun).box(0.25, 0.2, 2.8, 0, 0, 0, c.gun).ball(0.25, 0, 0.2, 0, c.glow, { glow: 1 }); },
  geo(k) { const c = k.c; pad(k, 4.8, 0.4); k.cyl(1.7, 1.1, 1.9, 0, 0.3, 0, c.hull, { n: 12 }).cyl(1.12, 1.25, 0.4, 0, 2.2, 0, TEAM, { n: 12 }).cyl(0.95, 0.95, 0.1, 0, 2.52, 0, 0xff8a3a, { glow: 1.4 }); for (let i = 0; i < 4; i++) { const a = i * 1.571 + 0.785; k.cyl(0.42, 0.36, 1.3, Math.cos(a) * 2, 0.2, Math.sin(a) * 2, c.hull2); } },
  maker(k) { const c = k.c; pad(k, 2.8, 0.25); k.box(2, 0.8, 2, 0, 0.2, 0, c.hull, { tx: 0.8, tz: 0.8 }).cyl(0.5, 0.5, 0.75, 0, 1, 0, c.dark).cyl(0.36, 0.36, 0.06, 0, 1.75, 0, 0x9fc4ff, { glow: 1.5 }).box(0.3, 1.1, 0.3, 0.8, 0.2, 0.8, TEAM, { mirror: true }).box(0.3, 1.1, 0.3, 0.8, 0.2, -0.8, TEAM, { mirror: true }); },
  mstore(k) { const c = k.c; pad(k, 3.8, 0.3); k.box(3.1, 1.7, 3.1, 0, 0.2, 0, c.hull, { tx: 0.9, tz: 0.9 }).box(2.3, 0.25, 2.3, 0, 1.9, 0, c.dark).box(1.8, 0.14, 1.8, 0, 2.1, 0, 0x9aa7b5, { glow: 0.2 }).box(3.2, 0.35, 0.4, 0, 0.9, 1.3, TEAM).box(3.2, 0.35, 0.4, 0, 0.9, -1.3, TEAM); },
  estore(k) { const c = k.c; pad(k, 3.8, 0.3); for (const z of [-0.85, 0.85]) k.cyl(0.78, 0.78, 1.9, 0.85, 0.3, z, c.hull, { mirror: true }).ball(0.76, 0.85, 2.2, z, c.hull2, { mirror: true, sy: 0.4 }).cyl(0.8, 0.8, 0.3, 0.85, 1, z, 0xffd23a, { mirror: true, glow: 0.7 }); k.box(0.5, 1.2, 3, 0, 0.3, 0, TEAM); },
  fusion(k) { const c = k.c; pad(k, 5.8, 0.4); k.box(4.6, 1.2, 4.6, 0, 0.3, 0, c.hull2, { tx: 0.8, tz: 0.8 }).ball(1.6, 0, 1.7, 0, c.hull, { n: 14, m: 10 }).cyl(1.68, 1.68, 0.25, 0, 1.75, 0, c.glow, { glow: 1.6, n: 16 }); for (let i = 0; i < 4; i++) { const a = i * 1.571 + 0.785; k.box(0.7, 2.9, 0.7, Math.cos(a) * 2.6, 0.2, Math.sin(a) * 2.6, TEAM, { tx: 0.5, tz: 0.5 }); } },
  wplant(k) { lab(k); k.box(2, 0.5, 0.8, 0, 2, -2.7, k.c.hull); }, vplant(k) { lab(k, { h: 2 }); k.box(6.4, 0.3, 0.7, 0, 2.05, -1.1, k.c.gun); },
  aplant(k) { const c = k.c; k.box(7, 1.35, 7, 0, -1.2, 0, c.dark, { tx: 0.98, tz: 0.98 }).cyl(2.4, 2.4, 0.12, 0, 0.15, 0.3, 0x2b3137, { n: 20 }).box(0.3, 0.05, 2.6, 0, 0.27, 0.3, 0xffb52a, { glow: 0.4 }).box(1.6, 0.05, 0.3, 0, 0.27, 0.3, 0xffb52a, { glow: 0.4 }); k.box(1, 1.6, 5.4, 2.9, 0.1, 0, c.hull, { mirror: true, tx: 0.5 }).box(0.5, 0.12, 4.6, 2.9, 1.7, 0, TEAM, { mirror: true }).box(4, 1.3, 1, 0, 0.1, -2.9, c.hull2).cyl(0.5, 0.7, 0.9, -2, 1.3, -2.8, c.hull).box(0.9, 0.3, 0.06, -2, 1.7, -2.2, 0x7fd4ff, { glow: 0.8 }); },
  shipyard(k) { const c = k.c; k.box(2, 2, 7.6, 2.9, -1.1, 0, c.hull2, { mirror: true }).box(1.9, 0.12, 7.2, 2.9, 0.9, 0, c.hull, { mirror: true }).box(7.6, 2, 1.6, 0, -1.1, -3.1, c.hull2); for (const z of [-1.6, 1.6]) k.box(0.4, 2.6, 0.4, 2.4, 0.9, z, TEAM, { mirror: true }).box(5.2, 0.3, 0.4, 0, 3.4, z, c.gun).tube(0.1, 0.4, 1, 3.1, z, 0x4fd6ff, { mirror: true, rx: Math.PI, glow: 0.8 }); },
  awplant(k) { lab(k, { adv: 1, h: 3 }); }, avplant(k) { lab(k, { adv: 1, h: 2.6 }); k.box(6.6, 0.4, 0.8, 0, 2.7, -1.1, k.c.gun); }, aaplant(k) { B.aplant(k); const c = k.c; for (const z of [-2.2, 2.2]) k.box(0.7, 2.6, 0.7, 2.9, 0.1, z, c.hull2, { mirror: true, tx: 0.5, tz: 0.5 }).ball(0.16, 2.9, 2.8, z, c.glow, { mirror: true, glow: 1.5 }); },
  radar(k) { const c = k.c; pad(k, 1.7, 0.2); k.cyl(0.3, 0.12, 3.6, 0, 0.2, 0, c.hull, { n: 6 }).box(0.8, 0.5, 0.8, 0, 0.2, 0, TEAM, { tx: 0.5, tz: 0.5 }); k.part('spin', 0, 3.9, 0).box(1.7, 0.7, 0.1, 0, 0, 0.2, c.hull2, { tx: 0.7 }).box(1.2, 0.1, 0.4, 0, 0.3, 0.05, c.gun).ball(0.1, 0, 0.35, 0.5, c.glow, { glow: 1.5 }); },
  lradar(k) { const c = k.c; pad(k, 2.8, 0.3); k.cyl(0.95, 0.5, 2.2, 0, 0.3, 0, c.hull, { n: 8 }).cyl(0.62, 0.72, 0.25, 0, 2.3, 0, TEAM, { n: 8 }).tube(0.09, 3.2, 0.62, 0.3, 0.62, c.gun, { mirror: true, rx: -1.35 }).cyl(0.26, 0.2, 2, 0, 2.5, 0, c.hull2, { n: 6 }); k.part('spin', 0, 4.6, 0); dish(k, 1.5, c); k.box(0.5, 0.5, 0.7, 0, -0.1, -0.5, c.hull2); },
  battery(k) { const c = k.c; pad(k, 3.8, 0.4); k.cyl(1.6, 1.35, 0.6, 0, 0.3, 0, c.hull, { n: 8 }).cyl(1.25, 1.25, 0.12, 0, 0.88, 0, TEAM, { n: 8 }).cyl(0.05, 0.03, 1.8, 1.4, 0.4, -1.4, c.gun).ball(0.1, 1.4, 2.25, -1.4, c.glow, { glow: 1.6 }); k.part('turret0', 0, 1, 0).box(0.9, 0.9, 1, 0, 0, 0, c.hull2, { tx: 0.8 }).box(0.36, 0.14, 0.06, 0, 0.62, 0.48, c.glow, { glow: 1.4 }); k.aim(0.9, -0.3, 0.62, () => { for (const y of [0.35, 0.95]) for (const x of [0.62, 1.1]) k.muz(x, y + 0.92, 0.82, 1).box(0.42, 0.5, 2, x, y, -0.1, c.hull, { mirror: true, rx: -0.62, bare: 1 }).tube(0.15, 0.12, x, y + 0.86, 0.72, 0x0c0b0a, { mirror: true, rx: 0.95 }).tube(0.1, 0.2, x, y + 0.86, 0.7, k.f === 'a' ? 0xe8eef2 : 0xd8482e, { mirror: true, rx: 0.95, r1: 0.03 }); k.box(0.86, 0.06, 0.8, 0.86, 1.62, -0.35, TEAM, { mirror: true, rx: -0.62 }); }); },
  jammer(k) { const c = k.c; pad(k, 1.7, 0.2); k.cyl(0.4, 0.2, 2.4, 0, 0.2, 0, c.dark, { n: 6 }); k.part('spin', 0, 2.8, 0); for (let i = 0; i < 3; i++) { const g = new THREE.BoxGeometry(0.12, 1.2, 0.35); g.translate(0.5, 0.3, 0); g.rotateY(i * 2.094); k.add(g, TEAM); } k.ball(0.25, 0, 0.3, 0, 0xc06bff, { glow: 1.3 }); },
  shield(k) { const c = k.c; pad(k, 2.9, 0.3); k.cyl(1.05, 0.7, 0.9, 0, 0.3, 0, c.hull, { n: 8 }).cyl(0.72, 0.8, 0.2, 0, 1.2, 0, TEAM, { n: 8 }).cyl(0.3, 0.2, 1.3, 0, 1.3, 0, c.dark, { n: 8 }); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.785; k.box(0.28, 2.3, 0.28, Math.cos(a) * 1.05, 0.25, Math.sin(a) * 1.05, c.hull2, { tx: 0.45, tz: 0.45 }).ball(0.13, Math.cos(a) * 1.05, 2.62, Math.sin(a) * 1.05, c.glow, { glow: 1.6 }); } k.ball(0.42, 0, 3.05, 0, c.glow, { glow: 1.9 });
    k.part('spin', 0, 3.05, 0); for (let i = 0; i < 3; i++) { const g = new THREE.BoxGeometry(0.5, 0.16, 0.12); g.translate(0, 0, 0.78); g.rotateY(i * 2.094); k.add(g, TEAM); const h = new THREE.BoxGeometry(0.1, 0.5, 0.1); h.translate(0, 0, 0.72); h.rotateY(i * 2.094 + 1.047); k.add(h, c.gun); } k.cyl(0.74, 0.74, 0.06, 0, -0.03, 0, c.hull2, { n: 24 }); },
  sonar(k) { const c = k.c; k.cyl(0.62, 0.8, 0.55, 0, -0.3, 0, c.hull2, { n: 12 }).cyl(0.82, 0.82, 0.14, 0, 0.1, 0, TEAM, { n: 12 }).cyl(0.5, 0.3, 0.4, 0, 0.24, 0, c.hull, { n: 8 }).cyl(0.07, 0.05, 1.5, 0, 0.6, 0, c.gun).ball(0.12, 0, 2.2, 0, c.glow, { glow: 2 }); for (let i = 0; i < 3; i++) k.cyl(0.03, 0.03, 1.1, Math.cos(i * 2.094) * 0.34, 0.5, Math.sin(i * 2.094) * 0.34, c.gun, { rz: Math.cos(i * 2.094) * 0.28, rx: -Math.sin(i * 2.094) * 0.28 }); k.part('spin', 0, 1.35, 0).box(1.1, 0.24, 0.1, 0, 0, 0, c.hull).box(0.3, 0.3, 0.14, 0.45, -0.03, 0, TEAM, { mirror: true }); },
  trap(k) { const c = k.c; k.cyl(0.4, 0.32, 0.12, 0, 0, 0, c.hull2, { n: 12 }).cyl(0.2, 0.17, 0.07, 0, 0.12, 0, TEAM, { n: 10 }).ball(0.06, 0, 0.2, 0, 0xff3a2a, { glow: 2 }); for (let i = 0; i < 4; i++) k.box(0.1, 0.1, 0.14, Math.cos(i * 1.571) * 0.36, 0.02, Math.sin(i * 1.571) * 0.36, c.dark); },
  ltower(k) { const c = k.c; pad(k, 1.8, 0.25); k.cyl(0.6, 0.34, 1.9, 0, 0.2, 0, c.hull, { n: 8 }).cyl(0.44, 0.5, 0.2, 0, 2, 0, TEAM, { n: 8 }); k.part('turret0', 0, 2.2, 0).box(0.7, 0.5, 0.8, 0, 0, 0, c.hull2, { tx: 0.8, tz: 0.8 }).aim(0.26, 0.1, 0, () => k.muz(0, 0.26, 1.3).tube(0.07, 1, 0, 0.26, 0.3, 0xff5544, { glow: 0.8 }).tube(0.12, 0.5, 0, 0.26, 0.3, c.gun)); },
  htower(k) { const c = k.c; pad(k, 2.8, 0.3); k.cyl(1.1, 0.7, 2, 0, 0.3, 0, c.hull, { n: 8 }).cyl(0.85, 0.95, 0.25, 0, 2.2, 0, TEAM, { n: 8 }); k.part('turret0', 0, 2.45, 0).box(1.2, 0.8, 1.4, 0, 0, 0, c.hull2, { tx: 0.8, tz: 0.8 }).aim(0.4, 0.2, 0, () => k.muz(0.26, 0.4, 2, 1).tube(0.1, 1.6, 0.26, 0.4, 0.4, 0x66ff88, { mirror: true, glow: 0.8 }).tube(0.17, 0.8, 0.26, 0.4, 0.4, c.gun, { mirror: true })); },
  aa(k) { const c = k.c; pad(k, 1.8, 0.25); k.cyl(0.5, 0.35, 1.1, 0, 0.2, 0, c.hull, { n: 8 }).box(0.9, 0.2, 0.9, 0, 0.35, 0, TEAM); k.part('turret0', 0, 1.4, 0).box(0.4, 0.5, 0.4, 0, 0, 0, c.dark).aim(0.5, 0, 0.5, () => { for (const y of [0.2, 0.65]) k.muz(0.42, y + 0.52, 0.72, 1).box(0.36, 0.36, 1.2, 0.42, y, 0, c.hull, { mirror: true, rx: -0.5 }).box(0.4, 0.4, 0.14, 0.42, y + 0.18, 0.36, c.dark, { mirror: true, rx: -0.5 }).tube(0.11, 0.26, 0.42, y + 0.46, 0.5, 0xf0e6c0, { mirror: true, rx: Math.PI / 2 - 0.5, r1: 0.03 }); }); },
  wall(k) { for (const [x, z] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) k.box(0.85, 2.2, 0.85, x, -0.9, z, k.f === 'a' ? 0x9b9a92 : 0x77706a, { tx: 0.2, tz: 0.2 }); },
  plasma(k) { const c = k.c; pad(k, 3.8, 0.4); k.cyl(1.65, 1.45, 0.55, 0, 0.3, 0, c.hull2, { n: 16 }).cyl(1.4, 1.3, 0.45, 0, 0.85, 0, c.hull, { n: 16 }).cyl(1.42, 1.42, 0.1, 0, 1.22, 0, TEAM, { n: 16 }); for (let i = 0; i < 8; i++) { const a = i * 0.785; k.box(0.34, 0.6, 0.34, Math.cos(a) * 1.6, 0.35, Math.sin(a) * 1.6, i % 2 ? c.dark : c.hull, { tx: 0.6, tz: 0.6 }); }
    k.part('turret0', 0, 1.35, 0).box(1.9, 0.55, 2, 0, 0, -0.15, c.hull2, { tx: 0.96 }).box(1.85, 0.6, 1.95, 0, 0.5, -0.2, c.hull, { tx: 0.6, tz: 0.6, sz: -0.1 }).box(0.3, 0.12, 1.1, 0.78, 0.62, -0.1, TEAM, { mirror: true, rz: 0.6 }).box(1.3, 0.5, 0.4, 0, 0.35, 0.8, c.dark).gun(0.17, 3.1, 0.38, 0.6, 0.7, 0.2, { mirror: true }).box(1.2, 0.5, 0.5, 0, 0.2, -1.3, c.dark).cyl(0.02, 0.01, 1.2, 0.5, 1, -0.7, c.gun); },
  heavy(k) { const c = k.c; pad(k, 3.8, 0.4); k.box(3, 2.2, 3, 0, 0.3, 0, c.hull, { tx: 0.6, tz: 0.6 }).box(2, 0.3, 2, 0, 2.4, 0, TEAM); k.part('turret0', 0, 2.7, 0).box(1.8, 1.2, 2.2, 0, 0, -0.2, c.hull2, { tx: 0.7, tz: 0.8 }).aim(0.65, 0.4, 0, () => k.gun(0.26, 3, 0, 0.65, 0.4).tube(0.2, 0.1, 0, 0.65, 3.38, 0x7fe0ff, { glow: 2.4 }).cyl(0.4, 0.4, 0.1, 0, 0.65, 2.2, k.c.glow, { rx: Math.PI / 2, glow: 1.4 }).cyl(0.38, 0.38, 0.2, 0, 0.65, 1.6, c.glow, { rx: Math.PI / 2, glow: 1 })); if (k.f === 'd') k.part('turret1', 0, 4.1, -0.3).box(0.8, 0.5, 0.9, 0, 0, 0, c.dark).aim(0.25, 0.1, 0, () => k.muz(0.2, 0.25, 1.3, 1).tube(0.08, 1, 0.2, 0.25, 0.3, 0xff5544, { mirror: true, glow: 0.8 })); },
  siege(k) { const c = k.c; pad(k, 4.8, 0.5); k.cyl(2.15, 2, 0.6, 0, 0.4, 0, c.hull2, { n: 20 }).cyl(1.9, 1.7, 0.7, 0, 1, 0, c.hull, { n: 20 }).cyl(1.95, 1.95, 0.12, 0, 1.6, 0, TEAM, { n: 20 }); for (let i = 0; i < 12; i++) { const a = i * 0.5236; k.box(0.3, 1.1, 0.3, Math.cos(a) * 2.05, 0.4, Math.sin(a) * 2.05, i % 3 ? c.dark : c.hull, { tx: 0.5, tz: 0.5 }); }
    k.part('turret0', 0, 1.75, 0).cyl(1.6, 1.6, 0.2, 0, 0, 0, c.dark, { n: 20 }).box(0.6, 2.2, 2.6, 1.05, 0.15, -0.3, c.hull, { mirror: true, tz: 0.42 }).box(0.24, 0.5, 1.5, 1.32, 0.7, -0.3, TEAM, { mirror: true, tz: 0.7 }).cyl(0.42, 0.42, 2.7, 0, 1.75, -0.3, c.gun, { rz: Math.PI / 2 });
    k.aim(1.75, -0.3, 0.6, () => k.box(1.3, 1.1, 1.7, 0, 0.9, -1.3, c.hull2, { rx: -0.6 }).gun(0.34, 8.4, 0, 1.35, -0.9, 0.6).tube(0.12, 3, 0.42, 1.85, -0.3, c.hull2, { mirror: true, rx: Math.PI / 2 - 0.6 })).tube(0.14, 1.6, 0.7, 0.4, 1, c.gun, { mirror: true, rx: 0.5 }).box(1.5, 0.5, 0.6, 0, 0.1, -1.7, c.dark).cyl(0.03, 0.02, 2, 1.1, 2.2, -0.6, c.gun, { mirror: true }); },
  silo(k) { const c = k.c; pad(k, 6.8, 0.5); k.box(6, 0.9, 6, 0, 0.3, 0, c.hull, { tx: 0.88, tz: 0.88, bare: 1 }).cyl(2.1, 2, 0.35, 0, 1.15, 0, c.hull2, { n: 24 }).cyl(1.65, 1.65, 0.1, 0, 1.45, 0, 0x0a0a0c, { n: 24 });
    k.cyl(0.62, 0.62, 0.9, 0, 0.95, 0, 0xdedad0, { n: 16 }).cyl(0.62, 0.05, 1.3, 0, 1.85, 0, 0xc7402c, { n: 16 }).cyl(0.64, 0.64, 0.1, 0, 1.7, 0, 0x222222, { n: 16 }); // the missile itself, nose showing
    for (const q of [-1, 1]) k.box(1.6, 0.22, 3.7, q * 2.65, 1.2, 0, c.dark, { bare: 1, rz: q * 0.12 }).box(0.16, 0.06, 3.3, q * 2.0, 1.5, 0, 0xffb52a, { glow: 0.4 });
    for (const z of [-2.5, 2.5]) k.box(0.8, 1.7, 0.8, 2.5, 0.6, z, TEAM, { mirror: true, tx: 0.55, tz: 0.55 }).ball(0.13, 2.5, 2.4, z, 0xff3a2a, { mirror: true, glow: 2 }); k.box(1.4, 1.2, 0.9, 0, 1, -2.6, c.hull2).cyl(0.04, 0.03, 2.4, 0.4, 2.1, -2.6, c.gun, { mirror: true }); },
  antinuke(k) { const c = k.c; pad(k, 4.8, 0.4); k.box(4, 0.8, 4, 0, 0.3, 0, c.hull, { tx: 0.8, tz: 0.8 }); for (const z of [-0.8, 0.8]) k.cyl(0.55, 0.55, 0.5, 0.8, 1, z, c.dark, { mirror: true }).cyl(0.4, 0.4, 0.06, 0.8, 1.5, z, 0x66ff99, { mirror: true, glow: 0.9 }); k.box(0.3, 1.8, 0.3, 0, 1, 0, TEAM); },
  wcon(k) { walker(k, { gun: 'nano', w: 0.85, h: 0.65 }); k.part('turret0').box(0.7, 0.14, 0.5, 0, 0.72, -0.1, 0xffb52a); },
  wradar(k) { walker(k, { w: 0.7, h: 0.55, s: 0.95 }); k.cyl(0.06, 0.05, 0.6, 0, 0.5, -0.2, k.c.gun); k.part('spin', 0, 1.95, -0.2); dish(k, 0.62, k.c); },
  awcon(k) { walker(k, { gun: 'nano', w: 0.95, h: 0.75, s: 1.15 }); k.part('turret0').box(0.8, 0.14, 0.6, 0, 0.92, -0.1, 0xffb52a).cyl(0.05, 0.03, 0.9, 0.3, 0.9, -0.3, k.c.gun, { mirror: true }); },
  runner(k) { const c = k.c; for (const s of [-1, 1]) { k.part(s < 0 ? 'legL' : 'legR', s * 0.2, 0.45, 0); for (const z of [-0.25, 0.25]) k.box(0.09, 0.5, 0.09, s * 0.16, -0.45, z, c.dark, { rz: s * 0.35 }); } k.part('turret0', 0, 0.42, 0).box(0.45, 0.28, 0.6, 0, 0, 0, c.hull, { tx: 0.7, tz: 0.7 }).box(0.25, 0.05, 0.3, 0, 0.28, 0, TEAM).aim(0.14, 0.2, 0, () => k.muz(0, 0.14, 0.56).tube(0.035, 0.3, 0, 0.14, 0.25, 0xff5544, { glow: 0.8 })); },
  light(k) { walker(k, { gun: k.f === 'a' ? 'mg' : 'laser', s: 0.88 }); }, rocket(k) { walker(k, { gun: 'rocket', s: 0.98 }); }, lobber(k) { walker(k, { gun: 'plasma', s: 1.05, w: 0.85, leg: 1.2 }); }, flak(k) { walker(k, { gun: 'aa', s: 0.95 }); },
  jumper(k) { // thrusters on the back, fins out to the side
    const c = k.c; walker(k, { gun: 'mg', s: 0.98, h: 0.55, leg: 1.1 }); k.part('turret0').box(0.5, 0.5, 0.26, 0, 0.12, -0.5, c.dark).cyl(0.11, 0.16, 0.62, 0.3, 0.1, -0.62, c.hull2, { mirror: true }).cyl(0.17, 0.2, 0.1, 0.3, 0.68, -0.62, TEAM, { mirror: true }).cyl(0.13, 0.13, 0.05, 0.3, 0.06, -0.62, k.f === 'a' ? 0x66ccff : 0xffaa55, { mirror: true, glow: 2 });
    k.plate([[0.42, -0.5], [0.95, -0.78], [0.95, -0.92], [0.42, -0.74]], [[0], [0.05]], 0, 0.46, 0, TEAM, { mirror: true, bevel: 0.012 }); },
  salvager(k) { // one cutting claw on a crane, one welding arm
    const c = k.c; walker(k, { gun: 'nano', s: 1.1, w: 1, h: 0.7, leg: 1.2 }); k.part('turret0').box(0.34, 0.3, 0.5, 0, 0.78, -0.25, 0xffb52a, { tx: 0.8 }).tube(0.07, 1.15, 0, 1.0, -0.25, c.gun, { rx: 0.95 }).tube(0.05, 0.6, 0, 1.64, 0.66, c.hull2, { rx: 2.3 }).box(0.4, 0.1, 0.12, 0, 1.18, 1.08, c.dark).box(0.07, 0.34, 0.1, 0.17, 0.9, 1.1, 0xffb52a, { mirror: true, rz: 0.2 }).ball(0.08, 0, 1.18, 1.1, 0x8dff9a, { glow: 2 }); for (const y of [0.3, 0.52]) k.box(0.62, 0.12, 0.2, 0, y, -0.62, c.hull2); },
  assault(k) { walker(k, { gun: k.f === 'a' ? 'mg' : 'plasma', s: 1, h: 0.5, leg: 0.85 }); k.part('turret0').box(0.5, 0.5, 0.25, 0, 0.1, -0.5, k.f === 'a' ? k.c.hull2 : 0xd4661e); },
  bruiser(k) { if (k.f === 'a') { walker(k, { gun: 'laser', s: 1.25, w: 0.9, leg: 1.2 }); k.part('turret0').aim(0, 0, 0, () => k.ball(0.15, 0.62, 0.55, 0.9, 0x9fd8ff, { mirror: true, glow: 1.6 })); } else { walker(k, { gun: 'plasma', s: 1.65, w: 1.0, h: 0.7, leg: 1.5, stance: 1.25 }); k.part('turret0').aim(0, 0, 0, () => k.tube(0.12, 0.12, 0.98, 0.62, 1.15, 0x66ff88, { mirror: true, glow: 1.3 })); } },
  gunner(k) { const c = k.c; if (k.f === 'd') return walker(k, { gun: 'big', s: 1.15, w: 0.9, leg: 1.2 }); for (const s of [-1, 1]) { k.part(s < 0 ? 'legL' : 'legR', s * 0.45, 0.85, 0); for (const z of [-0.6, 0.6]) k.plate([[-0.16, 0.12], [0.16, 0.12], [0.26, -0.36], [0.06, -0.42]].map(([p, q]) => [z + p * Math.sign(z), q]), [[-0.11], [0.11]], 0, 0, 0, c.hull, { axis: 'x', bevel: 0.025 }).plate([[0.08, -0.32], [0.26, -0.32], [0.08, -0.82], [-0.06, -0.8]].map(([p, q]) => [z + p * Math.sign(z), q]), [[-0.08], [0.08]], 0, 0, 0, c.dark, { axis: 'x', bevel: 0.02 }).box(0.26, 0.1, 0.34, 0, -0.85, z, c.hull2); } k.part('body').plate(sym([[0.14, 1.0], [0.38, 0.55], [0.4, -0.5], [0.2, -0.85]]), [[0, 0.7, 0.86], [0.26, 1, 1], [0.52, 0.6, 0.8, -0.05]], 0, 0.75, 0, c.hull, { bevel: 0.04 }).box(0.3, 0.05, 0.7, 0, 1.26, -0.35, TEAM); k.part('turret0', 0, 1.3, 0.15).box(0.5, 0.35, 0.7, 0, 0, 0, c.hull2, { tx: 0.8 }).aim(0.18, 0.1, 0, () => k.muz(0, 0.18, 1.56).tube(0.08, 1.3, 0, 0.18, 0.2, c.gun).tube(0.12, 0.2, 0, 0.18, 1.35, c.dark)); },
  vcon(k) { tank(k, { gun: 'nano', t: 0.9 }); k.part('body').box(0.7, 0.3, 0.5, 0, 0.5, 0.75, 0xffb52a, { tx: 0.8, tz: 0.6 }); }, avcon(k) { tank(k, { gun: 'nano', t: 1.1, W: 1.8, L: 2.5, th: 0.5 }); k.part('body').box(0.9, 0.35, 0.5, 0, 0.6, 0.95, 0xffb52a, { tx: 0.8, tz: 0.6 }); },
  layer(k) { // racks of charges either side of a chute at the back
    const c = k.c; tank(k, { W: 1.5, L: 2.3 }); k.part('body').box(0.62, 0.42, 0.5, 0, 0.5, 0.62, c.hull, { tx: 0.8, tz: 0.7 }).box(0.4, 0.1, 0.04, 0, 0.7, 0.86, c.glow, { glow: 1.4 }).box(0.2, 0.5, 1.2, 0, 0.5, -0.3, c.hull2); for (const z of [-0.72, -0.24, 0.16]) k.cyl(0.24, 0.2, 0.12, 0.34, 0.72, z, c.dark, { mirror: true, rz: 0.35, n: 12 }).cyl(0.1, 0.1, 0.05, 0.37, 0.79, z, 0xff3a2a, { mirror: true, rz: 0.35, glow: 1.2 }); k.box(0.66, 0.06, 0.55, 0, 0.38, -1.2, c.gun, { rx: -0.5 }).box(0.9, 0.06, 0.14, 0, 1.0, -0.3, TEAM).box(0.09, 0.5, 0.09, 0.46, 0.5, -0.98, 0xffb52a, { mirror: true }); },
  scout(k) { tank(k, { wheels: 1, gun: 'light', t: 0.4, W: 1.0, L: 1.4 }); }, raider(k) { tank(k, { gun: 'light', t: 0.65, W: 1.25, L: 1.7, th: 0.36 }); }, tank(k) { tank(k, { gun: 'cannon', t: 0.95 }); }, arty(k) { tank(k, { gun: 'arty', t: 0.85, tz: -0.1 }); }, sam(k) { tank(k, { gun: 'missile', t: 1, wheels: k.f === 'a', W: 1.4 }); },
  heavytank(k) { const d = k.f === 'd'; tank(k, { gun: 'cannon', n: 2 - (d ? 1 : 0), t: d ? 1.6 : 1.3, W: d ? 2.5 : 2.05, L: d ? 3.1 : 2.7, th: d ? 0.65 : 0.55, gs: d ? 2 : 1.35, bl: d ? 1.9 : 1.5 }); }, launcher(k) { tank(k, { gun: 'launcher', W: 1.7, L: 2.6, th: 0.48 }); },
  vradar(k) { const c = k.c; tank(k, { wheels: 1, W: 1.5, L: 2.3 }); k.part('body').box(0.9, 0.5, 1.1, 0, 0.55, -0.35, c.hull2, { tx: 0.86, tz: 0.9 }).box(0.92, 0.08, 0.5, 0, 1.02, -0.35, TEAM).cyl(0.14, 0.1, 0.5, 0, 1.05, -0.35, c.gun); k.part('spin', 0, 1.75, -0.35); dish(k, 0.85, c); },
  aradar(k) { const c = k.c; plane(k, { L: 3, W: 4.4, eng: 2, chord: 0.26 }); k.plate([[-0.45, 0], [-0.3, 0.75], [0.1, 0.75], [0.25, 0]], [[-0.05], [0.05]], 0, 0.25, -0.35, c.hull2, { axis: 'x', bevel: 0.02 }); k.part('spin', 0, 1.1, -0.45); k.cyl(1.15, 1.02, 0.2, 0, 0, 0, c.hull, { n: 28 }).cyl(0.8, 0.8, 0.03, 0, 0.2, 0, c.dark, { n: 28 }).box(2.0, 0.05, 0.28, 0, 0.21, 0, TEAM).box(0.3, 0.06, 0.06, 0, 0.08, 1.08, c.glow, { glow: 1.6 }); },
  lifter(k) { // a gantry on legs: the load hangs in the gap underneath
    const c = k.c, a = k.f === 'a', y = 1.95, glow = a ? 0x66ccff : 0xffaa55;
    k.plate(sym([[0.5, 2.9], [0.85, 2.2], [0.8, -2.2], [0.5, -2.7]]), [[0, 0.8, 0.94], [0.25, 1, 1], [0.6, 0.66, 0.9]], 0, y, 0, c.hull, { bevel: 0.05 }).plate(sym([[0.3, 0.55], [0.5, 0.1], [0.44, -0.4]]), [[0], [0.22, 0.8, 0.8], [0.34, 0.5, 0.5]], 0, y + 0.42, 2.05, a ? 0x0b2a3c : 0x3a1606, { bevel: 0.03, glow: 0.3 }).box(0.5, 0.05, 2.5, 0, y + 0.6, -0.5, TEAM).box(0.9, 0.12, 0.3, 0, y - 0.1, 0, c.dark).box(0.9, 0.12, 0.3, 0, y - 0.1, 1.5, c.dark).box(0.9, 0.12, 0.3, 0, y - 0.1, -1.5, c.dark);
    for (const z of [1.5, -1.6]) { k.box(1.5, 0.16, 0.42, 1.3, y + 0.18, z, c.hull2, { mirror: true, tz: 0.7 }).cyl(0.72, 0.72, 0.36, 2.05, y + 0.08, z, c.hull, { mirror: true, n: 24 }).cyl(0.74, 0.74, 0.1, 2.05, y + 0.2, z, TEAM, { mirror: true, n: 24 }).cyl(0.56, 0.56, 0.05, 2.05, y + 0.42, z, c.dark, { mirror: true, n: 24 }).cyl(0.18, 0.14, 0.12, 2.05, y + 0.44, z, c.hull2, { mirror: true }).cyl(0.5, 0.5, 0.05, 2.05, y + 0.05, z, glow, { mirror: true, glow: 1.4, n: 20 }); k.box(0.12, y + 0.1, 0.16, 1.45, 0, z, c.gun, { mirror: true }).box(0.34, 0.08, 0.5, 1.45, 0, z, c.hull2, { mirror: true }); }
    if (!a) k.box(1.9, 0.14, 0.2, 0, y + 0.66, 0.9, 0xffb52a).box(1.9, 0.14, 0.2, 0, y + 0.66, -1.6, 0xffb52a); k.plate([[-0.5, 0.75], [-0.15, 0.75], [0.35, 0], [-0.5, 0]], [[-0.04], [0.04]], 0, y + 0.5, -2.3, TEAM, { axis: 'x', bevel: 0.012 }); },
  acon(k) { plane(k, { L: 1.9, W: 2.4, pods: 1, nano: 1 }); }, aacon(k) { plane(k, { L: 2.5, W: 3, pods: 1, nano: 1, eng: 2 }); }, spy(k) { plane(k, { L: 1.4, W: 2.2, chord: 0.22 }); }, fighter(k) { plane(k, { L: 2.1, W: 1.9, chord: 0.42 }); }, bomber(k) { plane(k, { L: 2.7, W: 3.9, eng: 2, chord: 0.36 }); }, hbomber(k) { plane(k, { L: 3.4, W: 5, eng: 2, chord: 0.44 }); }, gunship(k) { plane(k, { L: 2.1, W: 2.5, pods: 1, guns: 1, chord: 0.3 }); },
  scon(k) { const c = k.c; hull(k, 3.4, 1.5, 0.8); k.box(1, 0.7, 1, 0, 0.5, -0.8, c.hull, { tx: 0.8, tz: 0.7 }).box(0.8, 0.12, 0.6, 0, 1.2, -0.8, 0xffb52a); k.part('turret0', 0, 0.6, 0.4).box(0.6, 0.6, 0.6, 0, 0, 0, c.hull2); nano(k, 0.4, 0.3, 0.2, 1.6); },
  skiff(k) { const c = k.c; hull(k, 2.5, 1, 0.55); k.box(0.6, 0.45, 0.7, 0, 0.36, -0.4, c.hull, { tx: 0.7, tz: 0.6 }); gunTurret(k, 'turret0', 0, 0.42, 0.45, 0.55, 1, 0.9); k.part('turret1', 0, 0.42, -0.95).box(0.4, 0.3, 0.5, 0, 0, 0, TEAM, { rx: -0.4 }); },
  destroyer(k) { const c = k.c; hull(k, 5, 1.7, 0.95); k.box(1.1, 0.9, 1.4, 0, 0.6, -0.5, c.hull, { tx: 0.75, tz: 0.7 }).box(0.7, 0.6, 0.6, 0, 1.5, -0.4, c.hull2, { tx: 0.7 }).cyl(0.05, 0.03, 1.3, 0, 2.1, -0.4, c.gun).cyl(0.22, 0.17, 0.7, 0, 0.6, -1.5, c.dark); gunTurret(k, 'turret0', 0, 0.68, 1.1, 1, 2, 1.2); k.part('turret1', 0, 0.68, -2).box(0.6, 0.5, 0.7, 0, 0, 0, TEAM, { rx: -0.4 }); },
  sub(k) { // trimmed low: only the spine and the sail break the surface
    const c = k.c, d = k.f === 'd', p = sym([[0.1, 2.2], [0.42, 1.6], [0.52, 0.4], [0.46, -1.1], [0.14, -2.1]]);
    k.plate(p, [[0, 0.5, 0.86], [0.34, 1, 1], [0.66, 0.6, 0.9]], 0, -0.48, 0, c.hull2, { bevel: 0.05 }).plate(sym([[0.06, 1.6], [0.2, 1.1], [0.2, -1], [0.06, -1.5]]), [[0], [0.07, 0.8]], 0, 0.17, 0, c.dark, { bevel: 0.02 });
    k.plate(sym(d ? [[0.18, 0.5], [0.26, 0.2], [0.24, -0.5]] : [[0.02, 0.7], [0.2, 0.25], [0.04, -0.6]]), [[0], [0.55, 0.9, 0.86, -0.04]], 0, 0.18, 0.15, c.hull, { bevel: 0.03 }).box(d ? 0.5 : 0.34, 0.06, 0.34, 0, 0.44, 0.1, TEAM).box(0.95, 0.05, 0.24, 0, 0.5, 0.25, TEAM).cyl(0.03, 0.025, 0.7, 0.05, 0.7, 0.2, c.gun).box(0.07, 0.07, 0.1, 0.05, 1.36, 0.23, c.glow, { glow: 2 }).cyl(0.02, 0.015, 0.45, -0.07, 0.7, -0.1, c.gun).plate([[-2.15, 0.42], [-1.85, 0.42], [-1.6, 0], [-2.1, 0]], [[-0.03], [0.03]], 0, 0, 0, TEAM, { axis: 'x', bevel: 0.01 }); },
  cruiser(k) { const c = k.c; hull(k, 7, 2.3, 1.25); k.box(1.5, 1.2, 2.2, 0, 0.8, -0.4, c.hull, { tx: 0.75, tz: 0.75 }).box(1, 0.9, 0.9, 0, 2, -0.2, c.hull2, { tx: 0.7 }).cyl(0.07, 0.03, 1.6, 0, 2.9, -0.2, c.gun).cyl(0.3, 0.24, 1, 0, 0.9, -1.8, c.dark).box(0.7, 0.1, 0.7, 0, 2.9, -0.2, TEAM); gunTurret(k, 'turret0', 0, 0.9, 1.9, 1.45, 3, 1.4); gunTurret(k, 'turret1', 0, 0.9, -2.7, 1.0, 2, 1.2); },
};

const cache = new Map();
export function getModel(id, distant = false) {
  // Preserve silhouettes and moving parts. Small round details need fewer sides at map scale.
  const key = distant ? id + ':far' : id;
  if (!cache.has(key)) { const def = DEFS[id], k = new Kit(def.faction, 7 + [...def.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0) | 0, 5) % 99991 + 99991); k.distant = distant; (B[def.key] || (q => q.box(1, 1, 1, 0, 0, 0, TEAM)))(k); cache.set(key, k.finish(def)); }
  return cache.get(key);
}

// Scenery meshes: vertex-coloured, one geometry per look.
// variant lets one map mix several shapes of the same feature.
export function featureGeo(type, theme, variant = 0) {
  const k = new Kit('a', 31 + variant * 977, true); k.part('body');
  const leaf = (r, x, y, z, a, b, sy = 0.8, det = 3) => { // lumpy foliage ball, dark underneath and sunlit on top
    const g = new THREE.IcosahedronGeometry(r, det), p = g.attributes.position, A = new THREE.Color(a), B2 = new THREE.Color(b), P = k.cur, seen = new Map(); for (let i = 0; i < p.count; i++) { const key = [p.getX(i), p.getY(i), p.getZ(i)].map(q => q.toFixed(2)).join(); let q = seen.get(key); if (!q) seen.set(key, q = 0.8 + k.rnd() * 0.36); p.setXYZ(i, p.getX(i) * q, p.getY(i) * q * sy, p.getZ(i) * q); }
    g.translate(x, y, z); g.computeVertexNormals(); const n = g.attributes.normal; for (let i = 0; i < p.count; i += 3) { const j = 0.85 + k.rnd() * 0.3; for (let q = i; q < i + 3; q++) { const t = Math.min(1, Math.max(0, (p.getY(q) - y) / (r * sy) * 0.5 + 0.5)); P.pos.push(p.getX(q), p.getY(q), p.getZ(q)); const nx = n.getX(q) + (p.getX(q) - x) / r, ny = n.getY(q) + (p.getY(q) - y) / r + 0.3, nz = n.getZ(q) + (p.getZ(q) - z) / r, L = Math.hypot(nx, ny, nz); P.nor.push(nx / L, ny / L, nz / L); P.col.push((A.r + (B2.r - A.r) * t) * j, (A.g + (B2.g - A.g) * t) * j, (A.b + (B2.b - A.b) * t) * j); P.aux.push(0, 0); } }
  };
  const pine = (h, a, b) => { k.cyl(0.12, 0.06, h * 0.9, 0, -0.1, 0, 0x4a3524, { n: 6 }); const T = 6, A = new THREE.Color(a), B2 = new THREE.Color(b), P = k.cur; for (let t = 0; t < T; t++) { const y = h * (0.2 + t * 0.125), R0 = h * 0.33 * (1 - t / T * 0.82), n = 11 - t, off = k.rnd() * 6; for (let i = 0; i < n; i++) { const a0 = off + i / n * 6.283, w = 3.6 / n, R1 = R0 * (0.8 + k.rnd() * 0.35), tip = [Math.cos(a0) * R1, y - R1 * 0.34, Math.sin(a0) * R1], top = [0, y + h * 0.2, 0], l = [Math.cos(a0 - w) * R1 * 0.62, y - R1 * 0.1, Math.sin(a0 - w) * R1 * 0.62], q = [Math.cos(a0 + w) * R1 * 0.62, y - R1 * 0.1, Math.sin(a0 + w) * R1 * 0.62]; for (const tr of [[top, tip, l], [top, q, tip]]) for (const v of tr) { P.pos.push(...v); P.nor.push(Math.cos(a0) * 0.55, 0.75, Math.sin(a0) * 0.55); const z = v === tip ? 1 : v === top ? 0.05 : 0.45, j = 0.85 + k.rnd() * 0.25; P.col.push((A.r + (B2.r - A.r) * z) * j, (A.g + (B2.g - A.g) * z) * j, (A.b + (B2.b - A.b) * z) * j); P.aux.push(0, 0); } } } };
  const stone = (r, x, y, z, a, b, sy) => leaf(r, x, y, z, a, b, sy, 1);
  if (type === 'pebble') leaf(0.7, 0, 0.1, 0, ...{ green: [0x3f3d38, 0x96938a], desert: [0x5a3220, 0xc98a5c], ice: [0x5b6f7d, 0xe6eff4], tropic: [0x4a473e, 0xaba793], lava: [0x120e0e, 0x4c4341] }[theme], 0.75, 0);
  else if (type === 'tree') {
    if (theme === 'green' && variant === 1) { k.cyl(0.16, 0.1, 1.3, 0, -0.1, 0, 0x54402c, { n: 6 }); leaf(0.85, 0, 1.85, 0, 0x16290f, 0x55752c); leaf(0.6, 0.6, 1.5, 0.2, 0x16290f, 0x4d6c2a); leaf(0.58, -0.5, 1.55, -0.35, 0x14260e, 0x486728); leaf(0.5, -0.2, 1.4, 0.6, 0x14260e, 0x52722c); }
    else if (theme === 'green') pine(variant ? 2.7 : 3.4, 0x12260f, variant ? 0x44702f : 0x3a6532); else if (theme === 'ice') pine(variant ? 2.6 : 3.3, 0x1c3330, variant === 1 ? 0xf2f8fb : 0xb4c9cc);
    else if (theme === 'tropic') { for (let i = 0; i < 6; i++) k.cyl(0.14 - i * 0.012, 0.12 - i * 0.012, 0.5, i * i * 0.02, -0.1 + i * 0.42, 0, i % 2 ? 0x7d623f : 0x8f7249, { n: 7 }); const n = 9; for (let i = 0; i < n; i++) { const a = i / n * 6.283 + k.rnd() * 0.4, L = 1.25 + k.rnd() * 0.4, P = k.cur, cx = 0.5; for (let q = 0; q < 4; q++) { const f = t => { const d = L * t; return [cx + Math.cos(a) * d, 2.5 + 0.35 * t - t * t * 0.95, Math.sin(a) * d]; }, A = f(q / 4), B2 = f((q + 1) / 4), w0 = 0.26 * Math.sin((q / 4) * 2.6 + 0.35), w1 = 0.26 * Math.sin(((q + 1) / 4) * 2.6 + 0.35), sx = -Math.sin(a), sz = Math.cos(a), v = [[A[0] + sx * w0, A[1] - 0.05, A[2] + sz * w0], [A[0] - sx * w0, A[1] - 0.05, A[2] - sz * w0], [B2[0] + sx * w1, B2[1] - 0.05, B2[2] + sz * w1], [B2[0] - sx * w1, B2[1] - 0.05, B2[2] - sz * w1]], g = 0.6 + q * 0.16 + k.rnd() * 0.15; for (const tr of [[0, 2, 1], [1, 2, 3], [0, 1, 2], [1, 3, 2]]) for (const m of tr) { P.pos.push(...v[m]); P.nor.push(Math.cos(a) * 0.3, 0.92, Math.sin(a) * 0.3); P.col.push(0.09 * g, 0.27 * g, 0.045 * g); P.aux.push(0, 0); } } } k.ball(0.1, 0.42, 2.38, 0.12, 0x5a3c20, { n: 6, m: 5 }).ball(0.1, 0.62, 2.36, -0.08, 0x5a3c20, { n: 6, m: 5 }); }
    else if (theme === 'desert') { const arm = (r, h, x, y) => { k.cyl(r, r * 0.92, h, x, y, 0, 0x4c6b35, { n: 9 }).ball(r * 0.92, x, y + h, 0, 0x6b8a45, { n: 9, m: 6 }); for (let i = 0; i < 9; i++) { const a = i / 9 * 6.283; k.box(0.025, h * 0.96, 0.025, x + Math.cos(a) * r, y, Math.sin(a) * r, 0x86a05c); } }; if (variant === 1) { for (let i = 0; i < 9; i++) { const a = i * 2.4; k.cyl(0.07, 0, 0.6 + k.rnd() * 0.3, Math.cos(a) * 0.2, 0, Math.sin(a) * 0.2, i % 2 ? 0x7d8a4e : 0x95975a, { n: 4, rx: Math.sin(a) * 0.7, rz: -Math.cos(a) * 0.7 }); } } else { arm(0.2, 1.8, 0, -0.1); k.box(0.5, 0.16, 0.16, 0.3, 0.7, 0, 0x4c6b35); arm(0.12, 0.6, 0.52, 0.72); if (variant) { k.box(0.45, 0.14, 0.14, -0.27, 0.95, 0, 0x4c6b35); arm(0.11, 0.45, -0.46, 0.96); } } }
    else { k.cyl(0.17, 0.05, 1.9, 0, -0.1, 0, 0x231c19, { n: 6 }); for (let i = 0; i < 5; i++) { const a = i * 2.4 + variant; k.tube(0.045, 0.6 + k.rnd() * 0.4, Math.cos(a) * 0.05, 0.6 + i * 0.22, 0, 0x2c2420, { rx: 0.9, ry: a, r1: 0.01, n: 5 }); } }
  } else if (type === 'rock') { const [a, b] = { green: [0x3f3d38, 0x96938a], desert: [0x5a3220, 0xc98a5c], ice: [0x5b6f7d, 0xe6eff4], tropic: [0x4a473e, 0xaba793], lava: [0x120e0e, 0x4c4341], metal: [0x33393f, 0x8a939b] }[theme]; stone(0.75, 0, 0.15, 0, a, b, 0.75); stone(0.42, 0.62, 0.05, 0.4, a, b, 0.7); if (variant) stone(0.34, -0.6, 0.02, -0.35, a, b, 0.8); }
  else if (type === 'scrap') { k.plain = false; k.c = PAL.d; k.box(1.2, 0.5, 0.9, 0, -0.1, 0, 0x5b6268, { tx: 0.8, rz: 0.12 }).gun(0.08, 1.4, -0.2, 0.3, -0.4, 0.5).box(0.5, 0.3, 0.6, 0.5, 0, 0.5, 0x6e5a42, { ry: 0.9 }).cyl(0.3, 0.3, 0.12, -0.6, 0, 0.4, 0x2b2e31, { rx: 0.4 }).box(0.9, 0.06, 0.5, 0.1, 0.42, 0.1, 0x7d4a30, { ry: 0.6, rz: 0.2 }); }
  else if (type === 'grass') { const [a, b] = { green: [0x25380f, 0x8a9a48], tropic: [0x2f4a14, 0x9ab050], desert: [0x6a5a30, 0xc9b070], ice: [0x6a7468, 0xcfd6cc] }[theme], A = new THREE.Color(a), B2 = new THREE.Color(b), P = k.cur; for (let i = 0; i < 11; i++) { const g = k.rnd() * 6.283, d = k.rnd() * 0.28, x = Math.cos(g) * d, z = Math.sin(g) * d, h = 0.22 + k.rnd() * 0.26, t = g + 1.57, le = 0.16; [[x - Math.cos(t) * 0.035, 0, z - Math.sin(t) * 0.035, A], [x + Math.cos(t) * 0.035, 0, z + Math.sin(t) * 0.035, A], [x + Math.cos(g) * le, h, z + Math.sin(g) * le, B2]].forEach(v => { P.pos.push(v[0], v[1], v[2]); P.nor.push(0, 1, 0); P.col.push(v[3].r, v[3].g, v[3].b); P.aux.push(0, 0); }); } }
  return k.finish({ h: 1 }).parts[0].geo;
}
