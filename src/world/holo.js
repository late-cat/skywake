// Hologram gates: a light curtain stands between each pair of gate buoys (scanlines, a bright frame, a
// faint hex grid, chevrons, a flicker). The next gate glows strongest and has a light beam above it so it
// reads from far away. Passing it flashes white, turns green, lifts and dissolves; a ring of light runs
// out across the water and sparks rise. Targets and the channel get a tall beacon pillar.
// All additive and drawn in the overlay pass (after the ocean), so they glow over the water.
import * as THREE from 'three';

const curtainVert = /* glsl */`
varying vec2 vUv; varying vec3 vW;
void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const curtainFrag = /* glsl */`
uniform vec3 uColor; uniform float uT, uOn, uPass, uFar;
varying vec2 vUv; varying vec3 vW;
float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float hexGrid(vec2 p) {
  p *= vec2(1.0, 1.1547); vec2 a = mod(p, vec2(1.0, 1.732)) - vec2(0.5, 0.866), b = mod(p + vec2(0.5, 0.866), vec2(1.0, 1.732)) - vec2(0.5, 0.866);
  vec2 g = dot(a, a) < dot(b, b) ? a : b; vec2 q = abs(g); float e = max(q.x * 0.866 + q.y * 0.5, q.y);
  return smoothstep(0.43, 0.47, e);
}
void main() {
  vec2 uv = vUv; float x = abs(uv.x - 0.5) * 2.0;
  float rise = uPass * 1.6; uv.y -= rise;
  if (uv.y < 0.0 || uv.y > 1.0) discard;
  float frame = smoothstep(0.86, 0.985, x) + smoothstep(0.93, 0.995, uv.y) * 0.8;
  float scan = 0.5 + 0.5 * sin((uv.y * 34.0 - uT * 3.0) * 3.14159);
  scan = pow(scan, 6.0) * 0.5;
  float sweep = exp(-pow((fract(uv.y - uT * 0.35) - 0.5) * 9.0, 2.0)) * 0.6;
  float grid = hexGrid(vec2(uv.x * 9.0, uv.y * 5.0)) * 0.22;
  /* chevrons pointing up the middle: "fly through here" */
  float cy = fract(uv.y * 3.0 - uT * 0.8); float chev = smoothstep(0.06, 0.0, abs(cy - 0.5 - abs(uv.x - 0.5) * 1.6)) * step(abs(uv.x - 0.5), 0.18) * 0.7;
  float flick = 0.85 + 0.15 * sin(uT * 37.0 + uv.y * 4.0) * step(0.93, h(vec2(floor(uT * 12.0), 3.0)));
  float bottom = smoothstep(0.0, 0.12, uv.y), top = 1.0 - smoothstep(0.75, 1.0, uv.y) * 0.5;
  float a = (frame * 1.4 + scan * (0.4 + uOn * 0.6) + sweep * uOn + grid + chev * uOn) * bottom * top * flick;
  /* dissolve after passing */
  float n = h(floor(vUv * vec2(40.0, 26.0)));
  a *= step(uPass * 1.2, n + 0.0001) * (1.0 + (1.0 - uPass) * step(0.001, uPass) * 3.0);
  a *= mix(0.35, 1.0, uOn) * uFar;
  vec3 c = mix(uColor, vec3(1.0), clamp(frame * 0.35 + sweep * 0.3, 0.0, 1.0));
  gl_FragColor = vec4(c * a * 1.8, 1.0);
}`;
const beamFrag = /* glsl */`
uniform vec3 uColor; uniform float uT, uA; varying vec2 vUv; varying vec3 vW;
void main() {
  float x = abs(vUv.x - 0.5) * 2.0;
  float core = exp(-x * x * 18.0) + exp(-x * x * 3.0) * 0.3;
  float fade = pow(1.0 - vUv.y, 1.6) * smoothstep(0.0, 0.02, vUv.y);
  float pulse = 0.75 + 0.25 * sin(vUv.y * 40.0 - uT * 6.0);
  gl_FragColor = vec4(uColor * core * fade * pulse * uA * 2.0, 1.0);
}`;
const ringFrag = /* glsl */`
uniform vec3 uColor; uniform float uK; varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0; float w = 0.06 + uK * 0.06;
  float a = exp(-pow((r - 0.9) / w, 2.0)) * (1.0 - uK);
  gl_FragColor = vec4(uColor * a * 2.5, 1.0);
}`;
const add = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: curtainVert, fragmentShader: frag, uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false });

const NEXT = new THREE.Color(0x46e6ff), IDLE = new THREE.Color(0x3aa8ff), PUMP = new THREE.Color(0xffd23a), DONE = new THREE.Color(0x3dff9a), FIN = new THREE.Color(0x3dff9a);

export class Holo {
  constructor() {
    this.group = new THREE.Group(); this.group.name = 'holo';
    this.gates = []; this.rings = []; this.beacons = [];
    /* sparks: a small additive point pool */
    const N = 1400; this.sp = { n: N, i: 0, pos: new Float32Array(N * 3), vel: new Float32Array(N * 3), life: new Float32Array(N), col: new Float32Array(N * 3), drag: new Float32Array(N) };
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.sp.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.sp.col, 3));
    this.sparks = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.14, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.sparks.frustumCulled = false; this.group.add(this.sparks);
    this.t = 0;
  }
  clear() {
    for (const o of [...this.group.children]) if (o !== this.sparks) { this.group.remove(o); o.geometry?.dispose(); o.material?.dispose(); }
    this.gates = []; this.rings = []; this.beacons = []; this.sp.life.fill(0);
  }
  /* course gates: [{ buoys:[a,b], pump, w }] ; targets: [{ x, z, r, kind }] */
  build(gates, targets = [], { curtain: withCurtain = true } = {}) {
    this.clear();
    for (const g of gates) {
      const u = { uColor: { value: (g.pump ? PUMP : IDLE).clone() }, uT: { value: 0 }, uOn: { value: 0 }, uPass: { value: 0 }, uFar: { value: 1 } };
      const curtain = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), add(curtainFrag, u)); curtain.frustumCulled = false;
      const bu = { uColor: { value: NEXT.clone() }, uT: { value: 0 }, uA: { value: 0 } };
      const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 60), add(beamFrag, bu)); beam.geometry.translate(0, 30, 0); beam.frustumCulled = false;
      curtain.visible = withCurtain; if (!withCurtain) curtain.userData.off = true;
      this.group.add(curtain, beam);
      this.gates.push({ g, curtain, u, beam, bu, passT: -1, pump: g.pump });
    }
    for (const t of targets) {
      const bu = { uColor: { value: (t.kind === 'channel' ? FIN : NEXT).clone() }, uT: { value: 0 }, uA: { value: 1 } };
      const beam = new THREE.Mesh(new THREE.PlaneGeometry(t.kind === 'channel' ? 3 : 2.2, 120), add(beamFrag, bu)); beam.geometry.translate(0, 60, 0); beam.frustumCulled = false;
      this.group.add(beam); this.beacons.push({ t, beam, bu });
    }
  }
  /* a gate was flown through */
  pass(i, H = 0) {
    const G = this.gates[i]; if (!G) return;
    G.passT = 0; G.u.uColor.value.copy(DONE);
    const a = G.g.buoys[0].position, b = G.g.buoys[1].position, cx = (a.x + b.x) / 2, cz = (a.z + b.z) / 2;
    const ru = { uColor: { value: DONE.clone() }, uK: { value: 0 } };
    const ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), add(ringFrag, ru)); ring.rotation.x = -Math.PI / 2; ring.position.set(cx, (a.y + b.y) / 2 + 0.32, cz); ring.frustumCulled = false;
    this.group.add(ring); this.rings.push({ ring, ru, k: 0 });
    for (let k = 0; k < 90; k++) {
      const f = Math.random();
      this.spark(a.x + (b.x - a.x) * f, 0.2 + Math.random() * 2.4, a.z + (b.z - a.z) * f, (Math.random() - 0.5) * 1.5, 1 + Math.random() * 2.5, (Math.random() - 0.5) * 1.5, Math.random() < 0.4 ? [1, 1, 1] : [0.3, 1, 0.65]);
    }
    /* confetti from the crown of an arch: bright colours shot up and drifting down */
    if (H) { const C = [[1, 0.35, 0.1], [1, 0.85, 0.2], [0.3, 0.9, 1], [1, 1, 1], [0.4, 1, 0.55], [1, 0.4, 0.8]];
      for (let k = 0; k < 220; k++) { const f = Math.random(); this.spark(a.x + (b.x - a.x) * f, a.y + H, a.z + (b.z - a.z) * f, (Math.random() - 0.5) * 5, 2 + Math.random() * 4, (Math.random() - 0.5) * 5, C[k % C.length], 0.45); } }
  }
  spark(x, y, z, vx, vy, vz, c, drag = 0) {
    const s = this.sp, i = s.i++ % s.n;
    s.pos.set([x, y, z], i * 3); s.vel.set([vx, vy, vz], i * 3); s.col.set(c, i * 3); s.life[i] = 1; s.drag[i] = drag;
  }
  /* each frame: next = index of the next gate; cam = camera position (for distance fading) */
  update(dt, next, cam, waterY = 0) {
    this.t += dt;
    for (const [i, G] of this.gates.entries()) {
      const a = G.g.buoys[0].position, b = G.g.buoys[1].position;
      const dx = b.x - a.x, dz = b.z - a.z, w = Math.hypot(dx, dz);
      const on = i === next ? 1 : 0;
      G.u.uOn.value += (on - G.u.uOn.value) * (1 - Math.exp(-dt * 5));
      G.u.uT.value = this.t + i * 1.7;
      if (G.passT >= 0) { G.passT += dt; G.u.uPass.value = Math.min(1, G.passT / 1.3); }
      const h = 2.8 + on * 0.6;
      G.curtain.position.set((a.x + b.x) / 2, (a.y + b.y) / 2 + h / 2 - 0.25, (a.z + b.z) / 2);
      G.curtain.scale.set(Math.max(0.1, w - 0.6), h, 1);
      G.curtain.rotation.set(0, -Math.atan2(dz, dx), 0);
      const d = Math.hypot(G.curtain.position.x - cam.x, G.curtain.position.z - cam.z);
      G.u.uFar.value = G.passT >= 1.3 ? 0 : 1 - Math.min(0.75, Math.max(0, (d - 120) / 400));
      if (!G.pump) G.u.uColor.value.lerp(G.passT >= 0 ? DONE : on ? NEXT : IDLE, 1 - Math.exp(-dt * 6));
      G.curtain.visible = !G.curtain.userData.off && G.u.uFar.value > 0.01;
      /* beam above the next gate, facing the camera */
      /* only a far-off arch gets the beam (to find it); close up the arch's own lights do the job */
      const far = Math.min(1, Math.max(0, (d - 70) / 90));
      G.bu.uA.value += ((on && G.passT < 0 ? far * 0.8 : 0) - G.bu.uA.value) * (1 - Math.exp(-dt * 4));
      G.beam.visible = G.bu.uA.value > 0.01;
      G.bu.uT.value = this.t;
      G.beam.position.set((a.x + b.x) / 2, waterY, (a.z + b.z) / 2);
      G.beam.rotation.y = Math.atan2(cam.x - G.beam.position.x, cam.z - G.beam.position.z);
    }
    for (const B of this.beacons) { B.bu.uT.value = this.t; B.beam.position.set(B.t.x, waterY, B.t.z); B.beam.rotation.y = Math.atan2(cam.x - B.t.x, cam.z - B.t.z); }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const R = this.rings[i]; R.k += dt / 1.6; R.ru.uK.value = R.k; const s = 2 + R.k * 26; R.ring.scale.set(s, s, 1);
      if (R.k >= 1) { this.group.remove(R.ring); R.ring.geometry.dispose(); R.ring.material.dispose(); this.rings.splice(i, 1); }
    }
    const s = this.sp;
    for (let i = 0; i < s.n; i++) {
      if (s.life[i] <= 0) { s.pos[i * 3 + 1] = -1e4; continue; }
      s.life[i] -= dt * (s.drag[i] ? 0.4 : 0.8); s.vel[i * 3 + 1] -= dt * (s.drag[i] ? 3.5 : 1.2);
      if (s.drag[i]) { const k = Math.exp(-dt * 2.2); s.vel[i * 3] *= k; s.vel[i * 3 + 2] *= k; if (s.vel[i * 3 + 1] < -1.2) s.vel[i * 3 + 1] = -1.2 + Math.sin(this.t * 7 + i) * 0.3; }
      for (let k = 0; k < 3; k++) s.pos[i * 3 + k] += s.vel[i * 3 + k] * dt;
      const f = Math.max(0, s.life[i]); s.col[i * 3] *= 0.995; s.col[i * 3 + 1] *= 0.995; s.col[i * 3 + 2] *= 0.995;
      if (f <= 0) s.pos[i * 3 + 1] = -1e4;
    }
    this.sparks.geometry.attributes.position.needsUpdate = true; this.sparks.geometry.attributes.color.needsUpdate = true;
  }
}
