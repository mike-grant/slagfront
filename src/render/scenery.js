// Trees, rocks and ground cover. Trees are light card models dressed in scanned leaves;
// rocks are simplified scans. Everything is instanced and purely visual.
import * as THREE from 'three';
import { heightAt } from '../sim/map.js';
import { vnoise } from '../sim/math.js';
import { patchFog, fogU } from './terrain.js';
import { featureGeo } from './models.js';

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), V2 = new THREE.Vector3(), E = new THREE.Euler(), UP = new THREE.Vector3(0, 1, 0);
const H = id => (id * 2654435761 >>> 0) / 4294967296;

class Cards { // leaf cards (group 0) and bark (group 1)
  constructor(seed) { this.s = seed; this.g = [{ p: [], n: [], u: [] }, { p: [], n: [], u: [] }]; }
  r(a = 1, b = 0) { this.s = (this.s * 16807 + 11) % 2147483647; return b + this.s / 2147483647 * a; }
  // A strip from `a` along `dir`, drooping, showing one cell of the leaf sheet with its stem at `a`.
  strip(cell, a, dir, side, len, wid, droop, segs, nor) {
    const g = this.g[0], u0 = cell % 4 / 4, v0 = cell < 4 ? 0.5 : 0, e = 0.006, row = [];
    for (let i = 0; i <= segs; i++) { const t = i / segs, c = a.clone().addScaledVector(dir, len * t); c.y -= droop * t * t * len; row.push([c.clone().addScaledVector(side, -wid / 2), c.clone().addScaledVector(side, wid / 2), v0 + e + (0.5 - 2 * e) * t]); }
    for (let i = 0; i < segs; i++) { const [A, B, v] = row[i], [D, F, w] = row[i + 1]; for (const [q, x, y] of [[A, 0, v], [B, 1, v], [F, 1, w], [A, 0, v], [F, 1, w], [D, 0, w]]) { g.p.push(q.x, q.y, q.z); const n = nor(q); g.n.push(n.x, n.y, n.z); g.u.push(u0 + e + (0.25 - 2 * e) * x, y); } }
  }
  trunk(pts, sides = 7) { const g = this.g[1], ring = ([x, y, z, r]) => Array.from({ length: sides + 1 }, (_, i) => { const a = i / sides * 6.2832; return [x + Math.cos(a) * r, y, z + Math.sin(a) * r, Math.cos(a), Math.sin(a), i / sides]; }); for (let i = 0; i < pts.length - 1; i++) { const A = ring(pts[i]), B = ring(pts[i + 1]); for (let k = 0; k < sides; k++) for (const [q, v] of [[A[k], i], [B[k], i + 1], [B[k + 1], i + 1], [A[k], i], [B[k + 1], i + 1], [A[k + 1], i]]) { g.p.push(q[0], q[1], q[2]); g.n.push(q[3], 0, q[4]); g.u.push(q[5], v * 0.6); } } }
  done() { const G = new THREE.BufferGeometry(); let o = 0; for (const [k, n] of [['p', 3], ['n', 3], ['u', 2]]) G.setAttribute({ p: 'position', n: 'normal', u: 'uv' }[k], new THREE.Float32BufferAttribute([...this.g[0][k], ...this.g[1][k]], n)); this.g.forEach((g, i) => { const c = g.p.length / 3; if (c) G.addGroup(o, c, i); o += c; }); return G; }
}
function fir(cell, h, seed) {
  const k = new Cards(seed), T = 11; k.trunk([[0, -0.2, 0, 0.13], [0, h * 0.5, 0, 0.07], [0, h * 0.97, 0, 0.015]]);
  for (let t = 0; t < T; t++) { const f = t / (T - 1), y = h * (0.12 + f * 0.74), R = h * 0.36 * (1 - f * 0.8), n = f > 0.8 ? 5 : 7, off = k.r(6.28); for (let i = 0; i < n; i++) { const a = off + (i + k.r(0.4)) / n * 6.2832, L = R * k.r(0.35, 0.85), d = new THREE.Vector3(Math.cos(a), 0.28 - (1 - f) * 0.22, Math.sin(a)), s = new THREE.Vector3(-Math.sin(a), k.r(0.5, -0.25), Math.cos(a)); k.strip(cell, new THREE.Vector3(0, y, 0), d, s, L, L * 0.95, 0.24, 2, q => V.set(q.x, 0.55 * h * 0.3 + (q.y - y) * 0.6, q.z).normalize()); } }
  for (let i = 0; i < 2; i++) { const a = i * 1.57; k.strip(cell, new THREE.Vector3(0, h * 0.8, 0), UP, new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), h * 0.24, h * 0.18, 0, 1, () => V.set(0, 1, 0)); } return k.done();
}
function broad(cell, h, r, seed) {
  const k = new Cards(seed), cy = h * 0.68, c = new THREE.Vector3(0, cy, 0), N = 45; k.trunk([[0, -0.2, 0, 0.17], [0.06, h * 0.3, 0.02, 0.11], [0.02, h * 0.62, -0.03, 0.05]]);
  for (let i = 0; i < 4; i++) { const a = i * 1.6 + k.r(0.6); k.trunk([[0.05, h * 0.3, 0.02, 0.06], [Math.cos(a) * r * 0.6, h * 0.62, Math.sin(a) * r * 0.6, 0.02]], 5); }
  for (let i = 0; i < N; i++) { const y = 1 - (i + 0.5) / N * 1.55, q = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996 + k.r(0.5), o = new THREE.Vector3(Math.cos(a) * q, y, Math.sin(a) * q), rr = r * k.r(0.35, 0.62), lb = i % 3 * 2.1 + seed, p = c.clone().add(V2.set(o.x * rr * 0.78 + Math.cos(lb) * r * 0.42, o.y * rr * 0.66 + (i % 3 - 1) * r * 0.26, o.z * rr * 0.78 + Math.sin(lb) * r * 0.42)), n = o.clone().add(V2.set(k.r(0.9, -0.45), 0.35, k.r(0.9, -0.45))).normalize(), side = new THREE.Vector3().crossVectors(Math.abs(n.y) > 0.9 ? V2.set(1, 0, 0) : UP, n).normalize(), up = new THREE.Vector3().crossVectors(n, side), z = r * k.r(0.35, 1.05), g = k.r(6.28), u = up.clone().multiplyScalar(Math.cos(g)).addScaledVector(side, Math.sin(g)), s = new THREE.Vector3().crossVectors(u, n); k.strip(cell, p.addScaledVector(u, -z / 2), u, s, z, z, 0.12, 1, w => V.copy(w).sub(c).add(V2.set(0, r * 0.35, 0)).normalize()); }
  return k.done();
}
function palm(seed) {
  const k = new Cards(seed), l = k.r(0.5, 0.35), h = k.r(0.7, 2.5), top = new THREE.Vector3(l, h, 0); k.trunk([[0, -0.2, 0, 0.15], [l * 0.12, h * 0.33, 0, 0.1], [l * 0.45, h * 0.67, 0, 0.085], [l, h, 0, 0.075]], 8);
  for (let i = 0; i < 17; i++) { const a = i * 2.39996, up = 0.75 - i / 17 * 0.95, d = new THREE.Vector3(Math.cos(a), up, Math.sin(a)).normalize(), L = k.r(0.35, 1.25); k.strip(3, top, d, new THREE.Vector3(-Math.sin(a), 0.12, Math.cos(a)), L, 0.62, 0.55, 4, q => V.set(q.x - l, 0.9, q.z).normalize()); } return k.done();
}
function tuft(cell, seed, n = 6) { const k = new Cards(seed); for (let i = 0; i < n; i++) { const a = k.r(3.1416), g = i * 2.4, d = i ? 0.42 : 0, s = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), z = k.r(0.35, 0.6); k.strip(cell, new THREE.Vector3(Math.cos(g) * d, -0.03, Math.sin(g) * d), new THREE.Vector3(-s.z * 0.12, 1, s.x * 0.12), s, z * 0.8, z, 0, 1, () => V.set(0, 1, 0)); } return k.done(); }

// The quiver tree scan's own leaves are too small to see. Grow a rosette wherever it has some.
function quiver(parts, size, seed) {
  const [wood, leaves] = [...parts].sort((a, b) => a.geo.attributes.position.count - b.geo.attributes.position.count), p = leaves.geo.attributes.position, tips = [], k = new Cards(seed);
  for (let i = 0; i < p.count; i++) { let t = tips.find(t => Math.hypot(t.x / t.n - p.getX(i), t.y / t.n - p.getY(i), t.z / t.n - p.getZ(i)) < 0.17); if (!t) tips.push(t = { x: 0, y: 0, z: 0, n: 0 }); t.x += p.getX(i); t.y += p.getY(i); t.z += p.getZ(i); t.n++; }
  for (const t of tips) { const c = new THREE.Vector3(t.x, t.y, t.z).multiplyScalar(size / t.n); for (let i = 0; i < 8; i++) { const a = i * 2.39996 + k.r(0.4), d = new THREE.Vector3(Math.cos(a), 1.1 - i * 0.13, Math.sin(a)).normalize(); k.strip(3, c, d, new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), size * k.r(0.08, 0.3), size * 0.2, 0.35, 2, q => V.set(q.x - c.x, 0.5 * size, q.z - c.z).normalize()); } }
  return [wood.geo.clone().scale(size, size, size), wood, k.done()];
}

export function buildScenery(scene, world, P) {
  const map = world.map, th = map.theme, index = new Map(), made = [], sway = `#include <begin_vertex>\n#ifdef USE_INSTANCING\n{float a=wt*1.4+instanceMatrix[3].x*.7+instanceMatrix[3].z*.5;transformed.xz+=vec2(sin(a),cos(a*.8))*.012*max(0.,position.y)*max(0.,position.y);}\n#endif`;
  const leaf = patchFog(new THREE.MeshStandardMaterial({ map: P.leaf, alphaMap: P.alpha, alphaTest: 0.42, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.72, envMapIntensity: 0.9 }), s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float wt;').replace('#include <begin_vertex>', sway);
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=diffuseColor.rgb*vec3(.10,.12,.05);');
  }, 'leaf');
  const bark = patchFog(new THREE.MeshStandardMaterial({ map: P.bark, roughness: 0.9, color: th === 'tropic' ? 0xffe2b8 : th === 'lava' ? 0x5a5050 : 0xd8c8b4 }), null, 'bark');
  const scan = (q, tint) => patchFog(new THREE.MeshStandardMaterial({ map: q.map, normalMap: q.nor, roughness: 0.9, color: tint }), null, 'scan');
  const old = patchFog(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: th === 'metal' ? 0.6 : 0.1, roughness: 0.6 }), null, 'old');
  const blade = patchFog(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), q => { q.vertexShader = q.vertexShader.replace('#include <common>', '#include <common>\nuniform float wt;').replace('#include <begin_vertex>', sway.replace('*.012', '*.3')); q.fragmentShader = q.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;'); }, 'blade');
  const pick = { green: ['namaqualand_boulder_05', 'rock_moss_set_01_0', 'rock_moss_set_01_3'], desert: ['namaqualand_boulder_03', 'namaqualand_boulder_05', 'rock_07'], ice: ['namaqualand_boulder_05', 'moon_rock_01', 'rock_09'], tropic: ['namaqualand_boulder_05', 'rock_moss_set_01_1', 'rock_moss_set_01_4'], lava: ['rock_07', 'rock_09', 'moon_rock_01'], metal: ['moon_rock_01', 'rock_09', 'moon_rock_01'] }[th].map(n => P.mesh[n] || P.mesh.rock_07);
  const tint = { green: 0xcfcabc, desert: 0xffe0c4, ice: 0xb8cce0, tropic: 0xe0d8c4, lava: 0x4a4242, metal: 0x56606a }[th], rockMat = pick.map(m => m.map(q => scan(q, tint)));
  const kinds = { // each look is a list of [geometry, material]
    tree: { green: () => [[fir(0, 4.1, 11), [leaf, bark]], [broad(1, 3.1, 1.25, 23), [leaf, bark]], [fir(0, 3.2, 37), [leaf, bark]], [broad(1, 3.6, 1.45, 41), [leaf, bark]]], ice: () => [[fir(6, 4, 11), [leaf, bark]], [fir(6, 3.1, 53), [leaf, bark]], [fir(0, 3.5, 71), [leaf, bark]]], tropic: () => [[palm(5), [leaf, bark]], [palm(977), [leaf, bark]], [broad(7, 2.1, 1.2, 9), [leaf, bark]]], desert: () => [(([g, q, l]) => [[g, scan(q, 0xffffff)], [l, [leaf, bark]]])(quiver(P.mesh.quiver_tree_01, 2.1, 9)), [tuft(5, 5, 4).scale(1.1, 1.1, 1.1), [leaf, bark]], (([g, q, l]) => [[g, scan(q, 0xf0e8dc)], [l, [leaf, bark]]])(quiver(P.mesh.quiver_tree_01, 1.6, 31))], lava: () => [0, 1].map(v => [featureGeo('tree', 'lava', v), old]), metal: () => [[featureGeo('tree', 'lava', 0), old]] }[th](),
    rock: pick.map((m, i) => m.map((q, j) => [q.geo.clone().scale(2, 1.7, 2).translate(0, -0.22, 0), rockMat[i][j]])), scrap: [[featureGeo('scrap', th, 0), old]],
  };
  // Instances are grouped into map tiles so anything off screen, or outside the shadow view, is skipped.
  const T = 28, cover = [], emit = (look, items, shadow, far) => {
    const cells = new Map(), parts = Array.isArray(look[0]) ? look : [look]; for (const it of items) { const k = Math.floor(it.x / T) * 64 + Math.floor(it.z / T); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(it); }
    for (const list of cells.values()) { const ms = parts.map(([g, m]) => { const q = new THREE.InstancedMesh(g, m, list.length); q.castShadow = shadow; q.receiveShadow = true; scene.add(q); made.push(q); if (far) cover.push([q, far]); return q; }); list.forEach((it, i) => { for (const q of ms) { q.setMatrixAt(i, it.m); q.setColorAt(i, it.c); } if (it.id !== undefined) index.set(it.id, [ms, i]); }); for (const q of ms) q.computeBoundingSphere(); }
  };
  const lists = {};
  for (const f of world.features.values()) if (f.type !== 'wreck') { const n = kinds[f.type].length, v = f.type === 'tree' && th === 'green' ? (vnoise(f.x / 14, f.z / 14, 5) > 0.5 ? (H(f.id) < 0.6 ? 1 : 3) : H(f.id) < 0.6 ? 0 : 2) : Math.floor(H(f.id + 7) * n) % n, k = f.type + '|' + v; (lists[k] || (lists[k] = [])).push(f); }
  for (const k in lists) {
    const [t, v] = k.split('|');
    emit(kinds[t][+v], lists[k].map(f => { const h = H(f.id), s = 0.75 + h * 0.6, b = 0.75 + ((h * 37) % 1) * 0.4, w = ((h * 91) % 1 - 0.5) * 0.16; return { id: f.id, x: f.x, z: f.z, m: new THREE.Matrix4().compose(V.set(f.x, f.y, f.z), Q.setFromEuler(E.set((h - 0.5) * 0.12, h * 40, ((h * 13) % 1 - 0.5) * 0.12)), V2.set(s, s * (0.85 + h * 0.35), s)), c: new THREE.Color(b * (1 + w), b, b * (0.96 - w)) }; }), true);
  }
  // Ground cover. Uses its own random stream so it can never disturb the simulation.
  let sd = 77; const R = () => (sd = (sd * 16807 + 11) % 2147483647) / 2147483647;
  const place = (look, n, test, size, tone, shadow, far) => { const items = []; for (let t = 0; t < n * 6 && items.length < n; t++) { const x = R() * map.W, z = R() * map.W, y = heightAt(map, x, z), sl = Math.abs(heightAt(map, Math.min(map.W, x + 0.5), z) - y) + Math.abs(heightAt(map, x, Math.min(map.W, z + 0.5)) - y); if (y < map.water + 0.5 || !test(x, z, sl) || map.metal[Math.floor(z) * map.W + Math.floor(x)] && !map.allMetal) continue; const q = size * (0.55 + R() * 0.9); const m = new THREE.Matrix4().compose(V.set(x, y - 0.02 * q, z), Q.setFromAxisAngle(UP, R() * 7), V2.set(q, q * (0.7 + R() * 0.6), q)); const b = tone + R() * 0.4; items.push({ x, z, m, c: new THREE.Color(b, b, b * 0.94) }); } emit(look, items, shadow, far); };
  const A = map.W * map.W / 36864, grass = { green: [15000, 1.15], tropic: [11000, 1.15], desert: [4200, 1], ice: [2600, 0.9] }[th];
  // Blades are real triangles: crisp when multisampled, and far cheaper to fill than cut-out cards.
  if (grass) place([featureGeo('grass', th), blade], Math.round(A * grass[0]), (x, z, s) => s < 0.6 && vnoise(x / 7, z / 7, 3) + R() * 0.3 > 0.6, grass[1], 0.75, false, 95);
  if (th === 'green' || th === 'tropic') place([broad(th === 'green' ? 1 : 7, 0.5, 0.55, 5), [leaf, bark]], Math.round(A * 420), (x, z, s) => s < 0.6 && vnoise(x / 11, z / 11, 21) + R() * 0.2 > 0.68, 1, 0.7, true, 130);
  // Pebbles are only a few pixels across. Keep full scans for reclaimable rocks.
  if (th !== 'metal') place([featureGeo('pebble', th), old], Math.round(A * 1140), (x, z, s) => s < 1.3 && vnoise(x / 9, z / 9, 8) + R() * 0.3 + s * 0.25 > 0.72, 0.18, 0.28, false, 60);
  return { lod(dist) { for (const [m, far] of cover) m.visible = dist < far; }, drop(id) { const e = index.get(id); if (!e) return; for (const m of e[0]) { m.setMatrixAt(e[1], M.makeScale(0, 0, 0)); m.instanceMatrix.needsUpdate = true; } index.delete(id); }, dispose() { for (const m of made) { scene.remove(m); m.geometry.dispose(); m.dispose(); } } };
}
