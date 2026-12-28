import test from 'node:test'; import assert from 'node:assert/strict'; import { WebSocket } from 'ws'; process.env.REJOIN_GRACE_MS = '1500'; const { createServer } = await import('../server/index.js'); const { NetSession } = await import('../src/net/session.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
async function client(port) { const ws = new WebSocket(`ws://localhost:${port}/ws`), c = { ws, msgs: [], s: null, send: m => ws.readyState === 1 && ws.send(JSON.stringify(m)), last: t => c.msgs.filter(m => m.t === t).at(-1), until: async t => { for (let i = 0; i < 200; i++) { const m = c.last(t); if (m) return m; await wait(20); } throw new Error('no ' + t); } }; ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'start') c.s = new NetSession(c, m); else if (m.t === 'turn') c.s && c.s.turn(m); else c.msgs.push(m); }); await new Promise(r => ws.on('open', r)); return c; }
const pump = async (cs, secs) => { for (let i = 0; i < secs * 30; i++) { for (const c of cs) if (c.s) c.s.update(1 / 30, () => {}); await wait(33); } };
test('host, join, play, drop, rejoin and resign, all in sync', async () => {
  const srv = createServer(); await new Promise(r => srv.listen(0, r)); const port = srv.address().port;
  try {
    const a = await client(port), b = await client(port); a.send({ t: 'create', name: 'Ann', open: true }); const room = await a.until('room'); b.send({ t: 'join', code: room.code, name: 'Bob<script>' }); const rb = await b.until('room'); assert.equal(rb.you, 1); assert.ok(!JSON.stringify(rb.slots).includes(room.token), 'tokens stay private');
    b.send({ t: 'start' }); await wait(100); assert.equal(a.s, null, 'only the host can start'); a.send({ t: 'start' }); await wait(200); assert.ok(a.s && b.s);
    const go = (c, x) => c.s.send({ c: 'move', u: [c.s.world.players[c.s.me].com], x, z: x }); go(a, 60); go(b, 120); b.s.send({ c: 'selfd', u: [a.s.world.players[0].com] }); await pump([a, b], 4);
    const check = (p, q) => { const n = Math.max(p.s.world.tick, q.s.world.tick) + 4; return [p, q].map(c => { c.s.acc = 0; while (c.s.world.tick < n && (c.s.have - c.s.done) * 2 - c.s.sub > 0) { c.s.acc = 1; c.s.update(0, () => {}); } return c; }); };
    await wait(600); check(a, b); assert.equal(a.s.world.tick, b.s.world.tick); assert.equal(a.s.world.hash(), b.s.world.hash()); const ca = a.s.world.byId.get(a.s.world.players[0].com); assert.ok(ca && ca.sd === 0, 'cannot order the enemy'); assert.ok(Math.hypot(ca.x - 36, ca.z - 36) > 4, 'my order was carried out');
    b.ws.terminate(); await pump([a], 0.5); const c = await client(port); c.send({ t: 'join', code: room.code, token: rb.token }); await wait(200); assert.ok(c.s, 'rejoined'); await pump([a, c], 1); await wait(600); check(a, c); assert.equal(a.s.world.tick, c.s.world.tick); assert.equal(a.s.world.hash(), c.s.world.hash()); assert.ok(!a.last('desync'));
    c.send({ t: 'leave' }); await pump([a], 6); assert.equal(a.s.world.over?.team, 0); a.ws.terminate();
  } finally { for (const x of srv.wss.clients) x.terminate(); srv.close(); }
});
