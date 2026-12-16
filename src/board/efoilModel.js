// Code-built eFoil: board shell, deck pad, carry handle, battery hatch, foil-section mast,
// motor pod with ducted propeller, fuselage, cambered swept front wing and rear stabiliser.
// Units are metres. Axes: +Z is the nose, +Y is up. Origin: centre of the board's underside
// at the mast mount. The rider's feet stand on y = dims.deckY.
import * as THREE from 'three';

export const WINGS = {
  big: { span: 1.15, chord: 0.245, sweep: 0.11 },
  medium: { span: 0.95, chord: 0.205, sweep: 0.12 },
  small: { span: 0.76, chord: 0.165, sweep: 0.13 },
};
export const MASTS = { short: 0.62, tall: 0.84 };

/* the three boards of the campaign: each level hands the rider a newer, sharper one */
export const HULLS = {
  cruiser: { length: 1.62, width: 0.62, thick: 0.115, rocker: 0.07, pad: 0x2b2e31, label: 'CRUISER', logo: '#1d6f8a' },
  sport: { length: 1.47, width: 0.575, thick: 0.105, rocker: 0.08, pad: 0x1e3c46, label: 'CARBON SPORT', logo: '#ff7a2a', carbonRails: true },
  pro: { length: 1.36, width: 0.535, thick: 0.1, rocker: 0.09, pad: 0x4a2e14, label: 'PRO RACER', logo: '#d8a94a', goldNose: true, carbonRails: true },
};
let BOARD = HULLS.cruiser;
const MAST_Z = -0.36; /* mast sits under the back half */

/* ---------- procedural textures (canvas, no files) ---------- */
function canvasTex(size, draw, { srgb = false, repeat = [1, 1] } = {}) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat);
  t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/* height field -> tangent-space normal map */
function normalFromHeight(size, heightFn, strength = 2) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = heightFn(x / size, y / size);
  const data = new Uint8Array(size * size * 4);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
    data[i] = (-dx / l * 0.5 + 0.5) * 255; data[i + 1] = (dy / l * 0.5 + 0.5) * 255; data[i + 2] = (1 / l * 0.5 + 0.5) * 255; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
const diamondNormal = () => normalFromHeight(256, (u, v) => {
  /* raised diamond grip, 8 x 8 cells per tile */
  const a = Math.abs(((u + v) * 8) % 1 - 0.5), b = Math.abs(((u - v + 4) * 8) % 1 - 0.5);
  return Math.min(a, b) < 0.08 ? 0 : 0.6 + 0.4 * Math.min(1, Math.min(a, b) * 4);
}, 3);
const carbonNormal = () => normalFromHeight(256, (u, v) => {
  /* 2x2 twill weave */
  const cu = Math.floor(u * 16), cv = Math.floor(v * 16);
  const over = ((cu + cv) >> 1) % 2 === 0;
  const f = over ? (u * 16) % 1 : (v * 16) % 1;
  return Math.sin(f * Math.PI) * 0.8;
}, 1.2);

function materials() {
  const shell = new THREE.MeshPhysicalMaterial({ color: 0xf4f5f3, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08, name: 'shell' });
  const pad = new THREE.MeshStandardMaterial({ color: 0x2b2e31, roughness: 0.9, normalMap: diamondNormal(), normalScale: new THREE.Vector2(0.9, 0.9), name: 'pad' });
  pad.normalMap.repeat.set(4, 10);
  const hatch = new THREE.MeshStandardMaterial({ color: 0x1d2023, roughness: 0.55, name: 'hatch' });
  const carbon = new THREE.MeshPhysicalMaterial({ color: 0x15171a, roughness: 0.42, metalness: 0.0, clearcoat: 0.9, clearcoatRoughness: 0.12, normalMap: carbonNormal(), normalScale: new THREE.Vector2(0.35, 0.35), name: 'carbon' });
  carbon.normalMap.repeat.set(3, 6);
  const anod = new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.36, metalness: 0.75, name: 'anodised' });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x121314, roughness: 0.75, name: 'rubber' });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9ea3a8, roughness: 0.25, metalness: 1, name: 'steel' });
  return { shell, pad, hatch, carbon, anod, rubber, steel };
}

/* ---------- shapes ---------- */
/* board planform: rounded nose, squared tail with soft corners. Returned in (x, z) with nose at +z. */
function planform(L, W, inset = 0) {
  const pts = [], n = 64;
  const hw = W / 2 - inset, zn = L / 2 - inset, zt = -L / 2 + inset, cr = 0.07;
  /* right side from tail corner to nose, using a width profile */
  for (let i = 0; i <= n; i++) {
    const t = i / n, z = zt + cr + (zn - zt - cr) * t;
    const u = (z - zt) / (zn - zt); /* 0 tail .. 1 nose */
    let w = hw * (u < 0.55 ? 0.93 + 0.07 * Math.sin(u / 0.55 * Math.PI / 2) : Math.sqrt(Math.max(0, 1 - Math.pow((u - 0.55) / 0.45, 2.2))));
    pts.push(new THREE.Vector2(Math.max(w, 0.0001), z));
  }
  const right = pts, left = pts.slice().reverse().map(p => new THREE.Vector2(-p.x, p.y));
  const s = new THREE.Shape();
  s.moveTo(-hw * 0.93 + cr, zt);
  s.lineTo(hw * 0.93 - cr, zt);
  s.quadraticCurveTo(hw * 0.93, zt, right[0].x, right[0].y);
  right.forEach(p => s.lineTo(p.x, p.y));
  left.forEach(p => s.lineTo(p.x, p.y));
  s.quadraticCurveTo(-hw * 0.93, zt, -hw * 0.93 + cr, zt);
  return s;
}
/* extrude a planform upward (shape x -> x, shape y -> z, depth -> y) */
function extrudeUp(shape, depth, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, steps: 1, curveSegments: 24, bevelEnabled: !!bevel, bevelThickness: bevel?.t || 0, bevelSize: bevel?.s || 0, bevelSegments: bevel?.n || 0 });
  /* shape y -> -z after rotateX(-90); mirror z back so the nose stays at +z, and fix winding */
  g.rotateX(-Math.PI / 2); g.scale(1, 1, -1);
  const idx = g.index; if (idx) { const a = idx.array; for (let i = 0; i < a.length; i += 3) { const t = a[i]; a[i] = a[i + 2]; a[i + 2] = t; } }
  g.computeVertexNormals();
  return g;
}
function addRocker(g, L, rocker, from = 0.18) {
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), u = (z / (L / 2) - from) / (1 - from);
    if (u > 0) p.setY(i, p.getY(i) + rocker * u * u);
    const ut = (-z / (L / 2) - 0.85) / 0.15; /* a hint of tail kick */
    if (ut > 0) p.setY(i, p.getY(i) + 0.01 * ut * ut);
  }
  p.needsUpdate = true; g.computeVertexNormals();
}

/* symmetric NACA 00xx half-thickness, x in 0..1 */
const naca = (x, tc) => 5 * tc * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
/* closed airfoil loop (x = chordwise 0 LE .. 1 TE, y = thickness); camber m at 40% */
function airfoil(n, tc, camber = 0) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const b = i / n * Math.PI, x = (1 - Math.cos(b)) / 2; pts.push([x, naca(x, tc) + camberLine(x, camber)]); } /* upper LE->TE */
  for (let i = n - 1; i > 0; i--) { const b = i / n * Math.PI, x = (1 - Math.cos(b)) / 2; pts.push([x, -naca(x, tc) + camberLine(x, camber)]); } /* lower TE->LE */
  return pts;
}
function camberLine(x, m, p = 0.4) { return m === 0 ? 0 : x < p ? m / (p * p) * (2 * p * x - x * x) : m / ((1 - p) ** 2) * ((1 - 2 * p) + 2 * p * x - x * x); }

/* mast: NACA section extruded down from y=0 to y=-len, chord along z (LE at +z) */
function mastGeometry(len, chord = 0.13, tc = 0.12) {
  const loop = airfoil(24, tc);
  const s = new THREE.Shape();
  loop.forEach(([x, y], i) => { const px = y * chord, pz = chord * (0.45 - x); i ? s.lineTo(px, pz) : s.moveTo(px, pz); });
  const g = extrudeUp(s, len, null);
  g.translate(0, -len, 0);
  return g;
}

/* lofted wing: stations across the span, airfoil loop at each, closed tips */
function wingGeometry({ span, chord, sweep, tc = 0.11, camber = 0.03, anhedral = 0.045, twist = -0.05 }) {
  const N = 48, loop = airfoil(20, tc, camber), M = loop.length;
  const pos = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const s = i / N * 2 - 1, a = Math.abs(s);
    const c = Math.max(chord * Math.pow(1 - Math.pow(a, 2.4), 0.55), 0.012);
    const le = chord * 0.32 - sweep * Math.pow(a, 1.6); /* leading edge z, swept back */
    const y0 = -anhedral * a * a; /* manta tips droop */
    const tw = twist * a;
    for (let j = 0; j < M; j++) {
      const [x, t] = loop[j];
      const z = le - x * c, y = t * c;
      /* twist about the quarter chord */
      const zq = le - 0.25 * c, dz = z - zq;
      pos.push(s * span / 2, y0 + y * Math.cos(tw) + dz * Math.sin(tw), zq + dz * Math.cos(tw) - y * Math.sin(tw));
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const a = i * M + j, b = i * M + (j + 1) % M, c = (i + 1) * M + j, d = (i + 1) * M + (j + 1) % M;
    idx.push(a, c, b, b, c, d);
  }
  /* tip caps (fans) */
  for (const i of [0, N]) {
    const base = pos.length / 3; let cx = 0, cy = 0, cz = 0;
    for (let j = 0; j < M; j++) { cx += pos[(i * M + j) * 3]; cy += pos[(i * M + j) * 3 + 1]; cz += pos[(i * M + j) * 3 + 2]; }
    pos.push(cx / M, cy / M, cz / M);
    for (let j = 0; j < M; j++) { const a = i * M + j, b = i * M + (j + 1) % M; i === 0 ? idx.push(base, a, b) : idx.push(base, b, a); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  /* planar uv for the carbon weave */
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) * 2; uv[i * 2 + 1] = p.getZ(i) * 2; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

function lathe(profile, seg = 40) { return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg); }

/* ---------- assembly ---------- */
/* shop looks: board livery, deck stripe, LED underglow */
export const LIVERIES = {
  white: { shell: 0xf4f5f3, rough: 0.32, metal: 0 }, carbon: { shell: 0x1a1c1f, rough: 0.28, metal: 0.2, carbon: true },
  sunset: { shell: 0xff6a2a, rough: 0.3, metal: 0 }, teal: { shell: 0x1fb5b0, rough: 0.3, metal: 0 }, gold: { shell: 0xd8a94a, rough: 0.18, metal: 0.85 },
};
function stripeTex(kind, color) {
  return canvasTex(512, (g, s) => {
    g.clearRect(0, 0, s, s); g.fillStyle = color;
    if (kind === 'racing') { g.fillRect(s * 0.4, 0, s * 0.07, s); g.fillRect(s * 0.53, 0, s * 0.07, s); }
    else if (kind === 'wave') { g.beginPath(); for (let y = 0; y <= s; y += 4) g.lineTo(s * 0.5 + Math.sin(y / s * Math.PI * 3) * s * 0.18, y); g.lineWidth = s * 0.06; g.strokeStyle = color; g.stroke(); }
    else if (kind === 'flame') { for (let i = 0; i < 6; i++) { g.beginPath(); const x = s * (0.2 + i * 0.12); g.moveTo(x - 30, s); g.quadraticCurveTo(x + 40, s * 0.6, x, s * (0.25 + (i % 3) * 0.08)); g.quadraticCurveTo(x - 10, s * 0.65, x + 30, s); g.fill(); } }
  }, { srgb: true });
}

export function createEFoil({ wing = 'medium', mast = 'short', look = {} } = {}) {
  const M = materials();
  const LV = LIVERIES[look.livery] || LIVERIES.white;
  M.shell.color.setHex(LV.shell); M.shell.roughness = LV.rough; M.shell.metalness = LV.metal;
  if (LV.carbon) { M.shell.normalMap = carbonNormal(); M.shell.normalMap.repeat.set(4, 10); M.shell.normalScale.set(0.3, 0.3); }
  const root = new THREE.Group(); root.name = 'eFoil';
  const mastLen = MASTS[mast], W = WINGS[wing];
  BOARD = HULLS[look.hull] || HULLS.cruiser;
  const { length: L, width: Wd, thick: T } = BOARD;
  M.pad.color.setHex(BOARD.pad);

  /* board shell */
  const shellG = extrudeUp(planform(L, Wd), T - 0.04, { t: 0.02, s: 0.028, n: 6 });
  shellG.translate(0, 0.02, 0); addRocker(shellG, L, BOARD.rocker);
  const shell = new THREE.Mesh(shellG, M.shell); shell.castShadow = shell.receiveShadow = true; root.add(shell);

  /* deck pad: thin inset layer on the deck */
  const padG = extrudeUp(planform(L * 0.86, Wd, 0.045), 0.004, { t: 0.002, s: 0.003, n: 2 });
  padG.translate(0, T + 0.001, -L * 0.04); addRocker(padG, L, BOARD.rocker);
  const pp = padG.attributes.position, puv = new Float32Array(pp.count * 2);
  for (let i = 0; i < pp.count; i++) { puv[i * 2] = pp.getX(i) / Wd; puv[i * 2 + 1] = pp.getZ(i) / L; }
  padG.setAttribute('uv', new THREE.BufferAttribute(puv, 2));
  const pad = new THREE.Mesh(padG, M.pad); pad.receiveShadow = true; root.add(pad);
  /* deck stripe: a decal on the nose half of the shell */
  if (look.stripe && look.stripe !== 'none') {
    const sm = new THREE.MeshPhysicalMaterial({ map: stripeTex(look.stripe, look.stripeColor || '#ffffff'), transparent: true, roughness: 0.3, clearcoat: 1, polygonOffset: true, polygonOffsetFactor: -2 });
    const sg = new THREE.PlaneGeometry(Wd * 0.8, L * 0.42, 1, 8); sg.rotateX(-Math.PI / 2);
    const sp = sg.attributes.position; for (let i = 0; i < sp.count; i++) { const z = sp.getZ(i) + L * 0.29, u = (z / (L / 2) - 0.18) / 0.82; sp.setZ(i, z); sp.setY(i, T + 0.003 + (u > 0 ? BOARD.rocker * u * u : 0)); }
    const st = new THREE.Mesh(sg, sm); root.add(st);
  }

  /* model name printed across the tail, the board's own colours */
  {
    const t = canvasTex(512, (g, sz) => { g.clearRect(0, 0, sz, sz); g.save(); g.translate(sz / 2, sz / 2); g.rotate(-Math.PI / 2); g.font = 'italic 900 64px "Barlow Condensed", Arial Narrow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = BOARD.logo; g.fillText(BOARD.label, 0, -26); g.font = '700 26px Barlow, Arial, sans-serif'; g.fillStyle = look.livery === 'white' || look.livery === 'gold' ? '#1b2228' : '#ffffff'; g.fillText('SKYWAKE', 0, 30); g.restore(); }, { srgb: true });
    const lm = new THREE.MeshPhysicalMaterial({ map: t, transparent: true, roughness: 0.3, clearcoat: 1, polygonOffset: true, polygonOffsetFactor: -2 });
    const lg = new THREE.PlaneGeometry(Wd * 0.5, Wd * 0.5); lg.rotateX(-Math.PI / 2);
    const logo = new THREE.Mesh(lg, lm); logo.position.set(0, T + 0.006 + BOARD.rocker * 0.55, L * 0.405); root.add(logo);
  }
  /* sport and pro: carbon rail bands; pro: a polished gold nose bumper */
  if (BOARD.carbonRails) {
    const rg = extrudeUp(planform(L * 0.995, Wd * 1.004), 0.03, null); rg.translate(0, 0.045, 0); addRocker(rg, L, BOARD.rocker);
    const rail = new THREE.Mesh(rg, M.carbon); root.add(rail);
  }
  if (BOARD.goldNose) {
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.06, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0xd8a94a, metalness: 1, roughness: 0.18, clearcoat: 1 }));
    nose.scale.set(2.2, 0.55, 1.1); nose.position.set(0, T * 0.55 + BOARD.rocker, L / 2 - 0.05); root.add(nose);
  }
  /* battery hatch: a slightly raised rounded panel with a seam, in front of the rider's feet */
  const hs = new THREE.Shape(); const hw = 0.17, hl = 0.3, r = 0.04;
  hs.moveTo(-hw + r, -hl); hs.lineTo(hw - r, -hl); hs.quadraticCurveTo(hw, -hl, hw, -hl + r); hs.lineTo(hw, hl - r); hs.quadraticCurveTo(hw, hl, hw - r, hl);
  hs.lineTo(-hw + r, hl); hs.quadraticCurveTo(-hw, hl, -hw, hl - r); hs.lineTo(-hw, -hl + r); hs.quadraticCurveTo(-hw, -hl, -hw + r, -hl);
  const hatchG = extrudeUp(hs, 0.004, { t: 0.0015, s: 0.0015, n: 2 }); hatchG.translate(0, T + 0.004, 0.18);
  const hatch = new THREE.Mesh(hatchG, M.hatch); root.add(hatch);
  /* hatch latches */
  for (const x of [-0.12, 0.12]) { const latch = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.006, 20), M.steel); latch.position.set(x, T + 0.011, 0.18 + hl - 0.03); root.add(latch); }

  /* carry handle: low arc between the hatch and the feet */
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.011, 10, 24, Math.PI), M.rubber);
  handle.position.set(0, T + 0.004, -0.17); handle.scale.set(1, 0.42, 1); root.add(handle);

  /* mast base plate */
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.012, 0.19), M.anod); plate.position.set(0, -0.004, MAST_Z); root.add(plate);

  /* mast */
  const mastM = new THREE.Mesh(mastGeometry(mastLen), M.carbon); mastM.position.set(0, 0, MAST_Z); mastM.castShadow = true; root.add(mastM);

  /* fuselage along z at the bottom of the mast */
  const fy = -mastLen - 0.006, fl = 0.66;
  const fus = new THREE.Mesh(lathe([[0, 0], [0.007, 0.01], [0.015, 0.05], [0.017, 0.2], [0.016, 0.42], [0.011, 0.6], [0.005, fl - 0.01], [0, fl]]), M.anod);
  fus.rotation.x = Math.PI / 2; fus.position.set(0, fy, MAST_Z + 0.24); /* lathe y -> -z after rotation: runs back from the nose */
  fus.castShadow = true; root.add(fus);

  /* front wing at the fuselage nose; rear stabiliser at the tail */
  const fw = new THREE.Mesh(wingGeometry(W), M.carbon); fw.position.set(0, fy - 0.004, MAST_Z + 0.24); fw.rotation.x = -0.035; fw.castShadow = true; root.add(fw);
  const stab = new THREE.Mesh(wingGeometry({ span: 0.4, chord: 0.085, sweep: 0.045, tc: 0.1, camber: -0.01, anhedral: -0.01, twist: 0 }), M.carbon);
  stab.position.set(0, fy + 0.002, MAST_Z + 0.24 - fl + 0.07); stab.rotation.x = 0.03; stab.castShadow = true; root.add(stab);

  /* motor pod on the mast, propeller at the back in a ring guard */
  const podY = fy + 0.2, podZ = MAST_Z + 0.14, podL = 0.34;
  const pod = new THREE.Mesh(lathe([[0, 0], [0.012, 0.006], [0.028, 0.03], [0.038, 0.08], [0.04, 0.2], [0.036, 0.29], [0.024, podL - 0.004], [0, podL]], 48), M.anod);
  pod.rotation.x = Math.PI / 2; pod.position.set(0, podY, podZ); pod.castShadow = true; root.add(pod);
  const propZ = podZ - podL - 0.03;
  const PS = 1.3; /* prop and guard drawn 30% over scale so the spin reads from the chase camera */
  const prop = new THREE.Group(); prop.position.set(0, podY, propZ); prop.scale.setScalar(PS); prop.name = 'propeller';
  const bladeM = new THREE.MeshPhysicalMaterial({ color: 0xff7a1a, roughness: 0.3, clearcoat: 0.8, metalness: 0.1, name: 'blade' });
  const hub = new THREE.Mesh(lathe([[0.026, 0.012], [0.026, 0], [0.022, -0.016], [0.012, -0.034], [0, -0.04]], 32), M.steel); hub.rotation.x = Math.PI / 2; prop.add(hub);
  /* three wide twisted blades (a paddle planform, pitched along the radius) */
  const bladeGeo = (() => {
    const nr = 10, nc = 8, pos = [], idx = [], R0 = 0.02, R1 = 0.088;
    for (let i = 0; i <= nr; i++) {
      const u = i / nr, r = R0 + (R1 - R0) * u, ch = 0.034 * Math.sin(Math.PI * (0.25 + u * 0.7)) + 0.012, pitch = 0.95 - u * 0.45;
      for (let j = 0; j <= nc; j++) {
        const v = j / nc - 0.5, c = v * ch, th = 0.0035 * (1 - (2 * v) ** 2);
        for (const side of [1, -1]) pos.push(c * Math.cos(pitch) - side * th * Math.sin(pitch), r, c * Math.sin(pitch) + side * th * Math.cos(pitch));
      }
    }
    const W = (nc + 1) * 2;
    for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) for (const sd of [0, 1]) {
      const a = i * W + j * 2 + sd, b = a + 2, c = a + W, d = c + 2;
      sd ? idx.push(a, b, c, b, d, c) : idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  })();
  for (let i = 0; i < 3; i++) { const blade = new THREE.Mesh(bladeGeo, bladeM); blade.rotation.z = i * Math.PI * 2 / 3; prop.add(blade); }
  /* spin blur: a soft disc with streaks, fading in with rpm (blades alone strobe at real speeds) */
  const blurTex = canvasTex(256, (g, s) => {
    const c = s / 2, gr = g.createRadialGradient(c, c, s * 0.08, c, c, s * 0.5);
    gr.addColorStop(0, 'rgba(255,150,60,0)'); gr.addColorStop(0.22, 'rgba(255,150,60,0.8)'); gr.addColorStop(0.8, 'rgba(255,200,130,0.75)'); gr.addColorStop(0.93, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 3; i++) { g.save(); g.translate(c, c); g.rotate(i * Math.PI * 2 / 3 + 1.0); g.fillStyle = 'rgba(0,0,0,0.5)'; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, c, 0, 1.1); g.fill(); g.restore(); }
  }, { srgb: true });
  const blur = new THREE.Mesh(new THREE.CircleGeometry(0.09, 40), new THREE.MeshBasicMaterial({ map: blurTex, color: new THREE.Color(2.2, 2.2, 2.2), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  blur.position.z = -0.002; blur.name = 'propBlur'; prop.add(blur);
  root.add(prop);
  /* slim ring guard (duct) with three struts to the pod */
  const duct = new THREE.Mesh(lathe([[0.094, -0.022], [0.098, -0.016], [0.099, 0.0], [0.098, 0.018], [0.095, 0.024], [0.092, 0.0], [0.092, -0.018], [0.094, -0.022]], 64), M.anod);
  duct.rotation.x = Math.PI / 2; duct.scale.setScalar(PS); duct.position.set(0, podY, propZ); duct.castShadow = true; root.add(duct);
  for (const a of [Math.PI / 2, -Math.PI / 6, Math.PI + Math.PI / 6]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.06 * PS + 0.012, 0.03), M.anod);
    strut.position.set(Math.cos(a) * 0.07 * PS, podY + Math.sin(a) * 0.07 * PS, propZ + 0.03); strut.rotation.z = a - Math.PI / 2; root.add(strut);
  }
  /* LED underglow strip along the rails */
  let glow = null;
  if (look.glow && look.glow !== 'none') {
    const gc = new THREE.Color(look.glow);
    const gm = new THREE.MeshBasicMaterial({ color: gc.clone().multiplyScalar(4), toneMapped: true });
    for (const sd of [-1, 1]) { const strip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.006, L * 0.7), gm); strip.position.set(sd * Wd * 0.4, 0.012, -0.02); root.add(strip); }
    glow = new THREE.PointLight(gc, 1.2, 3, 2); glow.position.set(0, -0.15, 0); root.add(glow);
  }

  root.traverse(o => { if (o.isMesh && o.name !== 'propBlur') { o.castShadow = true; o.receiveShadow = true; } });
  const dims = { boardLength: L, boardWidth: Wd, deckY: T, mastLength: mastLen, wingY: fy, wingZ: MAST_Z + 0.24, mastZ: MAST_Z, podY, wing: W };
  return { group: root, propeller: prop, blur, glow, dims, materials: M };
}
