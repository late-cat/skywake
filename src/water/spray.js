// Spray and splashes: one pooled particle system drawn after the ocean (so it sits on top of the water).
// Droplets fly ballistically with air drag and die when they fall back into the sea; mist puffs grow and fade.
// Lit by the sky's ambient colour and the sun, so spray at sunset glows gold.
import * as THREE from 'three';

const vert = /* glsl */`
attribute vec4 aData;   /* size, alpha, kind (0 droplet, 1 mist), seed */
varying float vAlpha; varying float vKind; varying float vSeed; varying float vPs;
uniform float uPx;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float z = -mv.z, ps = aData.x * uPx / max(z, 0.05);
  vAlpha = aData.y * clamp(ps / 1.6, 0.25, 1.0);   /* drops under ~2 px fade instead of flickering */
  /* round 8b (owner: white balls): close to the lens a drop is no bigger than a bead, and a drop or puff right at
     the camera fades instead of filling the screen */
  if (aData.z < 0.5) { ps = min(ps, 26.0); vAlpha *= smoothstep(0.25, 0.9, z); }
  else vAlpha *= smoothstep(0.6, 2.2, z);
  gl_PointSize = clamp(ps, 1.6, 220.0);
  vKind = aData.z; vSeed = aData.w; vPs = ps;
}`;
const frag = /* glsl */`
varying float vAlpha; varying float vKind; varying float vSeed; varying float vPs;
uniform vec3 uSky; uniform vec3 uSun; uniform vec3 uSunDir;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float r = dot(q, q);
  if (r > 1.0) discard;
  float a;
  vec3 c;
  if (vKind < 0.5) {
    /* far: a soft white fleck (spray reads as many fine drops). Near: a clear bead, the sea seen through it, a bright
       rim and a sun glint, not an opaque white ball */
    float fleck = smoothstep(1.0, 0.1, r) * 0.8;
    vec3 cf = uSky * 1.05 + uSun * (0.07 + 0.1 * fract(vSeed * 7.3));
    float rim = smoothstep(0.45, 0.92, r) * (1.0 - smoothstep(0.92, 1.0, r));
    float glint = exp(-dot(q - vec2(-0.32, -0.36), q - vec2(-0.32, -0.36)) * 22.0);
    float bead = rim * 0.55 + glint * 0.9 + 0.06;
    float m = smoothstep(3.0, 8.0, vPs);
    a = mix(fleck, min(bead, 1.0), m);
    c = mix(cf, uSky * 1.1 + uSun * 0.18 * glint, m);
  } else {
    /* mist: a torn, uneven puff of spray, wisps and holes, not a soft disc */
    vec2 s = q * 2.2 + vSeed * 31.0;
    float n = vn(s) * 0.55 + vn(s * 2.3 + 7.0) * 0.3 + vn(s * 5.1 - 3.0) * 0.15;
    a = (1.0 - r) * smoothstep(0.28, 0.75, n + (1.0 - r) * 0.25);
    c = uSky * 1.1 + uSun * 0.06;
  }
  gl_FragColor = vec4(c, a * vAlpha);
}`;

export class Spray {
  constructor(max = 12000) {
    this.max = max; this.n = 0;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.data = new Float32Array(max * 4); this.life = new Float32Array(max); this.age = new Float32Array(max);
    this.size0 = new Float32Array(max); this.floor = new Float32Array(max); this.grow = new Float32Array(max); this.alpha0 = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aData = new THREE.BufferAttribute(this.data, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aData', this.aData);
    g.setDrawRange(0, 0);
    this.uniforms = { uPx: { value: 600 }, uSky: { value: new THREE.Color(0.6, 0.7, 0.8) }, uSun: { value: new THREE.Color(1, 1, 1) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) } };
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: this.uniforms, transparent: true, depthWrite: false }));
    this.points.frustumCulled = false; this.points.renderOrder = 5;
  }
  setLight(sky, sunIntensity) {
    this.uniforms.uSky.value.copy(sky.ambient).multiplyScalar(0.9);
    this.uniforms.uSun.value.copy(sky.sunColor).multiplyScalar(sunIntensity);
    this.uniforms.uSunDir.value.copy(sky.sunDir);
  }
  setViewport(heightPx, fovDeg) { this.uniforms.uPx.value = heightPx / (2 * Math.tan(fovDeg * Math.PI / 360)); }
  /* one particle; kind 0 droplet, 1 mist */
  add(x, y, z, vx, vy, vz, { size = 0.025, life = 0.8, kind = 0, alpha = 0.9, grow = 0, floor = null } = {}) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.floor[i] = floor ?? y - 0.06; this.life[i] = life; this.age[i] = 0; this.size0[i] = size; this.grow[i] = grow; this.alpha0[i] = alpha;
    this.data[i * 4] = size; this.data[i * 4 + 1] = alpha; this.data[i * 4 + 2] = kind; this.data[i * 4 + 3] = Math.random();
  }
  /* a burst: n droplets around (x,y,z), base velocity (vx,vy,vz), random spread s, plus mist */
  burst(x, y, z, n, { vx = 0, vy = 2, vz = 0, spread = 1.2, size = 0.03, life = 1.0, mist = 0.3, mistSize = 0.6 } = {}) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random());
      this.add(x + (Math.random() - 0.5) * 0.3, y, z + (Math.random() - 0.5) * 0.3,
        vx + Math.cos(a) * r * spread, vy * (0.5 + Math.random() * 0.8), vz + Math.sin(a) * r * spread,
        { size: size * (0.5 + Math.random()), life: life * (0.6 + Math.random() * 0.6) });
    }
    const m = Math.round(n * mist * 0.15);
    for (let k = 0; k < m; k++) {
      const a = Math.random() * Math.PI * 2;
      this.add(x + Math.cos(a) * 0.3, y + 0.2 + Math.random() * 0.4, z + Math.sin(a) * 0.3, vx * 0.3 + Math.cos(a) * 0.6, 0.5 + Math.random() * 0.6, vz * 0.3 + Math.sin(a) * 0.6,
        { size: mistSize * (0.5 + Math.random() * 0.5), life: 1.2 + Math.random() * 0.8, kind: 1, alpha: 0.17, grow: 1.0 });
    }
  }
  /* a crown: a ring of drops thrown up and out (something dropping into the water) */
  crown(x, y, z, n, { r = 0.4, out = 2.0, vy = 2.6, size = 0.02, life = 1.1, vx = 0, vz = 0 } = {}) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, rr = r * (0.8 + Math.random() * 0.4), sp = out * (0.6 + Math.random() * 0.7);
      this.add(x + Math.cos(a) * rr, y + 0.02, z + Math.sin(a) * rr, vx + Math.cos(a) * sp, vy * (0.55 + Math.random() * 0.75), vz + Math.sin(a) * sp,
        { size: size * (0.5 + Math.random()), life: life * (0.6 + Math.random() * 0.6), alpha: 0.9 });
    }
  }
  update(dt) {
    let i = 0;
    while (i < this.n) {
      this.age[i] += dt;
      const p = i * 3;
      const kind = this.data[i * 4 + 2];
      const dead = this.age[i] >= this.life[i] || (kind < 0.5 && this.vel[p + 1] < 0 && this.pos[p + 1] < this.floor[i]);
      if (dead) { this.kill(i); continue; }
      const drag = kind < 0.5 ? Math.exp(-dt * 0.9) : Math.exp(-dt * 2.2);
      this.vel[p] *= drag; this.vel[p + 2] *= drag;
      this.vel[p + 1] = this.vel[p + 1] * (kind < 0.5 ? 1 : drag) - (kind < 0.5 ? 9.81 : -0.2) * dt;
      this.pos[p] += this.vel[p] * dt; this.pos[p + 1] += this.vel[p + 1] * dt; this.pos[p + 2] += this.vel[p + 2] * dt;
      const t = this.age[i] / this.life[i];
      this.data[i * 4] = this.size0[i] * (1 + this.grow[i] * t);
      this.data[i * 4 + 1] = this.alpha0[i] * (kind < 0.5 ? 1 - t * t : Math.sin(Math.PI * Math.min(1, t * 1.3 + 0.1)) * (1 - t));
      i++;
    }
    this.aPos.needsUpdate = true; this.aData.needsUpdate = true;
    this.aPos.clearUpdateRanges(); this.aData.clearUpdateRanges();
    this.aPos.addUpdateRange(0, this.n * 3); this.aData.addUpdateRange(0, this.n * 4);
    this.points.geometry.setDrawRange(0, this.n);
  }
  kill(i) {
    const j = --this.n; if (i === j) return;
    for (let k = 0; k < 3; k++) { this.pos[i * 3 + k] = this.pos[j * 3 + k]; this.vel[i * 3 + k] = this.vel[j * 3 + k]; }
    for (let k = 0; k < 4; k++) this.data[i * 4 + k] = this.data[j * 4 + k];
    this.floor[i] = this.floor[j]; this.life[i] = this.life[j]; this.age[i] = this.age[j]; this.size0[i] = this.size0[j]; this.grow[i] = this.grow[j]; this.alpha0[i] = this.alpha0[j];
  }
  clear() { this.n = 0; this.points.geometry.setDrawRange(0, 0); }
}
