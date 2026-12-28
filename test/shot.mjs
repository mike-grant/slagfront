// Dev helper: node test/shot.mjs <outdir> <scene...>. Needs a server on PORT (default 8099).
import { chromium } from 'playwright';
const [, , out, ...scenes] = process.argv, url = `http://localhost:${process.env.PORT || 8099}/`;
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const S = {
  menu: async p => { await p.waitForTimeout(2500); },
  skirmish: async p => { await p.click('text=Skirmish'); await p.waitForTimeout(900); },
  start: async p => { await p.click('text=Skirmish'); await p.click('text=Start battle'); await p.waitForTimeout(3000); },
};
for (const m of ['greenhaven', 'mesas', 'divide', 'straits', 'crucible', 'metalheart']) S['war-' + m] = async (p, z = 60) => {
  await p.evaluate(([m]) => { const t = __sf, s = new t.LocalSession({ map: m, seed: 5, comEnds: false, players: [{ name: 'You', faction: 'a', team: 0, ai: 'hard', start: 0 }, { name: 'Foe', faction: 'd', team: 1, ai: 'hard', start: 1 }] }); for (let i = 0; i < 13000; i++) { s.world.step(); s.world.ev.length = 0; } t.begin(s, false); }, [m]);
  await p.waitForTimeout(1500); await p.screenshot({ path: `${out}/war-${m}-base.png` });
  await p.evaluate(() => { const t = __sf, w = t.session.world; t.fogU.reveal.value = 1; const u = w.units.filter(u => u.def.armed && u.def.mobile).sort((a, b) => b.hit - a.hit)[0]; t.renderer.focus.set(u.x, 0, u.z); t.renderer.distT = 34; }); await p.waitForTimeout(2500);
};
// Line-up of units and big guns, for judging model quality.
S.parade = async (p, map = 'greenhaven', name = 'parade') => {
  await p.evaluate(map => { const t = __sf, s = new t.LocalSession({ map, seed: 5, comEnds: false, players: [{ name: 'You', faction: 'a', team: 0, start: 0 }, { name: 'Foe', faction: 'd', team: 0, start: 1 }] }), w = s.world, D = t.DEFS, bx = 44, bz = 44;
    ['a', 'd'].forEach((f, j) => { ['light', 'rocket', 'lobber', 'bruiser', 'gunner', 'raider', 'tank', 'arty', 'heavytank', 'launcher'].forEach((k, i) => w.spawn(D[f + '_' + k], j, bx - 14 + i * 3.3, bz + 7 + j * 4, 0.5, true)); });
    ['siege', 'plasma', 'heavy', 'silo', 'htower', 'aa'].forEach((k, i) => w.spawn(D[(i % 2 ? 'd_' : 'a_') + k], i % 2, bx - 14 + i * 7, bz - 3, 0, true)); t.begin(s, false); t.fogU.reveal.value = 1; s.paused = true; t.hud.select([]); t.renderer.focus.set(bx + 2, 0, bz + 3); t.renderer.dist = t.renderer.distT = 44; }, map);
  await p.waitForTimeout(3500); await p.screenshot({ path: `${out}/${name}-wide.png` }); await p.evaluate(() => { const r = __sf.renderer; r.focus.set(40, 0, 53); r.distT = 19; r.invalidate?.(); }); await p.waitForTimeout(1200);
};
for (const m of ['mesas', 'divide', 'straits', 'crucible', 'metalheart']) S['parade-' + m] = p => S.parade(p, m, 'parade-' + m);
// Radar units of both factions, and a battery with targets locked over a hill.
S.radar = async p => {
  await p.evaluate(() => { const t = __sf, s = new t.LocalSession({ map: 'metalheart', seed: 5, comEnds: false, players: [{ name: 'You', faction: 'a', team: 0, start: 0 }, { name: 'Foe', faction: 'd', team: 1, start: 1 }] }), w = s.world, D = t.DEFS;
    w.players[0].energy = 1000; ['a', 'd'].forEach((f, j) => ['lradar', 'battery', 'wradar', 'vradar', 'aradar', 'launcher'].forEach((k, i) => { w.spawn(D[f + '_' + k], 0, 34 + i * 4.6, 46 + j * 7, 0.6, true); }));
    for (let i = 0; i < 6; i++) w.spawn(D.d_heavytank, 1, 96 + (i % 3) * 5, 90 + (i >> 1) * 5, 3, true).fire = 0; t.begin(s, false); t.hud.select([]); t.renderer.focus.set(46, 0, 50); t.renderer.distT = 27; });
  await p.waitForTimeout(3500); await p.screenshot({ path: `${out}/radar-units.png` });
  await p.evaluate(() => { const t = __sf, w = t.session.world, b = w.units.find(u => u.def.key === 'battery'); w.players[0].energy = 1000; t.hud.select([b]); t.renderer.focus.set(100, 0, 92); t.renderer.distT = 60; }); await p.waitForTimeout(5000);
};
// What a player sees around a vent and rich deposits with a builder selected, then while placing a mine.
S.finds = async (p, map = 'metalheart') => {
  await p.evaluate(map => { const t = __sf, s = new t.LocalSession({ map, seed: 5, comEnds: false, players: [{ name: 'You', faction: 'a', team: 0, start: 0 }, { name: 'Foe', faction: 'd', team: 1, start: 1 }] }), w = s.world, g = w.map.geos.slice().sort((a, b) => Math.hypot(a.x - w.players[0].sx, a.z - w.players[0].sz) - Math.hypot(b.x - w.players[0].sx, b.z - w.players[0].sz))[0]; const c = w.spawn(t.DEFS.a_wcon, 0, g.x + 5, g.z + 3, 0, true); t.begin(s, false); t.hud.select([c]); t.renderer.focus.set(g.x + 4, 0, g.z - 8); t.renderer.distT = 55; }, map);
  await p.waitForTimeout(3500); await p.screenshot({ path: `${out}/finds-${map}.png` }); await p.evaluate(() => { const t = __sf, w = t.session.world, q = w.players[0]; t.hud.place = 'a_mine'; t.renderer.focus.set(q.sx + 2, 0, q.sz + 4); t.renderer.distT = 48; }); await p.mouse.move(820, 330); await p.waitForTimeout(1500);
};
S['finds-greenhaven'] = p => S.finds(p, 'greenhaven');
// A fortified Metal Heart gun platform under attack, with a Long Tom firing out.
S.platform = async p => {
  await p.evaluate(() => { const t = __sf, s = new t.LocalSession({ map: 'metalheart', seed: 5, comEnds: false, players: [{ name: 'You', faction: 'a', team: 0, start: 0 }, { name: 'Foe', faction: 'd', team: 1, start: 1 }] }), w = s.world, D = t.DEFS, q = w.map.pads[0];
    w.players[0].energy = w.players[0].metal = 1000;
    [['siege', 0, 0], ['plasma', 5, -3], ['plasma', 5, 3], ['htower', 0, 6], ['htower', 0, -6], ['aa', -5, 3]].forEach(([k, x, z]) => w.spawn(D['a_' + k], 0, q.x + x, q.z + z, 1.5, true));
    for (let i = 0; i < 24; i++) w.spawn(D['d_' + ['tank', 'rocket', 'heavytank', 'bruiser'][i % 4]], 1, q.x + 24 + (i % 4) * 3, q.z - 9 + (i >> 2) * 3.4, -1.5, true);
    t.begin(s, false); t.fogU.reveal.value = 1; t.hud.select([]); t.renderer.focus.set(q.x + 6, 0, q.z + 3); t.renderer.distT = 40; });
  await p.waitForTimeout(3500);
};
await Promise.all(scenes.map(async n => {
  const p = await b.newPage({ viewport: { width: 1440, height: 860 } }), errs = []; p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text().slice(0, 600)); }); p.on('pageerror', e => errs.push('PAGE ' + e.stack.slice(0, 600)));
  await p.goto(url); await p.waitForTimeout(800); try { await S[n](p); await p.screenshot({ path: `${out}/${n}.png` }); } catch (e) { errs.push('SCENE ' + e.message.slice(0, 300)); } console.log(n, errs.length ? [...new Set(errs)].slice(0, 5).join('\n') : 'ok'); await p.close();
}));
await b.close();
