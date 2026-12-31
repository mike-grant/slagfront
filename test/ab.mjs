// Compare the drawing cost of two builds, taking turns so that background load hits both alike.
// node test/ab.mjs <portA> <portB> [map] [camera distance]. QUALITY=balanced picks a level.
// Prints the median milliseconds a frame.
import { chromium } from 'playwright';
const [, , A, B, map = 'greenhaven', dist = '60'] = process.argv, b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const pages = await Promise.all([A, B].map(async port => {
  const p = await b.newPage({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2 }); await p.goto(`http://localhost:${port}/`);
  await p.evaluate(([map, z, level]) => {
    const t = __sf, s = new t.LocalSession({ map, seed: 5, comEnds: false, players: ['a', 'd'].map((f, i) => ({ name: f, faction: f, team: i, start: i })) }), w = s.world, c = w.W / 2;
    // The same crowd on every build: both armies drawn up either side of the middle, plus a base block.
    const put = (id, j, x, z) => { const u = w.spawn(t.DEFS[id], j, x, z, j ? -1.5 : 1.5, true); u.fire = 0; };
    for (const [j, f] of ['a', 'd'].entries()) for (let i = 0; i < 80; i++) put(f + '_' + ['tank', 'light', 'heavytank', 'rocket'][i % 4], j, c + (2 * j - 1) * (5 + i % 8 * 2.8), c - 14 + (i >> 3) * 2.8);
    for (let i = 0; i < 12; i++) put('a_' + ['solar', 'mine', 'htower', 'aa'][i % 4], 0, c - 34 + (i % 6) * 6, c + 18 + (i / 6 | 0) * 6);
    t.begin(s); t.fogU.reveal.value = 1; s.paused = true; t.renderer.adapt = () => {}; if (level) t.renderer.setQuality?.(level); t.renderer.focus.set(c, 0, c); t.renderer.dist = t.renderer.distT = z;
  }, [map, +dist, process.env.QUALITY]);
  return p;
}));
await pages[0].waitForTimeout(4000);
const bench = p => p.evaluate(() => { const r = __sf.renderer, gl = r.r.getContext(), px = new Uint8Array(4), sync = () => { r.r.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }; for (let i = 0; i < 3; i++) r.frame(1 / 60, 1, 0); sync(); r.r.info.autoReset = false; r.r.info.reset(); const t = performance.now(); for (let i = 0; i < 30; i++) r.frame(1 / 60, 1, 0); const cpu = performance.now() - t; sync(); return { ms: (performance.now() - t) / 30, cpu: cpu / 30, calls: r.r.info.render.calls / 30, tri: r.r.info.render.triangles / 30 }; });
const got = [[], []]; for (let k = 0; k < 9; k++) for (const i of k % 2 ? [1, 0] : [0, 1]) got[i].push(await bench(pages[i]));
const mid = (l, k) => l.map(q => q[k]).sort((a, b) => a - b)[l.length >> 1];
for (const [i, port] of [A, B].entries()) console.log(port, map, `${mid(got[i], 'ms').toFixed(2)} ms a frame (submit ${mid(got[i], 'cpu').toFixed(2)}), ${Math.round(mid(got[i], 'calls'))} calls, ${Math.round(mid(got[i], 'tri') / 1000)}k triangles`);
await b.close();
