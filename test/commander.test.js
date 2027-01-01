import test from 'node:test'; import assert from 'node:assert/strict'; import { mk, run, com, add } from './helpers.js';
const lose = comEnds => { const w = mk({ comEnds }), c = com(w), near = add(w, 'a_light', 0, c.x + 3, c.z), far = add(w, 'a_solar', 0, c.x + 30, c.z); run(w, 0.5); w.kill(c, 1, 'dead'); run(w, 6); return { w, near, far }; };
test('with the rule on, a dead Commander takes everything with it', () => { const { w, near, far } = lose(true); assert.ok(near.dead && far.dead); assert.equal(w.over.team, 1); });
test('with the rule off, only what is close to the blast is lost and the battle goes on', () => {
  const { w, near, far } = lose(false); assert.ok(near.dead && !far.dead); assert.ok(w.players[0].alive && !w.over);
  w.kill(far, 1, 'dead'); run(w, 1); assert.equal(w.over.team, 1, 'out once nothing is left');
});
