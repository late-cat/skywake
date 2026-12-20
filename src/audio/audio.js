// Sound in 3D (Web Audio, HRTF panning, the listener follows the camera).
// Recorded CC0 sounds (public/assets/sfx, see ASSETS.md): waves crashing on rocks and cliffs, lapping water,
// gulls, splashes. Made in code: the motor (a brushless whine plus propeller churn, both under water),
// the mast hiss, hull slosh, wind, the open sea, the breach gurgle, hologram gate hums and chimes, pump
// whooshes, shark tension, dolphin clicks and UI clicks. Music: three CC0 tracks (ASSETS.md). Going under the water muffles everything.
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const SFX = { wave: ['wave_01', 'wave_02', 'wave_03', 'wave_04'], gull: ['gull_1', 'gull_2', 'gull_3', 'gull_4', 'gull_5', 'gull_6', 'gull_7'], splash: ['splash_1', 'splash_2', 'splash_3', 'splash_4', 'splash_5', 'splash_6', 'splash_7'], lap: ['lap_loop'] };
const pick = a => a[(Math.random() * a.length) | 0];

export class Audio {
  constructor() { this.ctx = null; this.vol = { master: 0.8, music: 0.5, sfx: 0.9, amb: 0.8 }; this.buf = {}; this.world = { surf: [], buoys: [], gulls: true, night: false, calm: 0.5 }; this.t = { surf: 2, gull: 4 }; }
  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const C = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = C.createGain(); this.comp = C.createDynamicsCompressor();
    this.comp.threshold.value = -14; this.comp.ratio.value = 3;
    /* under water: everything goes through a lowpass that closes when the camera dips */
    this.muff = this.filt('lowpass', 20000, 0.5);
    this.master.connect(this.muff).connect(this.comp).connect(C.destination);
    this.sfx = C.createGain(); this.sfx.connect(this.master);
    this.amb = C.createGain(); this.amb.connect(this.master);
    this.music = C.createGain(); this.music.connect(this.master);
    /* coach Mara's voice: in the rider's ear (a headset), so it skips the under-water muffle */
    this.voice = C.createGain(); this.voice.connect(this.comp);
    this.reverb = C.createConvolver(); this.reverb.buffer = this.impulse(2.8); this.reverbOut = C.createGain(); this.reverbOut.gain.value = 0.45;
    this.reverb.connect(this.reverbOut).connect(this.master);
    this.white = this.noise('white'); this.brown = this.noise('brown');
    this.applyVolume();
    this.buildLoops();
    this.load(); this.loadMusic(); this.loadVoice();
  }
  async load() {
    await Promise.all(Object.values(SFX).flat().map(async n => {
      try { const r = await fetch(`/assets/sfx/${n}.mp3`); this.buf[n] = await this.ctx.decodeAudioData(await r.arrayBuffer()); } catch { /* sound is optional */ }
    }));
    this.startLap();
  }
  /* coach lines recorded ahead: text -> /assets/voice/<id>.mp3, all prefetched (~1 MB) */
  async loadVoice() {
    if (this.vo) return; this.vo = { map: new Map(), buf: {} };
    try {
      const L = await (await fetch('/assets/voice/lines.json')).json();
      await Promise.all(L.map(async ({ id, text }) => { this.vo.map.set(text.trim(), id); try { const r = await fetch(`/assets/voice/${id}.mp3`); this.vo.buf[id] = await this.ctx.decodeAudioData(await r.arrayBuffer()); } catch { } }));
    } catch { /* the voice is optional */ }
  }
  /* say a line: returns its length in seconds, or 0 when there is no recording (or the voice is off) */
  sayLine(text) {
    this.stopVoice();
    if (!this.ctx || !this.vo || this.vol.voice === false) return 0;
    const b = this.vo.buf[this.vo.map.get(String(text).trim())]; if (!b) return 0;
    const s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.voice); s.start(this.ctx.currentTime + 0.05); this.voSrc = s;
    this.duck(0.45, b.duration); return b.duration;
  }
  stopVoice() { if (this.voSrc) { try { this.voSrc.stop(); } catch { } this.voSrc = null; } }
  applyVolume() {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vol.master, t, 0.05); this.sfx.gain.setTargetAtTime(this.vol.sfx, t, 0.05);
    this.amb.gain.setTargetAtTime((this.vol.amb ?? 0.8) * this.vol.sfx, t, 0.05); this.music.gain.setTargetAtTime(this.vol.music * 0.7, t, 0.05);
    this.voice.gain.setTargetAtTime(this.vol.voice === false ? 0 : this.vol.master * 1.1, t, 0.05);
  }
  noise(kind) {
    const C = this.ctx, n = C.sampleRate * 3, b = C.createBuffer(1, n, C.sampleRate), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
    return b;
  }
  impulse(sec) {
    const C = this.ctx, n = C.sampleRate * sec, b = C.createBuffer(2, n, C.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6); }
    return b;
  }
  src(buf) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * 2); return s; }
  filt(type, f, q = 0.7) { const x = this.ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return x; }
  gain(v = 0) { const g = this.ctx.createGain(); g.gain.value = v; return g; }
  /* a point in the world: HRTF panning with distance falloff */
  panner(ref = 4, max = 600, roll = 1.2) {
    const p = this.ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
    p.refDistance = ref; p.maxDistance = max; p.rolloffFactor = roll; return p;
  }
  place(p, x, y, z) { if (!isFinite(x + y + z)) return; const t = this.ctx.currentTime; p.positionX.setTargetAtTime(x, t, 0.03); p.positionY.setTargetAtTime(y, t, 0.03); p.positionZ.setTargetAtTime(z, t, 0.03); }
  /* the camera's ears */
  listen(cam) {
    if (!this.ctx) return;
    const L = this.ctx.listener, e = cam.matrixWorld.elements, t = this.ctx.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(e[12], t, 0.02); L.positionY.setTargetAtTime(e[13], t, 0.02); L.positionZ.setTargetAtTime(e[14], t, 0.02);
      L.forwardX.setTargetAtTime(-e[8], t, 0.02); L.forwardY.setTargetAtTime(-e[9], t, 0.02); L.forwardZ.setTargetAtTime(-e[10], t, 0.02);
      L.upX.setTargetAtTime(e[4], t, 0.02); L.upY.setTargetAtTime(e[5], t, 0.02); L.upZ.setTargetAtTime(e[6], t, 0.02);
    } else { L.setPosition(e[12], e[13], e[14]); L.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]); }
    this.cam = { x: e[12], y: e[13], z: e[14] };
  }
  buildLoops() {
    const C = this.ctx, L = this.loops = {};
    /* everything the board makes comes from the board's position */
    L.boardP = this.panner(3, 400, 1); L.boardP.connect(this.sfx);
    L.podP = this.panner(3, 300, 1.1); L.podP.connect(this.sfx);
    /* motor: a quiet brushless whine (two partials) and the propeller churning water, both muffled by the water */
    L.motorA = C.createOscillator(); L.motorA.type = 'triangle';
    L.motorB = C.createOscillator(); L.motorB.type = 'sine';
    L.motorF = this.filt('lowpass', 1100, 0.9); L.motorG = this.gain();
    L.motorA.connect(L.motorF); const mb = this.gain(0.3); L.motorB.connect(mb).connect(L.motorF);
    L.motorF.connect(L.motorG).connect(L.podP); L.motorA.start(); L.motorB.start();
    L.churnF = this.filt('bandpass', 380, 1.4); L.churnG = this.gain(); L.churnAm = this.gain(1);
    this.src(this.brown).connect(L.churnF).connect(L.churnAm).connect(L.churnG).connect(L.podP);
    L.churnLfo = C.createOscillator(); L.churnLfo.frequency.value = 30; const cl = this.gain(0.35); L.churnLfo.connect(cl).connect(L.churnAm.gain); L.churnLfo.start();
    /* surface churn: the prop near the surface throws water (loud, splashy) */
    L.boilF = this.filt('bandpass', 1400, 0.8); L.boilG = this.gain(); this.src(this.white).connect(L.boilF).connect(L.boilG).connect(L.boardP);
    /* hull slosh */
    L.sloshF = this.filt('lowpass', 700, 0.9); L.sloshG = this.gain(); this.src(this.brown).connect(L.sloshF).connect(L.sloshG).connect(L.boardP);
    L.sloshLfo = C.createOscillator(); L.sloshLfo.frequency.value = 2.2; const lg = this.gain(300); L.sloshLfo.connect(lg).connect(L.sloshF.frequency); L.sloshLfo.start();
    /* mast hiss and the spray sheet it throws */
    L.hissF = this.filt('bandpass', 3200, 0.8); L.hissG = this.gain(); this.src(this.white).connect(L.hissF).connect(L.hissG).connect(L.boardP);
    L.sprayF = this.filt('highpass', 2500, 0.5); L.sprayG = this.gain(); L.sprayAm = this.gain(1);
    this.src(this.white).connect(L.sprayF).connect(L.sprayAm).connect(L.sprayG).connect(L.boardP);
    L.sprayLfo = C.createOscillator(); L.sprayLfo.frequency.value = 7; const sl0 = this.gain(0.4); L.sprayLfo.connect(sl0).connect(L.sprayAm.gain); L.sprayLfo.start();
    /* wind in the ears (not placed) */
    L.windF = this.filt('bandpass', 500, 0.6); L.windG = this.gain(); this.src(this.white).connect(L.windF).connect(L.windG).connect(this.sfx);
    /* water rushing past the board and mast: a broad, low bandpassed noise that rises with speed */
    L.rushF = this.filt('bandpass', 700, 0.5); L.rushG = this.gain(); L.rushAm = this.gain(1);
    this.src(this.white).connect(L.rushF).connect(L.rushAm).connect(L.rushG).connect(L.boardP);
    L.rushLfo = C.createOscillator(); L.rushLfo.frequency.value = 0.7; const rl = this.gain(0.25); L.rushLfo.connect(rl).connect(L.rushAm.gain); L.rushLfo.start();
    /* slow gusts across the open water (stereo, not placed) */
    L.gustF = this.filt('bandpass', 260, 0.4); L.gustG = this.gain(); L.gustAm = this.gain(0.6);
    this.src(this.white).connect(L.gustF).connect(L.gustAm).connect(L.gustG).connect(this.amb);
    L.gustLfo = C.createOscillator(); L.gustLfo.frequency.value = 0.13; const gl0 = this.gain(0.45); L.gustLfo.connect(gl0).connect(L.gustAm.gain); L.gustLfo.start();
    const gl1 = this.gain(160); L.gustLfo.connect(gl1).connect(L.gustF.frequency);
    /* open sea all around */
    L.seaF = this.filt('lowpass', 420, 0.5); L.seaG = this.gain(0.0); this.src(this.brown).connect(L.seaF).connect(L.seaG).connect(this.amb);
    L.seaLfo = C.createOscillator(); L.seaLfo.frequency.value = 0.09; const sl = this.gain(0.05); L.seaLfo.connect(sl).connect(L.seaG.gain); L.seaLfo.start();
    /* breach gurgle */
    L.gurF = this.filt('bandpass', 650, 2); L.gurG = this.gain(); L.gurAm = this.gain(0);
    this.src(this.white).connect(L.gurF).connect(L.gurAm).connect(L.gurG).connect(L.boardP);
    L.gurLfo = C.createOscillator(); L.gurLfo.frequency.value = 17; const gl = this.gain(1); L.gurLfo.connect(gl).connect(L.gurAm.gain); L.gurLfo.start();
    /* the next gate's hologram hums where it stands */
    L.gateP = this.panner(5, 300, 1.6); L.gateP.connect(this.sfx);
    L.humA = C.createOscillator(); L.humA.type = 'sine'; L.humA.frequency.value = 196; L.humB = C.createOscillator(); L.humB.type = 'sine'; L.humB.frequency.value = 294.5;
    L.humG = this.gain(); L.humA.connect(L.humG); const hb = this.gain(0.6); L.humB.connect(hb).connect(L.humG);
    L.humAm = this.gain(1); L.humG.connect(L.humAm).connect(L.gateP);
    L.humLfo = C.createOscillator(); L.humLfo.frequency.value = 3.1; const hl = this.gain(0.4); L.humLfo.connect(hl).connect(L.humAm.gain);
    L.humA.start(); L.humB.start(); L.humLfo.start();
    /* shark tension: a low pulse that rises when a shark circles close */
    L.sharkA = C.createOscillator(); L.sharkA.type = 'sawtooth'; L.sharkA.frequency.value = 55; L.sharkF = this.filt('lowpass', 180, 2);
    L.sharkG = this.gain(); L.sharkAm = this.gain(0.5); L.sharkA.connect(L.sharkF).connect(L.sharkAm).connect(L.sharkG).connect(this.music);
    L.sharkLfo = C.createOscillator(); L.sharkLfo.frequency.value = 1.4; const shl = this.gain(0.5); L.sharkLfo.connect(shl).connect(L.sharkAm.gain);
    L.sharkA.start(); L.sharkLfo.start();
    /* lapping water at the two nearest buoys (voices are reassigned as you move) */
    L.buoyV = [0, 1].map(() => { const p = this.panner(2.2, 120, 1.4); const g = this.gain(0); g.connect(p).connect(this.amb); return { p, g }; });
    /* engines of the three nearest craft: a two-stroke buzz (jet ski) or an outboard drone (boat), the hull slapping
       the chop, each from where the craft is; the pitch bends with its speed toward or away from the camera */
    L.eng = [0, 1, 2].map(() => {
      const p = this.panner(6, 500, 1.1), g = this.gain(0), oa = C.createOscillator(), ob = C.createOscillator(), f = this.filt('lowpass', 900, 1.2), am = this.gain(1);
      oa.type = 'sawtooth'; ob.type = 'square'; const bg = this.gain(0.25); oa.connect(f); ob.connect(bg).connect(f); f.connect(am).connect(g).connect(p).connect(this.sfx);
      const lfo = C.createOscillator(); lfo.frequency.value = 23; const lg = this.gain(0.35); lfo.connect(lg).connect(am.gain);
      const nf = this.filt('bandpass', 700, 0.9), ng = this.gain(0.0); this.src(this.white).connect(nf).connect(ng).connect(g);
      oa.start(); ob.start(); lfo.start(); return { p, g, oa, ob, f, lfo, ng };
    });
  }
  /* list: up to 3 of { x, y, z, v (m/s), vr (m/s toward the camera, + = closing), jet } nearest first */
  engines(list) {
    if (!this.ctx || !this.loops?.eng) return;
    const t = this.ctx.currentTime;
    this.loops.eng.forEach((e, i) => {
      const c = list[i]; if (!c) { e.g.gain.setTargetAtTime(0, t, 0.3); return; }
      this.place(e.p, c.x, c.y, c.z);
      const dop = 343 / (343 - clamp(c.vr, -40, 40)), rev = clamp(c.v / 18, 0.15, 1.2);
      const base = (c.jet ? 92 + rev * 120 : 48 + rev * 52) * dop;
      e.oa.frequency.setTargetAtTime(base, t, 0.12); e.ob.frequency.setTargetAtTime(base * 2.01, t, 0.12);
      e.f.frequency.setTargetAtTime((c.jet ? 900 : 520) + rev * 900, t, 0.15); e.lfo.frequency.setTargetAtTime(c.jet ? 17 + rev * 12 : 9 + rev * 6, t, 0.2);
      e.ng.gain.setTargetAtTime(0.25 + rev * 0.25, t, 0.2);
      e.g.gain.setTargetAtTime(c.v > 1 ? (c.jet ? 0.055 : 0.07) * (0.4 + rev * 0.6) : 0.0, t, 0.25);
    });
  }
  startLap() {
    const b = this.buf.lap_loop; if (!b || this.lapOn) return; this.lapOn = true;
    const L = this.loops;
    for (const v of L.buoyV) { const s = this.ctx.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = 0.9 + Math.random() * 0.25; s.connect(v.g); s.start(0, Math.random() * 20); }
    /* a soft stereo lap bed (hull and calm water) */
    const s = this.ctx.createBufferSource(); s.buffer = b; s.loop = true; L.lapG = this.gain(0); const f = this.filt('lowpass', 2500, 0.5); s.connect(f).connect(L.lapG).connect(this.amb); s.start(0, 7);
  }
  /* session world: where surf breaks ([x, z, size]: rocks, cliffs, shores), the buoys ([x, z]), gulls, night, calm 0..1 */
  setWorld(w) { this.world = { surf: [], buoys: [], gulls: true, night: false, calm: 0.5, ...w }; this.t.surf = 1.5; this.t.gull = 3 + Math.random() * 4; }
  /* a recorded one-shot at a point */
  shot(name, x, y, z, { vol = 1, ref = 6, rate = 1, rev = 0.2, bus = this.sfx } = {}) {
    if (!this.ctx || !this.buf[name]) return;
    const C = this.ctx, s = C.createBufferSource(); s.buffer = this.buf[name]; s.playbackRate.value = rate;
    const g = this.gain(vol), p = this.panner(ref, 1500, 1.1); p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z;
    s.connect(g).connect(p).connect(bus); if (rev) { const r = this.gain(rev); g.connect(r).connect(this.reverb); }
    s.start(); s.onended = () => { s.disconnect(); p.disconnect(); };
  }
  /* every frame. s = flight state; o: { active, under, dt, board: {x,y,z}, gate: {x,y,z}|null, shark 0..1 } */
  update(s, o = {}) {
    if (!this.ctx) return;
    const { active = true, under = false, dt = 1 / 60, board, gate = null, shark = 0 } = o;
    const L = this.loops, t = this.ctx.currentTime, k = 0.06;
    const u = active ? s.u : 0, thr = active ? s.thr : 0, ff = active ? s.ff : 0, wet = active ? s.wet : 0;
    if (board) { this.place(L.boardP, board.x, board.y, board.z); this.place(L.podP, s.pod?.x ?? board.x, s.pod?.y ?? board.y - 0.6, s.pod?.z ?? board.z); }
    const rpm = clamp(thr * 0.65 + u / 11 * 0.35, 0, 1);
    const podD = s.pod ? s.pod.depth : 0.5, nearTop = active ? clamp(1 - podD / 0.25, 0, 1) : 0;
    L.motorA.frequency.setTargetAtTime(140 + rpm * 620, t, 0.08);
    L.motorB.frequency.setTargetAtTime(280 + rpm * 1240, t, 0.08);
    L.motorG.gain.setTargetAtTime(thr > 0.02 ? 0.008 + thr * 0.014 + nearTop * 0.012 : 0, t, 0.1);
    L.motorF.frequency.setTargetAtTime(480 + nearTop * 1100, t, 0.1);
    L.churnF.frequency.setTargetAtTime(240 + rpm * 420, t, k); L.churnLfo.frequency.setTargetAtTime(14 + rpm * 46, t, k);
    L.churnG.gain.setTargetAtTime(thr * 0.22 * (1 - nearTop * 0.4), t, k);
    L.boilG.gain.setTargetAtTime(thr * nearTop * 0.32, t, 0.04); L.boilF.frequency.setTargetAtTime(900 + rpm * 1400, t, k);
    L.sloshG.gain.setTargetAtTime((wet * clamp(u / 3, 0.15, 1) * 0.55 + (active ? 0.04 : 0)), t, k);
    L.sloshLfo.frequency.setTargetAtTime(1.5 + u * 0.9, t, k);
    L.hissF.frequency.setTargetAtTime(2400 + u * 220, t, k); L.hissG.gain.setTargetAtTime(ff * clamp(u / 8, 0, 1.2) * 0.26, t, k);
    L.rushF.frequency.setTargetAtTime(500 + u * 90, t, k); L.rushG.gain.setTargetAtTime(clamp(u / 9, 0, 1.3) ** 1.5 * (0.1 + ff * 0.12 + wet * 0.12) * (under ? 0 : 1), t, k);
    L.sprayG.gain.setTargetAtTime(ff * clamp((u - 2) / 6, 0, 1.2) * 0.1 + wet * clamp((u - 1.2) / 3, 0, 1) * 0.12, t, k);
    L.windF.frequency.setTargetAtTime(350 + u * 70, t, k); L.windG.gain.setTargetAtTime(clamp(u / 10, 0, 1.2) ** 2 * 0.3 * (under ? 0 : 1), t, k);
    L.gustG.gain.setTargetAtTime((0.025 + clamp(u / 10, 0, 1) * 0.05) * (under ? 0 : 1) * (this.world.night ? 0.6 : 1), t, 0.4);
    L.seaG.gain.setTargetAtTime(under ? 0.05 : 0.1 + 0.05 * (1 - this.world.calm), t, 0.3);
    L.seaF.frequency.setTargetAtTime(under ? 160 : 420, t, 0.2);
    L.gurG.gain.setTargetAtTime(active ? s.warn * 0.35 : 0, t, 0.04);
    if (L.lapG) L.lapG.gain.setTargetAtTime((active ? 0.05 + wet * 0.12 * (1 - clamp(u / 4, 0, 1)) : 0.06) * (0.5 + this.world.calm), t, 0.2);
    this.muff.frequency.setTargetAtTime(under ? 420 : 20000, t, under ? 0.05 : 0.25);
    /* gate hologram hum */
    if (gate) { this.place(L.gateP, gate.x, gate.y, gate.z); L.humG.gain.setTargetAtTime(0.05, t, 0.3); } else L.humG.gain.setTargetAtTime(0, t, 0.2);
    /* shark tension */
    L.sharkG.gain.setTargetAtTime(shark * 0.12, t, 0.4); L.sharkLfo.frequency.setTargetAtTime(1 + shark * 1.6, t, 0.5);
    /* buoys: the two lapping voices go to the two nearest buoys */
    const c = this.cam || board;
    if (c && this.world.buoys.length) {
      const near = this.world.buoys.map((b, i) => [((b[0] - c.x) ** 2 + (b[1] - c.z) ** 2), i]).sort((a, b) => a[0] - b[0]).slice(0, 2);
      L.buoyV.forEach((v, j) => { const nb = near[j]; if (!nb) { v.g.gain.setTargetAtTime(0, t, 0.3); return; } const b = this.world.buoys[nb[1]]; if (!b || !isFinite(b[0])) return; this.place(v.p, b[0], 0.1, b[1]); v.g.gain.setTargetAtTime(0.55, t, 0.4); });
    } else L.buoyV.forEach(v => v.g.gain.setTargetAtTime(0, t, 0.3));
    /* surf crashing on the nearest rocks, cliffs and shores */
    this.t.surf -= dt;
    if (this.t.surf <= 0 && c && this.world.surf.length) {
      this.t.surf = 2.2 + Math.random() * 4;
      const cand = this.world.surf.map(p => [Math.hypot(p[0] - c.x, p[1] - c.z), p]).filter(a => a[0] < 500).sort((a, b) => a[0] - b[0]).slice(0, 4);
      if (cand.length) { const p = pick(cand)[1], r = p[2] || 10; this.shot(pick(SFX.wave), p[0] + (Math.random() - 0.5) * r, 0.5, p[1] + (Math.random() - 0.5) * r, { vol: 1.4, ref: Math.max(14, r * 1.5), rate: 0.85 + Math.random() * 0.25, rev: 0.25, bus: this.amb }); }
    }
    /* gulls wheeling overhead (daytime) */
    this.t.gull -= dt;
    if (this.t.gull <= 0 && c && this.world.gulls && !this.world.night && !under) {
      this.t.gull = 5 + Math.random() * 11;
      const a = Math.random() * Math.PI * 2, r = 25 + Math.random() * 60;
      this.shot(pick(SFX.gull), c.x + Math.cos(a) * r, 18 + Math.random() * 20, c.z + Math.sin(a) * r, { vol: 0.5, ref: 12, rate: 0.9 + Math.random() * 0.2, rev: 0.35, bus: this.amb });
    }
  }
  one(fn) { if (!this.ctx) return; fn(this.ctx, this.ctx.currentTime); }
  /* a splash at a point: a recorded splash plus a synthesised body */
  splash(str = 0.6, at = null) {
    if (at) this.shot(pick(SFX.splash), at.x, at.y, at.z, { vol: 0.5 + str * 0.9, ref: 4, rate: 1.15 - str * 0.35, rev: 0.25 });
    this.one((C, t) => {
      const s = C.createBufferSource(); s.buffer = this.white; const f = this.filt('bandpass', 900 + str * 600, 0.6), g = this.gain();
      s.connect(f).connect(g).connect(this.sfx); g.connect(this.reverb);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.28 * str, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5 + str * 0.6);
      f.frequency.exponentialRampToValueAtTime(400, t + 0.8); s.start(t, Math.random()); s.stop(t + 1.5);
      const b = C.createBufferSource(); b.buffer = this.brown; const bg = this.gain(); const bf = this.filt('lowpass', 260);
      b.connect(bf).connect(bg).connect(this.sfx); bg.gain.setValueAtTime(0.8 * str, t); bg.gain.exponentialRampToValueAtTime(0.001, t + 0.7); b.start(t, Math.random()); b.stop(t + 0.8);
    });
  }
  /* bubbles rushing past when you go under */
  bubbles() {
    this.one((C, t) => {
      for (let i = 0; i < 14; i++) {
        const o = C.createOscillator(); o.type = 'sine'; const g = this.gain(); const st = t + Math.random() * 0.9;
        const f0 = 300 + Math.random() * 700; o.frequency.setValueAtTime(f0, st); o.frequency.exponentialRampToValueAtTime(f0 * 2.2, st + 0.06);
        o.connect(g).connect(this.sfx); g.gain.setValueAtTime(0, st); g.gain.linearRampToValueAtTime(0.03, st + 0.005); g.gain.exponentialRampToValueAtTime(0.0005, st + 0.08); o.start(st); o.stop(st + 0.1);
      }
    });
  }
  /* gate passed: a rising hologram sweep at the gate, then the chime */
  gate(at, hi = false) {
    this.one((C, t) => {
      const p = this.panner(6, 400, 1.2); if (at) { p.positionX.value = at.x; p.positionY.value = at.y; p.positionZ.value = at.z; } p.connect(this.sfx);
      const o = C.createOscillator(); o.type = 'sawtooth'; const f = this.filt('bandpass', 800, 4); const g = this.gain();
      o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(1760, t + 0.35);
      f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(5000, t + 0.4);
      o.connect(f).connect(g).connect(p); g.connect(this.reverb);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.6); o.start(t); o.stop(t + 0.65);
    });
    this.chime(hi);
  }
  chime(hi = false) {
    this.one((C, t) => {
      for (const [f, a] of [[hi ? 1046.5 : 880, 0.11], [hi ? 1568 : 1318.5, 0.065], [hi ? 2093 : 1760, 0.03]]) {
        const o = C.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = this.gain();
        o.connect(g).connect(this.sfx); g.connect(this.reverb);
        g.gain.setValueAtTime(0, t + 0.08); g.gain.linearRampToValueAtTime(a, t + 0.09); g.gain.exponentialRampToValueAtTime(0.0005, t + 1.7); o.start(t); o.stop(t + 1.8);
      }
    });
  }
  /* a dolphin's clicks and a short whistle at a point */
  dolphin(at) {
    this.one((C, t) => {
      const p = this.panner(5, 300, 1.2); p.positionX.value = at.x; p.positionY.value = at.y; p.positionZ.value = at.z; p.connect(this.amb);
      for (let i = 0; i < 9; i++) { const st = t + i * 0.035; const o = C.createOscillator(); o.frequency.value = 3200; const g = this.gain(); o.connect(g).connect(p); g.gain.setValueAtTime(0.06, st); g.gain.exponentialRampToValueAtTime(0.0005, st + 0.012); o.start(st); o.stop(st + 0.015); }
      const o = C.createOscillator(); o.type = 'sine'; const g = this.gain(); const st = t + 0.45;
      o.frequency.setValueAtTime(5200, st); o.frequency.linearRampToValueAtTime(8400, st + 0.18); o.frequency.linearRampToValueAtTime(6000, st + 0.42);
      o.connect(g).connect(p); g.gain.setValueAtTime(0, st); g.gain.linearRampToValueAtTime(0.035, st + 0.03); g.gain.exponentialRampToValueAtTime(0.0005, st + 0.45); o.start(st); o.stop(st + 0.5);
    });
  }
  whoosh(str = 0.4) {
    this.one((C, t) => {
      const s = C.createBufferSource(); s.buffer = this.white; const f = this.filt('bandpass', 600, 1.2), g = this.gain();
      s.connect(f).connect(g).connect(this.sfx);
      f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(1400, t + 0.25);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12 * str, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35); s.start(t, Math.random()); s.stop(t + 0.4);
    });
  }
  /* UI: a soft water-drop click (sine pop falling in pitch plus a tiny noise tick); repeats within 50 ms are dropped */
  click(kind = 'ok') {
    const now = performance.now(); if (now - (this.lastClick || 0) < 50) return; this.lastClick = now;
    this.one((C, t) => {
      const [f0, f1, v] = kind === 'back' ? [520, 300, 0.09] : [880, 1320, 0.08];
      const o = C.createOscillator(); o.type = 'sine'; const g = this.gain(); o.connect(g).connect(this.sfx); g.connect(this.reverb);
      o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + 0.07);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.16); o.start(t); o.stop(t + 0.18);
      const s = C.createBufferSource(); s.buffer = this.white; const f = this.filt('bandpass', 4200, 1.5), g2 = this.gain();
      s.connect(f).connect(g2).connect(this.sfx); g2.gain.setValueAtTime(0.06, t); g2.gain.exponentialRampToValueAtTime(0.0005, t + 0.03); s.start(t, Math.random()); s.stop(t + 0.04);
    });
  }
  hover() {
    const now = performance.now(); if (now - (this.lastHover || 0) < 40) return; this.lastHover = now;
    this.one((C, t) => { const o = C.createOscillator(); o.type = 'sine'; o.frequency.value = 1900 + Math.random() * 120; const g = this.gain(); o.connect(g).connect(this.sfx); g.gain.setValueAtTime(0.018, t); g.gain.exponentialRampToValueAtTime(0.0003, t + 0.045); o.start(t); o.stop(t + 0.05); });
  }
  /* background music: menu track on the title and menus, the ride tracks (taking turns) in play; crossfades */
  async loadMusic() {
    this.mus = {}; this.musOn = null;
    await Promise.all(['menu', 'ride1', 'ride2'].map(async n => {
      try { const r = await fetch(`/assets/music/${n}.mp3`); this.mus[n] = await this.ctx.decodeAudioData(await r.arrayBuffer()); } catch { /* music is optional */ }
    }));
    this.musDuck = this.gain(1); this.musDuck.connect(this.music);
    const want = this.musWant; this.musWant = null; this.setMusic(want || 'menu');
  }
  setMusic(kind) {
    if (!this.ctx || !this.musDuck) { this.musWant = kind; return; }
    if (kind === this.musKind) return; this.musKind = kind;
    const C = this.ctx, t = C.currentTime;
    if (this.musOn) { const { s, g } = this.musOn; g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + 1.6); s.stop(t + 1.7); this.musOn = null; }
    if (!kind) return;
    let name = kind;
    if (kind === 'ride') { this.rideN = (this.rideN ?? Math.round(Math.random())) + 1; name = 'ride' + (1 + this.rideN % 2); }
    const b = this.mus[name]; if (!b) return;
    const s = C.createBufferSource(); s.buffer = b; s.loop = true; const g = this.gain(0);
    const lvl = kind === 'menu' ? 0.55 : 0.4;
    s.connect(g).connect(this.musDuck); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + 2.2); s.start(t, kind === 'menu' ? 0 : Math.random() * b.duration * 0.5);
    this.musOn = { s, g };
  }
  /* push the music down for a moment (falls) */
  duck(to = 0.35, sec = 2.5) {
    if (!this.musDuck) return; const g = this.musDuck.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(to, t + 0.15); g.setValueAtTime(to, t + sec); g.linearRampToValueAtTime(1, t + sec + 1.5);
  }
  /* coin: a bright two-note chime with a shimmer on top; coins taken in a row climb a scale */
  coin(step = 0) {
    this.one((C, t) => {
      const SC = [0, 2, 4, 7, 9, 12, 14, 16], up = Math.pow(2, SC[Math.min(step, SC.length - 1)] / 12);
      [[1318.5, 0, 0.16], [1975.5, 0.07, 0.15], [3951, 0.07, 0.04], [5274, 0.09, 0.025]].forEach(([f, d, v]) => {
        const o = C.createOscillator(); o.type = 'sine'; o.frequency.value = f * up; const g = this.gain(); o.connect(g).connect(this.sfx); g.connect(this.reverb);
        const st = t + d; g.gain.setValueAtTime(0.0001, st); g.gain.exponentialRampToValueAtTime(v, st + 0.006); g.gain.exponentialRampToValueAtTime(0.0005, st + 0.42); o.start(st); o.stop(st + 0.45);
      });
      /* a little sparkle of filtered noise */
      const n = C.createBufferSource(); n.buffer = this.white; const hp = this.filt('highpass', 7000), g = this.gain(); n.connect(hp).connect(g).connect(this.sfx);
      g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.18); n.start(t); n.stop(t + 0.2);
    });
  }
  warnBeep() { this.one((C, t) => { const o = C.createOscillator(); o.type = 'triangle'; o.frequency.value = 660; const g = this.gain(); o.connect(g).connect(this.sfx); g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.12); o.start(t); o.stop(t + 0.13); }); }
  sting(win) {
    this.one((C, t) => {
      const notes = win ? [523.25, 659.25, 783.99, 1046.5] : [440, 392, 329.63];
      notes.forEach((f, i) => {
        const o = C.createOscillator(); o.type = 'triangle'; o.frequency.value = f; const g = this.gain(); const lp = this.filt('lowpass', 2200);
        o.connect(lp).connect(g).connect(this.sfx); g.connect(this.reverb);
        const st = t + i * (win ? 0.11 : 0.18);
        g.gain.setValueAtTime(0, st); g.gain.linearRampToValueAtTime(0.08, st + 0.02); g.gain.exponentialRampToValueAtTime(0.0005, st + 1.4); o.start(st); o.stop(st + 1.5);
      });
    });
  }
}
