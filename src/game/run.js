// One ride of a level: a chain of stages (arches, stunts, a race, reach, the channel), style points and chains,
// coins and pickups, the pump-lane rule, time and battery. A failed stage restarts at that stage's start.
// Style: free glide (motor off while flying), clean carve, wave ride, air, and stunts (jumps with spins and grabs).
export class Run {
  constructor(id, def, course, flight, { free = false } = {}) {
    this.id = id; this.def = def; this.course = course; this.f = flight; this.free = free;
    this.time = 0; this.style = 0; this.chain = 0; this.mult = 1; this.status = 'play'; this.msgs = [];
    this.glide = 0; this.bestGlide = 0; this.turn = 0; this.turnDir = 0; this.face = 0; this.bestFace = 0; this.links = 0;
    this.gates = 0; this.laneThrottle = false; this.falls = 0; this.result = null; this.chainT = 0;
    this.dist = 0; this.flyDist = 0; this.top = 0; this.tricks = 0; this.stunts = 0; this.bestStunt = '';
    this.coins = 0; this.shells = []; this.penalty = 0; this.stageBonus = 0;
    this.stages = free ? [] : def.stages; this.stage = 0; this.stageTime = 0; this.stageStunts = 0; this.stageCoins = 0;
    this.why = '';
  }
  get S() { return this.stages[this.stage] || null; }
  say(text, kind = 'info', pts = 0) { this.msgs.push({ text, kind, pts }); }
  award(name, pts) {
    this.chain++; this.mult = Math.min(5, 1 + this.chain * 0.5); this.chainT = 4;
    const p = Math.round(pts * this.mult); this.style += p; this.tricks++; this.say(name, 'trick', p);
    return p;
  }
  breakChain(why) { if (this.chain > 1) this.say(`Chain broken: ${why}`, 'warn'); this.chain = 0; this.mult = 1; this.links = 0; }
  /* a new stage begins (also used for a retry): main has built its arches and pickups */
  beginStage(i) {
    this.stage = i; this.stageTime = 0; this.stageStunts = 0; this.stageCoins = 0; this.status = 'play'; this.why = ''; this.laneThrottle = false;
    this.course.locked = this.S?.kind === 'stunts';
  }

  /* called every physics step */
  step(dt, s) {
    if (this.status !== 'play') return;
    this.time += dt; this.stageTime += dt;
    if (s.mode === 'ride') { this.dist += s.u * dt; if (s.ff > 0.9) this.flyDist += s.u * dt; this.top = Math.max(this.top, s.u); }
    this.chainT = Math.max(0, this.chainT - dt);
    const flying = s.ff > 0.9 && s.mode === 'ride' && !s.jump;
    /* free glide */
    if (flying && s.thr < 0.02 && s.u > 3) { this.glide += dt; this.style += dt * 12 * this.mult; } else { if (this.glide > 6) this.award(`Free glide ${this.glide.toFixed(1)} s`, Math.round(this.glide * 15)); this.bestGlide = Math.max(this.bestGlide, this.glide); this.glide = 0; }
    /* clean carve: heading change in one direction while flying */
    const dir = Math.sign(s.yawRate);
    if (flying && Math.abs(s.yawRate) > 0.12 && (dir === this.turnDir || this.turnDir === 0)) { this.turnDir = dir; this.turn += Math.abs(s.yawRate) * dt; if (this.turn > Math.PI / 4 && !this.turnAwarded) { this.turnAwarded = true; this.award('Clean carve', 100); } }
    else if (!flying || Math.abs(s.yawRate) < 0.05 || dir !== this.turnDir) { this.turn = 0; this.turnDir = 0; this.turnAwarded = false; }
    /* wave ride: motor off, flying down a long-wave face */
    if (flying && s.thr < 0.15 && s.vSurf < -0.08) { this.face += dt; if (this.face > 1.4 && !this.faceAwarded) { this.faceAwarded = true; this.links++; this.award(this.links > 1 ? `Wave link x${this.links}` : 'Wave ride', 150); } }
    else if (this.face > 0) { this.bestFace = Math.max(this.bestFace, this.face); if (!flying) this.links = 0; this.face = 0; this.faceAwarded = false; }
    /* a wave or wake throws the foil clear */
    if (s.airT > 0.4 && !s.jump) this.inAir = true;
    if (this.inAir && s.airT === 0) { this.inAir = false; if (s.mode === 'ride') this.award('Air', 300); }
    /* pump lane: the throttle must stay off between the gate before the lane and its last gate */
    const next = this.course.gates[this.course.next];
    if (next && next.pump && s.thr > 0.05) this.laneThrottle = true;
  }
  /* a stunt landed (flight 'land' event): name, points; counts toward a stunt stage */
  stunt(e) {
    const parts = [];
    const spins = Math.round(Math.abs(e.spin) / Math.PI) * 180;
    if (spins >= 180) parts.push(`${spins}`);
    if (e.grab) parts.push(e.grab);
    if (!parts.length) parts.push(e.height > 1.6 ? 'Big air' : 'Jump');
    const name = parts.join(' ') + (e.height > 1.6 && parts[0] !== 'Big air' ? ' · big air' : '');
    const pts = 250 + spins * 1.6 + (e.grab ? 220 : 0) + Math.round(e.height * 120) + (e.clean ? 150 : 0);
    const p = this.award(name, pts);
    this.stunts++; this.stageStunts++;
    if (p > (this.bestStuntPts || 0)) { this.bestStuntPts = p; this.bestStunt = name; }
    const S = this.S;
    if (S?.kind === 'stunts' && this.course.locked) {
      const left = S.count - this.stageStunts;
      if (left <= 0) { this.course.locked = false; this.say('Show done! Now the finish arch', 'good'); }
      else this.say(`${left} more stunt${left > 1 ? 's' : ''}`, 'info');
    }
  }
  pickup(p) {
    if (p.kind === 'coin') { this.coins++; this.stageCoins++; this.style += 25; }
    if (p.kind === 'shell') { this.shells.push(p.id); this.style += 300; this.say('Golden shell found!', 'good', 300); }
    if (p.kind === 'battery') this.say('Battery +25%', 'good');
    if (p.kind === 'boost') this.say('Boost full', 'good');
  }
  hit(kind) {
    if (kind === 'turtle') { this.penalty += 150; this.style = Math.max(0, this.style - 150); this.breakChain('turtle'); this.say('Careful! You hit a turtle', 'warn'); }
  }
  /* flight + course events, once per frame */
  events(fl, cev) {
    if (this.status !== 'play') return;
    for (const e of fl) {
      if (e.type === 'touchdown') this.breakChain('touchdown');
      if (e.type === 'fall') { this.falls++; this.breakChain('fall'); }
      if (e.type === 'land' && e.ok) this.stunt(e);
      if (e.type === 'takeoff' && this.time < 20 && !this.tookOff) { this.tookOff = true; this.say('Flying', 'good'); }
    }
    for (const e of cev) {
      if (e.type === 'gate') {
        if (e.pump && this.laneThrottle) {
          const first = this.course.gates.findIndex(g => g.pump);
          this.course.rewindTo(first);
          this.laneThrottle = false;
          this.say('Throttle used in the pump lane: glide through it again', 'warn');
          continue;
        }
        if (!e.pump) this.laneThrottle = false;
        this.gates++; this.style += 50;
        const n = this.course.gates.length;
        if (n > 1) this.say(`Arch ${e.index + 1} / ${n}`, 'good');
        if (this.course.next >= n && ['gates', 'stunts', 'race'].includes(this.S?.kind)) { this.clearStage(); return; }
      }
      if (e.type === 'locked') { const left = this.S.count - this.stageStunts; this.say(`Land ${left} more stunt${left > 1 ? 's' : ''} first`, 'warn'); }
      if (e.type === 'missed') this.say('Missed the arch: turn back and go through', 'warn');
      if (e.type === 'target' && (this.S?.kind === 'reach' || this.S?.kind === 'channel')) { this.clearStage(); return; }
      if (e.type === 'shark') { this.falls++; return this.fail('A shark got too close'); }
      if (e.type === 'escort') this.award('Dolphin escort', 250);
      if (e.type === 'clear') this.award(e.name, e.pts);
      if (e.type === 'dolphins') this.say('Dolphins alongside: keep flying with them', 'info');
      if (e.type === 'rival-won') return this.fail(`${e.name} got there first`);
    }
  }
  clearStage() {
    const S = this.S, t = this.stageTime;
    const bonus = 400 + (S.time ? Math.round(Math.max(0, S.time - t) * 4) : Math.round(Math.max(0, 150 - t) * 2));
    this.stageBonus += bonus; this.style += bonus;
    this.lastClear = { title: S.title, bonus, time: t, coins: this.stageCoins };
    if (this.stage >= this.stages.length - 1) return this.finish(true);
    this.status = 'stageclear';
  }
  fail(why) { this.status = 'failed'; this.why = why; this.result = this.makeResult(false, why); }
  /* time and battery limits; called every frame */
  check(s) {
    if (this.status !== 'play' || this.free) return;
    const S = this.S; if (!S) return;
    if (S.time && this.stageTime >= S.time) return this.fail(S.kind === 'channel' ? 'The wave closed out' : S.kind === 'stunts' ? 'The show is over' : 'Out of time');
    if (s.battery <= 0 && s.u < 1.2 && s.ff < 0.5) return this.fail('Battery flat');
  }
  makeResult(won, why = '') {
    const s = this.f.s, batt = s.battery / this.f.batteryJ;
    this.bestGlide = Math.max(this.bestGlide, this.glide); this.bestFace = Math.max(this.bestFace, this.face);
    const bonus = won ? 1000 + Math.round(batt * 600) : 0;
    return { won, why, style: Math.round(this.style), bonus, score: won ? Math.round(this.style) + bonus : Math.round(this.style), time: this.time, battery: batt, bestGlide: this.bestGlide, bestFace: this.bestFace,
      falls: this.falls, dist: this.dist, flyDist: this.flyDist, top: this.top, tricks: this.tricks, stunts: this.stunts, bestStunt: this.bestStunt, coins: this.coins, shells: this.shells.slice(), stage: this.stage, stageCount: this.stages.length, penalty: this.penalty };
  }
  finish(won, why = '') { this.status = won ? 'won' : 'failed'; this.why = why; this.result = this.makeResult(won, why); }
  /* goal line for the HUD */
  goalText() {
    const S = this.S, c = this.course, s = this.f.s;
    if (this.free) return `Free ride · ${(this.dist / 1000).toFixed(2)} km`;
    if (!S) return '';
    const dTo = p => Math.round(Math.hypot(p.x - s.x, p.z - s.z));
    if (S.kind === 'gates') return c.gates.length > 1 ? `Arch ${Math.min(c.next + 1, c.gates.length)} / ${c.gates.length}${c.gates[c.next]?.pump ? ' · pump lane: no throttle' : ''}` : `Arch · ${dTo(c.gates[0])} m`;
    if (S.kind === 'stunts') return c.locked ? `Stunts ${this.stageStunts} / ${S.count}` : `Finish arch · ${dTo(c.gates[0])} m`;
    if (S.kind === 'race') return `Race to the arch · ${dTo(c.gates[0])} m`;
    if (S.kind === 'reach' || S.kind === 'channel') return `${S.kind === 'channel' ? 'Channel' : 'Buoy'} · ${dTo(c.target)} m`;
    return '';
  }
}
