// A session owns the World clock. LocalSession runs it freely; NetSession only
// advances when the server hands it the next numbered turn (deterministic lockstep).
import { World, TPS } from '../sim/world.js';

class Base {
  constructor(cfg, me, world) { this.cfg = cfg; this.me = me; this.world = world || new World(cfg); this.acc = 0; this.speed = 1; this.paused = false; this.alpha = 1; }
  tick(cmds, onTick) { this.world.step(cmds); const ev = this.world.ev; this.world.ev = []; onTick(ev); }
}
export class LocalSession extends Base {
  constructor(cfg, me = 0, world) { super(cfg, me, world); this.q = []; this.local = true; }
  send(c) { this.q.push([this.me, c]); }
  update(dt, onTick) {
    if (this.paused) { this.alpha = 1; return; }
    this.acc += dt * TPS * this.speed; const t0 = performance.now(); let n = 0;
    while (this.acc >= 1) { const q = this.q; this.q = []; this.tick(q, onTick); this.acc--; n++; if (performance.now() - t0 > 30) { this.acc = Math.min(this.acc, 1); break; } }
    this.alpha = Math.min(1, this.acc);
  }
  leave() {}
}
export const TICKS_PER_TURN = 2;
export class NetSession extends Base {
  constructor(net, m) { super(m.cfg, m.you); this.net = net; this.turns = []; this.sub = 0; this.behind = 0; this.log = m.log || []; for (const [n, c] of this.log) this.pend(n, c); this.have = m.n || 0; this.done = 0; }
  pend(n, c) { (this.byN || (this.byN = new Map())).set(n, c); }
  turn(m) { this.pend(m.n, m.c); this.have = m.n; }
  send(c) { this.net.send({ t: 'cmd', c }); }
  update(dt, onTick) {
    const avail = () => (this.have - this.done) * TICKS_PER_TURN - this.sub, lag = avail(); this.behind = lag;
    // Hold a small jitter buffer; run faster when it overfills, flat out after a rejoin.
    const rate = lag > 40 ? 1e6 : lag > 8 ? 1.6 : lag > 5 ? 1.15 : lag < 2 ? 0.85 : 1;
    this.acc = Math.min(this.acc + dt * TPS * rate, lag > 40 ? 4000 : 6); const t0 = performance.now(), budget = lag > 40 ? 40 : 14;
    while (this.acc >= 1 && avail() > 0) {
      let c = null; if (this.sub === 0) { c = this.byN.get(this.done + 1); this.byN.delete(this.done + 1); }
      this.tick(c, onTick); this.acc--; if (++this.sub >= TICKS_PER_TURN) { this.sub = 0; this.done++; }
      if (this.world.tick % 200 === 0) this.net.send({ t: 'hash', n: this.world.tick, h: this.world.hash() });
      if (performance.now() - t0 > budget) break;
    }
    this.alpha = Math.min(1, this.acc);
  }
  leave() { this.net.send({ t: 'leave' }); }
}

export class Net {
  constructor(on) { this.on = on; this.ws = null; }
  connect() {
    if (this.ws && this.ws.readyState <= 1) return this.ready;
    const ws = this.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.onmessage = e => { const m = JSON.parse(e.data); this.on(m); }; ws.onclose = () => { if (this.ws === ws) this.on({ t: 'closed' }); };
    return this.ready = new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('Could not reach the game server.')); });
  }
  send(m) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  close() { const w = this.ws; this.ws = null; if (w) w.close(); }
}
