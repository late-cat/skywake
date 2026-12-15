// How the rider's body moves on the board, from the flight model's state (stepped with the physics at 120 Hz).
// The body is a mass on springy legs: board accelerations push it fore-aft, sideways and down, and it springs
// back (knees absorb, hips swing, the torso pitches). On top: the rider's intent (lean keys), a squat at the
// start that rises as the board gets going, arms that reach out when balance gets hard, a head that stays
// level and looks into turns, and small, never-repeating corrections so the body is never frozen.
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const G = 9.81;
/* the pose values the physics step writes: kept for the last two steps so each drawn frame can blend between them
   (the board is drawn interpolated; a body that jumps step to step shivers against it when the frame rate wobbles) */
const KEYS = ['crouch', 'absorb', 'pump', 'lean', 'carve', 'sway', 'armOut', 'armUp', 'armWave', 'twist', 'lookYaw', 'squeeze', 't'], NKEYS = ['hx', 'hz', 'a1', 'a2', 'hd'];
function snap(p, o = {}) { for (const k of KEYS) o[k] = p[k] ?? 0; o.n = o.n || {}; for (const k of NKEYS) o.n[k] = p.noise[k]; return o; }

class Spring {
  constructor(w = 8, z = 0.5) { this.x = 0; this.v = 0; this.w = w; this.z = z; }
  step(target, dt) { const a = this.w * this.w * (target - this.x) - 2 * this.z * this.w * this.v; this.v += a * dt; this.x += this.v * dt; return this.x; }
  kick(v) { this.v += v; }
  reset() { this.x = 0; this.v = 0; }
}

/* smooth noise: sum of sines at unrelated frequencies with random phases (never visibly repeats) */
class Wobble {
  constructor() { this.ph = Array.from({ length: 3 }, () => Math.random() * 100); this.fr = [0.31 + Math.random() * 0.1, 0.73 + Math.random() * 0.2, 1.37 + Math.random() * 0.3]; }
  at(t) { return (Math.sin(t * this.fr[0] * 6.283 + this.ph[0]) * 0.55 + Math.sin(t * this.fr[1] * 6.283 + this.ph[1]) * 0.3 + Math.sin(t * this.fr[2] * 6.283 + this.ph[2]) * 0.15); }
}

export class Balance {
  constructor() {
    this.fore = new Spring(7, 0.38); this.down = new Spring(9, 0.32); this.side = new Spring(6, 0.38); this.arms = new Spring(5, 0.6);
    this.n = { hx: new Wobble(), hz: new Wobble(), a1: new Wobble(), a2: new Wobble(), hd: new Wobble(), cr: new Wobble() };
    this.t = 0; this.stand = 0; this.lean = 0; this.steer = 0; this.squeeze = 0; this.look = 0;
    this.params = { crouch: 1, lean: 0, carve: 0, pump: 0, sway: 0, absorb: 0, armOut: 0, armUp: 0, flail: 0, twist: 0, lookYaw: 0, level: 0.75, noise: { hx: 0, hz: 0, a1: 0, a2: 0, hd: 0 }, squeeze: 0, t: 0 };
  }
  reset() { for (const s of [this.fore, this.down, this.side, this.arms]) s.reset(); this.stand = 0; this.lean = 0; this.prev = this.cur = null; }
  /* the drawn pose between the last two steps; a = how far into the next step this frame is (0..1) */
  present(a) {
    const P = this.prev, C = this.cur, p = this.params; if (!P || !C) return;
    for (const k of KEYS) p[k] = P[k] + (C[k] - P[k]) * a;
    for (const k of NKEYS) p.noise[k] = P.n[k] + (C.n[k] - P.n[k]) * a;
  }
  /* a jolt from outside (touchdown slap, wave hit): str 0..1 */
  jolt(str) { this.down.kick(1.6 * str); this.fore.kick(0.5 * str); this.arms.kick(2.5 * str); }

  step(dt, s, inp) {
    this.t += dt;
    const p = this.params;
    if (this.cur) { const P = this.prev || (this.prev = { n: {} }); for (const k of KEYS) P[k] = this.cur[k]; for (const k of NKEYS) P.n[k] = this.cur.n[k]; }
    /* standing up: squat at a standstill, rise once the board is going */
    const goal = s.u > 2.2 || s.ff > 0.5 ? 1 : s.u < 0.6 ? 0 : this.stand;
    this.stand += (goal - this.stand) * (1 - Math.exp(-dt * (goal > this.stand ? 1.6 : 0.8)));

    /* body springs driven by board accelerations */
    const fore = this.fore.step(clamp(-s.az * 0.055, -0.5, 0.5), dt);
    const down = this.down.step(clamp((s.ay - G) * 0.05, -0.3, 0.7), dt);
    const imbalance = s.u * s.yawRate + G * Math.tan(clamp(s.roll, -1.2, 1.2));
    const side = this.side.step(clamp(imbalance * 0.08, -0.6, 0.6), dt);
    const unsteady = clamp(s.warn * 1.2 + s.slipT * 2.5 + Math.abs(side) * 1.5 + (s.ff < 0.5 && s.u > 0.8 ? 0.25 : 0) + (1 - (s.balance ?? 1)) * 0.8 + (s.slowT || 0) * 0.25, 0, 1);
    this.unsteady = unsteady;
    const arms = this.arms.step(unsteady, dt);

    /* intent: lean keys move the hips and chest, slowly */
    this.lean += ((inp.lean || 0) - this.lean) * (1 - Math.exp(-dt * 6));
    this.steer += ((inp.steer || 0) - this.steer) * (1 - Math.exp(-dt * 7));   /* the body leads the board into a turn */
    this.squeeze += ((s.thr > 0.05 ? 1 : 0) - this.squeeze) * (1 - Math.exp(-dt * 10));
    const yawRate = clamp(s.yawRate, -1, 1);
    this.look += (yawRate * 0.45 + (p.gaze || 0) * 0.6 - this.look) * (1 - Math.exp(-dt * 3));

    const amp = 0.035 + unsteady * 0.06 + clamp(Math.abs(s.ay - G) * 0.008, 0, 0.05);
    const t = this.t, n = p.noise;
    /* small constant corrections: hips shift, arms adjust, the head checks around */
    n.hx = this.n.hx.at(t) * amp; n.hz = this.n.hz.at(t * 0.9) * amp; n.a1 = this.n.a1.at(t * 1.3) * (0.22 + unsteady * 0.4); n.a2 = this.n.a2.at(t * 1.4) * (0.18 + unsteady * 0.35); n.hd = this.n.hd.at(t * 0.7) * 0.12;

    const pumpPose = s.pumpT < 0.42 ? Math.sin(Math.PI * s.pumpT / 0.42) * s.pumpQ : 0;
    const riding = 0.48 + 0.1 * clamp(s.u / 8, 0, 1) + this.n.cr.at(t * 0.5) * 0.03 - this.lean * 0.05;
    p.crouch = 1.0 + (riding - 1.0) * this.stand;
    p.absorb = clamp(down * 5.5, -0.3, 1);
    p.pump = pumpPose;
    p.lean = clamp(this.lean * 1.0 + fore * 2.2 + (s.pitch - 0.04) * -0.9, -1.1, 1.2);
    p.carve = clamp(s.roll * 1.4 + this.steer * 0.3 * this.stand, -1.1, 1.1);
    p.sway = clamp(side * 1.8, -0.9, 0.9);
    p.armOut = clamp(0.3 + arms * 0.7 + Math.abs(p.carve) * 0.3 + Math.abs(this.lean) * 0.15 + (1 - this.stand) * 0.15, 0, 1);
    p.armUp = clamp(arms * 0.5 + Math.max(0, down) * 1.4, 0, 1);
    /* about to go: the arms windmill */
    p.armWave = unsteady > 0.45 ? Math.sin(t * 8.5) * (unsteady - 0.45) * 1.8 : 0;
    p.twist = clamp(-yawRate * 0.9 - this.steer * 0.15, -0.6, 0.6);
    p.lookYaw = clamp(this.look, -0.4, 0.4);
    p.squeeze = this.squeeze;
    p.flail = 0;
    p.t = t;
    this.cur = snap(p, this.cur || {});
  }
}
