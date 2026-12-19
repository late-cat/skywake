// Life on the water: boats running their routes with bow spray and wake foam, moored boats rocking at anchor,
// jet skis carving circles, other eFoil riders cruising, the rival in a race, and the seaplane landing on the lake.
// Boats and jet skis are solid: riding into one is a fall. Other riders and the rival are code-driven
// (a smooth path at a speed, ride height, banking into turns) with their own rigged rider.
import * as THREE from 'three';
import { proto, cloneProto, nameTag, SPEC } from './models.js';
import { createEFoil } from '../board/efoilModel.js';
import { loadRider, cloneRider } from '../rider/rider.js';
import { onWater } from '../water/ocean.js';
import { Escort } from './escort.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
/* a kayak paddle: carbon shaft across the boat (root frame: +Z is the paddler's right), two feathered blades */
function paddleMesh(col) {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 2.15, 8), new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.35, metalness: 0.3 }));
  shaft.rotation.x = Math.PI / 2; g.add(shaft);
  const bs = new THREE.Shape(); bs.moveTo(0, 0); bs.bezierCurveTo(0.1, 0.02, 0.11, 0.3, 0.06, 0.44); bs.bezierCurveTo(0.02, 0.48, -0.02, 0.48, -0.06, 0.44); bs.bezierCurveTo(-0.11, 0.3, -0.1, 0.02, 0, 0);
  const bg = new THREE.ExtrudeGeometry(bs, { depth: 0.008, bevelEnabled: false }); bg.translate(0, 0, -0.004);
  const bm = new THREE.MeshStandardMaterial({ color: col, roughness: 0.45, side: THREE.DoubleSide });
  for (const sd of [1, -1]) { const b = new THREE.Mesh(bg, bm); b.rotation.set(sd * Math.PI / 2, 0, 0); b.position.z = sd * 1.0; b.rotation.y = sd > 0 ? 0 : Math.PI / 2.6; g.add(b); }
  return g;
}
/* a leading-edge inflatable kite: a C-shaped canopy (span across x, the tips curving toward the rider at +z, chord
   along y), panels in two colours, a fat leading-edge tube and struts; plus its flying lines */
function kiteMesh(c1, c2) {
  const R = 4.6, A = 1.08, chord = 2.5, NU = 40, NV = 6, pos = [], uv = [], idx = [];
  const at = (u, v) => { const a = u * A, taper = 1 - 0.45 * Math.abs(u) ** 2; return [R * Math.sin(a), (v - 0.25) * chord * taper + (1 - Math.cos(a)) * 0.3, R * (1 - Math.cos(a)) + Math.sin(v * Math.PI) * 0.35]; };
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const u = i / NU * 2 - 1, v = j / NV; pos.push(...at(u, v)); uv.push(i / NU, v); }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 16; const x = cv.getContext('2d');
  for (let i = 0; i < 8; i++) { x.fillStyle = i % 4 === 1 || i % 4 === 2 ? c2 : c1; x.fillRect(i * 32, 0, 32, 16); }
  x.fillStyle = 'rgba(255,255,255,.85)'; x.fillRect(126, 0, 4, 16);
  const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
  const k = new THREE.Group();
  k.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tx, roughness: 0.55, side: THREE.DoubleSide })));
  const tube = new THREE.CatmullRomCurve3(Array.from({ length: 21 }, (_, i) => new THREE.Vector3(...at(i / 10 - 1, 1))));
  k.add(new THREE.Mesh(new THREE.TubeGeometry(tube, 40, 0.16, 8, false), new THREE.MeshStandardMaterial({ color: c2, roughness: 0.5 })));
  for (const u of [-0.6, -0.2, 0.2, 0.6]) { const st = new THREE.CatmullRomCurve3([0, 0.5, 1].map(v => new THREE.Vector3(...at(u, v)))); k.add(new THREE.Mesh(new THREE.TubeGeometry(st, 8, 0.06, 6, false), new THREE.MeshStandardMaterial({ color: c2, roughness: 0.5 }))); }
  k.traverse(m => { if (m.isMesh) m.castShadow = false; });
  const tipL = new THREE.Vector3(...at(-1, 0.6)), tipR = new THREE.Vector3(...at(1, 0.6));
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3)), new THREE.LineBasicMaterial({ color: 0x2a2f36, transparent: true, opacity: 0.55 }));
  lines.frustumCulled = false;
  return { k, tipL, tipR, lines };
}
const HULL = { runabout: [3.9, 1.1], boat_riva: [3.8, 1.15], boat_fast: [4.2, 1.3], sailboat: [4.8, 1.5], jetski_a: [1.6, 0.6], jetski_b: [1.6, 0.6], fishboat: [5.2, 1.9], wakeboat: [3.5, 1.25], steamer: [31, 5.5], kayak: [1.8, 0.34] };
const DRAFT = { runabout: 0.42, boat_riva: 0.45, boat_fast: 0.55, sailboat: 1.55, jetski_a: 0.35, jetski_b: 0.3, seaplane: 0.25, fishboat: 1.25, wakeboat: 0.45, steamer: 1.6, kayak: 0.1 };

/* sailboats: the model's sails are one plain grey surface with the hull, so they are dressed in the shader:
   each boat gets a regatta design (colour panels, stripes, a class emblem) and a sail number that reads the right
   way round from either side. Sail space: a = metres aft of the mast, y = metres up. */
const SAIL_STYLES = [
  { num: 'SW 27', ink: '#16294f', draw(g, P) {   /* navy and red regatta swoosh */
    g.fillStyle = '#16294f'; poly(g, P, [[0, 4.2], [4.8, 2.6], [4.8, 4.0], [0, 5.9]]); g.fillStyle = '#d8283a'; poly(g, P, [[0, 5.9], [4.8, 4.0], [4.8, 4.4], [0, 6.3]]);
    g.fillStyle = '#16294f'; rect(g, P, -5, 2.5, -0.05, 4.0); g.fillStyle = '#d8283a'; rect(g, P, -5, 4.0, -0.05, 4.25); } },
  { num: 'PB 104', ink: '#2a1a14', draw(g, P) {   /* sunset stripes across both sails */
    for (const [y0, y1, c] of [[4.0, 4.7, '#ff7a2a'], [4.7, 5.15, '#ff4f6a'], [5.15, 5.4, '#ffc23a']]) { g.fillStyle = c; rect(g, P, -5, y0, 5, y1); } } },
  { num: 'GL 8', ink: '#0d4a4f', draw(g, P) {   /* teal jib and head, white chevrons */
    g.fillStyle = grad(g, P, 0, 3, 0, 13, ['#0f8f95', '#57c9c4']); rect(g, P, -5, 2.5, -0.05, 14);
    g.fillStyle = '#0f8f95'; rect(g, P, 0, 10.6, 5, 14);
    g.strokeStyle = '#ffffff'; g.lineWidth = 9; for (const y of [5.2, 6.0, 6.8]) { g.beginPath(); const a = P(-3.2, y), b = P(-1.8, y + 0.7), c = P(-0.4, y); g.moveTo(...a); g.lineTo(...b); g.lineTo(...c); g.stroke(); } } },
  { num: 'SS 61', ink: '#b3202a', draw(g, P) {   /* red jib, red head panel */
    g.fillStyle = '#d6333a'; rect(g, P, -5, 2.5, -0.05, 14); g.fillStyle = '#ffffff'; rect(g, P, -5, 4.6, -0.05, 4.85);
    g.fillStyle = '#d6333a'; rect(g, P, 0, 11.2, 5, 14); g.fillStyle = '#16294f'; rect(g, P, 0, 10.95, 5, 11.2); } },
];
const SAIL_W = 1024, SAIL_H = 1024, SA0 = -5, SA1 = 5, SY0 = 2.5, SY1 = 14;
const SP = (a, y) => [(a - SA0) / (SA1 - SA0) * SAIL_W, (1 - (y - SY0) / (SY1 - SY0)) * SAIL_H];
function poly(g, P, pts) { g.beginPath(); pts.forEach((q, i) => (i ? g.lineTo(...P(...q)) : g.moveTo(...P(...q)))); g.closePath(); g.fill(); }
function rect(g, P, a0, y0, a1, y1) { const [x0, py0] = P(a0, y1), [x1, py1] = P(a1, y0); g.fillRect(x0, py0, x1 - x0, py1 - py0); }
function grad(g, P, a0, y0, a1, y1, cols) { const [x0, q0] = P(a0, y0), [x1, q1] = P(a1, y1); const gr = g.createLinearGradient(x0, q0, x1, q1); cols.forEach((c, i) => gr.addColorStop(i / (cols.length - 1), c)); return gr; }
const SAIL_TEXT_A = 1.0, SAIL_TEXT_Y = 6.95;
const sailCache = [];
function sailTextures(i) {
  if (sailCache[i]) return sailCache[i];
  const S = SAIL_STYLES[i];
  const mk = () => { const c = document.createElement('canvas'); c.width = SAIL_W; c.height = SAIL_H; return c; };
  const cd = mk(), g = cd.getContext('2d'); S.draw(g, SP);
  /* class emblem high on the main: a ring with a wave */
  const [ex, ey] = SP(0.75, 10.1), er = 0.42 / (SA1 - SA0) * SAIL_W;
  g.lineWidth = 8; g.strokeStyle = S.ink; g.beginPath(); g.arc(ex, ey, er, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(ex - er * 0.7, ey + er * 0.15); g.bezierCurveTo(ex - er * 0.3, ey - er * 0.6, ex + er * 0.1, ey + er * 0.6, ex + er * 0.7, ey - er * 0.2); g.stroke();
  const ct = mk(), t = ct.getContext('2d'), [tx, ty] = SP(SAIL_TEXT_A, SAIL_TEXT_Y);
  t.fillStyle = S.ink; t.textAlign = 'center'; t.textBaseline = 'middle';
  t.font = `900 ${Math.round(0.8 / (SY1 - SY0) * SAIL_H)}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
  t.save(); t.translate(tx, ty); t.scale(0.74, 1); t.fillText(S.num, 0, 0); t.restore();
  const tex = c => { const x = new THREE.CanvasTexture(c); x.colorSpace = THREE.SRGBColorSpace; x.anisotropy = 8; x.wrapS = x.wrapT = THREE.ClampToEdgeWrapping; return x; };
  return (sailCache[i] = { d: tex(cd), t: tex(ct) });
}
/* where the mast stands and which end is the bow, read from the hull geometry once */
const rigInfo = new WeakMap();
function rigOf(geo) {
  if (rigInfo.has(geo)) return rigInfo.get(geo);
  const p = geo.attributes.position; let yMax = -1e9;
  for (let i = 0; i < p.count; i++) yMax = Math.max(yMax, p.getY(i));
  let zs = 0, n = 0, wPos = 0, wNeg = 0, zMax = -1e9, zMin = 1e9;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i), z = p.getZ(i); zMax = Math.max(zMax, z); zMin = Math.min(zMin, z); if (y > yMax - 0.6) { zs += z; n++; } }
  for (let i = 0; i < p.count; i++) { const y = p.getY(i), z = p.getZ(i), x = Math.abs(p.getX(i)); if (y > 1.2 && y < 2.8) { if (z > zMax - 0.5) wPos = Math.max(wPos, x); if (z < zMin + 0.5) wNeg = Math.max(wNeg, x); } }
  const r = { mastZ: n ? zs / n : 0, bow: wPos < wNeg ? 1 : -1 };   /* the bow is the narrow end */
  rigInfo.set(geo, r); return r;
}
let sailN = 0;
function dressSails(o) {
  const st = sailN++ % SAIL_STYLES.length, T = sailTextures(st);
  o.traverse(m => {
    if (!m.isMesh || !m.material?.map) return;
    const rig = rigOf(m.geometry), mat = m.material.clone();
    const U = { uSailD: { value: T.d }, uSailT: { value: T.t }, uMastZ: { value: rig.mastZ }, uBow: { value: rig.bow }, uTextA: { value: SAIL_TEXT_A } };
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSO; varying float vSide;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vSO = position; vSide = sign((inverse(modelMatrix) * vec4(cameraPosition, 1.0)).x - position.x);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        uniform sampler2D uSailD, uSailT; uniform float uMastZ, uBow, uTextA; varying vec3 vSO; varying float vSide;`)
        .replace('#include <map_fragment>', `#include <map_fragment>
        { float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          float a = (uMastZ - vSO.z) * uBow;
          float sail = smoothstep(3.1, 3.4, vSO.y) * smoothstep(0.08, 0.16, lum) * smoothstep(0.07, 0.14, abs(a));
          vec2 uv = vec2((a - (${SA0.toFixed(1)})) / ${(SA1 - SA0).toFixed(1)}, (vSO.y - ${SY0.toFixed(1)}) / ${(SY1 - SY0).toFixed(1)});
          vec4 d = texture2D(uSailD, uv);
          float at = vSide * uBow > 0.0 ? a : 2.0 * uTextA - a;
          vec4 t = texture2D(uSailT, vec2((at - (${SA0.toFixed(1)})) / ${(SA1 - SA0).toFixed(1)}, uv.y));
          vec3 col = mix(vec3(0.92, 0.92, 0.9), d.rgb, d.a); col = mix(col, t.rgb, t.a);
          float shade = clamp(lum / 0.36, 0.6, 1.12);
          diffuseColor.rgb = mix(diffuseColor.rgb, col * shade, sail); }`);
    };
    mat.customProgramCacheKey = () => 'sail';
    m.material = mat;
  });
}

/* a moving hull's wake, drawn over the water: two foam arms spreading behind it at the Kelvin angle (~19.5°),
   and a band of churned prop wash down the middle; the trail follows the waves and fades with age */
let foamTexC = null;
function wakeTex() {
  if (foamTexC) return foamTexC;
  const S = 128, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 520; i++) { const x = Math.random() * S, y = Math.random() * S, r = 1 + Math.random() * 5, a = 0.15 + Math.random() * 0.5;
    for (const [ox, oy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) { const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r); gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2); } }
  /* soft edges across the strip (u 0..1), so the foam bands feather out instead of ending in a hard line */
  const im = g.getImageData(0, 0, S, S), d = im.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = Math.pow(Math.sin(Math.PI * (x + 0.5) / S), 0.8), i = (y * S + x) * 4; for (let j = 0; j < 3; j++) d[i + j] = Math.min(255, d[i + j] * 1.5 * k + 40 * k * k); }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapT = THREE.RepeatWrapping; t.wrapS = THREE.ClampToEdgeWrapping; t.anisotropy = 8; return (foamTexC = t);
}
const WAKE_N = 48;
class Wake {
  constructor(parent, beam, ocean) {
    this.beam = beam; this.pts = []; this.acc = 0;
    const nv = WAKE_N * 2 * 3, g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nv * 4), 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nv * 2), 2).setUsage(THREE.DynamicDrawUsage));
    const idx = []; for (let s = 0; s < 3; s++) for (let i = 0; i < WAKE_N - 1; i++) { const a = (s * WAKE_N + i) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx); g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, onWater(new THREE.MeshBasicMaterial({ color: 0xffffff, alphaMap: wakeTex(), vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending }), ocean));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; parent.add(this.mesh);
  }
  /* b: the boat (x, z, yaw, v); stern = how far back the transom is */
  update(dt, field, b, stern, light, bow = stern) {
    this.acc += dt;
    if (b.v > 0.8 && this.acc > 0.12) { this.acc = 0; this.pts.unshift({ x: b.x - Math.sin(b.yaw) * stern, z: b.z - Math.cos(b.yaw) * stern, yaw: b.yaw, v: b.v, age: 0 }); if (this.pts.length > WAKE_N) this.pts.pop(); }
    for (const p of this.pts) p.age += dt;
    while (this.pts.length && this.pts[this.pts.length - 1].age > 9) this.pts.pop();
    const n = this.pts.length, G = this.mesh.geometry, P = G.attributes.position.array, C = G.attributes.color.array, U = G.attributes.uv.array;
    if (n < 2) { G.setDrawRange(0, 0); return; }
    const head = { x: b.x - Math.sin(b.yaw) * stern, z: b.z - Math.cos(b.yaw) * stern };
    let vi = 0;
    for (let s = 0; s < 3; s++) {
      let along = 0;
      for (let i = 0; i < WAKE_N; i++) {
        const p = this.pts[Math.min(i, n - 1)], a = p.age, fade = Math.max(0, 1 - a / 9) * Math.min(1, p.v / 4);
        /* the bow arms start at the stem, so the water visibly parts at the bow and runs back along the hull */
        const atBow = i === 0 && s < 2, q = atBow ? { x: b.x + Math.sin(b.yaw) * bow, z: b.z + Math.cos(b.yaw) * bow } : i === 0 ? head : p;
        const sx = Math.cos(p.yaw), sz = -Math.sin(p.yaw);                     /* to the boat's right */
        let off, wd, al;
        if (s === 2) { off = 0; wd = this.beam * (0.7 + a * 0.35); al = 0.85 * Math.pow(fade, 1.6); }   /* prop wash */
        else { const sd = s ? -1 : 1; off = atBow ? sd * 0.15 : sd * (this.beam * 0.95 + a * p.v * 0.36); wd = atBow ? 0.3 : 0.6 + a * 0.24; al = 0.92 * Math.pow(fade, 1.15); }
        const cx = q.x + sx * off, cz = q.z + sz * off;
        if (i) along += Math.hypot(cx - P[(vi - 2) * 3], cz - P[(vi - 2) * 3 + 2]) || 0;
        for (const e of [-1, 1]) {
          const x = cx + sx * e * wd, z = cz + sz * e * wd, y = 0.04;   /* lift only: the shader puts it on the waves */
          P[vi * 3] = x; P[vi * 3 + 1] = y; P[vi * 3 + 2] = z;
          const edge = i >= n ? 0 : al;
          C[vi * 4] = light; C[vi * 4 + 1] = light; C[vi * 4 + 2] = light; C[vi * 4 + 3] = edge;
          U[vi * 2] = (e + 1) * 0.5; U[vi * 2 + 1] = along / 6 + s * 0.37;
          vi++;
        }
      }
    }
    G.attributes.position.needsUpdate = G.attributes.color.needsUpdate = G.attributes.uv.needsUpdate = true;
    G.setDrawRange(0, 3 * (WAKE_N - 1) * 6);
  }
}

/* the water parting at the bow: a white sheet curling off each side of the stem, standing up at the bow and
   flaring out and down along the hull, its foam streaming aft with speed (world-space, rebuilt each frame) */
const BW_N = 22, BW_M = 7;
let bowTexC = null;
function bowTex() {   /* dense white water torn into streaks along the hull (T runs aft), with a few dark gaps */
  if (bowTexC) return bowTexC;
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.fillStyle = 'rgb(70,70,70)'; g.fillRect(0, 0, S, S);
  const blob = (x, y, rx, ry, col) => { for (const [ox, oy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) { g.save(); g.translate(x + ox, y + oy); g.scale(rx, ry); const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1); gr.addColorStop(0, col); gr.addColorStop(1, col.replace(/[\d.]+\)$/, '0)')); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill(); g.restore(); } };
  for (let i = 0; i < 260; i++) blob(Math.random() * S, Math.random() * S, 3 + Math.random() * 8, 2 + Math.random() * 5, `rgba(0,0,0,${0.35 + Math.random() * 0.4})`);
  for (let i = 0; i < 1700; i++) blob(Math.random() * S, Math.random() * S, 1.2 + Math.random() * 3.5, 6 + Math.random() * 30, `rgba(255,255,255,${0.3 + Math.random() * 0.6})`);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return (bowTexC = t);
}
class BowWave {
  constructor(parent, ocean) {
    const nv = 2 * BW_N * BW_M, g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nv * 4), 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nv * 2), 2).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let sd = 0; sd < 2; sd++) for (let i = 0; i < BW_N - 1; i++) for (let j = 0; j < BW_M - 1; j++) {
      const a = sd * BW_N * BW_M + i * BW_M + j; idx.push(a, a + 1, a + BW_M, a + 1, a + BW_M + 1, a + BW_M);
    }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, onWater(new THREE.MeshBasicMaterial({ color: 0xffffff, alphaMap: bowTex(), vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }), ocean));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 3; parent.add(this.mesh);
  }
  hide() { this.mesh.visible = false; }
  update(t, field, b, light) {
    const k = clamp((b.v - 1.5) / 8, 0, 1.3);
    if (k <= 0) { this.mesh.visible = false; return; }
    this.mesh.visible = true;
    const jet = b.kind === 'jetski', L = b.hull[0], W = b.hull[1], sy = Math.sin(b.yaw), cy = Math.cos(b.yaw);
    const G = this.mesh.geometry, P = G.attributes.position.array, C = G.attributes.color.array, U = G.attributes.uv.array;
    let vi = 0;
    for (const sd of [-1, 1]) for (let i = 0; i < BW_N; i++) {
      const u = i / (BW_N - 1);
      const zl = L * 0.96 - u * L * (jet ? 1.4 : 1.15);                               /* from the stem aft past midships */
      const hw = W * (0.1 + 0.85 * THREE.MathUtils.smoothstep(u, 0, 0.45));         /* the hull's half-width there */
      const spread = (0.2 + u * 1.7) * (0.55 + k * 0.6) * (jet ? 0.6 : 1);           /* how far the sheet has peeled out */
      const lift = (jet ? 0.2 : 0.32) * k * (u < 0.12 ? 0.35 + 0.65 * u / 0.12 : Math.pow((1 - u) / 0.88, 1.2)) + 0.03;   /* climbs the stem, crests just aft of it, falls away */
      for (let j = 0; j < BW_M; j++) {
        const v = j / (BW_M - 1), lx = sd * (hw * 0.94 + v * spread);
        const x = b.x + sy * zl + cy * lx, z = b.z + cy * zl - sy * lx;
        const wob = 1 + 0.35 * Math.sin(u * 17 + t * 7 + sd * 2 + v * 3) * Math.sin(u * 7.3 - t * 3.1);   /* a broken, tumbling crest */
        P[vi * 3] = x; P[vi * 3 + 1] = 0.03 + lift * wob * Math.pow(1 - v, 1.6); P[vi * 3 + 2] = z;
        const al = Math.min(1, k * 1.3) * (0.45 + 0.55 * THREE.MathUtils.smoothstep(v, 0, 0.25)) * Math.pow(1 - v, 1.2) * Math.pow(1 - u, 0.45) * THREE.MathUtils.smoothstep(u, 0, 0.1) * 1.5;
        C[vi * 4] = C[vi * 4 + 1] = C[vi * 4 + 2] = light; C[vi * 4 + 3] = al;
        U[vi * 2] = v * 0.9 + (sd > 0 ? 0.5 : 0); U[vi * 2 + 1] = u * 1.6 * L / 4 - t * (0.3 + b.v * 0.08);
        vi++;
      }
    }
    G.attributes.position.needsUpdate = G.attributes.color.needsUpdate = G.attributes.uv.needsUpdate = true;
  }
}

/* a path follower: waypoints, cycle or ping-pong */
class PathRun {
  constructor(path, loop = 'cycle') { this.p = path; this.loop = loop; this.i = 1; this.dir = 1; }
  target() { return this.p[this.i]; }
  advance() {
    if (this.loop === 'pingpong') { if (this.i + this.dir >= this.p.length || this.i + this.dir < 0) this.dir = -this.dir; this.i += this.dir; }
    else this.i = (this.i + 1) % this.p.length;
  }
}

/* people aboard (boat-local metres, +z the bow, x across): the helm sits or stands at the wheel, the rest sit.
   Seat and floor heights are found by casting down onto the hull. */
/* crew seats, measured on the models (boat-local metres, +z the bow): x/z where the hips sit,
   grip = [z, y, half-width] of the hands on the wheel rim (the wheel centred on the seat's x) */
const CREW = {
  runabout: [{ x: 0.52, z: 0.62, grip: [1.12, 1.12, 0.15], lean: 0.3 }, { x: -0.46, z: 0.6 }],
  boat_fast: [{ x: 0, z: -0.1, grip: [0.64, 1.09, 0.15], lean: 0.5 }, { x: 0.42, z: -3.0, look: 0.2 }, { x: -0.42, z: -3.0, look: -0.15 }],
  /* yacht crew on the cockpit benches, facing inboard (face = root yaw; π/2 faces the bow), feet on the cockpit floor */
  sailboat: [{ x: 0.66, z: -2.9, face: 0, look: 0.45 }, { x: -0.66, z: -2.35, face: Math.PI, look: -0.35 }],
};
const CLOTHES = ['#e8e2d4', '#2f6fb3', '#d4513b', '#f2c14e', '#3a9a7a', '#1d2a44', '#c97fa6', '#ffffff'];
const RIDER_URL = '/assets/models/rider_a_lo.glb';   /* people on other craft: the 7.7k-triangle copy of the rider (same skeleton) */
const LO = { boat_fast: 'boat_fast_lo' };   /* far copies, swapped in past 120 m */
const ray = new THREE.Raycaster(), vA = new THREE.Vector3(), down = new THREE.Vector3(0, -1, 0);
function surfaceY(o, x, z, below = 6, under = Infinity) {
  ray.set(vA.set(x, below, z), down); ray.far = below + 2;
  const hit = ray.intersectObject(o, true).find(h => h.object.isMesh && !h.object.userData.crew && h.point.y < under);
  return hit ? hit.point.y : null;
}
/* sit-down jet skis: where the rider sits and where the bars are (boat-local z, +z the bow) */
/* measured from the models (boat-local, +z the bow): seat top, footwell floor, bar grips */
const JETSKI = { jetski_a: { seat: -0.3, seatY: 0.86, foot: 0.05, footY: 0.46, bar: 0.3, barY: 0.99, barW: 0.4 },
                 jetski_b: { seat: -0.32, seatY: 0.86, foot: 0.0, footY: 0.42, bar: 0.22, barY: 1.16, barW: 0.44 } };

export class Traffic {
  constructor(scene) { this.scene = scene; this.group = new THREE.Group(); this.group.name = 'traffic'; scene.add(this.group); this.wakes = new THREE.Group(); this.wakes.name = 'wakes'; this.list = []; this.riders = []; this.rival = null; this.seaplane = null; this.t = 0; this.riderPool = []; this.escort = new Escort(this); }
  clear() { this.group.clear(); this.wakes.clear(); this.list = []; for (const r of this.riderPool) r.inUse = false; this.riders = []; this.rival = null; this.seaplane = null; this.escort.slots = []; }
  async getRider() {
    let r = this.riderPool.find(x => !x.inUse);
    if (!r) { r = await loadRider(RIDER_URL).catch(() => null); if (!r) return null; this.riderPool.push(r); }
    r.inUse = true; return r;
  }
  /* move point p ({x, z}) out of boat b's hull footprint plus margin m, along the shallower side */
  pushOut(b, p, m) {
    const cy = Math.cos(b.yaw), sy = Math.sin(b.yaw), dx = p.x - b.x, dz = p.z - b.z;
    let lx = dx * cy - dz * sy, lz = dx * sy + dz * cy;
    const ex = b.hull[1] + m - Math.abs(lx), ez = b.hull[0] + m - Math.abs(lz);
    if (ex <= 0 || ez <= 0) return false;
    if (ex < ez) lx = Math.sign(lx || 1) * (b.hull[1] + m); else lz = Math.sign(lz || 1) * (b.hull[0] + m);
    p.x = b.x + lx * cy + lz * sy; p.z = b.z - lx * sy + lz * cy; return true;
  }
  /* keep a point (the swimmer) clear of every hull */
  keepOut(p, m = 0.8) { let moved = false; for (const b of this.list) if ((b.x - p.x) ** 2 + (b.z - p.z) ** 2 < 150) moved = this.pushOut(b, p, m) || moved; return moved; }
  /* a skipper stops for someone in the water ahead */
  swimmerAhead(b, s) {
    if (!s || s.mode === 'ride') return false;
    const cy = Math.cos(b.yaw), sy = Math.sin(b.yaw), dx = s.x - b.x, dz = s.z - b.z;
    const f = dx * sy + dz * cy, side = dx * cy - dz * sy;
    return f > -2 && f < 40 && Math.abs(side) < b.hull[1] + 6;
  }
  /* the people aboard: moored boats get one or two lounging, boats under way a helm and passengers */
  async crew(o, model, kind) {
    o.updateMatrixWorld(true);
    const seats = CREW[model].filter((c, i) => kind === 'moored' ? i > 0 || model === 'sailboat' : true).slice(0, kind === 'moored' ? 1 + (Math.random() < 0.5 ? 1 : 0) : 3);
    for (const c of seats) {
      const r = await cloneRider(RIDER_URL).catch(() => null); if (!r) return;
      const face = c.face ?? Math.PI / 2, fx = -Math.cos(face), fz = Math.sin(face);   /* the way the rider faces, boat-local */
      const seatY = surfaceY(o, c.x, c.z) ?? 0.8, floorY = surfaceY(o, c.x + fx * 0.45, c.z + fz * 0.45, 6, seatY - 0.2) ?? seatY - 0.45;   /* the floor: the first surface below the seat, where the feet go */
      r.root.position.set(c.x, 0, c.z); r.root.rotation.set(0, face, 0);
      r.root.traverse(m => { m.userData.crew = true; }); r.root.userData.seat = [+seatY.toFixed(2), +floorY.toFixed(2)];
      r.setSuit(CLOTHES[Math.floor(Math.random() * CLOTHES.length)]);
      o.add(r.root); r.root.updateMatrixWorld(true);
      /* wheel point in the rider's own frame: root -X is the bow, root +Z is boat +X */
      const drive = kind !== 'moored';
      const grip = c.grip && drive ? [-(c.grip[0] - c.z), c.grip[1], c.grip[2]] : null;
      const wh = c.wheel && drive ? [-(c.wheel[1] - c.z), seatY + 0.42, 0.17] : null;
      r.poseSit({ seatY, floorY, grip: grip || wh, hipX: 0, lean: grip ? c.lean ?? 0.3 : 0.05, lookYaw: c.look || 0 });
      o.userData.crew = (o.userData.crew || []).concat(r.root);
    }
  }
  async boat(model, x, z, yaw, kind = 'boat') {
    const p = await proto(model); if (!p) return null;
    const o = cloneProto(p); this.group.add(o);
    if (LO[model]) { const q = await proto(LO[model], SPEC[model]); if (q) { const lo = cloneProto(q); lo.visible = false; o.userData.near = [...o.children]; o.userData.lo = lo; o.add(lo); } }
    if (model === 'sailboat') dressSails(o);
    if (CREW[model]) await this.crew(o, model, kind);
    return { model, o, x, z, yaw, v: 0, hull: HULL[model] || [3, 1], draft: DRAFT[model] ?? 0.4, ph: Math.random() * 9, sprayAcc: 0, foamT: 0 };
  }
  /* a moving hull's wake and bow sheet, made once when it joins (never mid-run: a new material is a shader build) */
  dress(b) { if (!b.wake) b.wake = new Wake(this.wakes, b.hull[1], this.ocean); if (!b.bowWave) b.bowWave = new BowWave(this.wakes, this.ocean); }
  /* cfg: level traffic; returns when the models are in */
  async setup(cfg = {}, { title = false } = {}) {
    this.clear(); this.cfg = cfg;
    const jobs = [];
    for (const [m, x, z, yaw] of cfg.moored || []) jobs.push(this.boat(m, x, z, yaw, 'moored').then(b => b && this.list.push({ ...b, kind: 'moored' })));
    for (const b of cfg.boats || []) jobs.push(this.boat(b.model, b.path[0][0], b.path[0][1], 0).then(o => { if (!o) return; const run = new PathRun(b.path, b.loop); const t = run.target(); o.yaw = Math.atan2(t[0] - o.x, t[1] - o.z); this.list.push({ ...o, kind: 'boat', run, speed: b.speed }); }));
    for (const [i, j] of (cfg.jetskis || []).entries()) jobs.push(this.jetski(i % 2 ? 'jetski_b' : 'jetski_a', i, j.cx + j.r, j.cz).then(e => {
      if (!e) return; Object.assign(e, { cx: j.cx, cz: j.cz, r: j.r, speed: j.speed }); this.list.push(e);
    }));
    for (const r of cfg.riders || []) jobs.push(this.foiler(r).then(f => f && this.riders.push(f)));
    for (const k of cfg.kayaks || []) for (let i = 0; i < (k.n || 1); i++) jobs.push(this.kayak(k, i).then(b => b && this.list.push(b)));
    /* a crossing lane: jet skis shuttle across the course, back and forth, so you time your way through */
    for (const [i, c] of (cfg.crossers || []).entries()) jobs.push(this.jetski(i % 2 ? 'jetski_b' : 'jetski_a', i + 2, c.path[0][0], c.path[0][1]).then(e => {
      if (!e) return; const run = new PathRun(c.path, 'pingpong'); if (c.flip) run.advance(); const t = run.target(); e.yaw = Math.atan2(t[0] - e.x, t[1] - e.z);
      Object.assign(e, { kind: 'boat', run, speed: c.speed ?? 11, crosser: true }); this.list.push(e); }));
    await Promise.all(jobs);
    for (const b of this.list) if (b.kind !== 'moored') this.dress(b);
    await this.escort.setup(cfg.escort);
  }
  /* a jet ski with its rider seated astride: feet in the footwells, back bent forward like a motorbike, hands on the grips */
  async jetski(model, i, x = 0, z = 0) {
    const o = await this.boat(model, x, z, 0); if (!o) return null;
    const e = { ...o, kind: 'jetski', ang: Math.random() * 6.28, wob: Math.random() * 9, cx: x, cz: z, r: 30, speed: 0 };
    const rd = await this.getRider(); if (rd) { e.rider = rd; const J = JETSKI[o.model] || JETSKI.jetski_a; o.o.updateMatrixWorld(true);
      rd.root.position.set(0, 0, J.seat); rd.root.rotation.set(0, Math.PI / 2, 0); rd.setSuit(['#ff6a2a', '#1fb5b0', '#f2c14e', '#e8e2d4', '#c0392b'][i % 5]);
      rd.seat = { seatY: J.seatY - 0.02, floorY: J.footY, grip: [-(J.bar - J.seat), J.barY, J.barW - 0.05], footX: -(J.foot - J.seat), footW: 0.42, hipX: 0, lean: 0.85 };
      o.o.add(rd.root); }
    return e;
  }
  /* a sea kayak with its paddler, gliding along a shore path in a small group; the paddle sweeps and dips side to side */
  async kayak(k, i) {
    const [x0, z0] = k.path[0];
    const o = await this.boat('kayak', x0 + i * 5, z0 - i * 7, 0); if (!o) return null;
    const run = new PathRun(k.path, k.loop || 'pingpong'), t = run.target(); o.yaw = Math.atan2(t[0] - o.x, t[1] - o.z);
    const b = { ...o, kind: 'boat', run, speed: (k.speed ?? 1.3) * (0.92 + i * 0.07), kayak: true };
    const rd = await this.getRider();
    if (rd) {
      rd.root.position.set(0, 0, -0.1); rd.root.rotation.set(0, Math.PI / 2, 0); rd.setSuit(['#e8542c', '#f2c14e', '#2f7fd1', '#1fb5b0'][i % 4]);
      rd.seat = { seatY: 0.17, floorY: 0.06, footY: 0.16, grip: [-0.4, 0.66, 0.36], footX: -0.9, footW: 0.13, hipX: 0, lean: 0.1, handW: 0.36 };   /* legs out under the deck */
      o.o.add(rd.root);
      const pd = paddleMesh(['#f2c14e', '#e8542c', '#ffffff'][i % 3]); pd.position.set(-0.4, 0.66, 0); rd.root.add(pd);
      b.rider = rd; b.paddle = pd;
    }
    return b;
  }
  async foiler({ path, speed, suit, livery, hull = 'sport', loop = 'cycle', name = null, kite = null }) {
    const rd = await this.getRider(); if (!rd) return null;
    const ef = createEFoil({ wing: 'medium', mast: 'short', look: { livery, hull, stripe: 'none' } });
    const g = new THREE.Group(); g.rotation.order = 'YXZ'; g.add(ef.group); this.group.add(g);
    Object.assign(rd.params, { deckY: ef.dims.deckY, stance: 0.58, ankleH: 0.008, toeDip: 0.0, crouch: 0.5, armOut: 0.35 });
    rd.root.position.set(0, 0, 0); rd.root.rotation.set(0, 0, 0); ef.group.add(rd.root); rd.setSuit(suit);
    const f = { g, ef, rider: rd, run: new PathRun(path, loop), x: path[0][0], z: path[0][1], yaw: 0, speed, u: speed, roll: 0, yawRate: 0, t: Math.random() * 9, name };
    const t = f.run.target(); f.yaw = Math.atan2(t[0] - f.x, t[1] - f.z);
    if (name) { f.tag = nameTag(name.toUpperCase(), '#ffb27a'); f.tag.position.set(0, 2.6, 0); g.add(f.tag); }
    /* a kite-foiler: no motor, pulled by a kite flying downwind of the path, about 22 m out on its lines */
    if (kite) { const K = kiteMesh(kite.c1 || '#ff4d2e', kite.c2 || '#ffd23f'); this.group.add(K.k, K.lines); f.kite = { ...K, side: kite.side ?? 1 }; ef.propeller.visible = false; Object.assign(rd.params, { stance: 0.62 }); }
    return f;
  }
  /* the race: the rival lines up beside the start and runs its path, faster when behind, easing when far ahead */
  async startRace(cfg, race) {
    if (this.rival) { this.group.remove(this.rival.g); this.rival.rider.inUse = false; }
    const f = await this.foiler({ path: race.path, speed: race.speed, suit: cfg.suit, livery: cfg.livery, hull: 'pro', loop: 'once', name: cfg.name });
    if (!f) return; f.base = race.speed; f.racing = false; f.done = false; f.u = 0; f.name = cfg.name; this.rival = f;
  }
  go() { if (this.rival) this.rival.racing = true; }
  /* the seaplane: comes in low over the lake, touches down and taxis */
  async startSeaplane(path) {
    const p = await proto('seaplane'); if (!p) return;
    const o = cloneProto(p); this.group.add(o);
    this.seaplane = { o, path, t: 0 };
  }
  /* each frame; s = the player's flight state. Returns events: { type: 'hit', what } and { type: 'rival-won' } */
  update(dt, field, s, spray, addFoam, objs, player = null) {
    this.t += dt; const ev = [];
    if (this.cam && this.course) this.escort.update(dt, s, this.cam, this.course, !!this.escortOn);
    for (const b of this.list) {
      if (b.esc && !b.esc.on) continue;
      if (b.esc) { /* steered by the escort: yaw, speed and turn are set */ }
      else if (b.kind === 'boat') {
        const t = b.run.target(), dx = t[0] - b.x, dz = t[1] - b.z, d = Math.hypot(dx, dz);
        if (d < 12) b.run.advance();
        const tr = b.crosser ? 1.2 : 0.35; b.turn = clamp(wrap(Math.atan2(dx, dz) - b.yaw) * (1 - Math.exp(-dt * 2.5)), -tr * dt, tr * dt); b.yaw += b.turn;
        const stop = this.swimmerAhead(b, s);
        b.v += ((stop ? 0 : b.speed) - b.v) * (1 - Math.exp(-dt * (stop ? 1.4 : 0.5)));
      } else if (b.kind === 'jetski') {
        b.wob += dt; const r = b.r * (1 + 0.25 * Math.sin(b.wob * 0.3));
        b.ang += b.speed / r * dt;
        const tx = b.cx + Math.cos(b.ang) * r, tz = b.cz + Math.sin(b.ang) * r;
        const want = Math.atan2(tx - b.x, tz - b.z); b.turn = clamp(wrap(want - b.yaw) * (1 - Math.exp(-dt * 2.5)), -1.6 * dt, 1.6 * dt); b.yaw += b.turn;   /* proportional: no zig-zag on the line */
        b.v += ((this.swimmerAhead(b, s) ? 0 : b.speed) - b.v) * (1 - Math.exp(-dt));
      } else {
        /* moored: swing slowly round the anchor on the breeze, the bow to the wind */
        b.v = 0; if (b.ax === undefined) { b.ax = b.x; b.az = b.z; b.y0 = b.yaw; }
        b.yaw = b.y0 + Math.sin(this.t * 0.11 + b.ph) * 0.35 + Math.sin(this.t * 0.043 + b.ph * 2) * 0.2;
        b.x = b.ax - Math.sin(b.yaw) * 2.5; b.z = b.az - Math.cos(b.yaw) * 2.5;
      }
      if (b.kind !== 'moored') { b.x += Math.sin(b.yaw) * b.v * dt; b.z += Math.cos(b.yaw) * b.v * dt; }
      /* the hull lies on the water it spans: heights under the bow, stern and both sides give its heave, pitch and roll
         (round 8: the old single-point normal had pitch and roll the wrong way round, so on a big swell a hull dipped
         its nose into a rising face and rocked against the waves) */
      const cy0 = Math.cos(b.yaw), sy0 = Math.sin(b.yaw), hl = b.hull[0] * 0.45, hw = b.hull[1] * 0.5;
      const h = field.height(b.x, b.z);
      const hB = field.height(b.x + sy0 * hl, b.z + cy0 * hl), hS = field.height(b.x - sy0 * hl, b.z - cy0 * hl);
      const hR = field.height(b.x + cy0 * hw, b.z - sy0 * hw), hL = field.height(b.x - cy0 * hw, b.z + sy0 * hw);
      const hHull = (h * 2 + hB + hS + hR + hL) / 6, wPitch = Math.atan2(hB - hS, hl * 2), wRoll = Math.atan2(hR - hL, hw * 2);
      const plane = b.kind === 'moored' ? 0 : clamp(b.v / 10, 0, 1);
      /* a hull never sits still, even on glass: slow heave, roll and pitch of its own on top of the waves;
         a sailboat under way heels to the wind */
      const T = this.t, ph = b.ph, calm = b.kind === 'jetski' ? 0.4 : 1;
      const heave = (Math.sin(T * 1.1 + ph) * 0.07 + Math.sin(T * 2.3 + ph * 1.7) * 0.025) * calm;
      const roll = (Math.sin(T * 0.83 + ph) * 0.045 + Math.sin(T * 1.9 + ph * 2.1) * 0.018) * calm + (b.model === 'sailboat' && b.kind === 'boat' ? 0.13 + Math.sin(T * 0.37 + ph) * 0.04 : 0);
      const pitch = (Math.sin(T * 0.67 + ph * 1.3) * 0.022 + Math.sin(T * 1.6 + ph * 0.7) * 0.01) * calm;
      /* smooth riding (round 7c, owner: jet skis jittered on the go): a hull has mass, so height, pitch, roll and the
         bank into a turn follow the water through a short lag instead of snapping to each frame's sample; the turn
         rate is smoothed too (a per-frame turn / dt flickers with uneven frames and when the steering flips) */
      const cy = Math.cos(b.yaw), sy = Math.sin(b.yaw), small = b.hull[0] < 2.5;
      const kY = 1 - Math.exp(-dt * (small ? 11 : 7)), kR = 1 - Math.exp(-dt * (small ? 9 : 5)), kT = 1 - Math.exp(-dt * 3);
      b.rate = (b.rate ?? 0) + ((dt > 0 ? (b.turn || 0) / dt : 0) - (b.rate ?? 0)) * kT;
      /* rotation.x > 0 dips the bow (+Z), rotation.z > 0 lifts the right side (+X); a jet ski noses up a little off a hop */
      const ty = hHull - b.draft + plane * 0.25 + heave, tpx = -wPitch * 0.9 - plane * 0.07 + pitch - (b.hop || 0) * 0.45;
      const trz = wRoll * 0.85 + roll + (b.kind === 'jetski' || b.crosser ? -b.rate * 0.25 : 0);
      if (b.sy === undefined) { b.sy = ty; b.spx = tpx; b.srz = trz; }
      b.sy += (ty - b.sy) * kY; b.spx += (tpx - b.spx) * kR; b.srz += (trz - b.srz) * kR;
      b.o.position.set(b.x, b.sy + (b.hop || 0), b.z);
      b.o.rotation.order = 'YXZ';
      b.o.rotation.set(b.spx, b.yaw, b.srz);
      /* spray: sheets peeling off both bow shoulders, prop wash and a rooster tail at the stern (a jet ski
         throws a tall plume), mist hanging behind, and the bow slapping through the chop every so often */
      const V = this.view || s, dP = (b.x - V.x) ** 2 + (b.z - V.z) ** 2;   /* distance from the camera */
      if (b.v > 2 && spray && dP < 220 * 220) {
        const k = clamp(b.v / 10, 0.3, 1.6), jet = b.kind === 'jetski', L = b.hull[0], W = b.hull[1];
        b.sprayAcc += dt * b.v * (jet ? 120 : 110);
        while (b.sprayAcc >= 1) {
          b.sprayAcc--; const sd = Math.random() < 0.5 ? -1 : 1, al = 0.25 + Math.random() * 0.35, bx = b.x + sy * L * al, bz = b.z + cy * L * al;
          const out = (1.2 + b.v * 0.18) * (0.6 + Math.random() * 0.6), up = (0.9 + b.v * 0.12) * (0.5 + Math.random() * 0.8), back = b.v * (0.25 + Math.random() * 0.15);
          spray.add(bx + cy * sd * W * 0.95, h + 0.05, bz - sy * sd * W * 0.95, cy * sd * out - sy * back, up, -sy * sd * out - cy * back, { size: 0.04 + Math.random() * 0.08, life: 0.7 + Math.random() * 0.5, alpha: 0.9 });
          /* a white sheet of mist peeling off each bow shoulder */
          if (Math.random() < 0.2) spray.add(bx + cy * sd * W * 1.05, h + 0.25, bz - sy * sd * W * 1.05, cy * sd * out * 0.5 - sy * back * 0.6, up * 0.35, -sy * sd * out * 0.5 - cy * back * 0.6, { size: 0.6 + Math.random() * 0.7 * k, life: 0.9 + Math.random() * 0.6, kind: 1, alpha: 0.34, grow: 0.8 });
        }
        b.washAcc = (b.washAcc || 0) + dt * b.v * (jet ? 70 : 40);
        while (b.washAcc >= 1) {
          b.washAcc--; const j = Math.random() - 0.5, sx = b.x - sy * L * 0.95, sz = b.z - cy * L * 0.95, bk = b.v * (0.35 + Math.random() * 0.2);
          spray.add(sx + cy * j * W, h + 0.05, sz - sy * j * W, -sy * bk + cy * j * 1.2, (jet ? 1.8 : 0.9) + Math.random() * (jet ? 2.6 : 1.3), -cy * bk - sy * j * 1.2, { size: 0.035 + Math.random() * 0.06, life: 0.9 + Math.random() * 0.5, alpha: 0.85 });
        }
        b.mistAcc = (b.mistAcc || 0) + dt * (jet ? 6 : 4) * k;
        while (b.mistAcc >= 1) {
          b.mistAcc--; const f = 0.9 + Math.random() * 0.6;
          spray.add(b.x - sy * L * f, h + 0.3, b.z - cy * L * f, -sy * b.v * 0.2, 0.4 + Math.random() * 0.4, -cy * b.v * 0.2, { size: 0.9 + Math.random() * 0.8, life: 1.4 + Math.random() * 0.8, kind: 1, alpha: 0.16, grow: 1.0 });
        }
        b.slapT = (b.slapT ?? 0.5) - dt;
        if (b.slapT <= 0) { b.slapT = 0.5 + Math.random() * 0.9; spray.crown(b.x + sy * L * 0.55, h, b.z + cy * L * 0.55, Math.round(40 * k + 20), { r: W * 0.8, out: 1.5 + b.v * 0.12, vy: 1.6 + b.v * 0.1, size: 0.035, life: 1.0, vx: sy * b.v * 0.5, vz: cy * b.v * 0.5 }); }
        b.foamT -= dt; if (b.foamT <= 0 && addFoam && dP < 80 * 80) { b.foamT = jet ? 0.32 : 0.42; addFoam(b.x - sy * L * 0.75, b.z - cy * L * 0.75, W * 1.0, W * 3.8, 4.5, 1.0, 0, 'boat'); }
      }
      /* swaps with a little hysteresis, so a craft pacing at the swap distance does not flick between models */
      if (b.o.userData.crew) { const was = b.o.userData.crew[0]?.visible, vis = dP < (was ? 190 : 170) ** 2; for (const c of b.o.userData.crew) c.visible = vis; }
      if (b.o.userData.lo) { const far = dP > (b.o.userData.lo.visible ? 110 : 130) ** 2; if (far !== b.o.userData.lo.visible) { b.o.userData.lo.visible = far; for (const m of b.o.userData.near) m.visible = !far; } }
      /* its own V wake (not the shared foam patches, which the rider's effects recycle) */
      if (b.kind !== 'moored') { this.dress(b);
        b.wake.update(dt, field, b, b.hull[0] * 0.5, this.foamLight ?? 0.92, b.hull[0] * 0.92); b.wake.mesh.visible = dP < 800 * 800;
        if (dP < 300 * 300) b.bowWave.update(this.t, field, b, this.foamLight ?? 0.92); else b.bowWave.hide(); }
      const dC = (b.x - s.x) ** 2 + (b.z - s.z) ** 2;
      if (objs && (dC < 250 * 250 || dP < 250 * 250)) objs.push({ x: b.x, z: b.z, r: b.hull[1] * 1.15, s: b.kind === 'moored' ? 0.6 : 1, ns: b.hull[0] * 0.95, d: dC });
      /* solid: the board inside the hull's footprint is a crash */
      if (s.mode === 'ride' && dC < 150) {
        const lx = (s.x - b.x) * cy - (s.z - b.z) * sy, lz = (s.x - b.x) * sy + (s.z - b.z) * cy;
        /* the board's nose touching the hull counts, and the fall starts outside the hull, never in it */
        if (Math.abs(lz) < b.hull[0] + 0.7 && Math.abs(lx) < b.hull[1] + 0.7 && !(s.jump && s.h > 1.2)) { ev.push({ type: 'hit', what: b.kind === 'jetski' || b.crosser ? 'jetski' : 'boat' }); this.pushOut(b, s, 1.1); }
      } else if (s.mode !== 'ride' && dC < 150) this.pushOut(b, s, 1.1);
      if (b.paddle && dP < 260 * 260) { const ph = this.t * 1.7 + b.ph; b.paddle.rotation.set(Math.sin(ph) * 0.42, Math.sin(ph) * 0.28, 0); b.rider.root.rotation.y = Math.PI / 2 + Math.sin(ph) * 0.12; }
      if (b.rider) { if (b.rider.seat) { if (dP < 200 * 200) b.rider.poseSit(b.rider.seat); } else { const p = b.rider.params; p.t = this.t; p.carve = clamp(-(b.rate || 0) * 0.6, -0.8, 0.8); p.sway = Math.sin(this.t * 2.3 + b.ph) * 0.15; p.noise = { hx: 0, hz: 0, a1: Math.sin(this.t * 3) * 0.05, a2: 0, hd: 0 }; b.rider.pose(); } }
    }
    for (const f of [...this.riders, ...(this.rival ? [this.rival] : [])]) if (!f.esc || f.esc.on) this.foilerStep(f, dt, field, s, spray, objs, ev, player);
    if (this.seaplane) this.seaplaneStep(dt, field, spray, addFoam);
    return ev;
  }
  foilerStep(f, dt, field, s, spray, objs, ev, player) {
    f.t += dt;
    let speed = f.speed;
    if (f === this.rival) {
      if (!f.racing || f.done) speed = 0;
      else {
        /* rubber band: a close race either way, but a clean, boosted line wins */
        const myLeft = this.pathLeft(f.run, f.x, f.z), pl = player ? this.pathLeft(f.run, player.x, player.z, true) : myLeft;
        speed = f.base * clamp(1 + (myLeft - pl) * 0.0012, 0.86, 1.12);
      }
    }
    f.u += (speed - f.u) * (1 - Math.exp(-dt * (f === this.rival ? 0.9 : 0.6)));
    const t = f.run.target();
    if (t) {
      const dx = t[0] - f.x, dz = t[1] - f.z, d = Math.hypot(dx, dz);
      if (d < 10) { if (f.run.loop === 'once' && f.run.i >= f.run.p.length - 1) { if (f === this.rival && !f.done && f.racing) { f.done = true; ev.push({ type: 'rival-won', name: f.name }); } } else f.run.advance(); }
      const want = Math.atan2(dx, dz), turn = clamp(wrap(want - f.yaw), -0.5 * dt, 0.5 * dt);
      f.yawRate = turn / Math.max(dt, 1e-4); f.yaw += turn;
    }
    f.x += Math.sin(f.yaw) * f.u * dt; f.z += Math.cos(f.yaw) * f.u * dt;
    const h = field.height(f.x, f.z), flying = clamp((f.u - 3) / 2, 0, 1);
    f.roll += (clamp(-f.yawRate * f.u * 0.09, -0.6, 0.6) - f.roll) * (1 - Math.exp(-dt * 4));
    f.g.position.set(f.x, h - 0.08 + flying * 0.38 + Math.sin(f.t * 1.7) * 0.03, f.z);
    f.g.rotation.set(-0.03 * flying, f.yaw, f.roll);
    f.ef.propeller.rotation.z += dt * (f.u > 0.5 ? 40 : 0);
    const p = f.rider.params; p.t = f.t; p.crouch = 0.48 + (1 - flying) * 0.4; p.carve = clamp(f.roll * 1.4, -1, 1); p.sway = Math.sin(f.t * 1.9) * 0.08; p.armOut = 0.3 + Math.abs(p.carve) * 0.3;
    p.noise = { hx: Math.sin(f.t * 1.3) * 0.02, hz: Math.sin(f.t * 0.9) * 0.02, a1: Math.sin(f.t * 2.1) * 0.15, a2: Math.sin(f.t * 1.7) * 0.12, hd: 0 };
    if (f.kite) {
      /* lean back against the pull, arms out to the bar; the kite flies a slow figure of eight downwind */
      p.carve = clamp(p.carve - f.kite.side * 0.35, -1, 1); p.armOut = 0.7;
      const K = f.kite, fx = Math.sin(f.yaw), fz = Math.cos(f.yaw), rx = fz * K.side, rz = -fx * K.side, w = f.t * 0.45;
      const el = 0.78 + Math.sin(w * 2) * 0.12, az = 0.55 + Math.sin(w) * 0.35, L = 22;
      const ox = (fx * Math.cos(az) + rx * Math.sin(az)) * Math.cos(el) * L, oz = (fz * Math.cos(az) + rz * Math.sin(az)) * Math.cos(el) * L, oy = Math.sin(el) * L;
      const bx = f.x + fx * 0.3, by = h + 1.25, bz = f.z + fz * 0.3;
      K.k.position.set(bx + ox, by + oy, bz + oz); K.k.up.set(0, 1, 0); K.k.lookAt(bx, by, bz);
      K.k.updateMatrixWorld(); const tl = K.tipL.clone().applyMatrix4(K.k.matrixWorld), tr = K.tipR.clone().applyMatrix4(K.k.matrixWorld);
      const a3 = K.lines.geometry.attributes.position, hx = rx * 0.28, hz = rz * 0.28;
      a3.setXYZ(0, bx - hx, by, bz - hz); a3.setXYZ(1, tl.x, tl.y, tl.z); a3.setXYZ(2, bx + hx, by, bz + hz); a3.setXYZ(3, tr.x, tr.y, tr.z); a3.needsUpdate = true;
    }
    f.rider.pose();
    if (spray && f.u > 3) {
      const mx = f.x - Math.sin(f.yaw) * 0.36, mz = f.z - Math.cos(f.yaw) * 0.36;
      for (let i = 0; i < Math.round(f.u * 3 * dt * 60 / 10); i++) spray.add(mx, h + 0.02, mz, -Math.sin(f.yaw) * f.u * 0.2 + (Math.random() - 0.5) * 0.6, 0.8 + Math.random() * 1.2, -Math.cos(f.yaw) * f.u * 0.2 + (Math.random() - 0.5) * 0.6, { size: 0.012 + Math.random() * 0.015, life: 0.5 + Math.random() * 0.4, alpha: 0.85 });
      if (objs) objs.push({ x: mx, z: mz, r: 0.08, s: 0.6, d: (mx - s.x) ** 2 + (mz - s.z) ** 2 });
    }
    if (f.tag) f.tag.visible = Math.hypot(f.x - s.x, f.z - s.z) > 6;
  }
  /* distance left along a path from a point (to the next waypoint, then the rest) */
  pathLeft(run, x, z, nearest = false) {
    const P = run.p; let i = run.i;
    if (nearest) { let best = 1e9; for (let k = 1; k < P.length; k++) { const d = Math.hypot(P[k][0] - x, P[k][1] - z) + this.restFrom(P, k); if (d < best) best = d; } return best; }
    return Math.hypot(P[i][0] - x, P[i][1] - z) + this.restFrom(P, i);
  }
  restFrom(P, i) { let d = 0; for (let k = i; k < P.length - 1; k++) d += Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1]); return d; }
  seaplaneStep(dt, field, spray, addFoam) {
    const S = this.seaplane, P = S.path; S.t += dt;
    /* path: [x, z, y, t] keyframes; heading from the motion */
    let i = 0; while (i < P.length - 2 && S.t > P[i + 1][3]) i++;
    const a = P[i], b = P[i + 1], k = clamp((S.t - a[3]) / (b[3] - a[3]), 0, 1), e = k * k * (3 - 2 * k);
    const x = a[0] + (b[0] - a[0]) * k, z = a[1] + (b[1] - a[1]) * k; let y = a[2] + (b[2] - a[2]) * e;
    const h = field.height(x, z); const onWater = y <= 0.01; if (onWater) y = h - DRAFT.seaplane;
    const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    S.o.position.set(x, y, z); S.o.rotation.order = 'YXZ'; S.o.rotation.set(onWater ? 0.02 : -(b[2] - a[2]) / Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1])) * 0.6 - 0.03, yaw, 0);
    const v = Math.hypot(b[0] - a[0], b[1] - a[1]) / (b[3] - a[3]);
    if (onWater && v > 3 && spray) { for (let n = 0; n < 6; n++) { const sd = n % 2 ? 1 : -1; spray.add(x + Math.cos(yaw) * sd * 1.3, h + 0.05, z - Math.sin(yaw) * sd * 1.3, Math.cos(yaw) * sd * 1.5 - Math.sin(yaw) * v * 0.3, 0.8 + Math.random() * 1.5, -Math.sin(yaw) * sd * 1.5 - Math.cos(yaw) * v * 0.3, { size: 0.03, life: 0.9, alpha: 0.85 }); } S.foamT = (S.foamT || 0) - dt; if (S.foamT < 0) { S.foamT = 0.3; addFoam?.(x, z, 1.5, 5, 5, 1); } }
  }
}
