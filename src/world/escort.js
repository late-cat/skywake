// Traffic that lives around the player: a pool of craft (jet skis, runabouts, speedboats, other foil riders, and the
// level's own kinds) that join out of sight and ride with the player all run: pacing alongside, overtaking, coming the
// other way, cutting across ahead, or playing about off the route. They leave the same way, out of sight, and the slot
// is reused. The craft are ordinary Traffic entries (same hull physics, spray, wakes, crews, collisions); this module
// only decides where each one wants to go and how fast.
//
// Level config (PLAY[id].escort): { n: active at once, pool: { kind: count }, mix: [[kind, behaviour, weight], ...] }
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const rnd = (a, b) => a + Math.random() * (b - a);

/* how each kind moves: top speed (m/s), turn rate (rad/s), how fast it gets up to speed */
const KIND = {
  jetski: { vmax: 19, turn: 1.3, acc: 1.4 },
  runabout: { vmax: 15, turn: 0.45, acc: 0.6 },
  boat_fast: { vmax: 18, turn: 0.4, acc: 0.55 },
  foiler: { vmax: 13, turn: 0.5, acc: 0.7 },
};

export class Escort {
  constructor(traffic) { this.tr = traffic; this.slots = []; this.cfg = null; this.cool = 0; this.on = false; }
  /* builds the pool (hidden until used); called from Traffic.setup */
  async setup(cfg) {
    this.slots = []; this.cfg = cfg || null; this.cool = 1.5;
    if (!cfg) return;
    const T = this.tr, jobs = [];
    let j = 0;
    for (const [kind, count] of Object.entries(cfg.pool || {})) for (let i = 0; i < count; i++) {
      const k = j++;
      if (kind === 'foiler') {
        jobs.push(T.foiler({ path: [[0, 0], [0, 10]], speed: 0, suit: ['#c0392b', '#16a085', '#f39c12', '#2c3e50'][k % 4], livery: ['sunset', 'teal', 'white', 'white'][k % 4], hull: 'sport' }).then(f => {
          if (!f) return; f.esc = { on: false, kind }; f.g.visible = false; f.run = dynRun(); T.riders.push(f); this.slots.push(f);
        }));
      } else if (kind === 'jetski') {
        jobs.push(T.jetski(k % 2 ? 'jetski_b' : 'jetski_a', k).then(b => { if (!b) return; b.esc = { on: false, kind }; park(b); T.list.push(b); T.dress(b); this.slots.push(b); }));
      } else {
        jobs.push(T.boat(kind, 0, 0, 0, 'boat').then(b => { if (!b) return; Object.assign(b, { kind: 'boat', esc: { on: false, kind }, run: dynRun(), speed: 0 }); park(b); T.list.push(b); T.dress(b); this.slots.push(b); }));
      }
    }
    await Promise.all(jobs);
  }
  reset() { for (const c of this.slots) park(c); this.cool = 1.5; }
  /* each frame before the traffic moves: s = the player's state, cam = the camera, course for land and gates */
  update(dt, s, cam, course, active) {
    if (!this.cfg || !this.slots.length) return;
    if (!active) { if (this.on) this.reset(); this.on = false; return; }
    this.on = true;
    const live = this.slots.filter(c => c.esc.on), staying = live.filter(c => c.esc.phase !== 'leave');
    /* bring one in now and then, up to n at once */
    this.cool -= dt;
    if (this.cool <= 0 && staying.length < (this.nOverride ?? this.cfg.n ?? 4)) {
      this.cool = rnd(1.5, 4.5);
      this.spawn(s, cam, course);
    }
    for (const c of live) this.steer(c, dt, s, cam, course);
  }
  /* pick a free craft and a behaviour from the level's mix, and find it a start out of sight */
  spawn(s, cam, course) {
    const free = this.slots.filter(c => !c.esc.on);
    const mix = (this.cfg.mix || []).filter(([kind]) => free.some(c => c.esc.kind === kind));
    if (!mix.length) return;
    let r = Math.random() * mix.reduce((a, m) => a + m[2], 0), pick = mix[0];
    for (const m of mix) { r -= m[2]; if (r <= 0) { pick = m; break; } }
    const [kind, beh] = pick, c = free.find(x => x.esc.kind === kind), K = KIND[kind];
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw), us = Math.max(s.u, 4);
    const side = Math.random() < 0.5 ? -1 : 1, big = kind === 'boat_fast' || kind === 'runabout';
    for (let tries = 0; tries < 6; tries++) {
      const e = { on: true, kind, beh, side, t: 0, phase: 'go' };
      let x, z, yaw, v;
      if (beh === 'pace') {          /* comes up from behind on one side, then rides along */
        e.off = big ? rnd(18, 34) : rnd(12, 26); e.ahead = rnd(4, 30); e.hold = rnd(16, 30);
        x = s.x - fx * rnd(120, 170) + rx * side * e.off; z = s.z - fz * rnd(120, 170) + rz * side * e.off; yaw = s.yaw; v = Math.min(K.vmax, us + 6);
      } else if (beh === 'overtake') {   /* passes close and fast, then turns away ahead */
        e.off = big ? rnd(12, 20) : rnd(8, 15); x = s.x - fx * rnd(140, 180) + rx * side * e.off; z = s.z - fz * rnd(140, 180) + rz * side * e.off; yaw = s.yaw; v = K.vmax;
      } else if (beh === 'oncoming') {   /* comes the other way in a lane beside the player */
        e.off = big ? rnd(20, 34) : rnd(14, 30); const d = rnd(330, 420);
        x = s.x + fx * d + rx * side * e.off; z = s.z + fz * d + rz * side * e.off; yaw = s.yaw + Math.PI; v = K.vmax * 0.85;
        e.lane = { x, z, dx: -fx, dz: -fz };
      } else if (beh === 'cross') {      /* cuts across the route ahead (diagonally, from far off to one side) */
        const T = rnd(10, 14), vc = K.vmax * 0.9, ahead = us * T + rnd(30, 55);
        e.cx = s.x + fx * ahead; e.cz = s.z + fz * ahead;
        x = e.cx + rx * side * vc * T * 0.85 - fx * vc * T * 0.5; z = e.cz + rz * side * vc * T * 0.85 - fz * vc * T * 0.5;
        yaw = Math.atan2(e.cx - x, e.cz - z); v = vc;
      } else {                            /* play: a jet ski circling and hopping off the route ahead */
        e.cx = s.x + fx * rnd(180, 260) + rx * side * rnd(40, 75); e.cz = s.z + fz * rnd(180, 260) + rz * side * rnd(40, 75);
        e.r = rnd(12, 22); e.ang = Math.random() * 6.28; e.dir = Math.random() < 0.5 ? 1 : -1;
        x = e.cx + Math.cos(e.ang) * e.r; z = e.cz + Math.sin(e.ang) * e.r; yaw = Math.atan2(-Math.sin(e.ang), Math.cos(e.ang)) * e.dir; v = 11;
      }
      if (!this.clearAt(x, z, cam, course, c)) continue;
      place(c, x, z, yaw, v); c.esc = e; show(c);
      return;
    }
  }
  /* a start: on open water, away from other craft, never where the player would see it appear */
  clearAt(x, z, cam, course, self) {
    for (const [ox, oz] of [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]]) if (course.groundAt(x + ox, z + oz) > -1.6) return false;
    for (const c of this.tr.list) if (c !== self && (c.x - x) ** 2 + (c.z - z) ** 2 < 30 * 30) return false;
    const dx = x - cam.position.x, dz = z - cam.position.z, d = Math.hypot(dx, dz);
    if (d < 90) return false;
    const look = cam.getWorldDirection(this._v || (this._v = cam.position.clone()));
    const inView = (dx * look.x + dz * look.z) / (d * Math.hypot(look.x, look.z) + 1e-6) > 0.45;
    return !inView || d > 280;
  }
  steer(c, dt, s, cam, course) {
    const e = c.esc, K = KIND[e.kind], foil = e.kind === 'foiler';
    e.t += dt;
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), rx = Math.cos(s.yaw), rz = -Math.sin(s.yaw), us = s.mode === 'ride' ? s.u : 0;
    let tx, tz, v = K.vmax;
    const cx = c.x, cz = c.z;
    if (e.phase === 'leave') { tx = cx + Math.sin(e.away) * 200; tz = cz + Math.cos(e.away) * 200; v = K.vmax; }
    else if (e.beh === 'pace') {
      const sx = s.x + fx * e.ahead + rx * e.side * e.off, sz = s.z + fz * e.ahead + rz * e.side * e.off;
      const along = (sx - cx) * fx + (sz - cz) * fz;   /* how far behind its spot it is */
      tx = sx + fx * 25; tz = sz + fz * 25;
      v = clamp(us + along * 0.35, 3, K.vmax);
      if (Math.abs(along) < 12) e.held = (e.held || 0) + dt;
      if (e.held > e.hold || (us < 1.5 && e.t > 8) || e.t > 70) this.leave(c, s, e.side);
    } else if (e.beh === 'overtake') {
      /* lane beside the player: steer toward the point beside it, ahead of the craft */
      const lx = s.x + rx * e.side * e.off, lz = s.z + rz * e.side * e.off, ahead = (cx - s.x) * fx + (cz - s.z) * fz;
      tx = lx + fx * (ahead + 50); tz = lz + fz * (ahead + 50);
      if (ahead > 140 || e.t > 40) this.leave(c, s, e.side);
    } else if (e.beh === 'oncoming') {
      /* hold the lane: pull back onto the line through the start */
      const ox = cx - e.lane.x, oz = cz - e.lane.z, along = ox * e.lane.dx + oz * e.lane.dz;
      tx = e.lane.x + e.lane.dx * (along + 80); tz = e.lane.z + e.lane.dz * (along + 80);
      v = K.vmax * 0.85;
      const behind = (s.x - cx) * fx + (s.z - cz) * fz;
      if (behind > 160 || e.t > 60) this.leave(c, s, e.side);
    } else if (e.beh === 'cross') {
      const dx = e.cx - cx, dz = e.cz - cz;
      if (!e.passed && dx * Math.sin(c.yaw) + dz * Math.cos(c.yaw) < 0) e.passed = true;
      if (!e.passed) { tx = e.cx; tz = e.cz; } else { tx = cx + Math.sin(c.yaw) * 100; tz = cz + Math.cos(c.yaw) * 100; }
      v = K.vmax * 0.9;
      if (e.passed && e.t > 6 && ((cx - s.x) ** 2 + (cz - s.z) ** 2) > 200 * 200) this.leave(c, s, e.side);
      if (e.t > 45) this.leave(c, s, e.side);
    } else {  /* play */
      e.ang += e.dir * 11 / e.r * dt;
      tx = e.cx + Math.cos(e.ang + e.dir * 0.6) * e.r; tz = e.cz + Math.sin(e.ang + e.dir * 0.6) * e.r; v = 11 + Math.sin(e.t * 0.7) * 2;
      const past = (s.x - e.cx) * fx + (s.z - e.cz) * fz;
      if (past > 120 || e.t > 75) this.leave(c, s, e.side);
    }
    /* keep off the land: look ahead and turn toward open water */
    const look = clamp(c.v ?? c.u ?? 8, 6, 20) * 2.2;
    if (course.groundAt(cx + Math.sin(c.yaw) * look, cz + Math.cos(c.yaw) * look) > -1.6) {
      let best = null;
      for (const a of [0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.4, -2.4]) { const h = c.yaw + a; if (course.groundAt(cx + Math.sin(h) * look, cz + Math.cos(h) * look) < -2) { best = h; break; } }
      const h = best ?? c.yaw + Math.PI; tx = cx + Math.sin(h) * 60; tz = cz + Math.cos(h) * 60;
      if (e.phase === 'leave') e.away = h;
    }
    /* keep out of the arches the player is flying to */
    const G = course.gates || [];
    for (let i = course.next ?? 0; i < Math.min(G.length, (course.next ?? 0) + 2); i++) {
      const g = G[i]; if (!g) continue; const gx = cx - g.x, gz = cz - g.z, d = Math.hypot(gx, gz);
      if (d < 26) { tx += gx / (d + 1e-3) * 40; tz += gz / (d + 1e-3) * 40; }
    }
    /* give the rider room: a pacing or passing craft drifts out if the player comes over to it (crossers hold on) */
    if (e.beh !== 'cross' && s.mode === 'ride') {
      const px = cx - s.x, pz = cz - s.z, d = Math.hypot(px, pz);
      if (d < 9) { tx += px / (d + 1e-3) * 30; tz += pz / (d + 1e-3) * 30; }
    }
    /* someone in the water ahead: stop */
    if (!foil && this.tr.swimmerAhead(c, s)) v = 0;
    /* turn and speed */
    /* smooth riding (round 7c): the aim point eases (the player's carving, the arch and room-making pushes moved it in
       jumps) and the steering is proportional, so a craft settles on its line instead of zig-zagging */
    const ka = 1 - Math.exp(-dt * 1.8);
    if (e.tx === undefined || Math.hypot(e.tx - tx, e.tz - tz) > 150) { e.tx = tx; e.tz = tz; } else { e.tx += (tx - e.tx) * ka; e.tz += (tz - e.tz) * ka; }
    const want = Math.atan2(e.tx - cx, e.tz - cz), turn = clamp(wrap(want - c.yaw) * (1 - Math.exp(-dt * 2.5)), -K.turn * dt, K.turn * dt);
    if (foil) { c.speed = v; c.run.t = [tx, tz]; }
    else {
      c.turn = turn; c.yaw += turn;
      c.v += (v - c.v) * (1 - Math.exp(-dt * K.acc));
      if (e.beh === 'play' && e.kind === 'jetski') c.hop = Math.max(0, Math.sin(e.t * 2.1)) ** 8 * 0.35;   /* skipping over its own wake */
    }
    /* gone: out of sight and far away */
    const qx = cx - cam.position.x, qz = cz - cam.position.z, dq = Math.hypot(qx, qz);
    if (e.phase === 'leave') e.lt = (e.lt || 0) + dt;
    if (e.phase === 'leave' && (dq > 300 || (e.lt > 18 && dq > 200))) {
      const lk = cam.getWorldDirection(this._v || (this._v = cam.position.clone()));
      if ((qx * lk.x + qz * lk.z) / (dq * Math.hypot(lk.x, lk.z) + 1e-6) < 0.4 || dq > 520) park(c);
    }
    if (dq > 900) park(c);
  }
  leave(c, s, side) { const e = c.esc; if (e.phase === 'leave') return; e.phase = 'leave'; e.away = c.yaw + side * rnd(0.5, 0.9); }
}

/* a path stand-in for craft steered from here: Traffic follows target() */
function dynRun() { return { p: [[0, 0]], i: 0, loop: 'cycle', t: [0, 0], target() { return this.t; }, advance() {} }; }
function place(c, x, z, yaw, v) {
  c.x = x; c.z = z; c.yaw = yaw; if (c.esc) c.esc.tx = undefined; c.sy = undefined; c.rate = 0;
  if (c.esc?.kind === 'foiler' || c.g) { c.u = v; c.speed = v; c.run.t = [x + Math.sin(yaw) * 50, z + Math.cos(yaw) * 50]; }
  else { c.v = v; c.turn = 0; if (c.wake) c.wake.pts.length = 0; }
}
function show(c) { if (c.g) c.g.visible = true; else c.o.visible = true; }
function park(c) {
  if (c.esc) c.esc.on = false;
  if (c.g) { c.g.visible = false; c.u = 0; c.speed = 0; }
  else { c.o.visible = false; c.v = 0; c.x = 1e5; c.z = 1e5; if (c.wake) { c.wake.pts.length = 0; c.wake.mesh.visible = false; } c.bowWave?.hide(); }
}
