// Fingers on the battlefield. One finger taps to select or give an order and drags to move the
// view; hold, then drag, to box-select. Two fingers pinch to zoom and slide to pan. Everything
// ends up in the same Hud methods the mouse uses.
const SLOP = 10, HOLD = 380;

export function watchTouch(hud, cv, on) {
  const fingers = new Map(); let mode = null, hold = 0, last = null, start = null;
  const r = hud.r, ev = (x, y) => ({ clientX: x, clientY: y, shiftKey: hud.queue }), at = p => r.pick(p.x, p.y);
  const pan = (dx, dy) => { const k = r.dist / innerHeight * 0.62; r.focus.x -= dx * k; r.focus.z -= dy * k * 1.2; hud.track = false; };
  const pair = () => { const [a, b] = [...fingers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) }; };
  const box = p => { mode = 'box'; hud.down = { x: p.x0, y: p.y0 }; hud.mouse.x = p.x; hud.mouse.y = p.y; };
  const clear = () => { clearTimeout(hold); hud.down = null; hud.areaC = null; };

  on(cv, 'pointerdown', e => {
    if (e.pointerType === 'mouse') return;
    if (!hud.touch) { hud.touch = true; document.body.classList.add('touch'); }
    e.preventDefault(); hud.snd.start(); hud.mouse.in = false; hud.mouse.ui = true;
    try { cv.setPointerCapture(e.pointerId); } catch { /* the finger has already gone */ }
    const p = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }; fingers.set(e.pointerId, p);
    if (fingers.size === 1) { mode = 'tap'; hold = setTimeout(() => { if (mode === 'tap' && !hud.place && !hud.mode) { box(p); navigator.vibrate?.(15); } }, HOLD); }
    else if (fingers.size === 2) { clear(); mode = 'pinch'; start = pair(); }
  });
  on(cv, 'pointermove', e => {
    const p = fingers.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (mode === 'pinch') {
      if (fingers.size < 2) return; p.x = e.clientX; p.y = e.clientY; const q = pair(), g = at(q);
      r.dist = r.distT = Math.max(16, Math.min(hud.w.W * 0.95, r.dist * start.d / q.d)); // the ground between the fingers stays put
      if (g) { const k = 1 - start.d / q.d; r.focus.x += (g.x - r.focus.x) * k; r.focus.z += (g.z - r.focus.z) * k; } pan(q.x - start.x, q.y - start.y); start = q; return;
    }
    if (mode === 'tap' && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > SLOP) {
      clearTimeout(hold);
      if (hud.place) { mode = 'row'; hud.dragPlace = at({ x: p.x0, y: p.y0 }); } else if (hud.mode === 'reclaim') { mode = 'area'; hud.areaC = at({ x: p.x0, y: p.y0 }); } else if (hud.boxing) box(p); else mode = 'pan';
    }
    p.x = e.clientX; p.y = e.clientY;
    if (mode === 'pan') pan(dx, dy); else if (mode === 'row') hud.aim = at(p); else if (mode === 'box' || mode === 'area') { hud.mouse.x = p.x; hud.mouse.y = p.y; }
  });
  const up = e => {
    const p = fingers.get(e.pointerId); if (!p) return; fingers.delete(e.pointerId);
    if (mode === 'pinch') { if (!fingers.size) mode = null; return; } // a finger left over from a pinch does nothing
    const was = mode, area = hud.areaC; clear(); mode = null; if (e.type === 'pointercancel') return; const g = at(p);
    if (was === 'box') { if (Math.hypot(p.x - p.x0, p.y - p.y0) > SLOP) { hud.box(p.x0, p.y0, p.x, p.y, hud.queue); hud.boxing = false; } }
    else if (was === 'area' && area && g) { hud.order({ c: 'areclaim', x: area.x, z: area.z, r: Math.hypot(g.x - area.x, g.z - area.z), q: hud.queue ? 1 : 0 }); hud.mode = null; hud.sig = ''; }
    else if (was === 'tap') {
      if (hud.place) { hud.dragPlace = null; hud.aim = g; return; }
      if (hud.mode) { hud.armed(ev(p.x, p.y), g); hud.sig = ''; return; }
      const u = hud.unitAt(p.x, p.y), now = performance.now();
      if (u && u.owner === hud.me && last && last.u === u && now - last.t < 350) { hud.select(r.visible.filter(o => o.owner === hud.me && o.def === u.def)); last = null; return; }
      last = { u, t: now }; hud.click(ev(p.x, p.y), g);
    }
  };
  on(cv, 'pointerup', up); on(cv, 'pointercancel', up);
  // Without this the browser replays each tap as a mouse click.
  for (const k of ['touchstart', 'touchend']) on(cv, k, e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
}
