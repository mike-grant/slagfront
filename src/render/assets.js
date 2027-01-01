// Scanned materials, skies and scenery from Poly Haven (CC0). See public/scans/CREDITS.md.
// Every loader is cached and safe to call before a match; the game stays playable while they arrive.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = '/scans/', cache = new Map();
const again = (f, n = 3) => f().catch(e => { if (n < 2) throw e; return new Promise(r => setTimeout(r, 400)).then(() => again(f, n - 1)); });
const once = (k, f) => { if (!cache.has(k)) cache.set(k, again(f).catch(e => { cache.delete(k); console.warn('asset failed: ' + k, e); return null; })); return cache.get(k); };

// Four ground materials per map: main, alternate, cliff, shore. [name, tint, repeats per world unit]
export const GROUND = {
  green: [['rocky_terrain_02', [1.0, 1.0, 0.92], 0.085], ['brown_mud_leaves_01', [1.0, 1.0, 0.95], 0.1], ['mossy_rock', [1.05, 1.0, 0.94], 0.11], ['coast_sand_01', [1.0, 0.95, 0.85], 0.1]],
  desert: [['sandy_gravel_02', [1.1, 1.0, 0.9], 0.09], ['dry_ground_rocks', [1.05, 0.95, 0.85], 0.1], ['rock_face_03', [1.2, 0.98, 0.82], 0.09], ['mud_cracked_dry_03', [1.0, 0.92, 0.82], 0.1]],
  ice: [['snow_02', [0.92, 0.96, 1.0], 0.08], ['snow_field_aerial', [1.02, 1.04, 0.98], 0.07], ['rock_08', [0.56, 0.7, 0.92], 0.1], ['snow_03', [0.9, 0.98, 1.06], 0.12]],
  tropic: [['forrest_ground_01', [0.95, 1.02, 0.85], 0.09], ['rocky_terrain_02', [1.1, 1.15, 0.85], 0.085], ['rock_boulder_dry', [0.95, 0.9, 0.82], 0.1], ['coast_sand_01', [1.5, 1.35, 1.12], 0.09]],
  lava: [['burned_ground_01', [0.75, 0.68, 0.66], 0.09], ['terrain_red_01', [0.95, 0.85, 0.82], 0.11], ['dry_riverbed_rock', [0.55, 0.5, 0.5], 0.08], ['rock_boulder_cracked', [0.38, 0.3, 0.28], 0.1]],
  metal: [['metal_plate_02', [1, 1, 1], 0.11], ['metal_plate', [1, 1, 1], 0.3], ['metal_plate_02', [1, 1, 1], 0.12], ['rusty_metal_02', [1, 1, 1], 0.12]],
};

async function pixels(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(r.status + ' ' + url);
  const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), c = new OffscreenCanvas(b.width, b.height), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(b, 0, 0); return x.getImageData(0, 0, b.width, b.height);
}
export const ground = theme => once('g' + theme, async () => {
  const L = GROUND[theme], load = async (suf, srgb) => {
    const im = await Promise.all(L.map(l => pixels(`${BASE}ground/${l[0]}_${suf}`))), n = im[0].width, d = new Uint8Array(n * n * 4 * 4); im.forEach((q, i) => d.set(q.data, i * n * n * 4));
    const t = new THREE.DataArrayTexture(d, n, n, 4); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  };
  const [c, n] = await Promise.all([load('c.webp', true), load('n.jpg', false)]); return { c, n };
});
export const sky = theme => once('s' + theme, () => new HDRLoader().loadAsync(`${BASE}sky/${theme}.hdr`));

const tex = async (f, srgb) => { const t = await new THREE.TextureLoader().loadAsync(BASE + f); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
export const armour = () => once('armour', async () => { const t = await tex('props/armour.webp'); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; });
export const props = () => once('props', async () => {
  const G = new GLTFLoader(), names = ['namaqualand_boulder_03', 'namaqualand_boulder_05', 'rock_07', 'rock_09', 'rock_moss_set_01', 'moon_rock_01', 'quiver_tree_01'];
  const [leaf, alpha, bark, ...g] = await Promise.all([tex('props/foliage_c.webp', true), tex('props/foliage_a.png'), tex('props/bark.webp', true), ...names.map(n => G.loadAsync(`${BASE}props/${n}.glb`))]);
  bark.wrapS = bark.wrapT = THREE.RepeatWrapping; const mesh = {};
  // Normalise every scan: centred on its footprint, resting on the ground, one unit across.
  names.forEach((n, i) => {
    const scene = g[i].scene; scene.updateMatrixWorld(true); let all = []; scene.traverse(o => { if (o.isMesh) all.push(o); }); if (all.some(o => /_LOD2$/i.test(o.name))) all = all.filter(o => !/_LOD[^2]$/i.test(o.name)); // some scans hold every level of detail at once
    const list = n === 'rock_moss_set_01' ? all.map(o => [o]) : [all];
    list.forEach((ms, k) => { const box = new THREE.Box3(), out = ms.map(o => { const q = o.geometry.clone().applyMatrix4(o.matrixWorld); q.deleteAttribute('color'); q.computeBoundingBox(); box.union(q.boundingBox); return { geo: q, map: o.material.map, nor: o.material.normalMap }; }); const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()), f = 1 / Math.max(s.x, s.z); for (const q of out) q.geo.translate(-c.x, -box.min.y, -c.z).scale(f, f, f); mesh[n + (list.length > 1 ? '_' + k : '')] = out; });
  });
  return { leaf, alpha, bark, mesh };
});
