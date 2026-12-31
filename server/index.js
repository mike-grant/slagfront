// Serves the built game and relays multiplayer matches. The server never simulates:
// it stamps each player's commands with their slot and broadcasts numbered turns.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomInt } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { MAPS } from '../src/sim/map.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TURN_MS = 100, GRACE = +(process.env.REJOIN_GRACE_MS || 60000), MAX_ROOMS = 200, MAX_CONNS = 600, MAX_LOG = 16e6, MAX_ALL_LOGS = 256e6, MAX_TURN_BYTES = 12000; // log limits are in bytes
const TYPES = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.hdr': 'image/vnd.radiance', '.webmanifest': 'application/manifest+json', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

// Rebuild a command from known flat fields, so nothing nested or oversized is ever stored or relayed.
export function cleanCommand(c) {
  if (!c || typeof c !== 'object' || typeof c.c !== 'string' || c.c.length > 12) return null;
  const o = { c: c.c }; for (const k of ['x', 'z', 'r', 'id', 'q', 'f', 'n', 'v']) if (typeof c[k] === 'number' && Number.isFinite(c[k])) o[k] = c[k];
  if (typeof c.d === 'string' && c.d.length <= 24) o.d = c.d;
  if (Array.isArray(c.u)) o.u = c.u.slice(0, 600).filter(n => Number.isSafeInteger(n) && n > 0);
  return o;
}

export function createServer() {
  const server = http.createServer(async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p === '/healthz') { res.end('ok'); return; } if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, path.normalize(p)); if (!f.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }
      const data = await readFile(f);
      res.writeHead(200, { 'content-length': data.length, 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff' }); res.end(data);
    } catch { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found. If this is a fresh checkout, run: npm run build'); }
  });
  const rooms = new Map(), wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 });
  const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
  const text = (s, n) => (typeof s === 'string' ? s : '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
  const code = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let c; do { c = Array.from({ length: 5 }, () => A[randomInt(A.length)]).join(''); } while (rooms.has(c)); return c; };
  const mapOf = id => MAPS.find(m => m.id === id) || MAPS[0];
  const all = (r, m) => { const s = JSON.stringify(m); for (const q of r.slots) send(q.ws, s); };
  const humans = r => r.slots.filter(s => s.kind === 'human');
  const pub = r => ({ t: 'room', code: r.code, map: r.map, comEnds: r.comEnds, open: r.open, started: r.started, slots: r.slots.map(s => ({ kind: s.kind, name: s.name, faction: s.faction, team: s.team, level: s.level, host: s.kind === 'human' && s.token === r.host, on: !!s.ws })) });
  const sync = r => { for (const [i, s] of r.slots.entries()) if (s.ws) send(s.ws, { ...pub(r), you: i, token: s.token }); };
  const blank = i => ({ kind: 'open', name: '', faction: i % 2 ? 'd' : 'a', team: i, level: 'normal', token: null, ws: null, cmds: [] });
  let logBytes = 0; // across all rooms
  const drop = r => { if (!rooms.has(r.code)) return; logBytes -= r.logSize || 0; clearInterval(r.timer); clearTimeout(r.reap); rooms.delete(r.code); };
  const resize = r => {
    const n = mapOf(r.map).players; while (r.slots.length < n) r.slots.push(blank(r.slots.length));
    if (r.slots.length > n) { const keep = r.slots.filter(s => s.kind === 'human').concat(r.slots.filter(s => s.kind !== 'human')).slice(0, n); if (humans(r).length > n) return false; r.slots = keep; r.slots.forEach((s, i) => { s.team = Math.min(s.team, n - 1); if (s.ws) s.ws.slot = i; }); } return true;
  };
  function seat(r, ws, name) {
    let i = r.slots.findIndex(s => s.kind === 'open'); if (i < 0) return false;
    Object.assign(r.slots[i], { kind: 'human', name, token: randomBytes(16).toString('hex'), ws, cmds: [] }); ws.room = r; ws.slot = i; return true;
  }
  function start(r) {
    const used = r.slots.map((s, i) => [s, i]).filter(([s]) => s.kind === 'human' || s.kind === 'ai'); if (new Set(used.map(([s]) => s.team)).size < 2) return 'You need at least two opposing teams.';
    r.started = true; r.n = 0; r.log = []; r.logSize = 0; r.hashes = new Map();
    r.cfg = { map: r.map, seed: randomInt(2 ** 31), comEnds: r.comEnds, players: used.map(([s, i]) => ({ name: s.name || `AI ${s.level}`, faction: s.faction, team: s.team, ai: s.kind === 'ai' ? s.level : null, start: i })) };
    used.forEach(([s], i) => { s.pi = i; if (s.ws) send(s.ws, { t: 'start', cfg: r.cfg, you: i, n: 0 }); });
    let next = performance.now() + TURN_MS;
    r.timer = setInterval(() => { let k = 0; try { while (performance.now() >= next && k++ < 20) { next += TURN_MS; turn(r); } } catch (e) { console.error(`room ${r.code} failed`, e); drop(r); return; } if (performance.now() - next > 5000) next = performance.now(); }, 20); return null;
  }
  function turn(r) {
    r.n++; const c = []; for (const s of r.slots) if (s.kind === 'human' && s.cmds.length) { for (const x of s.cmds) c.push([s.pi, x]); s.cmds = []; s.bytes = 0; }
    if (c.length) { const n = JSON.stringify(c).length + 16; r.log.push([r.n, c]); r.logSize += n; logBytes += n; } all(r, { t: 'turn', n: r.n, c: c.length ? c : null });
    if (r.logSize > MAX_LOG || logBytes > MAX_ALL_LOGS || r.n > 10 * 3600 * 5) { all(r, { t: 'err', m: 'This match hit the server time limit.' }); drop(r); }
  }
  function leave(ws, explicit) {
    const r = ws.room; if (!r) return; const s = r.slots[ws.slot]; ws.room = null; if (!s || s.ws !== ws) return; s.ws = null;
    if (!r.started) { r.slots[ws.slot] = { ...blank(ws.slot), team: s.team, faction: s.faction }; if (r.host === s.token) { const h = humans(r)[0]; if (h) r.host = h.token; else return drop(r); } return sync(r); }
    all(r, { t: 'chat', from: '', m: explicit ? `${s.name} left the battle.` : `${s.name} lost connection. Holding their place for ${Math.round(GRACE / 1000)}s.` });
    const quit = () => { if (!s.ws) { s.cmds.push({ c: 'resign' }); s.token = null; } }; if (explicit) quit(); else setTimeout(quit, GRACE).unref();
    if (!r.slots.some(q => q.ws)) { clearTimeout(r.reap); r.reap = setTimeout(() => { if (!r.slots.some(q => q.ws)) drop(r); }, explicit ? 1000 : GRACE + 1000); r.reap.unref(); }
  }
  const handlers = {
    list(ws) { send(ws, { t: 'list', rooms: [...rooms.values()].filter(r => r.open && !r.started && r.slots.some(s => s.kind === 'open')).slice(0, 40).map(r => ({ code: r.code, map: r.map, host: (humans(r).find(s => s.token === r.host) || {}).name, have: r.slots.filter(s => s.kind !== 'open').length, size: r.slots.length })) }); },
    create(ws, m) {
      if (ws.room) leave(ws, true); if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', m: 'The server is full. Try again in a few minutes.' });
      const r = { code: code(), map: mapOf(m.map).id, comEnds: true, open: !!m.open, started: false, slots: [] }; resize(r); rooms.set(r.code, r); seat(r, ws, text(m.name, 18) || 'Commander'); r.host = r.slots[ws.slot].token; sync(r);
    },
    join(ws, m) {
      if (ws.room) leave(ws, true); const r = rooms.get(text(m.code, 8).toUpperCase()); if (!r) return send(ws, { t: 'err', m: 'No game with that code. It may have ended.', gone: true });
      if (m.token) { const i = r.slots.findIndex(s => s.token && s.token === m.token); if (i >= 0) { const s = r.slots[i]; if (s.ws) { s.ws.room = null; s.ws.close(); } s.ws = ws; ws.room = r; ws.slot = i; clearTimeout(r.reap); if (r.started) { send(ws, { t: 'start', cfg: r.cfg, you: s.pi, log: r.log, n: r.n }); all(r, { t: 'chat', from: '', m: `${s.name} is back.` }); } else sync(r); return; } }
      if (r.started) return send(ws, { t: 'err', m: 'That game has already started.', gone: true }); if (!seat(r, ws, text(m.name, 18) || 'Commander')) return send(ws, { t: 'err', m: 'That game is full.', gone: true }); sync(r);
    },
    set(ws, m) {
      const r = ws.room; if (!r || r.started) return; const me = r.slots[ws.slot], host = me.token === r.host, i = m.slot, s = Number.isInteger(i) ? r.slots[i] : null;
      if (s && (s === me || host && s.kind !== 'human')) { if (m.faction === 'a' || m.faction === 'd') s.faction = m.faction; if (Number.isInteger(m.team) && m.team >= 0 && m.team < r.slots.length) s.team = m.team; }
      if (host) {
        if (s && s.kind !== 'human' && ['open', 'ai', 'closed'].includes(m.kind)) s.kind = m.kind; if (s && ['easy', 'normal', 'hard'].includes(m.level)) s.level = m.level;
        if (m.map && MAPS.some(q => q.id === m.map)) { const was = r.map; r.map = m.map; if (!resize(r)) { r.map = was; send(ws, { t: 'err', m: 'That map has too few start positions for everyone here.' }); } } if (typeof m.comEnds === 'boolean') r.comEnds = m.comEnds; if (typeof m.open === 'boolean') r.open = m.open;
      } sync(r);
    },
    start(ws) { const r = ws.room; if (!r || r.started || r.slots[ws.slot].token !== r.host) return; const e = start(r); if (e) send(ws, { t: 'err', m: e }); },
    cmd(ws, m) { const r = ws.room; if (!r || !r.started) return; const c = cleanCommand(m.c), s = r.slots[ws.slot]; if (!c) return; const n = JSON.stringify(c).length; if (s.cmds.length < 60 && (s.bytes || 0) + n <= MAX_TURN_BYTES) { s.bytes = (s.bytes || 0) + n; s.cmds.push(c); } },
    chat(ws, m) { const r = ws.room, x = text(m.m, 200); if (r && x) all(r, { t: 'chat', from: r.slots[ws.slot].name, pi: r.slots[ws.slot].pi, m: x }); },
    hash(ws, m) { const r = ws.room; if (!r || !r.started || !Number.isInteger(m.h) || !Number.isInteger(m.n) || m.n < 0 || m.n > r.n * 2 || m.n % 200) return; const h = r.hashes.get(m.n); if (h === undefined) { r.hashes.set(m.n, m.h); if (r.hashes.size > 50) r.hashes.delete(r.hashes.keys().next().value); } else if (h !== m.h && !r.bad) { r.bad = true; console.error(`desync in ${r.code} at tick ${m.n}`); all(r, { t: 'desync', n: m.n }); } },
    leave(ws) { leave(ws, true); }
  };
  wss.on('connection', ws => {
    ws.on('error', () => {}); if (wss.clients.size > MAX_CONNS) return ws.close(1013); ws.alive = true; ws.credit = 120; ws.last = Date.now(); ws.on('pong', () => { ws.alive = true; }); ws.on('close', () => leave(ws, false));
    ws.on('message', d => { // simple token bucket: 60 messages/s sustained
      const now = Date.now(); ws.credit = Math.min(120, ws.credit + (now - ws.last) * 0.06); ws.last = now; if (ws.credit < 1) return; ws.credit--;
      let m; try { m = JSON.parse(d); } catch { return; } if (!m || typeof m !== 'object' || typeof m.t !== 'string' || !Object.hasOwn(handlers, m.t)) return;
      try { handlers[m.t](ws, m); } catch (e) { console.error('bad message', m.t, e); ws.terminate(); }
    });
  });
  const beat = setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 15000); beat.unref();
  server.on('close', () => { clearInterval(beat); for (const r of rooms.values()) drop(r); }); server.wss = wss; return server;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const port = +(process.env.PORT || 8080); createServer().listen(port, () => console.log(`Slagfront server on http://localhost:${port}`)); }
