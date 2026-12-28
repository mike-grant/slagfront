import test from 'node:test'; import assert from 'node:assert/strict'; import { WebSocket } from 'ws'; import { createServer, cleanCommand } from '../server/index.js';
const wait = ms => new Promise(r => setTimeout(r, ms));
test('commands are rebuilt flat', () => { assert.deepEqual(cleanCommand({ c: 'move', x: 1, z: NaN, u: [1, 'a', [2], 3], evil: { a: 1 }, d: {} }), { c: 'move', x: 1, u: [1, 3] }); assert.equal(cleanCommand({ c: {} }), null); assert.equal(cleanCommand({ c: 'move', u: Array(9000).fill(1) }).u.length, 600); });
test('malformed messages cannot crash the server or another match', async () => {
  const srv = createServer(); await new Promise(r => srv.listen(0, r)); const url = `ws://localhost:${srv.address().port}/ws`;
  const open = async () => { const ws = new WebSocket(url); ws.msgs = []; ws.on('error', () => {}); ws.on('message', d => ws.msgs.push(JSON.parse(d))); await new Promise(r => ws.on('open', r)); return ws; }, tx = (w, m) => w.send(typeof m === 'string' ? m : JSON.stringify(m)), turns = w => w.msgs.filter(m => m.t === 'turn');
  const host = async () => { const w = await open(); tx(w, { t: 'create', name: 'x' }); tx(w, { t: 'set', slot: 1, kind: 'ai' }); tx(w, { t: 'start' }); await wait(250); return w; };
  try {
    const good = await host(), bad = await host(); assert.ok(turns(good).length && turns(bad).length);
    const obj = '{"toString":1,"valueOf":1}'; for (const t of ['create', 'join', 'set', 'chat', 'hash', 'cmd', 'list', 'start']) { const w = await open(); for (const k of ['name', 'code', 'slot', 'm', 'c', 'token', 'map', 'n', 'h']) tx(w, `{"t":"${t}","${k}":${obj}}`); tx(w, `{"t":${obj}}`); w.close(); }
    tx(bad, `{"t":"cmd","c":{"c":"move","u":${'['.repeat(15000)}${']'.repeat(15000)}}}`); for (let i = 0; i < 50; i++) tx(bad, { t: 'cmd', c: { c: 'move', junk: 'x'.repeat(20000), u: [1], x: 1, z: 1 } }); bad.send(Buffer.alloc(40000)); await wait(400);
    const n = turns(good).length; await wait(400); assert.ok(turns(good).length > n, 'the other match keeps running'); assert.ok(!JSON.stringify(bad.msgs).includes('junk')); assert.ok(turns(bad).every(m => JSON.stringify(m).length < 14000)); const late = await open(); tx(late, { t: 'list' }); await wait(100); assert.ok(late.msgs.some(m => m.t === 'list'));
  } finally { for (const x of srv.wss.clients) x.terminate(); srv.close(); }
});
