import test from 'node:test';
import assert from 'node:assert/strict';
import { NetSession } from '../src/net/session.js';

test('a hidden client replays every buffered order and sends the same hashes as a visible client', () => {
  const cfg = { map: 'greenhaven', seed: 5, players: ['a', 'd'].map((faction, team) => ({ faction, team, start: team })) };
  const make = hashes => new NetSession({ send: m => hashes.push(m) }, { cfg, you: 0 });
  const a = [], b = [], live = make(a), hidden = make(b), id = live.world.players[0].com;
  const update = s => s.update(1 / 30, () => {});
  for (let n = 1; n <= 240; n++) {
    const c = n === 80 ? [[0, { c: 'move', u: [id], x: 52, z: 50 }]] : [];
    live.turn({ n, c });
    hidden.turn({ n, c });
    for (let i = 0; i < 3; i++) {
      update(live);
      if (n < 30 || n > 200) update(hidden);
    }
  }
  for (const client of [live, hidden]) {
    for (let i = 0; i < 300 && client.done < 240; i++) update(client);
    assert.equal(client.done, 240);
    assert.equal(client.byN.size, 0);
    assert.ok(client.world.byId.get(id).x > 45);
  }
  assert.equal(a.length, 2);
  assert.deepEqual(b, a);
  assert.equal(hidden.world.hash(), live.world.hash());
});
