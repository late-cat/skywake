// Stage obstacles (round 7): things in the water on or beside the line that you ride round or jump.
//   floe: an ice slab (Glacier), solid; a jump clears it only if you are high.
//   log:  a drifting tree trunk, low in the water; jump it (F) or go round.
//   rope: a rope strung between float poles across the course, 0.75 m up: jump it (F) for points or you are caught.
//   pots: a line of lobster-pot buoys with a floating line between them: thread a gap, the buoys are solid.
// Each bobs on the waves. update() returns course events: { type: 'rock', what } (a fall) and { type: 'clear' } (points).
import * as THREE from 'three';
import { proto, cloneProto } from './models.js';

const tl = new THREE.TextureLoader();
const texC = new Map();
function tex(name, srgb, rep = 1) {
  const k = name + rep;
  if (!texC.has(k)) { const t = tl.load(`/assets/tex/${name}.webp`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; texC.set(k, t); }
  return texC.get(k);
}
/* the floe's snow: the aerial snow scan with its dark speckle lifted toward clean white (it read as dirty grey) */
function snowTop() {
  const m = new THREE.MeshStandardMaterial({ map: tex('snow_field_aerial_diff', true), vertexColors: true, roughness: 0.72 });
  m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.96, 1.0), 0.55);'); };
  return m;
}
let mats = null;
function M() {
  if (mats) return mats;
  mats = {
    iceTop: snowTop(),
    /* ice walls: glassy, lit a little from inside (light through the ice), faceted */
    iceSide: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08, emissive: 0x1a6f80, emissiveIntensity: 0.35, flatShading: true, envMapIntensity: 1.3 }),
    brash: new THREE.MeshPhysicalMaterial({ color: 0xe6f6fb, roughness: 0.3, clearcoat: 0.8, emissive: 0x1a5a68, emissiveIntensity: 0.2 }),
    float: new THREE.MeshStandardMaterial({ color: 0xff5a1f, roughness: 0.4 }),
    pot: new THREE.MeshStandardMaterial({ color: 0xff3b2f, roughness: 0.45 }),
    potB: new THREE.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.45 }),
    pole: new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.5 }),
    rope: new THREE.MeshStandardMaterial({ color: 0xffc21a, roughness: 0.6, side: THREE.DoubleSide }),
    line: new THREE.MeshStandardMaterial({ color: 0xf0d24a, roughness: 0.7, side: THREE.DoubleSide }),
    flag: new THREE.MeshStandardMaterial({ color: 0xff2d55, roughness: 0.6, side: THREE.DoubleSide }),
  };
  return mats;
}
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/* an ice floe (round 7c, was a flat extruded tray): a lumpy snow top with drifts and a rounded rim, broken faceted
   walls in blue-white ice, and the body under the water: wider than the top and turquoise, so it glows through the
   sea the way floating ice does; a few broken chunks (brash) bob round it. Same footprint radius r for collisions. */
function floeMesh(r) {
  const g = new THREE.Group(), NA = 56, ph = [rnd() * 6, rnd() * 6, rnd() * 6, rnd() * 6], fb = 0.32 + rnd() * 0.16;
  const edge = a => r * (0.8 + 0.09 * Math.sin(a * 3 + ph[0]) + 0.06 * Math.sin(a * 7 + ph[1]) + 0.035 * Math.sin(a * 13 + ph[2])) * (0.96 + rnd() * 0.08);
  const R = []; for (let i = 0; i < NA; i++) R.push(edge(i / NA * Math.PI * 2));
  const bump = (x, z) => 0.07 * Math.sin(x * 1.3 + ph[0]) * Math.sin(z * 1.1 + ph[1]) + 0.045 * Math.sin(x * 3.1 + z * 2.3 + ph[2]) + 0.1 * Math.max(0, Math.sin(x * 0.7 - z * 0.9 + ph[3])) ** 3;
  const pos = [], col = [], idxT = [], idxS = [];
  const push = (x, y, z, c) => { pos.push(x, y, z); col.push(...c); return pos.length / 3 - 1; };
  /* top: rings from the centre out to the rim, which rounds over */
  const RINGS = [0, 0.25, 0.5, 0.72, 0.88, 0.96, 1.0], top = [];
  const snow = [0.97, 0.98, 1.0], rim = [0.86, 0.94, 1.0];
  const centre = push(0, fb + bump(0, 0), 0, snow);
  for (let k = 1; k < RINGS.length; k++) { const row = [], t = RINGS[k];
    for (let i = 0; i < NA; i++) { const a = i / NA * Math.PI * 2, rr = R[i] * t, x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const fall = t > 0.88 ? (t - 0.88) / 0.12 : 0, y = fb + bump(x, z) * (1 - fall) - fall * fall * 0.16;
      row.push(push(x, y, z, t > 0.9 ? rim : snow)); }
    top.push(row); }
  for (let i = 0; i < NA; i++) idxT.push(centre, top[0][(i + 1) % NA], top[0][i]);
  for (let k = 0; k < top.length - 1; k++) for (let i = 0; i < NA; i++) { const a = top[k][i], b = top[k][(i + 1) % NA], c = top[k + 1][i], d = top[k + 1][(i + 1) % NA]; idxT.push(a, b, c, b, d, c); }
  /* walls and the body under the water: broken (jittered) faces, wider below, turquoise toward the bottom */
  const WALL = [[fb - 0.16, 1.0, [0.78, 0.9, 0.96]], [fb * 0.45, 1.01, [0.62, 0.84, 0.94]], [0.02, 1.03, [0.45, 0.8, 0.9]], [-0.35, 1.1, [0.3, 0.78, 0.82]], [-0.9, 1.16, [0.24, 0.72, 0.76]], [-1.5, 1.05, [0.2, 0.6, 0.66]], [-1.9, 0.7, [0.16, 0.5, 0.56]]];
  const rows = [top[top.length - 1].map(v => push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2], WALL[0][2]))];
  for (const [y, sc, c] of WALL) { const row = [];
    for (let i = 0; i < NA; i++) { const a = i / NA * Math.PI * 2, j = 1 + (rnd() - 0.5) * 0.06, rr = R[i] * sc * j;
      row.push(push(Math.cos(a) * rr, y + (rnd() - 0.5) * 0.06, Math.sin(a) * rr, c.map(v => v * (0.92 + rnd() * 0.12)))); }
    rows.push(row); }
  for (let k = 0; k < rows.length - 1; k++) for (let i = 0; i < NA; i++) { const a = rows[k][i], b = rows[k][(i + 1) % NA], c = rows[k + 1][i], d = rows[k + 1][(i + 1) % NA]; idxS.push(a, b, c, b, d, c); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const uv = []; for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] * 0.09, pos[i + 2] * 0.09); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const topGeo = geo.clone(); topGeo.setIndex(idxT); topGeo.computeVertexNormals();          /* smooth snow */
  geo.setIndex(idxS); const sideGeo = geo.toNonIndexed(); sideGeo.computeVertexNormals();    /* faceted: broken ice faces catch the light */
  for (const [gg, mt] of [[topGeo, M().iceTop], [sideGeo, M().iceSide]]) { const m = new THREE.Mesh(gg, mt); m.castShadow = true; m.receiveShadow = true; g.add(m); }
  /* brash: broken chunks round the edge */
  const nb = 4 + Math.floor(rnd() * 5);
  for (let i = 0; i < nb; i++) {
    const cg = new THREE.IcosahedronGeometry(0.2 + rnd() * 0.3, 1), cp = cg.attributes.position;
    for (let k = 0; k < cp.count; k++) { const j = 0.85 + rnd() * 0.3; cp.setXYZ(k, cp.getX(k) * j * 1.1, cp.getY(k) * j * 0.6, cp.getZ(k) * j); }
    cg.computeVertexNormals();
    const c = new THREE.Mesh(cg, M().brash), a = rnd() * Math.PI * 2, d = R[Math.floor(a / (Math.PI * 2) * NA) % NA] * (1.12 + rnd() * 0.35);
    c.position.set(Math.cos(a) * d, 0.02, Math.sin(a) * d); c.rotation.set(rnd(), rnd() * 6, rnd()); c.castShadow = true; g.add(c);
  }
  return g;
}
/* a drifting log: a scanned fallen trunk (Poly Haven CC0: broken ends, bark half gone, weathered wood), two
   kinds in turn, scaled to the length the course asks for and floating half under (round 7c: the code-made
   cylinder had flat sawn ends) */
let logN = 0;
function logMesh(len, r) {
  const g = new THREE.Group(), kind = logN++ % 2 ? 'log_b' : 'log_a';
  proto(kind, { axis: 'x', sign: 1, size: len, by: 'len' }).then(p => {
    if (!p) return;
    const o = cloneProto(p); o.rotation.y = Math.PI / 2;
    const h = p.userData.size.y, trunk = Math.min(h, kind === 'log_a' ? h * 0.62 : h);
    o.position.y = -trunk * (kind === 'log_a' ? 0.72 : 0.55); o.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    g.add(o);
  });
  return g;
}
/* a float with a short white pole and a pennant */
function poleFloat(h) {
  const g = new THREE.Group();
  const f = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 10), M().float); f.scale.y = 0.7; g.add(f);
  const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, h, 8), M().pole); pl.position.y = h / 2; g.add(pl);
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.3), M().flag); fl.position.set(0.27, h - 0.15, 0); g.add(fl);
  g.traverse(m => { if (m.isMesh) m.castShadow = true; });
  return g;
}
function potBuoy(i) {
  const g = new THREE.Group();
  const f = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 10), i % 2 ? M().potB : M().pot); g.add(f);
  const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 1.0, 6), M().pole); pl.position.y = 0.5; g.add(pl);
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.2), i % 2 ? M().pot : M().potB); fl.position.set(0.16, 0.9, 0); g.add(fl);
  return g;
}
/* a rope as one flexible tube through n points, re-laid every frame from the floats and the water, so it rides the
   waves with its floats (round 8: the old rope was one rigid piece at the floats' mean height, and the lobster-pot
   line ran straight from buoy to buoy, hanging in the air over every trough) */
function ropeLine(n, r, mat) {
  const R = 5, pos = new Float32Array(n * R * 3), nor = new Float32Array(n * R * 3), idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < R; j++) { const a = i * R + j, b = i * R + (j + 1) % R; idx.push(a, a + R, b, b, a + R, b + R); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage)); g.setIndex(idx);
  const m = new THREE.Mesh(g, mat); m.userData.rope = { n, R, r, P: new Float32Array(n * 3) };
  return m;
}
function layRope(m) {
  const { n, R, r, P } = m.userData.rope, g = m.geometry, pos = g.attributes.position.array, nor = g.attributes.normal.array;
  const dx = P[(n - 1) * 3] - P[0], dz = P[(n - 1) * 3 + 2] - P[2], l = Math.hypot(dx, dz) || 1, sx = -dz / l, sz = dx / l;
  for (let i = 0; i < n; i++) for (let j = 0; j < R; j++) {
    const a = j / R * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), k = (i * R + j) * 3;
    nor[k] = c * sx; nor[k + 1] = sn; nor[k + 2] = c * sz;
    pos[k] = P[i * 3] + c * sx * r; pos[k + 1] = P[i * 3 + 1] + sn * r; pos[k + 2] = P[i * 3 + 2] + c * sz * r;
  }
  g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true;
  if (!g.boundingSphere) { g.boundingSphere = new THREE.Sphere(new THREE.Vector3((P[0] + P[(n - 1) * 3]) / 2, P[1], (P[2] + P[(n - 1) * 3 + 2]) / 2), l / 2 + 4); }
}
const SEG = 8;   /* rope points per span */
const segHit = (ax, az, bx, bz, cx, cz, dx, dz) => {
  const d = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx); if (Math.abs(d) < 1e-9) return false;
  const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / d, u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
};

export class Obstacles {
  constructor(scene) { this.group = new THREE.Group(); this.group.name = 'obstacles'; scene.add(this.group); this.items = []; this.t = 0; }
  clear() { this.group.clear(); this.items = []; this.prev = null; }
  build(list = [], field) {
    this.clear(); seed = 7; logN = 0;
    for (const o of list) {
      if (o.kind === 'floe') { const m = floeMesh(o.r); m.rotation.y = rnd() * 6; this.group.add(m); this.items.push({ ...o, m, ph: rnd() * 9 }); }
      else if (o.kind === 'log') { const r = o.d ?? 0.32, m = logMesh(o.len ?? 6, r); m.rotation.y = o.yaw ?? 0; this.group.add(m); this.items.push({ ...o, r, m, ph: rnd() * 9 }); }
      else if (o.kind === 'rope') {
        /* poles every ~14 m along the line, the rope from pole top to pole top */
        const n = Math.max(1, Math.round(Math.hypot(o.x2 - o.x1, o.z2 - o.z1) / 14)), poles = [];
        for (let i = 0; i <= n; i++) { const p = poleFloat(1.15); p.position.set(o.x1 + (o.x2 - o.x1) * i / n, 0, o.z1 + (o.z2 - o.z1) * i / n); this.group.add(p); poles.push(p); }
        const line = ropeLine(n * SEG + 1, 0.035, M().rope); this.group.add(line);
        this.items.push({ ...o, poles, line, done: false });
      } else if (o.kind === 'pots') {
        const n = o.n ?? 6, bs = [];
        for (let i = 0; i < n; i++) { const b = potBuoy(i); b.position.set(o.x1 + (o.x2 - o.x1) * i / (n - 1), 0, o.z1 + (o.z2 - o.z1) * i / (n - 1)); this.group.add(b); bs.push(b); }
        const line = ropeLine((n - 1) * SEG + 1, 0.025, M().line); this.group.add(line);
        this.items.push({ ...o, bs, line });
      }
    }
    this.update(0, field, null);
  }
  /* s: the rider's flight state (x, z, h above the water, jump, mode) */
  update(dt, field, s) {
    this.t += dt; const ev = [], T = this.t;
    for (const o of this.items) {
      if (o.m) {
        const x = o.x, z = o.z, h = field.height(x, z), n = field.normal(x, z, undefined, 2);
        /* a floe or log that was hit plunges under and rolls (the crash shoves it down), stays under while the rider is
           in the water beside it, and bobs back up once they have left: the fall and climb-back never clip through it */
        if (o.dunk) {
          const near = !s || s.mode !== 'ride' || Math.hypot(s.x - x, s.z - z) < o.r + 9;   /* under for the whole fall and climb-back, and until the rider has ridden clear */
          if (near || o.sunk < 1 && !o.up) { o.sunk = Math.min(1, (o.sunk || 0) + dt * 2.6); if (o.sunk >= 1) o.up = true; }
          else { o.sunk = Math.max(0, o.sunk - dt * 0.35); if (o.sunk <= 0) { o.dunk = false; o.up = false; } }
        }
        const k = o.sunk || 0, e = k * k * (3 - 2 * k);
        o.m.position.set(x + Math.sin(T * 0.13 + o.ph) * 0.4, h + Math.sin(T * 1.1 + o.ph) * 0.03 - e * (o.kind === 'floe' ? 3.6 : 1.8), z);
        o.m.rotation.x = n.z * 0.6 + e * 0.35; o.m.rotation.z = -n.x * 0.6 - e * 0.2; o.m.visible = k < 0.999;
      }
      if (o.poles) for (const p of o.poles) p.position.y = field.height(p.position.x, p.position.z) - 0.05;
      if (o.bs) for (const b of o.bs) { b.position.y = field.height(b.position.x, b.position.z) - 0.12; b.rotation.z = Math.sin(T * 1.4 + b.position.x) * 0.12; }
      if (o.line) {
        /* the rope sags from pole top to pole top; the pot line floats on the water from buoy to buoy */
        const a = o.poles || o.bs, P = o.line.userData.rope.P, tie = o.poles ? 1.05 : 0.1;
        for (let i = 0; i < a.length - 1; i++) for (let k = 0; k <= SEG; k++) {
          if (k === SEG && i < a.length - 2) continue;
          const t = k / SEG, p = a[i].position, q = a[i + 1].position, j = (i * SEG + k) * 3, x = p.x + (q.x - p.x) * t, z = p.z + (q.z - p.z) * t;
          const yl = p.y + (q.y - p.y) * t + tie;
          P[j] = x; P[j + 2] = z;
          P[j + 1] = o.poles ? yl - 0.2 * 4 * t * (1 - t) : (k === 0 || k === SEG ? yl : field.height(x, z) + 0.035);
        }
        layRope(o.line);
      }
      if (!s || s.mode !== 'ride') continue;
      const air = s.jump ? s.h : 0;
      if (o.kind === 'floe') { if (!o.dunk && Math.hypot(s.x - o.m.position.x, s.z - o.m.position.z) < o.r * 0.85 && air < 0.9) { o.dunk = true; o.sunk = 0; o.up = false; ev.push({ type: 'rock', what: 'ice' }); } }
      else if (o.kind === 'log') {
        /* distance to the trunk's axis */
        const c = Math.cos(o.yaw ?? 0), sn = Math.sin(o.yaw ?? 0), dx = s.x - o.m.position.x, dz = s.z - o.m.position.z;
        const along = dx * c - dz * sn, across = dx * sn + dz * c, L = (o.len ?? 6) / 2;
        if (Math.abs(along) < L && Math.abs(across) < o.r + 0.45) { if (o.dunk) { } else if (air < 0.45) { o.dunk = true; o.sunk = 0; o.up = false; ev.push({ type: 'rock', what: 'log' }); } else if (!o.cleared) { o.cleared = true; ev.push({ type: 'clear', name: 'Log jump', pts: 150 }); } }
      } else if (o.kind === 'rope' && this.prev) {
        if (segHit(this.prev.x, this.prev.z, s.x, s.z, o.x1, o.z1, o.x2, o.z2)) { if (air < 0.8) ev.push({ type: 'rock', what: 'rope' }); else ev.push({ type: 'clear', name: 'Rope jump', pts: 200 }); }
        for (const p of o.poles) if (Math.hypot(s.x - p.position.x, s.z - p.position.z) < 0.6) ev.push({ type: 'rock', what: 'rope' });
      } else if (o.bs) { for (const b of o.bs) if (Math.hypot(s.x - b.position.x, s.z - b.position.z) < 0.6 && air < 0.6) { ev.push({ type: 'rock', what: 'pot' }); break; } }
    }
    if (s) this.prev = { x: s.x, z: s.z };
    return ev;
  }
  /* foam collars round what floats */
  objects(cx, cz, out) {
    for (const o of this.items) {
      if (o.m) out.push({ x: o.m.position.x, z: o.m.position.z, r: o.kind === 'floe' ? o.r * 0.9 : o.r, s: 0.7, ns: o.kind === 'floe' ? o.r : (o.len ?? 6) * 0.5, d: (o.m.position.x - cx) ** 2 + (o.m.position.z - cz) ** 2 });
      for (const p of o.poles || o.bs || []) out.push({ x: p.position.x, z: p.position.z, r: o.poles ? 0.42 : 0.28, s: 0.45, ns: 0.5, d: (p.position.x - cx) ** 2 + (p.position.z - cz) ** 2 });
    }
  }
}
