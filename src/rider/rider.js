// The rider: rigged character model (mixamo spec, 22 joints, no fingers), posed into a surf stance
// on the board by a small solver (two-bone IK legs, aimed spine, arms and head). The same solver runs
// every frame with crouch / lean / carve inputs from the flight model, on top of any motion clip.
// Board space: nose +Z, up +Y, the rider faces -X (regular stance: left foot forward).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const NAMES = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();

export async function loadRider(url, { height = 1.78 } = {}) {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model);
  const s = height / (box.max.y - box.min.y);
  model.scale.setScalar(s);
  model.traverse(o => {
    if (o.isMesh) {
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      const m = o.material;
      /* wet neoprene: a little glossier than the generated texture suggests */
      if (m && m.isMeshStandardMaterial) { m.roughness = Math.min(m.roughness ?? 1, 0.85); m.envMapIntensity = 1.0; }
    }
  });
  const bones = {};
  model.traverse(o => { if (o.isBone) { const n = o.name.replace(/^mixamorig:?/, ''); bones[n] = o; } });
  const missing = NAMES.filter(n => !bones[n]);
  if (missing.length) console.warn('rider: missing bones', missing);
  return new Rider(model, bones);
}

/* motion-captured moves (CC0 Quaternius Universal Animation Library 1 + 2), baked onto this skeleton by
   tools/retarget.html: tread water, swim, thrown off, tuck, kneel down / up, get up */
let movesP = null;
export function loadMoves(url = '/assets/anim/rider_moves.json') { return movesP || (movesP = fetch(url).then(r => r.json()).catch(e => { console.warn('moves', e); return null; })); }
const mqa = new THREE.Quaternion(), mqb = new THREE.Quaternion(), mpa = new THREE.Vector3(), mpb = new THREE.Vector3();

/* extra people (boat crews): one load, then skeleton clones that share geometry and textures; each clone
   gets its own material copy so its clothing colour can differ */
const shared = new Map();
export async function cloneRider(url, { height = 1.78 } = {}) {
  if (!shared.has(url)) shared.set(url, new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url));
  const gltf = await shared.get(url);
  const model = SkeletonUtils.clone(gltf.scene);
  model.scale.set(1, 1, 1);
  const box = new THREE.Box3().setFromObject(model);
  model.scale.setScalar(height / (box.max.y - box.min.y));
  model.traverse(o => {
    if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; o.frustumCulled = false; o.material = o.material.clone();
      if (o.material.isMeshStandardMaterial) { o.material.roughness = Math.min(o.material.roughness ?? 1, 0.85); o.material.envMapIntensity = 1.0; } }
  });
  const bones = {};
  model.traverse(o => { if (o.isBone) bones[o.name.replace(/^mixamorig:?/, '')] = o; });
  return new Rider(model, bones);
}

export class Rider {
  constructor(model, bones) {
    this.root = new THREE.Group(); this.root.name = 'rider';
    this.model = model; this.bones = bones;
    /* source model faces +X; the rider faces -X across the board */
    model.rotation.y = Math.PI;
    this.root.add(model);
    this.rest = new Map();
    for (const b of Object.values(bones)) this.rest.set(b, { q: b.quaternion.clone(), p: b.position.clone() });
    this.root.updateMatrixWorld(true);
    const len = (a, b) => bones[a].getWorldPosition(v1).distanceTo(bones[b].getWorldPosition(v2));
    this.len = { thigh: len('LeftUpLeg', 'LeftLeg'), shin: len('LeftLeg', 'LeftFoot'), upper: len('LeftArm', 'LeftForeArm'), fore: len('LeftForeArm', 'LeftHand') };
    this.params = { crouch: 0.35, lean: 0, carve: 0, pump: 0, deckY: 0.115, stance: 0.58, t: 0, ankleH: 0.042, toeDip: 0.3 };  /* ankle bone height over the sole, measured on the model */
  }
  /* wetsuit colour (shop): dark, unsaturated texels are the neoprene; tint them, keep their shading */
  setSuit(hex) {
    const c = new THREE.Color(hex || '#15171a'); const on = (hex || '#15171a').toLowerCase() !== '#15171a';
    this.model.traverse(o => {
      if (!o.isMesh || !o.material?.isMeshStandardMaterial) return;
      const m = o.material;
      if (!m.userData.suit) {
        m.userData.suit = { uSuit: { value: new THREE.Color() }, uSuitOn: { value: 0 }, uWet: { value: 0 } };
        m.onBeforeCompile = sh => {
          Object.assign(sh.uniforms, m.userData.suit);
          sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uSuit; uniform float uSuitOn; uniform float uWet;')
            .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, 0.13, uWet * 0.9);   /* wet: a glossy film */')
            .replace('#include <map_fragment>', `#include <map_fragment>
              if (uSuitOn > 0.5) {
                vec3 c0 = diffuseColor.rgb; float l = dot(c0, vec3(0.299, 0.587, 0.114));
                float sat = max(c0.r, max(c0.g, c0.b)) - min(c0.r, min(c0.g, c0.b));
                float w = (1.0 - smoothstep(0.05, 0.11, l)) * (1.0 - smoothstep(0.03, 0.08, sat));
                diffuseColor.rgb = mix(c0, uSuit * (0.55 + l * 9.0), w);
              }
              diffuseColor.rgb *= 1.0 - uWet * 0.2;   /* wet suit and skin read darker */`);
        };
        m.needsUpdate = true;
      }
      m.userData.suit.uSuit.value.copy(c); m.userData.suit.uSuitOn.value = on ? 1 : 0;
    });
  }
  /* wet from the sea (round 8): glossy and darker, drying over time (0 dry .. 1 soaked) */
  setWet(w) { if (Math.abs((this.wet ?? 0) - w) < 0.01) return; this.wet = w; this.model.traverse(o => { const u = o.material?.userData?.suit; if (u) u.uWet.value = w; }); }
  resetPose() { for (const [b, r] of this.rest) { b.quaternion.copy(r.q); b.position.copy(r.p); } this.root.updateMatrixWorld(true); }

  /* rotate `bone` so the direction to `child` points along world direction `dir` */
  aim(bone, child, dir) {
    bone.updateWorldMatrix(true, false); child.updateWorldMatrix(false, false);
    const cur = child.getWorldPosition(v1).sub(bone.getWorldPosition(v2)).normalize();
    q1.setFromUnitVectors(cur, v3.copy(dir).normalize());
    const bw = bone.getWorldQuaternion(q2);
    const pw = bone.parent.getWorldQuaternion(q3).invert();
    bone.quaternion.copy(pw.multiply(q1.multiply(bw)));
    bone.updateWorldMatrix(false, true);
  }
  /* twist `bone` about world axis so that vector (b - a) projects onto `target` */
  twist(bone, a, b, axis, target) {
    bone.updateWorldMatrix(true, true);
    const cur = b.getWorldPosition(v1).sub(a.getWorldPosition(v2));
    const ax = v4.copy(axis).normalize();
    cur.addScaledVector(ax, -cur.dot(ax)).normalize();
    const tg = v3.copy(target).addScaledVector(ax, -target.dot(ax)).normalize();
    let ang = Math.acos(THREE.MathUtils.clamp(cur.dot(tg), -1, 1));
    if (new THREE.Vector3().crossVectors(cur, tg).dot(ax) < 0) ang = -ang;
    q1.setFromAxisAngle(ax, ang);
    const bw = bone.getWorldQuaternion(q2), pw = bone.parent.getWorldQuaternion(q3).invert();
    bone.quaternion.copy(pw.multiply(q1.multiply(bw)));
    bone.updateWorldMatrix(false, true);
  }
  rotW(bone, axis, ang) {
    bone.updateWorldMatrix(true, false);
    q1.setFromAxisAngle(v4.copy(axis).normalize(), ang);
    const bw = bone.getWorldQuaternion(q2), pw = bone.parent.getWorldQuaternion(q3).invert();
    bone.quaternion.copy(pw.multiply(q1.multiply(bw)));
    bone.updateWorldMatrix(false, true);
  }
  legIK(up, low, foot, target, pole) {
    const H = up.getWorldPosition(new THREE.Vector3());
    const a = this.len.thigh, b = this.len.shin;
    const to = target.clone().sub(H); let d = to.length();
    d = Math.min(d, (a + b) * 0.999); const u = to.normalize();
    const x = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(a * a - x * x, 0));
    const w = pole.clone().addScaledVector(u, -pole.dot(u)).normalize();
    const K = H.clone().addScaledVector(u, x).addScaledVector(w, h);
    this.aim(up, low, K.clone().sub(H));
    this.aim(low, foot, target.clone().sub(K));
  }
  /* world direction from a board-space direction */
  dirW(x, y, z) { return new THREE.Vector3(x, y, z).transformDirection(this.root.matrixWorld); }
  ptW(x, y, z) { return new THREE.Vector3(x, y, z).applyMatrix4(this.root.matrixWorld); }

  pose(p = this.params) {
    const B = this.bones; if (!B.Hips) return;
    this.resetPose();
    const n = p.noise || { hx: 0, hz: 0, a1: 0, a2: 0, hd: 0 };
    const deck = p.deckY, half = p.stance / 2;
    const crouch = THREE.MathUtils.clamp(p.crouch + (p.pump || 0) * 0.45 + Math.max(0, p.absorb || 0) * 0.4 + Math.abs(p.carve || 0) * 0.12, 0, 1.1);
    const sway = p.sway || 0, carve = p.carve || 0, lean = p.lean || 0;
    /* hips: lower with crouch, toward the nose with lean, toward the toes in a toe-side carve, swung by balance */
    const hipY = deck + 0.96 - crouch * 0.3 - Math.min(0, p.absorb || 0) * 0.05;
    const hipW = this.ptW(0.05 - carve * 0.16 - sway * 0.12 + n.hx, hipY, -0.02 + lean * 0.17 + n.hz);
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hipW.clone())); this.root.updateMatrixWorld(true);
    /* pelvis faces -X (across the board), turned a little toward the nose */
    this.twist(B.Hips, B.RightUpLeg, B.LeftUpLeg, this.dirW(0, 1, 0), this.dirW(0.25 + sway * 0.1, 0, 1));
    /* legs: feet planted on the pad */
    this.legIK(B.LeftUpLeg, B.LeftLeg, B.LeftFoot, this.ptW(0.0, deck + (p.ankleH ?? 0.042), half), this.dirW(-1, 0.1, 0.35));
    this.legIK(B.RightUpLeg, B.RightLeg, B.RightFoot, this.ptW(0.0, deck + (p.ankleH ?? 0.042), -half), this.dirW(-1, 0.1, -0.05));
    this.aim(B.LeftFoot, B.LeftToeBase, this.dirW(-1, -(p.toeDip ?? 0.3), 0.3));
    this.aim(B.RightFoot, B.RightToeBase, this.dirW(-1, -(p.toeDip ?? 0.3), -0.05));
    /* spine: forward over the toes (more when crouched), bent sideways against the sway */
    const fwd = 0.28 + crouch * 0.35 + carve * 0.4;
    const sb = -sway * 0.22;
    this.aim(B.Spine, B.Spine1, this.dirW(-fwd * 0.6 + sb, 1, lean * 0.28));
    this.aim(B.Spine1, B.Spine2, this.dirW(-fwd * 0.75 + sb * 1.4, 1, lean * 0.36));
    this.aim(B.Spine2, B.Neck, this.dirW(-fwd * 0.6 + sb, 1, lean * 0.4));
    /* chest opens toward the nose (front shoulder leads), and turns with the carve */
    this.twist(B.Spine2, B.RightArm, B.LeftArm, this.dirW(0, 1, 0), this.dirW(0.5 + (p.twist || 0), 0, 1));
    /* head: kept level against the board's roll and pitch, eyes ahead and into the turn */
    const lvl = p.level ?? 0.75;
    const hUp = this.dirW(-0.15, 1, 0.12).multiplyScalar(1 - lvl).add(new THREE.Vector3(0, lvl, 0));
    this.aim(B.Neck, B.Head, hUp);
    this.rotW(B.Neck, hUp, 0.55 + (p.lookYaw || 0) + n.hd);
    /* arms: elbows bent. Front (left) arm forward over the nose, back (right) hand by the hip with the remote.
       Balance: both reach out and up; they see-saw against the body's sway, the front arm leads into the turn,
       and they windmill when a fall is close. */
    const out = p.armOut || 0, up = p.armUp || 0, fl = p.flail || 0, wave = p.armWave || 0, pump = p.pump || 0;
    const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const see = sway * 1.1 + wave + carve * 0.75;   /* arms tilt like wings into a carve and see-saw against the sway */
    let la = mix3([-0.45, -0.5, 0.72], [-0.12, 0.05, 1], out); la[1] += up * 0.6 + see * 0.6 + n.a1 - pump * 0.65; la[0] += carve * 0.35; la[2] += lean * 0.35 + pump * 0.2;
    let lf = mix3([-0.88, 0.05, 0.42], [-0.4, 0.25, 0.9], out); lf[1] += up * 0.45 + see * 0.5 + n.a1 * 0.8 - pump * 0.55; lf[0] += carve * 0.3; lf[2] += lean * 0.3;
    let ra = mix3([-0.18, -0.95, -0.22], [-0.2, -0.2, -1], out); ra[1] += up * 0.5 - see * 0.55 + n.a2 - pump * 0.4; ra[2] += lean * 0.25 - pump * 0.25;
    let rf = mix3([-0.9, -0.28 + (p.squeeze || 0) * 0.06, 0.08], [-0.5, 0.1, -0.85], out); rf[1] += up * 0.35 - see * 0.45 + n.a2 * 0.8 - pump * 0.3; rf[2] += lean * 0.2;
    if (fl > 0) { la = mix3(la, [-0.2, 1, 0.5], fl); lf = mix3(lf, [0.1, 1, 0.3], fl); ra = mix3(ra, [-0.2, 1, -0.5], fl); rf = mix3(rf, [0.1, 1, -0.2], fl); }
    this.aim(B.LeftArm, B.LeftForeArm, this.dirW(...la));
    this.aim(B.LeftForeArm, B.LeftHand, this.dirW(...lf));
    this.aim(B.RightArm, B.RightForeArm, this.dirW(...ra));
    this.aim(B.RightForeArm, B.RightHand, this.dirW(...rf));
    /* hands on a handlebar or wheel (jet ski, boat console): root-space point, hands either side */
    if (p.grip) { const [gx, gy, gz] = p.grip;
      this.armIK(B.LeftArm, B.LeftForeArm, B.LeftHand, this.ptW(gx, gy, gz), this.dirW(0.35, -1, 0.9));
      this.armIK(B.RightArm, B.RightForeArm, B.RightHand, this.ptW(gx, gy, -gz), this.dirW(0.35, -1, -0.9)); }
    /* stunt grab: one hand reaches down to the toe-side rail (front hand to the nose, back hand to the tail) */
    const gr = p.grab || 0;
    if (gr) {
      const nose = (p.grabKind || 'nose') === 'nose', tgt = this.ptW(-0.3, deck + 0.05, nose ? 0.5 : -0.5);
      if (nose) this.armIK(B.LeftArm, B.LeftForeArm, B.LeftHand, this.lerpHand(B.LeftHand, tgt, gr), this.dirW(0, 1, 0.3));
      else this.armIK(B.RightArm, B.RightForeArm, B.RightHand, this.lerpHand(B.RightHand, tgt, gr), this.dirW(0, 1, -0.3));
    }
    /* cheer at the finish: both fists up, pumping */
    const ch = p.cheer || 0;
    if (ch) {
      const pumpA = Math.sin((p.t || 0) * 7) * 0.25;
      this.aim(B.LeftArm, B.LeftForeArm, this.dirW(...mix3(la, [-0.15, 1, 0.35], ch)));
      this.aim(B.LeftForeArm, B.LeftHand, this.dirW(...mix3(lf, [-0.1, 1, 0.15 + pumpA], ch)));
      this.aim(B.RightArm, B.RightForeArm, this.dirW(...mix3(ra, [-0.15, 1, -0.35], ch)));
      this.aim(B.RightForeArm, B.RightHand, this.dirW(...mix3(rf, [-0.1, 1, -0.15 - pumpA], ch)));
    }
  }
  lerpHand(hand, tgt, k) { const h = hand.getWorldPosition(new THREE.Vector3()); return h.lerp(tgt, k); }
  armIK(up, low, hand, target, pole) {
    const H = up.getWorldPosition(new THREE.Vector3());
    const a = this.len.upper, b = this.len.fore;
    const to = target.clone().sub(H); let d = to.length();
    d = Math.min(d, (a + b) * 0.999); const u = to.normalize();
    const x = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(a * a - x * x, 0));
    const w = pole.clone().addScaledVector(u, -pole.dot(u)).normalize();
    const K = H.clone().addScaledVector(u, x).addScaledVector(w, h);
    this.aim(up, low, K.clone().sub(H));
    this.aim(low, hand, target.clone().sub(K));
  }
  /* snapshot and blend of the whole skeleton (for moving between whole-body poses) */
  /* pose from a baked move at time t (s); w < 1 blends from the current pose (cross-fades) */
  applyMove(D, name, t, w = 1, hips = true) {
    const M = D?.moves?.[name]; if (!M) return;
    const u = M.loop ? (((t / M.len) % 1) + 1) % 1 : Math.min(1, Math.max(0, t / M.len)), f = u * (M.n - 1);
    const i = Math.floor(f), j = Math.min(M.n - 1, i + 1), k = f - i, A = M.q[i], B = M.q[j];
    D.bones.forEach((n, bi) => {
      const b = this.bones[n]; if (!b) return;
      mqa.fromArray(A, bi * 4); mqb.fromArray(B, bi * 4); mqa.slerp(mqb, k);
      if (w >= 1) b.quaternion.copy(mqa); else b.quaternion.slerp(mqa, w);
    });
    const h = this.bones.Hips;
    if (h && M.hp && hips) { mpa.fromArray(M.hp, i * 3); mpb.fromArray(M.hp, j * 3); mpa.lerp(mpb, k); if (w >= 1) h.position.copy(mpa); else h.position.lerp(mpa, w); }
    this.root.updateMatrixWorld(true);
  }
  capture(out = new Map()) { for (const b of Object.values(this.bones)) { const r = out.get(b) || { q: new THREE.Quaternion(), p: new THREE.Vector3() }; r.q.copy(b.quaternion); r.p.copy(b.position); out.set(b, r); } return out; }
  blend(a, b, t) { for (const [bone, A] of a) { const Bv = b.get(bone); bone.quaternion.copy(A.q).slerp(Bv.q, t); bone.position.copy(A.p).lerp(Bv.p, t); } this.root.updateMatrixWorld(true); }
  /* lying on the belly along the board, head to the nose, hands on the rails, chest up (climbing on) */
  poseProne(t = 0, push = 0) {
    const B = this.bones; if (!B.Hips) return; this.resetPose();
    const deck = this.params.deckY;
    const hip = this.ptW(0, deck + 0.13 + push * 0.12, -0.42 + push * 0.08);
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hip.clone())); this.root.updateMatrixWorld(true);
    const along = this.dirW(0, 0.12 + push * 0.3, 1);
    this.aim(B.Hips, B.Spine, along);
    this.twist(B.Hips, B.RightUpLeg, B.LeftUpLeg, along, this.dirW(1, 0, 0));
    this.legIK(B.LeftUpLeg, B.LeftLeg, B.LeftFoot, this.ptW(0.13, deck + 0.04 + Math.max(0, Math.sin(t * 9)) * 0.08 * (1 - push), -1.25 + push * 0.25), this.dirW(0, -1, 0));
    this.legIK(B.RightUpLeg, B.RightLeg, B.RightFoot, this.ptW(-0.13, deck + 0.04 + Math.max(0, -Math.sin(t * 9)) * 0.08 * (1 - push), -1.25 + push * 0.25), this.dirW(0, -1, 0));
    this.aim(B.LeftFoot, B.LeftToeBase, this.dirW(0, -0.7, -1)); this.aim(B.RightFoot, B.RightToeBase, this.dirW(0, -0.7, -1));
    this.aim(B.Spine, B.Spine1, this.dirW(0, 0.25 + push * 0.5, 1));
    this.aim(B.Spine1, B.Spine2, this.dirW(0, 0.4 + push * 0.6, 1));
    this.aim(B.Spine2, B.Neck, this.dirW(0, 0.5 + push * 0.7, 1));
    this.twist(B.Spine2, B.RightArm, B.LeftArm, this.dirW(0, 0.5, 1), this.dirW(1, 0, 0));
    this.aim(B.Neck, B.Head, this.dirW(0, 1.2, 1));
    const hy = deck + 0.03;
    this.armIK(B.LeftArm, B.LeftForeArm, B.LeftHand, this.ptW(0.27, hy, 0.12 + push * 0.05), this.dirW(1, 0.3, -0.6));
    this.armIK(B.RightArm, B.RightForeArm, B.RightHand, this.ptW(-0.27, hy, 0.12 + push * 0.05), this.dirW(-1, 0.3, -0.6));
  }
  /* climbing on at the tail, c 0..1: hanging in the water gripping the rails (kicking), the chest pulls up and
     over the tail, then the body slides forward onto the deck on straight arms (ends as poseProne(.., 1)) */
  poseClimb(c, t = 0) {
    const B = this.bones; if (!B.Hips) return; this.resetPose();
    const deck = this.params.deckY, sm = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
    const a = sm(0, 0.6, c), b = sm(0.45, 1, c), V = (x, y, z) => new THREE.Vector3(x, y, z);
    const mix3 = (p, q, k) => p.clone().lerp(q, k);
    const hipL = mix3(mix3(V(0, deck - 0.95, -1.4), V(0, deck + 0.1, -0.98), a), V(0, deck + 0.25, -0.34), b);
    const hip = this.ptW(hipL.x, hipL.y, hipL.z);
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hip.clone())); this.root.updateMatrixWorld(true);
    const al = mix3(mix3(V(0, 1, 0.35), V(0, 0.2, 1), a), V(0, 0.42, 1), b).normalize();
    const along = this.dirW(al.x, al.y, al.z);
    this.aim(B.Hips, B.Spine, along);
    this.twist(B.Hips, B.RightUpLeg, B.LeftUpLeg, along, this.dirW(1, 0, 0));
    /* legs: flutter kicks in the water, then trail along the deck */
    const kick = 1 - b;
    for (const [sd, up, low, foot, toe] of [[1, B.LeftUpLeg, B.LeftLeg, B.LeftFoot, B.LeftToeBase], [-1, B.RightUpLeg, B.RightLeg, B.RightFoot, B.RightToeBase]]) {
      const hang = V(sd * 0.15, hipL.y - 0.8 + Math.sin(t * 9 + sd * 1.6) * 0.14, hipL.z - 0.35 - a * 0.45);
      const lie = V(sd * 0.13, deck + 0.04 + Math.max(0, Math.sin(t * 9 + sd)) * 0.06 * kick, -1.0);
      const f = mix3(hang, lie, b);
      this.legIK(up, low, foot, this.ptW(f.x, f.y, f.z), this.dirW(0, -1 + a * 0.6, 0.4 - a * 0.4));
      this.aim(foot, toe, this.dirW(0, -0.7, -1));
    }
    const ch = (k) => { const v = al.clone().add(V(0, k, 0)).normalize(); return this.dirW(v.x, v.y, v.z); };
    this.aim(B.Spine, B.Spine1, ch(0.2 + 0.3 * b)); this.aim(B.Spine1, B.Spine2, ch(0.35 + 0.45 * b)); this.aim(B.Spine2, B.Neck, ch(0.45 + 0.55 * b));
    this.twist(B.Spine2, B.RightArm, B.LeftArm, ch(0.4), this.dirW(1, 0, 0));
    this.aim(B.Neck, B.Head, this.dirW(0, 1.1 - a * 0.2, 1));
    /* hands: grip the rails near the tail, then walk forward as the body slides up */
    const hz = -0.62 + b * 0.79, hy = deck + 0.03;
    this.armIK(B.LeftArm, B.LeftForeArm, B.LeftHand, this.ptW(0.25 + b * 0.02, hy, hz + Math.max(0, Math.sin(c * 9)) * 0.04 * b), this.dirW(1, 0.3 - a * 0.3, -0.6));
    this.armIK(B.RightArm, B.RightForeArm, B.RightHand, this.ptW(-0.25 - b * 0.02, hy, hz + Math.max(0, Math.sin(c * 9 + 1.6)) * 0.04 * b), this.dirW(-1, 0.3 - a * 0.3, -0.6));
  }
  /* seated in a boat, facing root -X (the bow): seatY = seat surface, floorY = cockpit floor; hands on a wheel
     (root-space point, `wheel`) or resting on the thighs */
  poseSit({ seatY = 0.6, floorY = 0.15, wheel = null, grip = null, lookYaw = 0, lean = 0, footX = -0.42, footW = 0.15, handW = 0.17, hipX = 0.05, footY = null } = {}) {
    const B = this.bones; if (!B.Hips) return; this.resetPose();
    const hip = this.ptW(hipX, seatY + 0.1, 0);
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hip.clone())); this.root.updateMatrixWorld(true);
    this.twist(B.Hips, B.RightUpLeg, B.LeftUpLeg, this.dirW(0, 1, 0), this.dirW(0, 0, 1));
    /* footY: legs out forward under a deck (kayak), instead of down to a cockpit floor */
    const fy = footY ?? Math.min(seatY - 0.3, Math.max(floorY, seatY - 0.7)) + 0.045;
    this.legIK(B.LeftUpLeg, B.LeftLeg, B.LeftFoot, this.ptW(footX, fy, footW), this.dirW(-1, 0.9, 0.1 + footW));
    this.legIK(B.RightUpLeg, B.RightLeg, B.RightFoot, this.ptW(footX, fy, -footW), this.dirW(-1, 0.9, -0.1 - footW));
    this.aim(B.LeftFoot, B.LeftToeBase, this.dirW(-1, -0.35, 0.05)); this.aim(B.RightFoot, B.RightToeBase, this.dirW(-1, -0.35, -0.05));
    /* lean: the back bends forward from the hips like a rider over handlebars, the head stays up */
    this.aim(B.Spine, B.Spine1, this.dirW(0.1 - lean * 0.8, 1, 0)); this.aim(B.Spine1, B.Spine2, this.dirW(0.05 - lean, 1, 0)); this.aim(B.Spine2, B.Neck, this.dirW(-lean * 1.1, 1, 0));
    this.twist(B.Spine2, B.RightArm, B.LeftArm, this.dirW(0, 1, 0), this.dirW(0, 0, 1));
    this.aim(B.Neck, B.Head, this.dirW(-0.12 - lean * 0.3, 1, 0));
    if (lookYaw) this.rotW(B.Neck, this.dirW(0, 1, 0), lookYaw);
    /* grip [x, y, half-width]: the bar or rim in root space; the wrist sits just behind and above it,
       the hand bends down over it so the palm closes on the bar */
    const g = grip || (wheel ? [wheel[0], wheel[1], handW] : null);
    if (g) {
      const [gx, gy, gw] = g;
      this.armIK(B.LeftArm, B.LeftForeArm, B.LeftHand, this.ptW(gx + 0.075, gy + 0.045, gw), this.dirW(0.5, -1, 1.1));
      this.armIK(B.RightArm, B.RightForeArm, B.RightHand, this.ptW(gx + 0.075, gy + 0.045, -gw), this.dirW(0.5, -1, -1.1));
      this.aimHand(B.LeftHand, this.ptW(gx - 0.05, gy - 0.05, gw)); this.aimHand(B.RightHand, this.ptW(gx - 0.05, gy - 0.05, -gw));
    } else {
      this.armIK(B.LeftArm, B.LeftForeArm, B.LeftHand, this.ptW(-0.3, seatY + 0.16, 0.16), this.dirW(1, -0.2, 0.8));
      this.armIK(B.RightArm, B.RightForeArm, B.RightHand, this.ptW(-0.3, seatY + 0.16, -0.16), this.dirW(1, -0.2, -0.8));
    }
  }
  /* turn the hand (no child bone) so it points at a world point: swing it from the forearm direction */
  aimHand(hand, target) {
    const fore = hand.parent; hand.updateWorldMatrix(true, false);
    const w = hand.getWorldPosition(new THREE.Vector3());
    const cur = w.clone().sub(fore.getWorldPosition(new THREE.Vector3())).normalize();
    const want = target.clone().sub(w).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(cur, want);
    const bw = hand.getWorldQuaternion(new THREE.Quaternion()), pw = fore.getWorldQuaternion(new THREE.Quaternion()).invert();
    hand.quaternion.copy(pw.multiply(q.multiply(bw))); hand.updateWorldMatrix(false, true);
  }
  /* on both knees facing the nose, hands on the deck in front */
  poseKneel() {
    const B = this.bones; if (!B.Hips) return; this.resetPose();
    const deck = this.params.deckY;
    const hip = this.ptW(0, deck + 0.5, -0.32);
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hip.clone())); this.root.updateMatrixWorld(true);
    this.twist(B.Hips, B.RightUpLeg, B.LeftUpLeg, this.dirW(0, 1, 0), this.dirW(1, 0, 0));
    this.legIK(B.LeftUpLeg, B.LeftLeg, B.LeftFoot, this.ptW(0.13, deck + 0.07, -0.72), this.dirW(0, -0.3, 1));
    this.legIK(B.RightUpLeg, B.RightLeg, B.RightFoot, this.ptW(-0.13, deck + 0.07, -0.72), this.dirW(0, -0.3, 1));
    this.aim(B.LeftFoot, B.LeftToeBase, this.dirW(0, -0.3, -1)); this.aim(B.RightFoot, B.RightToeBase, this.dirW(0, -0.3, -1));
    this.aim(B.Spine, B.Spine1, this.dirW(0, 1, 0.6)); this.aim(B.Spine1, B.Spine2, this.dirW(0, 1, 0.8)); this.aim(B.Spine2, B.Neck, this.dirW(0, 1, 0.7));
    this.twist(B.Spine2, B.RightArm, B.LeftArm, this.dirW(0, 1, 0.7), this.dirW(1, 0, 0));
    this.aim(B.Neck, B.Head, this.dirW(0, 1, 0.5));
    this.armIK(B.LeftArm, B.LeftForeArm, B.LeftHand, this.ptW(0.2, deck + 0.03, 0.2), this.dirW(0.5, 0, -1));
    this.armIK(B.RightArm, B.RightForeArm, B.RightHand, this.ptW(-0.2, deck + 0.03, 0.2), this.dirW(-0.5, 0, -1));
  }
  /* front crawl with the head up, swimming along root +Z, body just under the surface */
  poseSwim(t) {
    const B = this.bones; if (!B.Hips) return; this.resetPose();
    const hip = this.ptW(0, -0.28, -0.45);
    B.Hips.position.copy(B.Hips.parent.worldToLocal(hip.clone())); this.root.updateMatrixWorld(true);
    const roll = Math.sin(t * 3.2) * 0.35;
    const along = this.dirW(0, 0.15, 1);
    this.aim(B.Hips, B.Spine, along);
    this.twist(B.Hips, B.RightUpLeg, B.LeftUpLeg, along, this.dirW(Math.cos(roll), Math.sin(roll), 0));
    for (const [sd, up, low, foot, toe] of [[1, B.LeftUpLeg, B.LeftLeg, B.LeftFoot, B.LeftToeBase], [-1, B.RightUpLeg, B.RightLeg, B.RightFoot, B.RightToeBase]]) {
      this.legIK(up, low, foot, this.ptW(sd * 0.12, -0.36 + Math.sin(t * 9 + sd) * 0.13, -1.35), this.dirW(0, -1, 0.2));
      this.aim(foot, toe, this.dirW(0, -0.4, -1));
    }
    this.aim(B.Spine, B.Spine1, this.dirW(0, 0.25, 1)); this.aim(B.Spine1, B.Spine2, this.dirW(0, 0.35, 1)); this.aim(B.Spine2, B.Neck, this.dirW(0, 0.5, 1));
    this.twist(B.Spine2, B.RightArm, B.LeftArm, this.dirW(0, 0.4, 1), this.dirW(Math.cos(roll * 1.3), Math.sin(roll * 1.3), 0));
    this.aim(B.Neck, B.Head, this.dirW(0, 1.3, 1));
    const w = t * 3.2;
    for (const [sd, ph, a, f] of [[1, 0, B.LeftArm, B.LeftForeArm], [-1, Math.PI, B.RightArm, B.RightForeArm]]) {
      const ang = -(w + ph); /* forward -> down -> back -> over the top */
      const dir = this.dirW(sd * 0.25, Math.sin(ang) * 0.9 + 0.1, Math.cos(ang));
      this.aim(a, f, dir);
      this.aim(f, sd > 0 ? B.LeftHand : B.RightHand, this.dirW(sd * 0.1, Math.sin(ang - 0.4) * 0.9, Math.cos(ang - 0.4)));
    }
  }
}

/* Falls, start to finish, from motion-captured moves (rider_moves.json) joined by cross-fades, never cut:
   thrown off (knocked back, or a tuck over the nose when fast) -> plunge (under, then up, treading water) ->
   swim (front crawl round to the tail, never through the board) -> reach (treading at the tail, facing the nose) ->
   climb (grip the tail, pull up onto the deck, code-posed) -> kneel -> rise (motion-captured kneel to stand) ->
   stand (into the riding stance) -> steady (finds the balance). The body is never moved in one frame: the root eases
   between places and every pose change blends over 0.3-0.7 s. */
const Y = new THREE.Vector3(0, 1, 0);
const sm01 = x => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
const yawFacing = (dx, dz) => Math.atan2(dz, -dx);   /* root yaw that turns the rider's face (-X) toward (dx, dz) */
const angTo = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
export class FallAnim {
  constructor(rider) {
    this.r = rider; this.active = false; this.v = new THREE.Vector3(); this.moves = null;
    this.qT = new THREE.Quaternion(); this.qY = new THREE.Quaternion(); this.qS = new THREE.Quaternion();
    this.snapA = new Map(); this.snapB = new Map(); this.base0 = new Map(); this._bp = new THREE.Vector3(); this._hw = new THREE.Vector3();
    loadMoves().then(D => { this.moves = D; });
  }
  start(scene, board, fwd, u, kind) {
    const root = this.r.root, R = this.r; this.home = root.parent; this.homeMatrix = root.matrix.clone(); this.scene = scene;
    scene.attach(root);
    Object.assign(this, { whPrev: null, active: true, t: 0, pt: 0, inWater: false, kickT: 0, tip: null, board, phase: 'fall', done: false, poured: false, swimT: 0, off: 0 });
    const side = new THREE.Vector3(fwd.z, 0, -fwd.x);                                  /* board right */
    const rs = Math.sign(board.rotation.z) || (Math.random() < 0.5 ? -1 : 1);          /* fall off the low rail */
    this.fast = u > 3 && kind !== 'slip' && kind !== 'balance' && kind !== 'stall';
    if (this.fast) this.v.copy(fwd).multiplyScalar(u * 0.7 + 0.8).addScaledVector(side, rs * 1.3);   /* over the nose, off to one side */
    else this.v.copy(side).multiplyScalar(rs * (1.9 + u * 0.25)).addScaledVector(fwd, u * 0.45);    /* toppling off the rail */
    this.v.y = 1.2 + u * 0.08;
    this.away = new THREE.Vector3(this.v.x, 0, this.v.z).normalize();
    this.axis = new THREE.Vector3().crossVectors(Y, this.away).normalize();
    const f = new THREE.Vector3(-1, 0, 0).applyQuaternion(root.quaternion);
    this.yaw = yawFacing(f.x, f.z);
    /* knocked back: the back goes first; diving: the face goes first */
    this.yawT = this.fast ? yawFacing(this.away.x, this.away.z) : yawFacing(-this.away.x, -this.away.z);
    this.tilt = 0; this.tiltT = this.fast ? 1.15 : 0.35;
    this.move = this.fast ? 'tuck' : 'thrown';
    R.capture(this.base0);
  }
  /* root orientation: yaw (facing), then tipped about the horizontal axis */
  orient(root) { this.qY.setFromAxisAngle(Y, this.yaw); this.qT.setFromAxisAngle(this.axis, this.tilt); root.quaternion.copy(this.qT).multiply(this.qY); }
  /* keep a bone at a height above (or below) the water by easing the root up or down */
  holdAt(bone, y, rate, dt) { const p = bone.getWorldPosition(this._hw); this.r.root.position.y += (y - p.y) * (1 - Math.exp(-dt * rate)); }
  update(dt, field, hurry = false) {
    if (!this.active) return null;
    const root = this.r.root, R = this.r, D = this.moves; this.t += dt;
    const k = hurry ? 1.8 : 1; this.pt += dt * k;
    const out = {};
    const bp = this.board.getWorldPosition(this._bp);
    const byaw = this.board.rotation.y, bf = new THREE.Vector3(Math.sin(byaw), 0, Math.cos(byaw)), br = new THREE.Vector3(bf.z, 0, -bf.x);
    const wh = field.height(root.position.x, root.position.z);
    /* in the water the body rides the swell: it takes the surface's own rise and fall each frame, and holdAt only
       settles the pose (round 8: a lagging follow left the swimmer hanging in the air as a big swell fell away) */
    if (this.inWater && (this.phase === 'plunge' || this.phase === 'swim' || this.phase === 'reach') && this.whPrev != null && root.parent !== this.board) root.position.y += wh - this.whPrev;
    this.whPrev = wh;
    /* never inside the board or its foil while in the water */
    const clear = () => { let dx = root.position.x - bp.x, dz = root.position.z - bp.z, d = Math.hypot(dx, dz); if (d < 1e-3) { dx = this.away.x; dz = this.away.z; d = 1; }
      if (d < 1.15) { const kk = (1.15 - d) * Math.min(1, dt * 14); root.position.x += dx / d * kk; root.position.z += dz / d * kk; } };
    if (this.phase === 'fall') {
      this.v.y -= 9.81 * dt; root.position.addScaledVector(this.v, dt);
      this.yaw += angTo(this.yaw, this.yawT) * (1 - Math.exp(-dt * 7));
      this.tilt += (this.tiltT - this.tilt) * (1 - Math.exp(-dt * 4));
      this.orient(root);
      /* from the riding pose into the move over 0.18 s (the hips keep their height: the body flies as a whole) */
      R.blend(this.base0, this.base0, 0);
      if (D) R.applyMove(D, this.move, this.fast ? this.t : 0.04 + this.t * 0.75, sm01(this.t / 0.18), false);
      clear();
      const hip = R.bones.Hips.getWorldPosition(this._hw);
      if (hip.y < wh + 0.05 || this.t > 2) {
        this.phase = 'plunge'; this.pt = 0; this.inWater = true; R.capture(this.snapA);
        out.splash = hip.clone(); out.splash.y = wh; out.splash.addScaledVector(this.away, 0.4);
        this.tilt0 = this.tilt; this.yaw0 = this.yaw;
        this.yawT = yawFacing(bp.x - root.position.x, bp.z - root.position.z);
      }
      return out;
    }
    if (this.phase === 'plunge') {
      /* carried on a little, under, then up with the head out; the body comes upright and turns to the board */
      this.v.multiplyScalar(Math.exp(-dt * 3.5)); this.v.y = 0; root.position.addScaledVector(this.v, dt);
      const e = sm01(this.pt / 0.75);
      this.tilt = this.tilt0 * (1 - e); this.yaw += angTo(this.yaw, yawFacing(bp.x - root.position.x, bp.z - root.position.z)) * (1 - Math.exp(-dt * 2.5));
      this.orient(root);
      R.blend(this.snapA, this.snapA, 0); if (D) R.applyMove(D, 'tread', this.pt, sm01(this.pt / 0.6));
      const under = this.pt < 0.45;
      this.holdAt(R.bones.Head, under ? wh - 0.45 : wh + 0.2, under ? 5 : 3, dt);
      clear();
      if (this.pt > 1.1) { this.phase = 'swim'; this.pt = 0; this.swimT = 0; }
      return out;
    }
    if (this.phase === 'swim') {
      /* round to the tail: past the board's side if starting ahead of the tail, then in behind it */
      this.swimT += dt * k;
      const tail = bp.clone().addScaledVector(bf, -1.4);
      const lz = (root.position.x - bp.x) * bf.x + (root.position.z - bp.z) * bf.z, lx = (root.position.x - bp.x) * br.x + (root.position.z - bp.z) * br.z;
      const tgt = lz > -1.1 ? bp.clone().addScaledVector(br, (Math.sign(lx) || 1) * 1.7).addScaledVector(bf, Math.min(lz, -0.4) - 1.0) : tail;
      const dx = tgt.x - root.position.x, dz = tgt.z - root.position.z, d = Math.hypot(dx, dz);
      const w = sm01(this.pt / 0.55);
      this.yaw += Math.max(-2.2 * dt, Math.min(2.2 * dt, angTo(this.yaw, yawFacing(dx, dz)) * (1 - Math.exp(-dt * 4))));
      this.tilt = 0; this.orient(root);
      const sp = Math.min(1.15 * k, d * 1.6) * w;
      if (d > 0.02) { root.position.x += Math.sin(Math.atan2(dx, dz)) * sp * dt; root.position.z += Math.cos(Math.atan2(dx, dz)) * sp * dt; }
      if (D) { R.applyMove(D, 'tread', this.t); R.applyMove(D, 'swim', this.swimT * 0.95, w); }
      this.holdAt(R.bones.Head, wh + 0.05 + (1 - w) * 0.15, 3, dt);
      clear();
      if ((tgt === tail && d < 0.3) || this.swimT > 12) { this.phase = 'reach'; this.pt = 0; R.capture(this.snapA); this.from = root.position.clone(); }
      return out;
    }
    if (this.phase === 'reach') {
      /* stops at the tail treading water, turns to face the nose */
      const e = sm01(this.pt / 0.55), tail = bp.clone().addScaledVector(bf, -1.4);
      root.position.x = this.from.x + (tail.x - this.from.x) * e; root.position.z = this.from.z + (tail.z - this.from.z) * e;
      this.yaw += angTo(this.yaw, yawFacing(bf.x, bf.z)) * (1 - Math.exp(-dt * 6)); this.orient(root);
      R.blend(this.snapA, this.snapA, 0); if (D) R.applyMove(D, 'tread', this.t, e);
      this.holdAt(R.bones.Head, wh + 0.2, 4, dt);
      if (this.pt > 0.6) {
        /* onto the board's frame without moving: the root keeps its place and eases to the climbing spot */
        this.home.attach(root); this.p0 = root.position.clone(); this.r0 = root.quaternion.clone();
        this.hp = new THREE.Vector3(); this.hq = new THREE.Quaternion(); this.hs = new THREE.Vector3(); this.homeMatrix.decompose(this.hp, this.hq, this.hs);
        this.phase = 'climb'; this.pt = 0; this.lift = 0; R.capture(this.snapA); out.climb = bp.clone().addScaledVector(bf, -1.0);
      }
      return out;
    }
    if (this.phase === 'climb') {
      /* grip the tail, kick, pull the chest up over it and slide forward onto the deck (about 2 s) */
      const c = Math.min(1, this.pt / 2.0), e = sm01(this.pt / 0.5);
      root.position.copy(this.p0).lerp(this.hp, e); root.quaternion.copy(this.r0).slerp(this.hq, e);
      R.poseClimb(c, this.t);
      if (e < 1) { R.capture(this.snapB); R.blend(this.snapA, this.snapB, e); }
      const hipW = R.bones.Hips.getWorldPosition(this._hw);
      const load = Math.sin(Math.min(1, c * 1.4) * Math.PI) * (1 - c * 0.6);   /* the tail dips and rolls under the weight */
      this.tip = { pitch: -0.12 * load, roll: Math.sin(this.t * 2.3) * 0.05 * load, sink: 0.06 * load };
      this.kickT -= dt;
      if (c < 0.6 && this.kickT <= 0) { this.kickT = 0.22; out.kick = hipW.clone().addScaledVector(bf, -0.7); }
      if (!this.poured && c > 0.42) { this.poured = true; out.pour = hipW.clone(); }
      if (c >= 1) {
        this.phase = 'kneel'; this.pt = 0; R.capture(this.snapA);
        if (D) { R.applyMove(D, 'kneelUp', 0); R.capture(this.snapB); R.blend(this.snapA, this.snapA, 0); } else { R.poseKneel(); R.capture(this.snapB); }
      }
      return out;
    }
    const deckUp = this.r.params.deckY || 0.115;
    if (this.phase === 'kneel') {
      /* from lying along the deck up onto one knee, the body turning across the board */
      const e = sm01(this.pt / 0.6);
      R.blend(this.snapA, this.snapB, e); root.position.copy(this.hp).addScaledVector(Y, deckUp * e); this.clearDeck(deckUp);
      this.tip = { pitch: 0.03 * Math.sin(e * Math.PI), roll: Math.sin(this.t * 3) * 0.03 * (1 - e), sink: 0.03 };
      if (e >= 1) { this.phase = D ? 'rise' : 'stand'; this.pt = 0; if (!D) this.toStand(); }
      return out;
    }
    if (this.phase === 'rise') {
      const M = D.moves.kneelUp, c = Math.min(1, this.pt / M.len);
      R.applyMove(D, 'kneelUp', this.pt); root.position.copy(this.hp).addScaledVector(Y, deckUp); this.clearDeck(deckUp);
      this.tip = { pitch: 0, roll: Math.sin(this.t * 3.4) * 0.035 * c, sink: 0.025 };
      if (c >= 1) { this.phase = 'stand'; this.pt = 0; this.toStand(); }
      return out;
    }
    if (this.phase === 'stand') {
      /* feet apart into the riding stance, knees bent */
      const e = sm01(this.pt / 0.7);
      root.position.copy(this.hp).addScaledVector(Y, deckUp * (1 - e));
      R.blend(this.snapA, this.snapB, e); this.clearDeck(deckUp, 1 - e);   /* the clearance hands over to the stance's own feet-on-deck */
      this.tip = { pitch: 0, roll: Math.sin(this.t * 3.4) * 0.04 * e, sink: 0.02 };
      if (e >= 1) { this.phase = 'steady'; this.pt = 0; }
      return out;
    }
    if (this.phase === 'steady') {
      /* finds the balance: a couple of wobbles with the arms out, settling into the stance */
      const c = Math.min(1, this.pt / 1.1), d = 1 - c;
      Object.assign(R.params, { sway: Math.sin(this.pt * 7.5) * 0.55 * d, armOut: 0.4 + 0.45 * d, armUp: 0.1 + 0.1 * d * Math.max(0, Math.sin(this.pt * 7.5)), crouch: 1.05 - 0.1 * c, t: this.t });
      root.position.copy(this.hp); this.lift = 0;   /* feet on the deck: nothing of the climb's lift is left */
      R.pose();
      this.tip = { pitch: 0, roll: -Math.sin(this.pt * 7.5) * 0.045 * d, sink: 0.01 * d };
      if (c >= 1) { this.active = false; this.done = true; this.tip = null; out.stood = true; }
      return out;
    }
    return out;
  }
  /* never through the deck: knees, shins, ankles and toes are kept above the deck by their own thickness (the captured
     kneel rests its knee on the capture floor, which put the knee and shin inside the board); the body lifts at once
     when anything would go under and eases back down, so it never pops */
  clearDeck(deckUp, k = 1) {
    const R = this.r, B = R.bones, root = R.root, home = this.home; if (!home || !B.LeftLeg) return;
    root.updateMatrixWorld(true);
    const v = this._cv || (this._cv = new THREE.Vector3()), w = this._cw || (this._cw = new THREE.Vector3());
    const deck = this.hp.y + deckUp; let need = 0;
    const low = (p, clr) => { home.worldToLocal(p); need = Math.max(need, deck + clr - p.y); };
    for (const [k, a, t] of [[B.LeftLeg, B.LeftFoot, B.LeftToeBase], [B.RightLeg, B.RightFoot, B.RightToeBase]]) {
      k.getWorldPosition(v); a.getWorldPosition(w);
      low(v.clone(), 0.065); low(w.clone(), 0.045); low(v.add(w).multiplyScalar(0.5), 0.06);
      if (t) { t.getWorldPosition(v); low(v, 0.018); }
    }
    this.lift = need > (this.lift || 0) ? need : (this.lift || 0) + (need - (this.lift || 0)) * 0.12;
    if (k < 1) this.lift *= k;
    if (this.lift > 0) root.position.y += this.lift;
  }
  /* the riding stance to blend into, from where the body is now */
  toStand() {
    const R = this.r; R.capture(this.snapA);
    Object.assign(R.params, { crouch: 1.05, lean: 0, carve: 0, pump: 0, sway: 0, absorb: 0, armOut: 0.75, armUp: 0.15, flail: 0, armWave: 0, grab: 0, cheer: 0, twist: 0, lookYaw: 0 });
    const keep = this.r.root.position.clone(); this.r.root.position.copy(this.hp);
    R.pose(); R.capture(this.snapB); R.blend(this.snapA, this.snapA, 0);
    this.r.root.position.copy(keep);
  }

  end() {
    if (!this.active && !this.phase) return;
    const root = this.r.root;
    /* always back to the exact riding place (the climb re-parents the body early, so a parent check alone left the
       climb's lift in and the feet floated above the deck for the rest of the run) */
    if (root.parent !== this.home) this.home.add(root);
    root.matrix.copy(this.homeMatrix); root.matrix.decompose(root.position, root.quaternion, root.scale); this.lift = 0;
    this.active = false; this.phase = null; this.tip = null;
  }
}

/* a small code-built hand remote (pistol-grip trigger with a display), parented to the right hand */
export function createRemote() {
  const g = new THREE.Group(); g.name = 'remote';
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.019, 0.075, 6, 16), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.62 }));
  g.add(body);
  const screen = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.004, 24), new THREE.MeshPhysicalMaterial({ color: 0x0b1a22, roughness: 0.05, clearcoat: 1, emissive: 0x0c3b52, emissiveIntensity: 0.6 }));
  screen.position.y = 0.056; g.add(screen);
  const trig = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.03, 0.012), new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.4 }));
  trig.position.set(0, 0.02, 0.022); trig.rotation.x = 0.35; g.add(trig);
  return g;
}
