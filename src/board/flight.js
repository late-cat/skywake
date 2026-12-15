// The eFoil flight model: one rigid body (board + rider) on the shared wave field, stepped at a fixed 120 Hz.
// Forces are worked out in the vertical plane along the heading:
//  - foil lift is perpendicular to the water flowing past the wing (board velocity minus the wave's orbital
//    velocity), drag runs along it. Descending, or water rising under a wave face, tilts lift forward: that is
//    the free push of a swell, with no special "wave force".
//  - the hull floats, planes and drags while it touches water; that drag vanishes once the board flies.
//  - pitch follows a command (rider lean + the trim assist + pump), so the board rises with speed unless the
//    rider leans forward, exactly like a real foil.
// No DOM, no three.js objects: runs in the browser and in Node (tools/simflight.mjs).
import { G } from '../water/waves.js';
import { WINGS, MASTS } from './efoilModel.js';

const RHO = 1025;
export const PROPS = { cruise: { T: 520, u0: 10.5, P: 2300, label: 'Cruise' }, sport: { T: 650, u0: 13, P: 3000, label: 'Sport' } };
export const BATTERIES = { standard: { J: 300e3, label: 'Standard' }, long: { J: 470e3, label: 'Long-range' } };
export const ASSIST = { big: 1.0, medium: 0.8, small: 0.6 };
const MAST_Z = -0.36, WING_Z = MAST_Z + 0.24, POD_Z = MAST_Z + 0.14;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export class Flight {
  constructor(field, gear = {}) {
    this.field = field;
    this.setGear(gear);
    this.events = [];
    this.reset(0, 0, 0);
  }
  setGear({ wing = 'big', mast = 'short', prop = 'cruise', battery = 'standard', mass = 105 } = {}) {
    const W = WINGS[wing];
    this.gear = { wing, mast, prop, battery };
    this.m = mass;
    this.S = W.span * W.chord * 0.78;
    this.AR = W.span * W.span / this.S;
    this.a = 2 * Math.PI * this.AR / (this.AR + 2);
    this.alpha0 = 0.07;
    this.mastLen = MASTS[mast];
    this.wingY = -this.mastLen - 0.01;
    this.podY = this.wingY + 0.2;
    this.hTarget = this.mastLen * 0.48;
    this.prop = PROPS[prop];
    this.batteryJ = BATTERIES[battery].J;
    this.assist = ASSIST[wing];
  }
  reset(x, z, yaw) {
    const h = this.field.height(x, z);
    this.s = {
      x, y: h - 0.06, z, yaw, pitch: 0.02, roll: 0, q: 0, p: 0, yawRate: 0,
      u: 0, vy: 0, thr: 0, battery: this.batteryJ, mode: 'ride', t: 0,
      wet: 1, ff: 0, h: -0.06, wingDepth: this.mastLen, vent: 0, warn: 0, slipT: 0, airT: 0,
      pumpT: 1, pumpQ: 0, lastPump: -9, ax: 0, ay: 0, az: 0, lift: 0, drag: 0, fall: null,
      mast: { x, z, y: h }, nose: 0, vSurf: 0, surfPrev: null, hL: 0, relT: 0, slowT: 0, balance: 1, vs: 0, slopeF: 0, slopeX: 0, pod: { x, z, y: h - 0.5, depth: 0.5 },
      boost: 1, boosting: false, jump: null, landT: 9,
    };
    this.prev = this.snapshot();
  }
  /* back on the board after a fall: same place and heading, battery and boost kept */
  recoverAt(x, z, yaw) { const batt = this.s.battery, boost = this.s.boost; this.reset(x, z, yaw); this.s.battery = batt; this.s.boost = boost; }
  snapshot(o = {}) { const s = this.s; o.x = s.x; o.y = s.y; o.z = s.z; o.yaw = s.yaw; o.pitch = s.pitch; o.roll = s.roll; return o; }
  /* board-local point -> world (same rotation as three's Euler(-pitch, yaw, roll, 'YXZ')) */
  toWorld(lx, ly, lz, out = {}) {
    const s = this.s, cp = Math.cos(-s.pitch), sp = Math.sin(-s.pitch), cr = Math.cos(s.roll), sr = Math.sin(s.roll), cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    const x1 = lx * cr - ly * sr, y1 = lx * sr + ly * cr, z1 = lz;
    const y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp;
    out.x = s.x + x1 * cy + z2 * sy; out.y = s.y + y2; out.z = s.z - x1 * sy + z2 * cy;
    return out;
  }
  emit(type, data = {}) { this.events.push({ type, ...data }); }

  /* inp: { throttle: bool, lean: -1..1 (forward +), steer: -1..1 (right +), pump: bool (pressed this step) } */
  step(dt, inp) {
    const s = this.s, f = this.field, m = this.m;
    this.snapshot(this.prev);
    s.t += dt;
    if (s.mode === 'fallen') {
      s.u *= Math.exp(-dt * 3.5); s.thr = 0;
      const h = f.height(s.x, s.z); s.y += (h - 0.05 - s.y) * (1 - Math.exp(-dt * 3));
      s.pitch *= Math.exp(-dt * 2); s.roll += ((s.recover ? 0 : 0.5) - s.roll) * (1 - Math.exp(-dt * (s.recover ? 3 : 2)));
      s.x += Math.sin(s.yaw) * s.u * dt; s.z += Math.cos(s.yaw) * s.u * dt;
      return;
    }

    /* a stunt jump: the foil is out of the water and the board flies a ballistic arc */
    if (s.jump) return this.stepJump(dt, inp);
    s.landT += dt;
    /* jump: pop off a pumped foil at speed (the rider springs the board clear of the water) */
    if (inp.jump && s.ff > 0.85 && s.u > 5 && s.vent <= 0 && s.wingDepth > 0.05 && s.landT > 0.6) return this.startJump();
    /* boost: the motor overdriven for a few seconds (more thrust and top speed, the battery drains much faster) */
    s.boosting = !!inp.boost && s.boost > 0.02 && s.battery > 0 && inp.throttle;
    s.boost = s.boosting ? Math.max(0, s.boost - dt / 4.5) : Math.min(1, s.boost + dt / 16);
    /* throttle: the trigger ramps up while held */
    const want = inp.throttle && s.battery > 0;
    s.thr = want ? Math.min(1, s.thr + 0.9 * dt) : Math.max(0, s.thr - 3 * dt);
    /* time since the trigger was let go (a released foil stalls and drops; a slow hull wobbles you off) */
    s.relT = want ? 0 : s.relT + dt;
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);

    /* hull: three points along the bottom */
    const P = this._p || (this._p = {});
    let wetSum = 0, dMax = -9, dAvg = 0, dNose = 0;
    for (const [lz, i] of [[0.66, 0], [0, 1], [-0.7, 2]]) {
      this.toWorld(0, 0.015 + (i === 0 ? 0.05 : 0), lz, P);
      const d = f.height(P.x, P.z) - P.y;
      wetSum += clamp(d / 0.05, 0, 1); dAvg += d / 3; if (d > dMax) dMax = d; if (i === 0) dNose = d;
    }
    const wet = wetSum / 3;
    /* the surface under the board: its rate of rise along our path (for the height hold and impacts) */
    const hb = f.heightLong(s.x, s.z, 12);
    s.hL = s.y - hb;
    if (s.surfPrev == null) s.surfPrev = hb;
    s.vSurf += ((hb - s.surfPrev) / dt - s.vSurf) * (1 - Math.exp(-dt / 0.1));
    s.surfPrev = hb;
    const wasWet = s.wet > 0.02;
    s.wet = wet; s.nose = dNose;
    s.h = -dAvg;

    /* wing: depth and the water's own motion there */
    const Wp = this.toWorld(0, this.wingY, WING_Z, this._w || (this._w = {}));
    const surfW = f.height(Wp.x, Wp.z);
    s.wingDepth = surfW - Wp.y;
    const vw = f.velocity(Wp.x, Wp.z, Math.max(0, s.wingDepth));
    const vwf = vw.x * fx + vw.z * fz, vwy = vw.y;
    /* the water under and around the board: its slope rocks the hull, its sideways flow carries and rolls it */
    const Xx = Math.cos(s.yaw), Xz = -Math.sin(s.yaw);          /* board-local +x in the world */
    const nb = f.normal(s.x, s.z, f.time, 0.35);
    s.slopeF = -(nb.x * fx + nb.z * fz) / nb.y;                    /* surface rise per metre ahead */
    s.slopeX = -(nb.x * Xx + nb.z * Xz) / nb.y;                    /* and toward the board's +x side */
    const vws = vw.x * Xx + vw.z * Xz;
    /* where the mast cuts the surface (for spray and the wake) */
    const mt = this.toWorld(0, 0, MAST_Z, this._mt || (this._mt = {}));
    const k = clamp((mt.y - surfW) / Math.max(1e-3, mt.y - Wp.y), 0, 1);
    s.mast.x = mt.x + (Wp.x - mt.x) * k; s.mast.z = mt.z + (Wp.z - mt.z) * k; s.mast.y = surfW;

    /* ventilation: the wing nears or breaks the surface */
    const fs = smooth(0.015, 0.16, s.wingDepth);
    s.warn = s.ff > 0.5 && s.u > 3 ? smooth(0.14, 0.03, s.wingDepth) : 0;
    if (s.wingDepth < 0.02 && s.ff > 0.6 && s.u > 3 && s.vent <= 0) { s.vent = 0.55; this.emit('breach'); }
    if (s.vent > 0) s.vent -= dt;
    const ventK = s.vent > 0 ? 0.15 : 1;

    /* flow over the wing */
    const rf = Math.max(0.05, s.u - vwf), ry = s.vy - vwy;
    const V = Math.hypot(rf, ry), cf = rf / V, cyf = ry / V;
    const gamma = Math.atan2(ry, rf);
    const alpha = s.pitch - gamma + this.alpha0;
    const as = 0.24;
    let CL = this.a * alpha;
    if (alpha > as) CL = this.a * as * Math.max(0.35, 1 - (alpha - as) * 3);
    CL = Math.max(CL, -0.5);
    const qS = 0.5 * RHO * this.S * V * V;
    /* pump: a short flap of the wing (extra lift and push) */
    if (inp.pump && s.ff > 0.6 && s.u > 2.2) {
      const iv = s.t - s.lastPump;
      s.pumpQ = s.lastPump < 0 ? 0.7 : iv > 0.55 && iv < 1.6 ? 1 : 0.35;
      s.lastPump = s.t; s.pumpT = 0;
      this.emit('pump', { q: s.pumpQ });
    }
    s.pumpT += dt;
    const pulse = s.pumpT < 0.42 ? Math.sin(Math.PI * s.pumpT / 0.42) : 0;
    const pumpLift = 1 + 0.22 * s.pumpQ * pulse;
    const L = qS * CL * fs * ventK * pumpLift;
    const D = qS * (0.02 + CL * CL / (Math.PI * this.AR * 0.85)) * Math.max(fs, 0.3) + 0.5 * RHO * V * V * 0.0011 * clamp(s.wingDepth, 0, this.mastLen);
    const cr = Math.cos(s.roll);
    const Ffwd = L * cr * (-cyf) - D * cf;
    const Fup = L * cr * cf - D * cyf;
    const Fside = L * Math.sin(s.roll);
    s.lift = L; s.drag = D;

    /* thrust (needs the propeller in the water) */
    const pod = this.toWorld(0, this.podY, POD_Z, this._pod || (this._pod = {}));
    const podDepth = f.height(pod.x, pod.z) - pod.y;
    const podIn = smooth(-0.02, 0.06, podDepth);
    s.pod.x = pod.x; s.pod.y = pod.y; s.pod.z = pod.z; s.pod.depth = podDepth;
    const bk = s.boosting ? 1 : 0;
    const T = s.thr * this.prop.T * (1 + 0.55 * bk) * Math.max(0, 1 - s.u / (this.prop.u0 * (1 + 0.32 * bk))) * podIn;
    s.battery = Math.max(0, s.battery - s.thr * this.prop.P * (1 + 1.6 * bk) * dt);
    if (s.battery <= 0 && want) this.emit('empty');
    const Fpump = 250 * s.pumpQ * pulse;

    /* hull */
    const kb = m * G / 0.07;
    const Fbuoy = kb * Math.max(0, dAvg + 0.02 * wet) * (dAvg > 0 ? 1 : wet);
    const Fplane = 55 * s.u * s.u * wet;
    const Fdamp = -2 * 0.6 * Math.sqrt(kb * m) * s.vy * wet;
    /* displacement drag with a hump, then planing (the hull rides up and its wetted area shrinks) */
    const Dhull = wet * (90 * s.u / (1 + (s.u / 3) ** 2) + 10 * s.u * s.u);

    /* touchdown and falls */
    if (!wasWet && wet > 0.02 && s.ff > 0.8) {
      const hit = Math.max(0, s.vSurf - s.vy);
      if ((hit > 1.9 && s.u > 3.6) || (s.vent > 0 && s.u > 4) || (dNose > 0.07 && s.u > 5.5)) return this.fall('touchdown');
      /* let go of the trigger in flight: the foil stalls, the nose drops and the board slaps down */
      if (s.relT > 0.5 && !this.forgiving) return this.fall('stall');
      const str = clamp(hit / 1.9 + s.u / 14, 0.2, 1);
      s.u *= 1 - 0.14 * str;
      this.emit('touchdown', { str });
    }
    if (s.pitch < -0.3 && dNose > 0.02 && s.u > 3) return this.fall('nosedive');
    const rollLimit = clamp(0.2 + 0.07 * s.u, 0.3, 0.95);
    s.slipT = Math.abs(s.roll) > rollLimit && s.ff > 0.6 ? s.slipT + dt : Math.max(0, s.slipT - dt * 2);
    if (s.slipT > 0.35) return this.fall('slip');
    /* bobbing on the hull with no drive: the board rocks and you lose your footing */
    const slow = s.ff < 0.2 && s.u < 1.3 && s.relT > 0.3 && s.t > 4 && !this.forgiving;
    s.slowT = slow ? s.slowT + dt : Math.max(0, s.slowT - dt * 3);
    if (s.slowT > 3.6) return this.fall('balance');
    /* stability 0..1 for the HUD: the worst of breach, slip, stall and wobble risks */
    const stallRisk = s.ff > 0.6 && s.relT > 0.2 ? clamp((s.relT - 0.2) / 1.2, 0, 1) * clamp(1 - (s.u - 3.5) / 4, 0.3, 1) : 0;
    const risk = Math.max(s.warn, s.slipT / 0.35, s.slowT / 3.6, stallRisk, clamp((Math.abs(s.roll) - rollLimit * 0.7) / (rollLimit * 0.3), 0, 1) * 0.7, clamp((-s.pitch - 0.15) / 0.15, 0, 1));
    s.balance += (1 - risk - s.balance) * (1 - Math.exp(-dt * 10));

    /* integrate translation */
    const az = (Ffwd + T * Math.cos(s.pitch) - Dhull + Fpump) / m;
    const ay = (Fup + T * Math.sin(s.pitch) + Fbuoy + Fplane * 0.25 + Fdamp) / m - G;
    s.u = Math.max(0, s.u + az * dt);
    s.vy += ay * dt;
    s.vy = clamp(s.vy, -6, 6);
    /* sideways: the hull drifts with the moving water; the foil grips and slides only a little */
    s.vs += (vws * (0.35 + 0.6 * (1 - s.ff)) - s.vs) * (1 - Math.exp(-dt * (1.5 + 1.0 * (1 - s.ff))));
    s.x += fx * s.u * dt + Xx * s.vs * dt; s.z += fz * s.u * dt + Xz * s.vs * dt; s.y += s.vy * dt;
    s.az = az; s.ay = ay + G;

    /* foiling fraction: 1 when the hull is clear of the water */
    const wasFoil = s.ff > 0.8;
    s.ff += ((wet < 0.02 ? 1 : 0) - s.ff) * (1 - Math.exp(-dt * 8));
    if (!wasFoil && s.ff > 0.8) this.emit('takeoff');
    s.airT = s.wingDepth < -0.02 && s.h > 0 ? s.airT + dt : 0;

    /* pitch command */
    const cphi = Math.max(0.5, cr);
    const Vs = Math.max(V, 2);
    const alphaReq = clamp(m * G / (cphi * 0.5 * RHO * this.S * Vs * Vs * this.a), -0.1, 0.26);
    const thetaEq = alphaReq - this.alpha0 + gamma;
    const thetaHold = thetaEq + 0.55 * (this.hTarget - s.hL) - 0.2 * (s.vy - s.vSurf);
    const thetaNat = 0.045;
    const lean = clamp(inp.lean || 0, -1, 1);
    const assist = this.assist * (1 - Math.abs(lean) * 0.85) * (this.assistOn === false ? 0 : 1);
    const thetaFoil = thetaNat + (thetaHold - thetaNat) * assist - lean * 0.1;
    const thetaHull = 0.03 + (s.thr > 0.2 ? 0.13 * smooth(1.4, 3.4, s.u) : 0) - lean * 0.07;
    let cmd = thetaHull + (thetaFoil - thetaHull) * s.ff;
    cmd += 0.06 * s.pumpQ * (s.pumpT < 0.42 ? Math.sin(2 * Math.PI * s.pumpT / 0.42) : 0);
    /* on the hull the board lies on the water: nose up a rising face, nose down the back of a swell */
    cmd += (1 - s.ff) * Math.atan(s.slopeF) * 0.9;
    if (s.vent > 0) cmd -= 0.28;
    cmd = clamp(cmd, -0.35, 0.3);
    const wp = 6.5, zp = 0.8;
    s.q += (wp * wp * (cmd - s.pitch) - 2 * zp * wp * s.q) * dt;
    s.pitch += s.q * dt;

    /* roll and turning */
    const steer = clamp(inp.steer || 0, -1, 1);
    /* full stick asks for just under what the wing can hold at this speed; the slip comes only when speed
       bleeds away mid-carve (or a wave rolls the board further) */
    const rollLim = clamp(0.2 + 0.07 * s.u, 0.3, 0.95);
    const maxBank = Math.min(0.22 + 0.53 * s.ff, rollLim * 0.9);
    /* the hull rolls with the cross-slope of the water; in flight the cross-flow at the wing leans the board a little */
    const rcmd = steer * maxBank * smooth(0.5, 3, s.u + 1.5 * s.ff)
      + (1 - s.ff) * Math.atan(s.slopeX) * 0.85
      + s.ff * clamp((vws - s.vs) * 0.05, -0.07, 0.07);
    const wr = 5.5, zr = 0.85;
    s.p += (wr * wr * (rcmd - s.roll) - 2 * zr * wr * s.p) * dt;
    s.roll += s.p * dt;
    const turnFoil = -(Fside / m) / Math.max(s.u, 1.5);
    const turnHull = -steer * 0.5 * clamp(s.u / 2, 0.25, 1);
    s.yawRate = turnFoil * s.ff + turnHull * (1 - s.ff);
    s.yaw += s.yawRate * dt;
    s.ax = s.u * s.yawRate;
  }
  startJump() {
    const s = this.s;
    /* the pop: a hard pump plus the rider unweighting; faster boards fly higher and longer */
    const vy = Math.min(4.6, 2.6 + (s.u - 5) * 0.32) + Math.max(0, s.vSurf) * 0.6;
    s.jump = { t: 0, dir: s.yaw, spin: 0, spinV: 0, grab: '', grabT: 0, y0: s.y, peak: s.y, u: s.u };
    s.vy = vy; s.ff = 1; s.wet = 0; s.thr = 0; s.boosting = false;
    this.emit('jump', { vy });
  }
  stepJump(dt, inp) {
    const s = this.s, J = s.jump, f = this.field;
    J.t += dt;
    /* ballistic: along the take-off heading, a little air drag */
    s.u *= Math.exp(-dt * 0.05);
    s.vy -= G * dt; s.y += s.vy * dt;
    s.x += Math.sin(J.dir) * s.u * dt; s.z += Math.cos(J.dir) * s.u * dt;
    J.peak = Math.max(J.peak, s.y);
    /* A / D spin the board (the rider throws the shoulders), W / S grab the rail */
    const steer = clamp(inp.steer || 0, -1, 1);
    J.spinV += (steer * 10.5 - J.spinV) * (1 - Math.exp(-dt * 9));
    J.spin += J.spinV * dt;
    s.yaw = J.dir + J.spin;
    const lean = inp.lean || 0;
    if (Math.abs(lean) > 0.5) { J.grabT += dt; if (J.grabT > 0.18) J.grab = lean > 0 ? 'Nose grab' : 'Tail grab'; }
    s.pitch += ((J.grab ? (lean > 0 ? -0.12 : 0.22) : 0.12 - s.vy * 0.05) - s.pitch) * (1 - Math.exp(-dt * 5));
    s.roll += ((J.grab ? 0.15 : 0) - s.roll) * (1 - Math.exp(-dt * 5)); s.p = 0; s.q = 0;
    s.yawRate = J.spinV; s.airT = J.t;
    const h = f.height(s.x, s.z);
    s.h = s.y - h; s.wingDepth = h - (s.y - this.mastLen);
    s.mast.x = s.x; s.mast.z = s.z; s.mast.y = h; s.pod.depth = -1;
    /* coming down: the wing re-enters; land when the board is back at ride height */
    if (s.vy < 0 && s.y - h < this.hTarget + 0.05) {
      const err = Math.atan2(Math.sin(s.yaw - J.dir), Math.cos(s.yaw - J.dir));
      const height = J.peak - J.y0, spin = J.spin;
      s.jump = null; s.landT = 0; s.airT = 0;
      if (Math.abs(err) < 0.6) {
        /* clean enough: snap to the line of travel, soak up the landing */
        s.yaw = J.dir; s.yawRate = 0;
        s.vy = Math.max(s.vy, -1.2) * 0.3; s.y = h + this.hTarget; s.pitch = 0.04; s.u *= 0.93; s.surfPrev = null; s.ff = 1;
        this.emit('land', { ok: true, spin, grab: J.grab, height, clean: Math.abs(err) < 0.2, str: clamp(-s.vy / 2, 0.2, 1) });
      } else {
        s.yaw = J.dir + err; s.y = h - 0.05;
        this.emit('land', { ok: false, spin, height });
        return this.fall('landing');
      }
    }
  }
  fall(reason) {
    const s = this.s; s.mode = 'fallen'; s.fall = reason; s.thr = 0; s.jump = null; s.boosting = false;
    s.balance = 0; s.slowT = 0;
    this.emit('fall', { reason, u: s.u });
  }
}

/* simple pilot for the title screen and tests: heads for a point, holds a cruise speed, lets the trim assist fly */
export class Autopilot {
  constructor(flight) { this.f = flight; this.target = { x: 0, z: 100 }; this.cruise = 6.5; this.inp = { throttle: false, lean: 0, steer: 0, pump: false }; this.weave = 0; }
  update(dt) {
    const s = this.f.s, i = this.inp;
    const want = Math.atan2(this.target.x - s.x, this.target.z - s.z);
    let err = want - s.yaw; err = Math.atan2(Math.sin(err), Math.cos(err));
    this.weave += dt;
    i.steer = clamp(-err * 1.6 + Math.sin(this.weave * 0.45) * 0.35, -0.8, 0.8);
    i.throttle = s.u < this.cruise || s.ff < 0.8 || s.relT > 0.3;
    i.lean = 0; i.pump = false;
    return i;
  }
}
