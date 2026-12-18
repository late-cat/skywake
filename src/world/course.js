// What sits on and around the water in a session: inflatable race buoys (gates, the pump lane, finish and
// channel markers) that bob on the shared wave field, reef rocks (hazards), cliffs on the point, a sandy reef
// floor seen through clear water, and hazy hills on the horizon.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Terrain } from './terrain.js';
import { proto, cloneProto } from './models.js';
import { Obstacles } from './obstacles.js';
import { Holo } from './holo.js';
import { makeArch, animateArch, passArch } from './arch.js';
import { Pickups } from './pickups.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map();
function loadModel(name) {
  if (!cache.has(name)) cache.set(name, loader.loadAsync(`/assets/models/${name}.glb`).then(g => {
    const o = g.scene; o.traverse(m => { if (m.isMesh) { m.castShadow = false; m.receiveShadow = true; } });
    const b = new THREE.Box3().setFromObject(o); return { scene: o, box: b };
  }));
  return cache.get(name);
}

const COLORS = { gate: 0xff5a1f, pump: 0xffc21a, finish: 0x2fd27a, channel: 0x2fd27a };
let buoyGeo = null;
function buoyGeometry() {
  if (buoyGeo) return buoyGeo;
  /* inflatable race mark: a tall rounded cylinder with a slight waist, like the cylinders used at foil races */
  const prof = [];
  const H = 1.9, R = 0.42;
  prof.push(new THREE.Vector2(0.0, -0.35));
  for (let i = 0; i <= 6; i++) { const a = -Math.PI / 2 + (i / 6) * Math.PI / 2; prof.push(new THREE.Vector2(R * 0.92 * Math.cos(a) + 0.02, -0.35 + 0.12 + 0.12 * Math.sin(a))); }
  for (let i = 1; i <= 10; i++) { const t = i / 10; prof.push(new THREE.Vector2(R * (0.97 + 0.03 * Math.cos(t * Math.PI * 2)), -0.23 + t * (H - 0.5))); }
  for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI / 2; prof.push(new THREE.Vector2(Math.max(0.001, R * Math.cos(a)), H - 0.73 + 0.24 * Math.sin(a))); }
  buoyGeo = new THREE.LatheGeometry(prof, 40);
  return buoyGeo;
}
function makeBuoy(kind) {
  const g = new THREE.Group();
  const mat = new THREE.MeshPhysicalMaterial({ color: COLORS[kind], roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.25, sheen: 0.4, sheenRoughness: 0.5, emissive: COLORS[kind], emissiveIntensity: 0 });
  const body = new THREE.Mesh(buoyGeometry(), mat); body.castShadow = true; g.add(body);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.432, 0.432, 0.16, 40, 1, true), new THREE.MeshPhysicalMaterial({ color: 0xf6f4ee, roughness: 0.45, clearcoat: 0.5 }));
  band.position.y = 0.95; g.add(band);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.035, 8, 32), new THREE.MeshStandardMaterial({ color: 0x1b1d1f, roughness: 0.7 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = -0.2; g.add(ring);
  g.userData = { mat, kind, vy: 0, tilt: new THREE.Vector3() };
  return g;
}

export class Course {
  constructor(scene) {
    this.scene = scene; this.group = new THREE.Group(); this.group.name = 'course'; scene.add(this.group);
    this.buoys = []; this.gates = []; this.rocks = []; this.next = 0; this.t = 0;
    this.terrain = new Terrain(); scene.add(this.terrain.group);
    this.holo = new Holo();
    /* the level's fixed things (rocks, cliffs, sea floor) apart from the stage's arches and pickups */
    this.fixed = new THREE.Group(); this.fixed.name = 'fixed'; scene.add(this.fixed);
    this.pickups = new Pickups(scene); this.arches = []; this.locked = false;
    this.obst = new Obstacles(scene);
  }
  clear() {
    this.clearStage(); this.fixed.clear(); this.rocks = []; this.stacks = []; this.shoals = []; this.floorY = null;
    this.terrain.clear();
  }
  clearStage() { this.obst?.clear(); this.group.clear(); this.buoys = []; this.gates = []; this.arches = []; this.next = 0; this.target = null; this.locked = false; this.holo.clear(); this.pickups.clear(); }
  /* height of whatever is under the water here (sea floor, sandbar, island) */
  groundAt(x, z) {
    let h = this.terrain.groundAt(x, z);
    if (this.floorY != null) h = Math.max(h, this.floorY);
    for (const k of this.stacks || []) if (Math.hypot(x - k.x, z - k.z) < k.r) h = Math.max(h, 8);
    for (const k of this.shoals || []) { const d = Math.hypot(x - k.x, z - k.z); if (d < k.r) h = Math.max(h, k.top - (d / k.r) ** 2 * 1.6); }   /* boats steer round the sea stack */
    return h;
  }
  /* land only (no sea floor): the world without a course (title) */
  async scenery(def, sky) { this.clear(); this.def = def; await this.terrain.build(def.land || [], { floor: def.floor ?? null, sky, pads: def.pads, houses: def.houses }); }
  /* the level's fixed scenery: land, rocks, cliffs, sea floor */
  async buildLevel(def, field, sky) {
    this.clear(); this.def = def;
    const jobs = [];
    if (def.rocks) jobs.push(this.addRocks(def.rocks, field));
    if (def.stack) jobs.push(this.addStack(def.stack));
    if (def.shoals) jobs.push(this.addShoals(def.shoals));
    if (def.gapRocks) jobs.push(this.addRocks(def.gapRocks, field));
    if (def.rocks && def.floor == null) this.addFloor(-3.2);
    if (def.floor != null) this.addFloor(def.floor, 'aerial_beach_01', 0xf2ecdc, 120);
    this.floorY = def.rocks ? -3.2 : def.floor ?? null;
    jobs.push(this.terrain.build(def.land || [], { floor: def.floor ?? null, sky, pads: def.pads, houses: def.houses }));
    await Promise.all(jobs);
  }
  /* one stage: arches (the first one's direction comes from the stage start), target markers, pickups */
  buildStage(S, field, prefix, found = []) {
    this.clearStage();
    const addBuoy = (kind, x, z) => { const b = makeBuoy(kind); b.position.set(x, field.height(x, z), z); this.group.add(b); this.buoys.push(b); return b; };
    const gl = S.gates || [];
    for (const [i, g] of gl.entries()) {
      const prev = i ? gl[i - 1] : { x: S.start.x, z: S.start.z };
      const dir = new THREE.Vector2(g.x - prev.x, g.z - prev.z).normalize();
      const w = g.w || 4;
      const kind = g.pump ? 'pump' : i === gl.length - 1 ? 'finish' : 'gate';
      const arch = makeArch(kind, w, i + 1);
      arch.position.set(g.x, field.height(g.x, g.z) - 0.05, g.z); arch.rotation.order = 'YXZ'; arch.rotation.y = Math.atan2(dir.x, dir.y);
      this.group.add(arch);
      /* the two feet as markers (radar, beams, foam collars) */
      const fa = new THREE.Object3D(), fb = new THREE.Object3D(); this.group.add(fa, fb);
      const n = new THREE.Vector2(dir.y, -dir.x); fa.position.set(g.x + n.x * w, 0, g.z + n.y * w); fb.position.set(g.x - n.x * w, 0, g.z - n.y * w);
      this.arches.push(arch);
      arch.updateMatrixWorld(true); const floats = (arch.userData.anchors || []).map(v => v.clone().applyMatrix4(arch.matrixWorld));
      this.gates.push({ x: g.x, z: g.z, dir, w, buoys: [fa, fb], floats, arch, pump: !!g.pump, passed: false });
    }
    if (S.target) {
      const t = S.target, kind = S.kind === 'channel' ? 'channel' : 'finish';
      this.target = { ...t, buoys: S.kind === 'channel' ? [addBuoy(kind, t.x + 12, t.z), addBuoy(kind, t.x - 12, t.z)] : [addBuoy(kind, t.x, t.z)] };
    }
    this.holo.build(this.gates.map(g => ({ buoys: g.buoys, pump: g.pump, w: g.w })), this.target ? [{ x: this.target.x, z: this.target.z, kind: S.kind }] : [], { curtain: false });
    this.pickups.build(S.pickups || [], prefix, found);
    this.obst.build(S.obstacles || [], field);
  }
  async addRocks(list, field) {
    const models = await Promise.all(['coast_rocks_05', 'coast_rocks_03', 'coast_land_rocks_04'].map(loadModel));
    for (const [i, [x, z, r]] of list.entries()) {
      const m = models[i % models.length];
      const o = m.scene.clone();
      const size = m.box.getSize(new THREE.Vector3());
      const s = (r * 2) / Math.max(size.x, size.z);
      o.scale.setScalar(s); o.rotation.y = i * 2.3;
      o.position.set(x, -size.y * s * 0.55 - 0.4, z);
      this.fixed.add(o);
      this.rocks.push({ x, z, r: r * 0.85 });
    }
  }
  /* a sea stack offshore with its lighthouse (a scanned rock): solid, with surf round its foot */
  async addStack({ x, z, yaw = 0, r = 24 }) {
    const p = await proto('rocklight'); if (!p) return;
    const o = cloneProto(p); o.position.set(x, -3.5, z); o.rotation.y = yaw;
    o.traverse(m => { if (m.isMesh) m.castShadow = true; });
    this.fixed.add(o); this.rocks.push({ x, z, r }); (this.stacks ||= []).push({ x, z, r: r * 1.3 });
  }
  /* rocks just under the surface: the wing clears them on a crest and strikes them in a trough; the water breaks white over them */
  async addShoals(list) {
    const models = await Promise.all(['coast_rocks_05', 'coast_land_rocks_04'].map(loadModel));
    for (const [i, [x, z, r, top = -1.1]] of list.entries()) {
      const m = models[i % models.length], size = m.box.getSize(new THREE.Vector3()), sc = (r * 2) / Math.max(size.x, size.z);
      const o = m.scene.clone(); o.scale.set(sc, sc * 0.6, sc); o.rotation.y = i * 1.9;
      o.position.set(x, top - m.box.max.y * sc * 0.6, z); this.fixed.add(o);
      this.shoals.push({ x, z, r: r * 0.8, top });
    }
  }
  async addCliffs(list) {
    const m = await loadModel('coastal_cliff_04');
    const size = m.box.getSize(new THREE.Vector3());
    /* the scan is dark: lift it and let the sky light it, so the cliff face shows strata instead of a black wall */
    m.scene.traverse(o => { if (!o.isMesh || o.material.userData.lifted) return; const mt = o.material; mt.userData.lifted = true; mt.envMapIntensity = 1.7; mt.color?.multiplyScalar(1.35); mt.roughness = Math.max(mt.roughness ?? 1, 0.85); });
    for (const [x, z, rot, k] of list) {
      const o = m.scene.clone();
      const s = 150 * k / Math.max(size.x, size.z);
      o.scale.set(s, s * 1.45, s); o.rotation.y = rot + Math.PI / 2;
      o.position.set(x, -m.box.min.y * s * 1.45 - 4, z);
      this.fixed.add(o);
    }
  }
  addFloor(depth, name = 'coast_sand_rocks_02', color = 0xd8d2c0, rep = 90) {
    /* sand and reef rock under clear water: only seen through the surface (refraction + absorption) */
    const tl = new THREE.TextureLoader();
    const tex = (f, srgb) => { const t = tl.load(`/assets/tex/${name}_${f}.webp`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
    const g = new THREE.PlaneGeometry(1600, 1600, 1, 1); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex('diff', true), normalMap: tex('nor'), roughness: 0.95, color }));
    m.position.set(-100, depth, 700); m.scale.set(2, 1, 2); m.receiveShadow = true; this.fixed.add(m);
  }
  addHills(list, sky) {
    /* far ridges: low-poly noisy silhouettes, coloured toward the haze (scene fog does the rest) */
    const fbm = (x, seed) => { let v = 0, a = 0.5, f = 1; for (let o = 0; o < 6; o++) { v += a * Math.sin(x * f * 6.1 + seed * (o + 1) * 1.7) * Math.cos(x * f * 3.7 - seed * o); a *= 0.52; f *= 2.13; } return v; };
    for (const [az, dist, h] of list) {
      const w = dist * 0.75, seg = 220, pos = [], idx = [];
      for (let i = 0; i <= seg; i++) {
        const t = i / seg, x = (t - 0.5) * w;
        const env = Math.pow(Math.sin(t * Math.PI), 0.55);
        const y = h * env * (0.62 + 0.38 * fbm(t, az * 7 + dist * 0.001)) + h * 0.12 * Math.max(0, fbm(t * 3.3, az + 5));
        pos.push(x, -30, 0, x, Math.max(-5, y), (fbm(t * 2, az) * 0.03) * dist);
      }
      for (let i = 0; i < seg; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      const col = new THREE.Color(0x26332a).lerp(sky ? sky.horizon.clone().multiplyScalar(0.18) : new THREE.Color(0x8899aa), 0.3);
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: col, roughness: 1, side: THREE.DoubleSide }));
      m.position.set(Math.sin(az) * dist, 0, Math.cos(az) * dist + 300); m.lookAt(0, 0, 300);
      this.group.add(m);
    }
  }
  /* bob the buoys, pulse the next gate; returns events: { type: 'gate', index, pump } and checks rocks */
  update(dt, field, prev, cur) {
    this.t += dt;
    for (const b of this.buoys) {
      const p = b.position, h = field.height(p.x, p.z);
      const n = field.normal(p.x, p.z, undefined, 0.5);
      b.userData.vy += ((h - 0.32 - p.y) * 30 - b.userData.vy * 6) * dt; p.y += b.userData.vy * dt;
      b.userData.tilt.lerp(new THREE.Vector3(n.z * 0.9, 0, -n.x * 0.9), 1 - Math.exp(-dt * 3));
      b.rotation.set(b.userData.tilt.x, b.rotation.y + dt * 0.05, b.userData.tilt.z);
    }
    const ev = [];
    const g = this.gates[this.next];
    for (const [i, gt] of this.gates.entries()) {
      const a = gt.arch, p = a.position, h = field.height(p.x, p.z), n = field.normal(p.x, p.z, undefined, 1.5);
      a.userData.vy = (a.userData.vy || 0) + ((h - 0.05 - p.y) * 24 - (a.userData.vy || 0) * 5) * dt; p.y += a.userData.vy * dt;
      /* tilt with the water, in the arch's own frame (across and along) */
      const cy = Math.cos(a.rotation.y), sy = Math.sin(a.rotation.y);
      a.rotation.x += ((n.x * sy + n.z * cy) * 0.6 - a.rotation.x) * (1 - Math.exp(-dt * 2));
      a.rotation.z += (-(n.x * cy - n.z * sy) * 0.6 - a.rotation.z) * (1 - Math.exp(-dt * 2));
      animateArch(a, dt, i === this.next, this.locked);
      for (const f of gt.buoys) f.position.y = p.y;
    }
    if (this.target) for (const b of this.target.buoys) b.userData.mat.emissiveIntensity = 0.25 + 0.25 * Math.sin(this.t * 4);
    if (g && prev) {
      const sa = (prev.x - g.x) * g.dir.x + (prev.z - g.z) * g.dir.y, sb = (cur.x - g.x) * g.dir.x + (cur.z - g.z) * g.dir.y;
      if (sa < 0 && sb >= 0) {
        const lat = Math.abs((cur.x - g.x) * g.dir.y - (cur.z - g.z) * g.dir.x);
        if (lat <= g.w + 0.4) {
          if (this.locked) { if (!g.lockSaid) ev.push({ type: 'locked' }); g.lockSaid = true; }
          else { g.passed = true; ev.push({ type: 'gate', index: this.next, pump: g.pump, x: g.x, z: g.z }); this.holo.pass(this.next, g.arch.userData.H); passArch(g.arch); this.next++; }
        }
        else if (lat < 40) ev.push({ type: 'missed', index: this.next });
      }
    }
    if (this.target && Math.hypot(cur.x - this.target.x, cur.z - this.target.z) < this.target.r) ev.push({ type: 'target' });
    for (const r of this.rocks) if (Math.hypot(cur.x - r.x, cur.z - r.z) < r.r) { ev.push({ type: 'rock' }); break; }
    ev.push(...this.obst.update(dt, field, prev ? cur : null));
    return ev;
  }
  /* the nearest things standing in the water, for the ocean's foam collars */
  objects(cx, cz, out = []) {
    for (const b of this.buoys) out.push({ x: b.position.x, z: b.position.z, r: 0.44, s: 1, ns: 0.75, d: (b.position.x - cx) ** 2 + (b.position.z - cz) ** 2 });
    for (const g of this.gates) for (const b of g.buoys) out.push({ x: b.position.x, z: b.position.z, r: 0.85, s: 1, ns: 1.35, d: (b.position.x - cx) ** 2 + (b.position.z - cz) ** 2 });
    for (const g of this.gates) for (const f of g.floats || []) out.push({ x: f.x, z: f.z, r: 0.16, s: 0.5, ns: 0.5, d: (f.x - cx) ** 2 + (f.z - cz) ** 2 });
    for (const r of this.rocks) out.push({ x: r.x, z: r.z, r: r.r * 1.05, s: 1.2, d: (r.x - cx) ** 2 + (r.z - cz) ** 2 });
    this.obst.objects(cx, cz, out);
    return out;
  }
  /* reset the pump lane after throttle was used in it: back to the gate before the lane */
  rewindTo(i) { for (let k = i; k < this.gates.length; k++) { this.gates[k].passed = false; this.gates[k].arch.userData.passT = -1; this.gates[k].arch.userData.mat.color.copy(this.gates[k].arch.userData.tint); } this.next = i; }
  nextPoint() { const g = this.gates[this.next]; if (g) return g; return this.target || null; }
}
