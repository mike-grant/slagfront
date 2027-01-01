// All sound is synthesised, so there is nothing to download.
export class Sound {
  constructor() { this.vol = +(localStorage.taVol ?? 0.6); this.last = {}; this.listener = null; }
  start() { if (this.c) { this.c.resume(); return; } const C = window.AudioContext || window.webkitAudioContext; if (!C) return; const c = this.c = new C(); this.out = c.createGain(); this.out.gain.value = this.vol; const k = c.createDynamicsCompressor(); this.out.connect(k); k.connect(c.destination); const n = c.sampleRate * 2, b = this.noise = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; }
  setVol(v) { this.vol = v; localStorage.taVol = v; if (this.out) this.out.gain.value = v; }
  gate(k, ms) { const t = performance.now(); if (t - (this.last[k] || 0) < ms) return false; this.last[k] = t; return true; }
  bus(x, z, g) { // distance and stereo position relative to the camera
    let v = g, pan = 0; if (x !== undefined && this.listener) { const l = this.listener(), dx = x - l.x, dz = z - l.z, d = Math.hypot(dx, dz) / (l.dist * 0.8 + 12); v = g / (1 + d * d * 2.2) * Math.min(1, 75 / (l.dist + 15)); pan = Math.max(-0.8, Math.min(0.8, dx / l.dist)); }
    if (v < 0.012) return null; const a = this.c.createGain(); a.gain.value = v; const p = this.c.createStereoPanner(); p.pan.value = pan; a.connect(p); p.connect(this.out); return a;
  }
  tone(b, type, f0, f1, t, g, at = 0) { const c = this.c, o = c.createOscillator(), a = c.createGain(), s = c.currentTime + at; o.type = type; o.frequency.setValueAtTime(f0, s); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), s + t); a.gain.setValueAtTime(0, s); a.gain.linearRampToValueAtTime(g, s + 0.004); a.gain.exponentialRampToValueAtTime(0.001, s + t); o.connect(a); a.connect(b); o.start(s); o.stop(s + t + 0.02); }
  hiss(b, f0, f1, t, g, type = 'lowpass', q = 0.7) { const c = this.c, n = c.createBufferSource(), f = c.createBiquadFilter(), a = c.createGain(), s = c.currentTime; n.buffer = this.noise; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, s); f.frequency.exponentialRampToValueAtTime(f1, s + t); a.gain.setValueAtTime(g, s); a.gain.exponentialRampToValueAtTime(0.001, s + t); n.connect(f); f.connect(a); a.connect(b); n.start(s, Math.random()); n.stop(s + t); }
  weapon(k, wd, x, z) {
    if (!this.c || !this.gate('w' + k + (wd.dmg > 150), k === 'flame' ? 110 : 45)) return; const b = this.bus(x, z, 0.5); if (!b) return; const r = 0.92 + Math.random() * 0.16, big = Math.min(2.5, wd.scale || 1);
    if (k === 'beam') { const h = wd.w > 0.2; this.tone(b, 'sawtooth', (h ? 900 : 1900) * r, h ? 130 : 420, h ? 0.4 : 0.16, 0.22); this.tone(b, 'square', (h ? 440 : 940) * r, h ? 60 : 200, h ? 0.45 : 0.14, 0.12); }
    else if (k === 'bolt') { this.hiss(b, 3200 * r, 500, 0.09, 0.55); this.tone(b, 'square', 260 * r, 80, 0.07, 0.2); } else if (k === 'shell') { this.hiss(b, 1500 * r / big, 90, 0.28 * big, 0.9); this.tone(b, 'sine', 170 * r / big, 38, 0.25 * big, 0.8); }
    else if (k === 'msl') this.hiss(b, 700 * r, 3200, 0.4, 0.35, 'bandpass', 1.2); else if (k === 'arc') { this.hiss(b, 5200, 1200, 0.25, 0.6, 'highpass'); this.tone(b, 'sawtooth', 120, 60, 0.2, 0.3); } else if (k === 'disrupt') { this.tone(b, 'sawtooth', 90, 420, 0.5, 0.5); this.hiss(b, 400, 2600, 0.7, 0.8); } else if (k === 'torp') { this.hiss(b, 500 * r, 180, 0.5, 0.6); this.tone(b, 'sine', 120, 50, 0.3, 0.4); } else if (k === 'flame') this.hiss(b, 900, 500, 0.22, 0.25); else if (k === 'nuke') this.hiss(b, 200, 1800, 3, 1);
  }
  boom(s, x, z) { if (!this.c || !this.gate('b' + Math.round(s), 55)) return; const b = this.bus(x, z, Math.min(1.3, 0.28 + s * 0.22)); if (!b) return; const t = Math.min(3.5, 0.3 + s * 0.35); this.hiss(b, 1400 / (0.7 + s * 0.4), 45, t, 1); this.tone(b, 'sine', 110 / (0.8 + s * 0.2), 26, t * 0.8, 0.9); }
  jump(x, z) { if (!this.c || !this.gate('jump', 90)) return; const b = this.bus(x, z, 0.4); if (!b) return; this.hiss(b, 500, 2400, 0.55, 0.6, 'bandpass', 0.9); this.tone(b, 'sine', 70, 130, 0.4, 0.4); }
  soak(d, x, z) { if (!this.c || !this.gate('soak', 60)) return; const b = this.bus(x, z, Math.min(0.9, 0.25 + d * 0.0008)); if (!b) return; const f = 620 - Math.min(380, d * 0.3); this.tone(b, 'sine', f * 1.5, f, 0.35, 0.5); this.tone(b, 'triangle', f * 2.02, f * 1.2, 0.22, 0.25); if (d > 1000) this.tone(b, 'sawtooth', 300, 40, 1.1, 0.5); }
  ui(k) {
    if (!this.c || !this.gate('u' + k, 40)) return; const b = this.bus(undefined, 0, 0.22); const T = { sel: [['square', 660, 660, 0.05, 0.3], ['square', 990, 990, 0.05, 0.25, 0.05]], ok: [['square', 520, 780, 0.07, 0.3]], build: [['triangle', 300, 900, 0.12, 0.6]], place: [['square', 180, 90, 0.12, 0.6]], no: [['sawtooth', 160, 110, 0.18, 0.4]], done: [['triangle', 880, 880, 0.08, 0.5], ['triangle', 1320, 1320, 0.14, 0.5, 0.09]], alert: [['square', 740, 740, 0.1, 0.4], ['square', 550, 550, 0.1, 0.4, 0.13], ['square', 740, 740, 0.1, 0.4, 0.26]], click: [['square', 1200, 700, 0.03, 0.25]] }[k];
    if (T) for (const a of T) this.tone(b, ...a);
  }
}
