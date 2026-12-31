// Measure the real animation loop, including frames skipped. Run against a production build on PORT.
import { chromium, firefox } from 'playwright';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Optional external sampler prints system GPU watts averaged over the given seconds.
async function power() {
  if (!process.env.GPU_SAMPLER) return null;
  const { stdout } = await promisify(execFile)(process.env.GPU_SAMPLER, ['5']);
  return Number(stdout);
}

function setup(scene) {
  if (scene === 'menu') return;
  const t = window.__sf, battle = scene === 'battle';
  const s = new t.LocalSession({ map: 'greenhaven', seed: 5, comEnds: false, players: [
    { name: 'You', faction: 'a', team: 0, ai: battle ? 'hard' : null, start: 0 },
    { name: 'Foe', faction: 'd', team: 1, ai: 'hard', start: 1 }
  ] });
  const w = s.world;
  if (battle) {
    for (let i = 0; i < 13000; ++i) { w.step(); w.ev.length = 0; }
    // Two opposing armour columns join the existing AI armies.
    for (const [j, side] of ['a', 'd'].entries()) for (let i = 0; i < 120; ++i) {
      w.spawn(t.DEFS[side + '_heavytank'], j, 80 + (2 * j - 1) * (8 + i % 10 * 2.6), 64 + Math.floor(i / 10) * 2.6, j ? -1.57 : 1.57, true);
    }
  }
  t.begin(s, false);
  if (battle) {
    t.fogU.reveal.value = 1;
    t.renderer.focus.set(80, 0, 80);
    t.renderer.dist = t.renderer.distT = 60;
  }
}

// Hook rAF before startup so CPU time includes simulation, HUD and WebGL submission.
function install() {
  let sample;
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = cb => raf.call(window, now => {
    const s = sample;
    if (!s) return cb(now);
    const start = performance.now();
    cb(now);
    s.cpu += performance.now() - start;
  });
  window.measure = async duration => {
    const r = __sf.renderer, gl = r.r.getContext(), info = r.r.info;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const s = { frames: 0, calls: 0, tri: 0, cpu: 0 };
    const frame = r.frame;
    info.autoReset = false;
    r.frame = function (...args) {
      info.reset();
      frame.apply(this, args);
      s.frames++;
      s.calls += info.render.calls;
      s.tri += info.render.triangles;
    };
    const units = __sf.session?.world.units.length, start = performance.now();
    sample = s;
    await new Promise(resolve => setTimeout(resolve, duration));
    sample = null;
    const seconds = (performance.now() - start) / 1000;
    r.frame = frame;
    info.autoReset = true;
    const n = s.frames, fps = n / seconds, width = gl.drawingBufferWidth;
    let gpu = null, batch = null;
    if (n) {
      // Query one continuous batch. On Metal individual rAF queries can include
      // idle time between submissions. Firefox only exposes wall throughput.
      const pixel = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const q = ext && gl.createQuery();
      sync();
      if (q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
      const t = performance.now();
      for (let i = 0; i < 30; ++i) r.frame(1 / fps, 1, 0);
      if (q) gl.endQuery(ext.TIME_ELAPSED_EXT);
      sync();
      batch = (performance.now() - t) / 30;
      if (q) {
        await new Promise(resolve => setTimeout(resolve, 100));
        if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(ext.GPU_DISJOINT_EXT))
          gpu = gl.getQueryParameter(q, gl.QUERY_RESULT) / 30e6;
        gl.deleteQuery(q);
      }
    }
    return { units, endUnits: __sf.session?.world.units.length, width, fps, cpu: n ? s.cpu / n : null,
      timerQuery: gpu, batch, calls: n ? s.calls / n : null, tri: n ? s.tri / n : null,
      cpuSec: s.cpu / seconds, batchSec: batch * fps, callsSec: s.calls / seconds, triSec: s.tri / seconds };
  };
}

// Narrow a run with BROWSER=chromium WIDTH=1440 SCENES=base,battle MAP=mesas.
const only = (k, v) => !process.env[k] || process.env[k].split(',').includes(String(v));
for (const kind of [chromium, firefox].filter(k => only('BROWSER', k.name()))) {
  const b = await kind.launch(kind === chromium ? { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] } : {});
  try {
    for (const [width, height, deviceScaleFactor] of [[1440, 860, 2], [3440, 1440, 1]].filter(v => only('WIDTH', v[0]))) {
      const p = await b.newPage({ viewport: { width, height }, deviceScaleFactor });
      p.on('pageerror', console.error);
      await p.addInitScript(install);
      await p.addInitScript(() => {
        let state = 41;
        Math.random = () => (state = state * 16807 % 2147483647) / 2147483647;
      });
      await p.goto('http://localhost:' + (process.env.PORT || 8099));
      for (const scene of ['menu', 'base', 'paused', 'battle'].filter(v => only('SCENES', v))) {
        if (scene === 'paused') await p.getByText('Menu', { exact: true }).click();
        else await p.evaluate(setup, scene);
        await p.waitForTimeout(4000);
        const [result, gpuW] = await Promise.all([p.evaluate(ms => measure(ms), 6000), power()]);
        console.log(JSON.stringify({ browser: kind.name(), widthCSS: width, scene, ...result, gpuW },
          (_, v) => typeof v === 'number' ? +v.toFixed(3) : v));
        if (scene === 'paused') await p.getByText('Resume', { exact: true }).click();
      }
      await p.close();
    }
  } finally { await b.close(); }
}
