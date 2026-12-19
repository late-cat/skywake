// Sea life (3D models, swimming done in the vertex shader):
//  - sharks: a dorsal fin cuts the surface; they trail you, and close in to circle when you slow down or sit
//    on the hull. In a hunting session (Shark Reef), falling in with a shark close by ends the run.
//  - dolphins: a pod joins alongside when you fly fast, porpoising out of the water; ride with them for a bonus.
//  - turtles and manta rays: glide under clear water (seen through the surface); turtles come up to breathe.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
/* model axes -> game axes (forward +Z, up +Y); length in metres; swim mode 0 side-to-side, 1 up-down, 2 flap */
const SPECIES = {
  shark: { file: 'shark_a', len: 2.4, mode: 0, amp: 0.07, freq: 5.5, fix: null },
  dolphin: { file: 'dolphin_a', len: 2.5, mode: 1, amp: 0.06, freq: 6.5, fix: null },
  turtle: { file: 'turtle_a', len: 1.1, mode: 2, amp: 0.07, freq: 2.2, fix: 'xup' },
  manta: { file: 'manta_a', len: 3.6, mode: 2, amp: 0.09, freq: 1.4, fix: 'xup' },
};
const XUP = new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

function swimPatch(mat, sp) {
  const u = { uSwimT: { value: Math.random() * 10 }, uSwimA: { value: sp.amp }, uSwimF: { value: sp.freq } };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uSwimT, uSwimA, uSwimF;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 p = position;
          #if SWIM_MODE == 2
            float ax = abs(p.x) * 2.0;
            transformed.y += sin(uSwimT * uSwimF - ax * 1.6) * uSwimA * pow(ax, 1.6) * 2.0;
          #else
            float k = clamp((0.3 - p.z) / 0.8, 0.0, 1.0); float w = k * k;
            float s = sin(uSwimT * uSwimF - p.z * 7.0) * uSwimA * (w + 0.08);
            #if SWIM_MODE == 0
              transformed.x += s;
            #else
              transformed.y += s;
            #endif
          #endif
        }`);
  };
  mat.defines = { ...(mat.defines || {}), SWIM_MODE: sp.mode };
  mat.customProgramCacheKey = () => 'swim' + sp.mode;
  return u;
}

export class SeaLife {
  constructor(scene) {
    this.group = new THREE.Group(); this.group.name = 'sealife'; scene.add(this.group);
    this.protos = {}; this.list = []; this.t = 0; this.cfg = {}; this.ready = this.load();
    this.dolphinCool = 15; this.escortT = 0; this.events = [];
  }
  async load() {
    await Promise.all(Object.entries(SPECIES).map(async ([k, sp]) => {
      try {
        const g = await loader.loadAsync(`/assets/models/${sp.file}.glb`);
        const root = new THREE.Group();
        g.scene.updateMatrixWorld(true);
        g.scene.traverse(o => {
          if (!o.isMesh) return;
          const geo = o.geometry.clone(); geo.applyMatrix4(o.matrixWorld); if (sp.fix === 'xup') geo.applyMatrix4(XUP);
          const m = new THREE.Mesh(geo, o.material); m.castShadow = false; root.add(m);
        });
        /* normalise to 1 m long along +Z, centred */
        const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
        const s = 1 / size.z; root.children.forEach(m => { m.geometry.translate(-c.x, -c.y, -c.z); m.geometry.scale(s, s, s); m.geometry.computeBoundingSphere(); });
        this.protos[k] = root;
      } catch (e) { console.warn('sea life model failed', k, e); }
    }));
  }
  make(kind) {
    const P = this.protos[kind]; if (!P) return null;
    const sp = SPECIES[kind], o = new THREE.Group(), us = [];
    for (const m of P.children) { const mat = m.material.clone(); us.push(swimPatch(mat, sp)); const mm = new THREE.Mesh(m.geometry, mat); mm.frustumCulled = false; o.add(mm); }
    o.scale.setScalar(sp.len); this.group.add(o);
    return { kind, o, us, sp, x: 0, y: -2, z: 0, yaw: 0, v: 0, phase: Math.random() * 10, state: 'roam' };
  }
  clear() { for (const a of this.list) this.group.remove(a.o); this.list = []; this.escortT = 0; this.dolphinCool = 12; this.bit = false; this.paid = false; this.dolphins = []; }
  /* cfg: { sharks, hunt, dolphins: bool, turtles, mantas, area: {x0,x1,z0,z1} } */
  async setup(cfg, x0 = 0, z0 = 0) {
    await this.ready; this.clear(); this.cfg = cfg;
    const A = cfg.area || { x0: -60, x1: 60, z0: -20, z1: 700 };
    const rnd = (a, b) => a + Math.random() * (b - a);
    for (let i = 0; i < (cfg.sharks || 0); i++) { const a = this.make('shark'); if (!a) break; a.x = x0 + rnd(-40, 40); a.z = z0 + rnd(30, 120); a.yaw = rnd(-3, 3); a.r = rnd(9, 14); a.ang = rnd(0, 6.3); a.cx = a.x; a.cz = a.z; this.list.push(a); }
    for (let i = 0; i < (cfg.turtles || 0); i++) { const a = this.make('turtle'); if (!a) break; a.x = rnd(A.x0, A.x1); a.z = rnd(A.z0, A.z1); a.yaw = rnd(-3, 3); a.depth = rnd(1.0, 2.2); a.breath = rnd(10, 30); this.list.push(a); }
    for (let i = 0; i < (cfg.mantas || 0); i++) { const a = this.make('manta'); if (!a) break; a.x = rnd(A.x0, A.x1); a.z = rnd(A.z0, A.z1); a.yaw = rnd(-3, 3); a.depth = rnd(1.6, 2.6); this.list.push(a); }
    this.dolphins = cfg.dolphins ? [0, 1, 2].map(() => this.make('dolphin')).filter(Boolean) : [];
    for (const d of this.dolphins) { d.state = 'away'; d.o.visible = false; this.list.push(d); }
  }
  /* s = flight state, falling = rider in the water; returns { menace 0..1, near shark distance } and pushes events */
  update(dt, field, s, { falling = false, active = true, spray = null } = {}) {
    this.t += dt; const ev = this.events; let menace = 0;
    const bx = s.x, bz = s.z, slow = s.u < 2.2 || s.ff < 0.3 || falling; let closeT = 0;
    for (const a of this.list) {
      for (const u of a.us) u.uSwimT.value += dt * (0.6 + a.v * 0.35);
      if (a.kind === 'shark') {
        /* the circle's centre drifts after the rider; it catches up only when the rider is slow */
        const follow = slow ? 0.55 : 0.12;
        a.cx += (bx - a.cx) * (1 - Math.exp(-dt * follow)); a.cz += (bz - a.cz) * (1 - Math.exp(-dt * follow));
        const dC = Math.hypot(bx - a.cx, bz - a.cz);
        if (dC > 160) { a.cx = bx - Math.sin(s.yaw) * 90; a.cz = bz - Math.cos(s.yaw) * 90; }
        /* outside a hunting stage they keep their distance: fins in the water, no threat */
        a.r += ((this.cfg.hunt ? (slow ? (falling ? 4 : 6.5) : 13) : 17) - a.r) * (1 - Math.exp(-dt * 0.25));
        const w = 3.2 / a.r; a.ang += w * dt;
        const tx = a.cx + Math.cos(a.ang) * a.r, tz = a.cz + Math.sin(a.ang) * a.r;
        const want = Math.atan2(tx - a.x, tz - a.z);
        a.yaw += clamp(wrap(want - a.yaw), -1.6 * dt, 1.6 * dt);
        a.v = clamp(Math.hypot(tx - a.x, tz - a.z) * 0.8, 2.2, 4.5);
        a.x += Math.sin(a.yaw) * a.v * dt; a.z += Math.cos(a.yaw) * a.v * dt;
        a.y = field.height(a.x, a.z) - 0.24 + Math.sin(this.t * 0.7 + a.phase) * 0.04;
        a.o.rotation.set(0, a.yaw, -clamp(wrap(want - a.yaw), -0.4, 0.4) * 0.6);
        const d = Math.hypot(a.x - bx, a.z - bz);
        menace = Math.max(menace, clamp(1 - (d - 4) / 22, 0, 1));
        a.dist = d;
        /* the fin throws a little spray */
        if (spray && Math.random() < dt * 30 * clamp(a.v / 4, 0, 1)) {
          const fx = a.x + Math.sin(a.yaw) * 0.25, fz = a.z + Math.cos(a.yaw) * 0.25;
          spray.add(fx, a.y + 0.24, fz, (Math.random() - 0.5) * 0.4, 0.4 + Math.random() * 0.5, (Math.random() - 0.5) * 0.4, { size: 0.015, life: 0.4 });
        }
        /* a bite needs a couple of seconds in the water with a shark close: the warning comes first */
        if (this.cfg.hunt && falling && d < 9) { closeT = Math.max(closeT, 1); }
      } else if (a.kind === 'turtle' || a.kind === 'manta') {
        a.v = a.kind === 'manta' ? 1.4 : 0.8;
        a.yaw += Math.sin(this.t * 0.13 + a.phase) * 0.25 * dt;
        /* stay in the area */
        const A = this.cfg.area || { x0: -60, x1: 60, z0: -20, z1: 700 };
        if (a.x < A.x0 || a.x > A.x1 || a.z < A.z0 || a.z > A.z1) { const want = Math.atan2((A.x0 + A.x1) / 2 - a.x, (A.z0 + A.z1) / 2 - a.z); a.yaw += clamp(wrap(want - a.yaw), -0.6 * dt, 0.6 * dt); }
        a.x += Math.sin(a.yaw) * a.v * dt; a.z += Math.cos(a.yaw) * a.v * dt;
        let depth = a.depth;
        if (a.kind === 'turtle') { a.breath -= dt; if (a.breath < 0) { depth = 0.15; if (a.breath < -5) a.breath = 15 + Math.random() * 25; } }
        const h = field.height(a.x, a.z); a.y += (h - depth - a.y) * (1 - Math.exp(-dt * 0.8));
        const floor = this.cfg.floorAt ? this.cfg.floorAt(a.x, a.z) : -50; if (a.y < floor + 0.5) a.y = floor + 0.5;
        a.o.rotation.set(Math.sin(this.t * 0.5 + a.phase) * 0.05, a.yaw, Math.sin(this.t * 0.3 + a.phase) * 0.08);
      }
      a.o.position.set(a.x, a.y, a.z);
    }
    this.biteT = closeT ? (this.biteT || 0) + dt : 0;
    if (this.biteT > 2.2 && !this.bit) { const sh = this.list.find(a => a.kind === 'shark' && a.dist < 9); this.bit = true; ev.push({ type: 'shark', x: sh?.x ?? bx, z: sh?.z ?? bz }); }
    /* dolphins: join a fast rider, porpoise alongside, then peel away */
    if (this.dolphins?.length) this.updateDolphins(dt, field, s, active, spray);
    return { menace };
  }
  /* a point on the sea at screen position (nx, ny) of the view camera */
  camSpot(i) {
    const c = this.viewCam; if (!c) return null;
    const v = new THREE.Vector3(-0.06 + i * 0.11, -0.07 - i * 0.025, 0.5).unproject(c).sub(c.position);
    if (v.y > -1e-3) return null;
    const t = -c.position.y / v.y; return { x: c.position.x + v.x * t, z: c.position.z + v.z * t };
  }
  updateDolphins(dt, field, s, active, spray) {
    const D = this.dolphins, fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), rx = -fz, rz = fx;
    const away = D[0].state === 'away';
    if (away) {
      this.dolphinCool -= dt;
      if (this.dolphinCool <= 0 && (this.eager || (s.u > 4.5 && s.ff > 0.7)) && active) {
        /* the home screen (eager): close in, on the camera's side, so the first leaps are in the picture */
        const V = this.viewAt, side = this.eager && V ? (((V.x - s.x) * rx + (V.z - s.z) * rz) >= 0 ? 1 : -1) : Math.random() < 0.5 ? -1 : 1;
        const near0 = this.eager ? 12 : 30;
        D.forEach((d, i) => { d.state = 'with'; d.o.visible = true; d.side = side; d.off = this.eager ? { r: side * (4.5 + i * 2), f: 8 + i * 3 } : { r: side * (5 + i * 2.2), f: 22 + i * 3 }; d.x = s.x + fx * near0 + rx * d.off.r; d.z = s.z + fz * near0 + rz * d.off.r; const sp = this.eager ? this.camSpot(i) : null; if (sp) { d.x = sp.x; d.z = sp.z; } d.yaw = s.yaw; d.leapT = (this.eager ? 1.2 : 1) + i * 0.7; d.y = -2; d.withT = 0; });
        this.escortT = 0; this.events.push({ type: 'dolphins' });
      }
      return;
    }
    let near = false;
    for (const [i, d] of D.entries()) {
      d.withT += dt;
      const leaving = d.withT > 16;
      let tx = s.x + fx * (d.off.f - d.withT * 1.2 + Math.sin(this.t * 0.4 + i) * 3) + rx * (d.off.r + (leaving ? (d.withT - 16) * d.side * 6 : 0));
      let tz = s.z + fz * (d.off.f - d.withT * 1.2 + Math.sin(this.t * 0.4 + i) * 3) + rz * (d.off.r + (leaving ? (d.withT - 16) * d.side * 6 : 0));
      /* home screen: the orbiting camera decides where the open water is; hold the pod in view, beside the rider */
      const spot = this.eager && !leaving ? this.camSpot(i) : null;
      if (spot) { tx = spot.x + Math.sin(this.t * 0.5 + i * 2) * 1.5; tz = spot.z + Math.cos(this.t * 0.4 + i) * 1.5; }
      const want = Math.atan2(tx - d.x, tz - d.z);
      const turn = spot ? 3.2 : 2;
      d.yaw += clamp(wrap(want - d.yaw), -turn * dt, turn * dt);
      d.v = clamp(Math.hypot(tx - d.x, tz - d.z) * 0.9, 3, spot ? 13 : 9);
      d.x += Math.sin(d.yaw) * d.v * dt; d.z += Math.cos(d.yaw) * d.v * dt;
      /* porpoising: an arc out of the water every few seconds */
      d.leapT -= dt; const h = field.height(d.x, d.z);
      let y = h - 0.7, pitch = 0;
      if (d.leapT < 0) {
        const L = 1.1, k = -d.leapT / L;
        if (k < 1) { y = h - 0.7 + Math.sin(k * Math.PI) * 1.9; pitch = -Math.cos(k * Math.PI) * 0.7; }
        else d.leapT = 1.8 + Math.random() * 2.5;
      }
      /* splashes where the body breaks the surface (out and back in), drips while it is in the air */
      const above = y > h - 0.15;
      if (above !== !!d.above) {
        const vy = (y - (d.yPrev ?? y)) / Math.max(dt, 1e-3);
        this.events.push({ type: 'dolphin-splash', exit: above, x: d.x, y: h, z: d.z, vx: Math.sin(d.yaw) * d.v, vz: Math.cos(d.yaw) * d.v, vy, d });
      }
      d.above = above; d.yPrev = y;
      if (above && y > h + 0.1) this.events.push({ type: 'dolphin-drip', x: d.x - Math.sin(d.yaw) * 0.6, y: y, z: d.z - Math.cos(d.yaw) * 0.6, vx: Math.sin(d.yaw) * d.v, vz: Math.cos(d.yaw) * d.v });
      d.y = y; d.o.rotation.set(pitch, d.yaw, 0, 'YXZ');
      d.o.position.set(d.x, d.y, d.z);
      if (Math.hypot(d.x - s.x, d.z - s.z) < 22) near = true;
      if (leaving && d.withT > 22) { d.state = 'away'; d.o.visible = false; }
    }
    if (near && s.ff > 0.7) { this.escortT += dt; if (this.escortT > 6 && !this.paid) { this.paid = true; this.events.push({ type: 'escort' }); } }
    if (D[0].state === 'away') { this.dolphinCool = 35 + Math.random() * 20; this.paid = false; }
  }
  /* water objects for the ocean's foam collars (shark fins) */
  objects(out) { for (const a of this.list) if (a.kind === 'shark') out.push({ x: a.x + Math.sin(a.yaw) * 0.25, z: a.z + Math.cos(a.yaw) * 0.25, r: 0.12, s: 0.8 }); return out; }
  nearestShark() { let b = null; for (const a of this.list) if (a.kind === 'shark' && (!b || a.dist < b.dist)) b = a; return b; }
}
