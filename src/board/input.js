// Keyboard, mouse and controller -> named actions for the flight model.
// Throttle: hold left mouse / Space / RT. Lean: W/S, stick Y. Carve: A/D, stick X. Pump: E (or Q) taps / A.
// Boost: hold Shift / X. Jump: F / B (in the air, A/D spin and W/S grab).
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export class Input {
  constructor(el) {
    this.keys = new Set(); this.mouse = false; this.pumpQueued = false; this.jumpQueued = false; this.pressed = new Set();
    this.state = { throttle: false, lean: 0, steer: 0, pump: false, boost: false };
    this.invertLean = false; this.enabled = true;
    this.lean = 0; this.steer = 0;
    addEventListener('keydown', e => {
      if (e.repeat) return;
      this.keys.add(e.code); this.pressed.add(e.code);
      if (e.code === 'KeyE' || e.code === 'KeyQ') this.pumpQueued = true;
      if (e.code === 'KeyF') this.jumpQueued = true;
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouse = false; });
    el.addEventListener('mousedown', e => { if (e.button === 0) this.mouse = true; });
    addEventListener('mouseup', e => { if (e.button === 0) this.mouse = false; });
    el.addEventListener('contextmenu', e => e.preventDefault());
    this.padPrev = {};
  }
  /* edge-triggered presses (menus, camera, restart): returns true once per press */
  took(code) { if (this.pressed.has(code)) { this.pressed.delete(code); return true; } return false; }
  pad() { const ps = navigator.getGamepads ? navigator.getGamepads() : []; for (const p of ps) if (p && p.connected) return p; return null; }
  /* called once per rendered frame; smooths digital keys into analogue lean/steer */
  update(dt) {
    const k = this.keys, s = this.state;
    let lean = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let steer = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let thr = this.mouse || k.has('Space');
    let boost = k.has('ShiftLeft') || k.has('ShiftRight');
    const p = this.pad();
    if (p) {
      const dz = v => (Math.abs(v) < 0.15 ? 0 : (v - Math.sign(v) * 0.15) / 0.85);
      const sx = dz(p.axes[0] || 0), sy = dz(p.axes[1] || 0);
      if (sx) steer = sx; if (sy) lean = -sy;
      if ((p.buttons[7]?.value || 0) > 0.2) thr = true;
      const btn = i => !!p.buttons[i]?.pressed;
      if (btn(0) && !this.padPrev[0]) this.pumpQueued = true;
      if (btn(1) && !this.padPrev[1]) this.jumpQueued = true;
      if (btn(2) || btn(4)) boost = true;
      if (btn(3) && !this.padPrev[3]) this.pressed.add('KeyC');
      if (btn(9) && !this.padPrev[9]) this.pressed.add('Escape');
      if (btn(8) && !this.padPrev[8]) this.pressed.add('KeyR');
      this.padPrev = { 0: btn(0), 1: btn(1), 3: btn(3), 8: btn(8), 9: btn(9) };
    }
    if (this.invertLean) lean = -lean;
    /* keys ease in and out so the board doesn't snap */
    this.lean += (lean - this.lean) * (1 - Math.exp(-dt * (lean ? 7 : 9)));
    this.steer += (steer - this.steer) * (1 - Math.exp(-dt * (steer ? 5 : 7)));
    s.throttle = this.enabled && thr; s.boost = this.enabled && boost; s.lean = this.enabled ? clamp(this.lean, -1, 1) : 0; s.steer = this.enabled ? clamp(this.steer, -1, 1) : 0;
    return s;
  }
  /* the pump press is consumed by the first physics step that sees it */
  takePump() { const p = this.pumpQueued && this.enabled; this.pumpQueued = false; return p; }
  takeJump() { const p = this.jumpQueued && this.enabled; this.jumpQueued = false; return p; }
}
