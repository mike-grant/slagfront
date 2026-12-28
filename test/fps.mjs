// Where does the frame time go? node test/fps.mjs [map]. Needs a server on PORT (default 8099).
import { chromium } from 'playwright';
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] }), p = await b.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: +(process.env.DPR || 1) });
await p.goto(`http://localhost:${process.env.PORT || 8099}/`); await p.waitForTimeout(500);
await p.evaluate(([map, z]) => { const t = __sf, s = new t.LocalSession({ map, seed: 5, comEnds: false, players: [{ name: 'You', faction: 'a', team: 0, ai: 'hard', start: 0 }, { name: 'Foe', faction: 'd', team: 1, ai: 'hard', start: 1 }] }); for (let i = 0; i < 13000; i++) { s.world.step(); s.world.ev.length = 0; } t.begin(s, false); t.fogU.reveal.value = 1; s.paused = true; t.renderer.dist = t.renderer.distT = z; if (z > 100) t.renderer.focus.set(s.world.W / 2, 0, s.world.W / 2); }, [process.argv[2] || 'greenhaven', +(process.argv[3] || 60)]);
await p.waitForTimeout(3000);
console.log(await p.evaluate(async () => {
  const r = __sf.renderer, gl = r.r.getContext(), out = {}, px = new Uint8Array(4), ms = f => { for (let i = 0; i < 4; i++) f(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const t = performance.now(); for (let i = 0; i < 20; i++) f(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return +((performance.now() - t) / 20).toFixed(1); }, F = () => r.frame(1 / 30, 1, 0);
  r.r.info.autoReset = false; r.r.info.reset(); F(); out.triangles = r.r.info.render.triangles; out.calls = r.r.info.render.calls; out.units = r.world.units.length;
  out.full = ms(F); r.r.shadowMap.autoUpdate = false; out.noShadowPass = ms(F); r.r.shadowMap.autoUpdate = true;
  const sc = r.scene.children.filter(o => o.isInstancedMesh && o.visible && o.geometry.attributes.uv && o.frustumCulled !== null && o !== r.blob && o !== r.scorch); sc.forEach(o => { o.visible = false; }); out.noScenery = ms(F); sc.forEach(o => { o.visible = true; });
  r.terrain.group.visible = false; out.noTerrain = ms(F); r.terrain.group.visible = true; r.fancy = false; out.noPost = ms(F); r.fancy = true; return out;
})); await b.close();
