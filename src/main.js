import './ui/style.css';
import { MAPS, getMap, sized } from './sim/map.js';
import { FACTIONS, DEFS } from './sim/defs.js';
import { Renderer, TEAM_COLORS, TOUCH } from './render/renderer.js';
import { THEMES, fogU } from './render/terrain.js';
import { LocalSession, NetSession, ReplaySession, Tape, Net } from './net/session.js';
import { Hud, el, toast } from './ui/hud.js';
import { Sound } from './ui/audio.js';
import { freeze, thaw, writeSave, readSave, dropSave, writeEnding, readEnding } from './save.js';

const $ = id => document.getElementById(id), menu = $('menu'), sound = new Sound(), hex = c => '#' + c.toString(16).padStart(6, '0');
let renderer; try { renderer = new Renderer($('gl')); } catch { document.body.textContent = 'Slagfront needs WebGL 2. Turn on hardware acceleration in your browser settings, then reload.'; throw new Error('no webgl'); }
let session = null, hud = null, room = null, overShown = false; const net = new Net(onNet);
sound.listener = () => ({ x: renderer.focus.x, z: renderer.focus.z, dist: renderer.dist });
const seats = cfg => cfg.players.map(p => TEAM_COLORS[p.start ?? 0]);

function begin(s) {
  if (hud) hud.destroy();
  session = s; overShown = false; saveT = 0;
  menu.classList.remove('home');
  menu.replaceChildren();
  renderer.colors = seats(s.cfg);
  renderer.load(s.world, s.me);
  renderer.sound = sound; renderer.inset = innerHeight < 520 ? 60 : 110; if (TOUCH) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  renderer.dist = 100; renderer.distT = 48; s.world.ev = []; ending = s.replay || null; if (s.local && !s.replay) { s.tape = new Tape(); s.tape.snap(s.world.tick, freeze(s.world)); }
  hud = new Hud(s, renderer, sound, renderer.colors, { menu: pauseMenu, help, over: gameOver, chat: m => net.send({ t: 'chat', m }) });
  wake();
}
// ---- autosave (skirmish only; online games are kept by the server) ---------
const SAVE_EVERY = 30; let saveT = 0, saving = null, saveBad = false;
const canSave = () => session && session.local && !session.replay && !session.world.over && session.world.players[session.me].alive;
function saveNow() {
  if (!canSave()) return Promise.resolve(false); if (saving) return saving; saveT = 0;
  const f = renderer.focus, w = session.world; let s; try { s = { when: Date.now(), map: session.cfg.map, tick: w.tick, me: session.me, speed: session.speed, groups: hud ? hud.groups : {}, cam: [f.x, f.z, renderer.distT], world: freeze(w) }; session.tape.snap(w.tick, s.world); saving = writeSave(s).then(() => { saveBad = false; return true; }); } catch (e) { saving = Promise.reject(e); }
  return saving = saving.catch(e => { console.error('autosave failed', e); if (!saveBad) toast('Autosave is not working in this browser window.', true); saveBad = true; return false; }).finally(() => { saving = null; });
}
async function dropNow() { if (saving) await saving; await dropSave().catch(() => {}); }
// ---- the end of the last battle, to watch or to play again --------------------
let ending = null;
function keepEnding() {
  const t = session.tape; if (!t) return; session.tape = null; const w = session.world;
  ending = { when: Date.now(), map: session.cfg.map, me: session.me, end: w.tick, orders: t.orders, world: t.snaps[0].world, from: t.snaps[0].tick, won: !!w.over && w.over.team === w.players[session.me].team, why: hud.reasons(!!w.over && w.over.team === w.players[session.me].team)[0] || '' };
  writeEnding(ending).catch(e => console.warn('could not keep the ending', e));
}
const lookAtCom = () => { const w = session.world, p = w.players[session.me]; let c = w.byId.get(p.com); if (c && c.in) c = w.byId.get(c.in); if (c) { hud.select([c]); renderer.focus.set(c.x, 0, c.z); } return c; };
function watch(e) { begin(new ReplaySession(e, thaw(structuredClone(e.world)))); fogU.reveal.value = 1; hud.track = !!lookAtCom(); renderer.distT = 70; session.ended = () => replayDone(e); }
function playFrom(e) { begin(new LocalSession(e.world.cfg, e.me, thaw(structuredClone(e.world)))); lookAtCom(); session.paused = true; }
const mmss = t => `${Math.floor(t / 1200)}:${String(Math.floor(t / 20) % 60).padStart(2, '0')}`;
function replayDone(e) {
  dialog('s', el('h2', {}, 'End of the replay'), e.why ? el('p', {}, e.why) : null, el('p', {}, `Playing on from here puts you back at ${mmss(e.from)}, ${Math.round((e.end - e.from) / 20)} seconds before the end.`), el('div', { class: 'row end' }, el('button', { class: 'sb', onclick: quit }, 'Main menu'), el('button', { class: 'sb', onclick: () => playFrom(e) }, 'Play on from here'), el('button', { class: 'go', onclick: () => watch(e) }, 'Watch again')));
}
async function resume() {
  let s = null; try { s = await readSave(); if (!s) throw new Error('none'); const w = thaw(s.world); begin(new LocalSession(s.world.cfg, s.me, w)); } catch (e) { console.error('could not load save', e); return toast('That save could not be loaded.', true); }
  session.speed = s.speed || 1; hud.groups = s.groups || {}; renderer.focus.set(s.cam[0], 0, s.cam[1]); renderer.distT = s.cam[2]; session.paused = true; // resume in your own time
}
// WebSocket messages keep queuing numbered turns while hidden. NetSession
// drains them in order on return. Local games never accrue background time.
let pending = 0, last = 0, awakeUntil = 0;
function wake() {
  if (!session || document.hidden) return;
  awakeUntil = performance.now() + 600;
  if (!pending) {
    last = performance.now();
    pending = requestAnimationFrame(loop);
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return wake();
  cancelAnimationFrame(pending);
  pending = 0;
  saveNow();
});
window.addEventListener('pagehide', saveNow);
for (const name of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'pointermove', 'click', 'wheel', 'resize']) {
  window.addEventListener(name, () => {
    if (name === 'pointermove' && menu.childElementCount) return;
    wake();
  }, { passive: true });
}
renderer.invalidate = wake;

function onTick(events) {
  for (const e of events) {
    // Skip obsolete effects on rejoin, but keep scenery and game results.
    if (session.behind > 60 && !['fgone', 'die', 'over', 'defeat', 'comdead', 'capture'].includes(e.t)) continue;
    if (session.behind > 60 && e.t === 'die') renderer.view.delete(e.id);
    else renderer.event(e);
    hud.event(e);
    if (e.t === 'over' || e.t === 'defeat' && e.owner === session.me) keepEnding();
  }
}
// Refreshes a second, from the quicker of the recent gaps: slow frames only ever stretch them.
const gaps = []; let seen = 0, rate = 60, skipped = 0;
function screenRate(now) {
  const gap = now - seen; seen = now;
  if (gap > 3 && gap < 60 && gaps.push(gap) >= 40) { gaps.sort((a, b) => a - b); rate = 1000 / gaps[10]; gaps.length = 0; }
  return rate;
}
function loop(now) {
  pending = 0;
  if (!session || document.hidden) return;
  const moving = hud.moving() || Math.abs(renderer.dist - renderer.distT) > 0.01;
  // Draw on a whole number of screen refreshes. A rate the screen cannot divide evenly
  // (30 on a 50 Hz monitor) holds frames for unequal times and looks like lag.
  const hz = screenRate(now), every = Math.max(1, renderer.q.rate < 60 ? Math.round(hz / renderer.q.rate) : Math.floor(hz / 60 + 0.4)), fps = hz / every;
  if (++skipped >= every) {
    skipped = 0;
    const dt = Math.min(0.1, Math.max(0, now - last) / 1000), t0 = performance.now();
    last = now;
    session.update(dt, onTick);
    hud.frame(dt);
    renderer.frame(dt, session.alpha, session.paused ? 0 : session.speed, fps);
    hud.after(dt);
    if (canSave() && !session.paused && (saveT += dt) > SAVE_EVERY) saveNow();
    meter(dt, performance.now() - t0);
  }
  if (!session.paused || moving || now < awakeUntil) pending = requestAnimationFrame(loop);
}
// Optional frame-rate readout. "Game" is our own time per frame, so a low rate with a small number means something else is busy.
const fr = { t: 0, n: 0, ms: 0 }; function meter(dt, ms) { fr.t += dt; fr.n++; fr.ms += ms; if (fr.t < 1) return; if (hud) hud.fpsText = localStorage.taFps === '1' ? `${Math.round(fr.n / fr.t)} fps, game ${(fr.ms / fr.n).toFixed(1)} ms` : ''; fr.t = fr.n = fr.ms = 0; }

// ---- screens ------------------------------------------------------------
const store = (k, d) => { try { return JSON.parse(localStorage[k]) ?? d; } catch { return d; } }; const save = (k, v) => { localStorage[k] = JSON.stringify(v); };
const dialog = (cls, ...k) => menu.replaceChildren(el('div', { class: 'shade' }, el('div', { class: 'dlg panel ' + cls, role: 'dialog' }, ...k)));
function home() {
  menu.classList.add('home');
  const cont = el('button', { class: 'big', hidden: true, onclick: () => { sound.start(); resume(); } }, 'Continue', el('small', {}));
  readSave().then(s => { if (!s) return; const t = Math.floor(s.tick / 1200), m = Math.round((Date.now() - s.when) / 60000), ago = m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(s.when).toLocaleDateString(); cont.lastChild.textContent = `${mapName(s.map)}, ${t} min in, saved ${ago}`; cont.hidden = false; }, () => {});
  const last = el('button', { class: 'big', hidden: true }, 'Watch the last ending', el('small', {}));
  readEnding().then(e => { if (!e) return; last.lastChild.textContent = `${mapName(e.map)}, ${e.won ? 'victory' : 'defeat'} at ${mmss(e.end)}`; last.onclick = () => { sound.start(); watch(e); }; last.hidden = false; }, () => {});
  menu.replaceChildren(el('div', { class: 'title' }, el('h1', {}, 'Slag', el('span', {}, 'front')), el('p', {}, 'Mine metal, harvest energy, and bury the enemy Commander in robots.'),
    cont, last, el('button', { class: 'big', onclick: () => { sound.start(); skirmish(); } }, 'Skirmish', el('small', {}, 'You against up to three AI armies')), el('button', { class: 'big', onclick: () => { sound.start(); online(); } }, 'Play online', el('small', {}, 'Host a game or join a friend with a code')), el('button', { class: 'big', onclick: help }, 'How to play', el('small', {}, 'Five-minute briefing and controls'))));
}
const mapName = id => { const m = MAPS.find(q => q.id === id); return m ? m.name + (m.big ? ' (large)' : '') : ''; };
if (TOUCH) document.body.classList.add('touch');
const previews = {};
function preview(id) {
  if (previews[id]) return previews[id]; const m = getMap(id), T = THEMES[m.theme], c = document.createElement('canvas'), n = c.width = c.height = 160, x = c.getContext('2d'), im = x.createImageData(n, n), rgb = h => [h >> 16 & 255, h >> 8 & 255, h & 255], W = rgb(T.water), A = rgb(T.mid), B = rgb(T.hi), K = rgb(T.cliff);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = Math.floor(i / n * m.W), b = Math.floor(j / n * m.W), k = b * m.N + a, h = m.heights[k], s = m.heights[k + 1] - h + m.heights[k + m.N] - h; let q = h < m.water ? W : Math.abs(s) > 1.3 ? K : A.map((v, i) => v + (B[i] - v) * Math.min(1, Math.max(0, h / 14))); const l = 1 - s * 0.16, o = (j * n + i) * 4; for (let z = 0; z < 3; z++) im.data[o + z] = q[z] * l; im.data[o + 3] = 255; }
  x.putImageData(im, 0, 0); x.fillStyle = '#eef4f8'; for (const s of m.spots) x.fillRect(s.x / m.W * n - 1, s.z / m.W * n - 1, 2, 2); x.fillStyle = '#ff7a1f'; for (const s of m.geos) { const a = s.x / m.W * n, b = s.z / m.W * n; x.beginPath(); x.moveTo(a, b - 4); x.lineTo(a + 4, b + 3); x.lineTo(a - 4, b + 3); x.fill(); } m.starts.forEach((s, i) => { x.fillStyle = hex(TEAM_COLORS[i]); x.strokeStyle = '#000'; x.beginPath(); x.arc(s[0] / m.W * n, s[1] / m.W * n, 6, 0, 7); x.fill(); x.stroke(); }); return previews[id] = c;
}
const copy = c => { const d = document.createElement('canvas'); d.width = c.width; d.height = c.height; d.getContext('2d').drawImage(c, 0, 0); return d; };
// Shared by skirmish setup and the online room. `set(change)` applies one edit.
function setup({ title, st, you, host, set, actions, extra }) {
  const pick = (v, opts, on, dis) => { const s = el('select', { disabled: !!dis, onchange: () => on(s.value) }, ...opts.map(([a, b]) => el('option', { value: a, selected: String(a) === String(v) }, b))); return s; };
  const slots = st.slots.map((s, i) => { const mine = i === you, edit = mine || host && s.kind !== 'human', live = s.kind === 'human' || s.kind === 'ai'; return el('div', { class: 'slot' }, el('span', { class: 'cd', style: `background:${hex(TEAM_COLORS[i])};opacity:${live ? 1 : 0.25}` }), s.kind === 'human' ? el('span', {}, mine ? `${s.name} (you)` : s.name, s.host && !mine ? ' (host)' : '') : pick(s.kind === 'ai' ? s.level : s.kind, [...(st.net ? [['open', 'Open']] : []), ['easy', 'AI, easy'], ['normal', 'AI, normal'], ['hard', 'AI, hard (+15% income)'], ['closed', 'Closed']], v => set({ slot: i, ...(['easy', 'normal', 'hard'].includes(v) ? { kind: 'ai', level: v } : { kind: v }) }), !host), pick(s.faction, FACTIONS.map(f => [f.id, f.name]), v => set({ slot: i, faction: v }), !edit || !live), pick(s.team, st.slots.map((_, t) => [t, `Team ${t + 1}`]), v => set({ slot: i, team: +v }), !edit || !live)); });
  const big = !!MAPS.find(m => m.id === st.map)?.big, lb = el('input', { type: 'checkbox', checked: big, disabled: !host, onchange: () => set({ map: sized(st.map, lb.checked) }) });
  const scroll = menu.querySelector('.dlg')?.scrollTop;
  dialog('', el('h2', {}, title), extra, el('div', { class: 'two' }, el('div', {}, el('h3', {}, 'Battlefield'), el('div', { class: 'maps' }, ...MAPS.filter(m => m.big === big).map(m => el('button', { class: 'map' + (m.id === st.map ? ' on' : ''), disabled: !host, onclick: () => set({ map: m.id }), title: m.blurb }, copy(preview(m.id)), el('span', {}, el('b', {}, m.name), el('small', {}, `${m.players} players${m.sea ? ', naval' : ''}`))))), el('label', { class: 'row' }, lb, 'Large battlefield: more than twice the ground, for longer games')), el('div', {}, el('h3', {}, 'Commanders'), ...slots, el('p', { style: 'color:var(--dim)' }, FACTIONS.map(f => `${f.name}: ${f.blurb}`).join(' ')), el('p', {}, MAPS.find(m => m.id === st.map).blurb), el('h3', {}, 'When a Commander dies'), el('div', { class: 'comrule' }, pick(st.comEnds ? 1 : 0, [[1, 'That player is out'], [0, 'The battle goes on']], v => set({ comEnds: v === '1' }), !host)), el('p', { style: 'color:var(--dim)' }, st.comEnds ? 'Lose your Commander and everything else you own goes up with it.' : 'The blast wrecks whatever is close by, but the rest of your army and base fight on. You are out when you have nothing left.'))), el('div', { class: 'row end' }, ...actions)); if (scroll) menu.querySelector('.dlg').scrollTop = scroll;
}
function skirmish() {
  const st = store('taSkirmish', { map: 'greenhaven', comEnds: true, slots: [{ kind: 'human', faction: 'a', team: 0 }, { kind: 'ai', level: 'easy', faction: 'd', team: 1 }] }); if (!MAPS.some(m => m.id === st.map)) st.map = 'greenhaven'; st.slots[0].name = localStorage.taName || 'Commander'; const n = MAPS.find(m => m.id === st.map).players; while (st.slots.length < n) st.slots.push({ kind: 'closed', level: 'normal', faction: st.slots.length % 2 ? 'd' : 'a', team: st.slots.length }); st.slots.length = n; for (const s of st.slots) s.team = Math.min(s.team, n - 1); if (st.slots.every((s, i) => !i || s.kind === 'closed')) st.slots[1].kind = 'ai';
  setup({ title: 'Skirmish', st, you: 0, host: true, set: c => { const { slot, ...r } = c; Object.assign(slot === undefined ? st : st.slots[slot], r); save('taSkirmish', st); skirmish(); }, actions: [el('button', { class: 'sb', onclick: home }, 'Back'), el('button', { class: 'go', onclick: () => { const p = st.slots.map((s, i) => ({ ...s, start: i })).filter(s => s.kind === 'human' || s.kind === 'ai'); if (new Set(p.map(s => s.team)).size < 2) return toast('You need at least two opposing teams.', true); save('taSkirmish', st); begin(new LocalSession({ map: st.map, seed: Math.random() * 2 ** 31 | 0, comEnds: st.comEnds, players: p.map((s, i) => ({ name: s.kind === 'human' ? s.name : `${FACTIONS.find(f => f.id === s.faction).name} AI ${i}`, faction: s.faction, team: s.team, ai: s.kind === 'ai' ? s.level : null, start: s.start })) })); } }, 'Start battle')] });
}
async function online(code) {
  const name = el('input', { type: 'text', maxLength: 18, value: localStorage.taName || '', placeholder: 'Commander', 'aria-label': 'Your name' }), ci = el('input', { type: 'text', maxLength: 5, value: code || '', placeholder: 'Code', style: 'width:110px;text-transform:uppercase', 'aria-label': 'Game code' }), list = el('div', {}, 'Looking for open games…'), nm = () => (localStorage.taName = name.value.trim(), name.value.trim());
  const join = c => { if (c.trim()) net.send({ t: 'join', code: c.trim(), name: nm() }); }; online.list = list; online.join = join; ci.addEventListener('keydown', e => { if (e.key === 'Enter') join(ci.value); });
  dialog('s', el('h2', {}, 'Play online'), el('h3', {}, 'Your name'), name, el('h3', {}, 'Host a game'), el('div', { class: 'row' }, el('button', { class: 'go', onclick: () => net.send({ t: 'create', name: nm(), open: true }) }, 'Host public game'), el('button', { class: 'sb', onclick: () => net.send({ t: 'create', name: nm(), open: false }) }, 'Host private game')), el('h3', {}, 'Join a game'), el('div', { class: 'row' }, ci, el('button', { class: 'sb', onclick: () => join(ci.value) }, 'Join with code')), el('h3', {}, 'Open games'), list, el('div', { class: 'row end' }, el('button', { class: 'sb', onclick: () => { clearInterval(online.t); net.close(); home(); } }, 'Back')));
  try { await net.connect(); net.send({ t: 'list' }); clearInterval(online.t); online.t = setInterval(() => (list.isConnected ? net.send({ t: 'list' }) : clearInterval(online.t)), 4000); } catch (e) { list.textContent = e.message + ' Skirmish still works offline.'; }
}
function lobby(m) {
  room = m; sessionStorage.taRoom = JSON.stringify({ code: m.code, token: m.token }); history.replaceState(null, '', '?game=' + m.code); const host = m.slots[m.you].host, link = location.origin + location.pathname + '?game=' + m.code;
  setup({ title: 'Game room', st: { ...m, net: true }, you: m.you, host, set: c => net.send({ t: 'set', ...c }), extra: el('div', { class: 'row' }, el('span', { class: 'code' }, m.code), el('button', { class: 'sb', onclick: () => navigator.clipboard.writeText(link).then(() => toast('Invite link copied'), () => toast(link)) }, 'Copy invite link'), el('span', { style: 'color:var(--dim)' }, m.open ? 'Listed publicly' : 'Private, invite only')), actions: [el('button', { class: 'sb', onclick: () => { forget(); net.send({ t: 'leave' }); online(); } }, 'Leave'), host ? el('button', { class: 'go', onclick: () => net.send({ t: 'start' }) }, 'Start battle') : el('span', {}, 'Waiting for the host to start')] });
}
function forget() { room = null; delete sessionStorage.taRoom; history.replaceState(null, '', location.pathname); }
let retry = 0;
async function rejoin() { const r = store2(); if (!r) return; toast('Connection lost. Reconnecting…', true); for (retry = 0; retry < 12; retry++) { try { await net.connect(); net.send({ t: 'join', code: r.code, token: r.token }); return; } catch { await new Promise(k => setTimeout(k, 3000)); } } toast('Could not reconnect.', true); }
const store2 = () => { try { return JSON.parse(sessionStorage.taRoom); } catch { return null; } };
function onNet(m) {
  if (m.t === 'room') lobby(m); else if (m.t === 'start') { clearInterval(online.t); begin(new NetSession(net, m)); } else if (m.t === 'turn') { if (session && session.turn) session.turn(m); } else if (m.t === 'chat') { if (hud) hud.say(m.from, m.m, m.pi); else toast((m.from ? m.from + ': ' : '') + m.m); }
  else if (m.t === 'list') { if (online.list) online.list.replaceChildren(...(m.rooms.length ? m.rooms.map(r => el('div', { class: 'row', style: 'justify-content:space-between;padding:4px 0;border-bottom:1px solid #2b3438' }, `${r.host} on ${mapName(r.map)}, ${r.have}/${r.size}`, el('button', { class: 'sb', onclick: () => online.join(r.code) }, 'Join'))) : ['Nobody is hosting right now. Host one and share the code.'])); }
  else if (m.t === 'err') { toast(m.m, true); if (m.gone) { const had = !!store2(); forget(); if (session && session.turn) quit(); else if (had) online(); } } else if (m.t === 'desync') toast('Players are out of sync. Reload the page to rejoin.', true); else if (m.t === 'closed' && store2()) rejoin();
}
function quit() { if (session) session.leave(); forget(); if (hud) hud.destroy(); hud = session = null; renderer.unload(); home(); }
function pauseMenu() {
  if (session.local) { session.paused = true; saveNow(); } const back = () => { menu.replaceChildren(); if (session.local) session.paused = false; }, vol = el('input', { type: 'range', min: 0, max: 1, step: 0.05, value: sound.vol, oninput: () => { sound.start(); sound.setVol(+vol.value); }, 'aria-label': 'Volume' }), ck = (l, k) => { const c = el('input', { type: 'checkbox', checked: hud[k], onchange: () => { hud[k] = c.checked; localStorage[k === 'classic' ? 'taClassic' : 'taEdge'] = c.checked ? '1' : '0'; } }); return el('label', { class: 'row' }, c, l); };
  dialog('s', el('h2', {}, session.local ? 'Paused' : 'Menu'), el('label', { class: 'row' }, 'Volume', vol), ...(hud.touch ? [] : [ck('Classic mouse: left-click gives orders, right-click deselects', 'classic'), ck('Scroll when the pointer touches the screen edge', 'edge')]),
    session.local ? el('label', { class: 'row' }, 'Game speed', (() => { const s = el('select', { style: 'width:auto', onchange: () => { session.speed = +s.value; } }, ...[0.5, 1, 1.5, 2, 3, 4].map(v => el('option', { value: v, selected: v === session.speed }, v + '×'))); return s; })()) : null,
    (() => { const s = el('select', { style: 'width:auto', onchange: () => renderer.setQuality(s.value) }, ...[['auto', `Auto (now ${{ high: 'high', balanced: 'balanced', saver: 'battery saver' }[renderer.level]})`], ['high', 'High'], ['balanced', 'Balanced, uses less power'], ['saver', 'Battery saver, about 30 fps']].map(([v, n]) => el('option', { value: v, selected: v === renderer.want }, n))); return el('label', { class: 'row' }, 'Graphics', s); })(), (() => { const c = el('input', { type: 'checkbox', checked: renderer.fancy, onchange: () => { renderer.fancy = c.checked; localStorage.taGfx = c.checked ? '1' : '0'; } }); return el('label', { class: 'row' }, c, 'Glow effects (turn off on slow machines)'); })(), (() => { const c = el('input', { type: 'checkbox', checked: localStorage.taFps === '1', onchange: () => { localStorage.taFps = c.checked ? '1' : '0'; } }); return el('label', { class: 'row' }, c, 'Show frame rate'); })(), session.local ? el('p', { style: 'color:var(--dim)' }, 'Skirmishes save themselves every 30 seconds, and when you pause or leave. Pick Continue on the main menu to carry on.') : null, el('div', { class: 'row end' }, el('button', { class: 'sb', onclick: () => help(pauseMenu) }, 'Controls'), canSave() ? el('button', { class: 'sb', onclick: async e => { e.target.disabled = true; if (saving) await saving; if (await saveNow()) quit(); else e.target.disabled = false; } }, 'Save and quit') : null, el('button', { class: 'sb', onclick: () => { if (session.world.over || session.replay || !session.world.players[session.me].alive) quit(); else dialog('s', el('h2', {}, 'Surrender?'), el('p', {}, 'Your base will self-destruct and the battle ends for you.'), el('div', { class: 'row end' }, el('button', { class: 'sb', onclick: pauseMenu }, 'Keep fighting'), el('button', { class: 'sb', onclick: async () => { if (session.local) { session.world.over ||= { team: -1, tick: session.world.tick }; await dropNow(); } quit(); } }, 'Surrender'))); } }, session.world.over || session.replay || !session.world.players[session.me].alive ? 'Leave' : 'Surrender'), el('button', { class: 'go', onclick: back }, 'Resume')));
}
function help(back) {
  const go = typeof back === 'function' ? back : hud ? () => menu.replaceChildren() : home, K = (hud ? hud.touch : TOUCH) ? [['Tap', 'Select a unit, or give the selection an order'], ['Drag', 'Move the view'], ['Pinch', 'Zoom'], ['Hold, then drag', 'Select everything in a box'], ['Double-tap', 'Select all of that type on screen'], ['Queue', 'Add orders to the end of the list, or build five at a time'], ['Build', 'Tap a site, or drag to lay a row, then press Build'], ['Hold a factory item', 'Take one off the queue'], ['Small map', 'Tap or drag to look elsewhere']] : [['Left-click / drag', 'Select'], ['Right-click', 'Move, attack, help build or reclaim'], ['Shift', 'Queue orders, or drag a row of buildings'], ['Wheel, arrows', 'Zoom, scroll'], ['Middle-drag', 'Pan'], ['Double-click', 'Select all of that type on screen'], ['A  W', 'Attack target, assault-move'], ['M  P  G  S', 'Move, patrol, guard, stop'], ['R  E  C', 'Repair, reclaim, capture'], ['D', 'Disruptor (Commander)'], ['L  U', 'Load and unload a transport'], ['I', 'Revive a wreck'], ['K  X', 'Cloak, switch on/off'], ['F  V', 'Fire and movement stance'], ['[  ]', 'Rotate a building'], ['Ctrl+1–9, 1–9', 'Set and recall groups'], ['Ctrl+C, N', 'Commander, next idle builder'], ['Ctrl+A  Z  F', 'All units, same type, factories'], ['Ctrl+D', 'Self-destruct'], ['Space, + −', 'Pause and speed (skirmish)'], ['T, Enter', 'Track selection, chat']];
  dialog('', el('h2', {}, 'How to play'), el('p', {}, 'Everything costs metal and energy, and both flow continuously. If you spend faster than you earn, every builder and factory you own slows down together. Watch the two bars at the top.'), el('ol', {}, ...['Select your Commander. Put Metal Extractors on the grey deposits nearby.', 'Build Solar Collectors, or Wind Generators if the map is windy.', 'Build a Walker Plant or Vehicle Plant, then make two or three construction units.', 'Expand to more deposits, and look for steam vents: orange triangles on the small map, glowing craters on the ground. A Geothermal Plant on one makes 250 energy. Select a builder to have both labelled.', 'Right-click a building site, a factory or another builder with spare builders to speed it up.', 'Take the high ground. Guns reach 10% further for each level they fire down, shots fired uphill do 20% less damage, and radar cannot see through a hill.', 'Reclaim wreckage after every fight. It is worth over half the metal.', 'Nobody is safe behind a cliff: transports carry tanks over and jump-jet walkers leap up. A shield stops shells and rockets, but not lasers, bombs or tanks that drive in underneath.', 'Construction units build advanced factories, which lead to fusion power, long-range guns and nukes.'].map(t => el('li', {}, t))), el('p', {}, 'Your Commander’s Disruptor kills anything in one shot. Lose the Commander and, by default, you lose the game.'), el('h3', {}, 'Controls'), el('div', { class: 'keys' }, ...K.map(([k, v]) => el('div', {}, el('kbd', {}, k), v))), el('div', { class: 'row end' }, el('button', { class: 'go', onclick: () => go() }, 'Done')));
}
function gameOver(team) {
  if (overShown || session.replay) return; overShown = true; if (session.local) dropNow(); const w = session.world, win = w.players[session.me].team === team, why = hud.reasons(win), s = Math.floor(w.tick / 20); setTimeout(() => { if (!hud) return; dialog('s', el('h2', { style: `color:var(${win ? '--grn' : team === -1 ? '--en' : '--bad'})` }, win ? 'Victory' : team === -1 ? 'Draw' : 'Defeat'), el('p', {}, `The battle lasted ${Math.floor(s / 60)} min ${s % 60} s.`), ...why.map(t => el('p', {}, t)), el('table', {}, el('tr', {}, ...['', 'Built', 'Lost', 'Kills', 'Metal mined'].map(h => el('th', {}, h))), ...w.players.map((p, i) => el('tr', {}, el('td', { style: `color:${hex(renderer.colors[i])}` }, p.name), ...[p.stats.built, p.stats.lost, p.stats.kills, Math.round(p.stats.metal)].map(v => el('td', {}, String(v)))))), el('div', { class: 'row end' }, el('button', { class: 'sb', onclick: () => menu.replaceChildren() }, 'View battlefield'), ending ? el('button', { class: 'sb', onclick: () => watch(ending) }, 'Watch the ending') : null, ending && !win ? el('button', { class: 'sb', onclick: () => playFrom(ending) }, 'Play on from before it') : null, el('button', { class: 'go', onclick: quit }, 'Main menu'))); }, 3500);
}

const q = new URLSearchParams(location.search).get('game'), saved = store2(); home();
if (saved && (!q || q === saved.code)) net.connect().then(() => net.send({ t: 'join', code: saved.code, token: saved.token, name: localStorage.taName }), () => {}); else if (q) online(q);
window.__sf = { get session() { return session; }, get hud() { return hud; }, renderer, begin, LocalSession, fogU, DEFS };
