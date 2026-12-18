// Islands, headlands and mountains in 3D: a ridged-noise heightfield with a radial falloff per landmass,
// shaded by height and slope with Poly Haven aerial scans (sand beaches, grass and scrub, bare rock,
// snow on alpine peaks). Landmass styles:
//   tropic  - white sand beach, green hills
//   rocky   - short beach, grassy slopes, rock ridges
//   alpine  - steep rock mountains with snow caps and dark forest at the foot
//   sandbar - a shallow sand bank just under the surface (lagoon): the wing can strike it
//   cliff   - a grassy headland that ends in sheer rock walls straight into the sea
// Also answers groundAt(x, z), the height of the land or sea floor, for collisions.
import * as THREE from 'three';

const tl = new THREE.TextureLoader();
const texCache = new Map();
function tex(name, srgb) {
  if (!texCache.has(name)) {
    const t = tl.load(`/assets/tex/${name}.webp`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; texCache.set(name, t);
  }
  return texCache.get(name);
}
/* eroded mountains baked by tools/erode.mjs: heights for the mesh and collisions, a world-space normal map (the
   landform's detail at any distance) and masks (R water flow, G sediment, B ridges), keyed by the land's seed */
let manifestP = null;
const bakeCache = new Map();
function manifest() { return manifestP || (manifestP = fetch('/assets/terrain/manifest.json').then(r => (r.ok ? r.json() : {})).catch(() => ({}))); }
async function loadBake(L) {
  const M = (await manifest())[L.seed];
  if (!M || Math.abs(M.x - L.x) > 0.01 || Math.abs(M.z - L.z) > 0.01) return null;
  if (!bakeCache.has(L.seed)) bakeCache.set(L.seed, (async () => {
    const img = await createImageBitmap(await (await fetch(`/assets/terrain/${L.seed}_h.png`)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data, n = img.width, H = new Float32Array(n * n);
    for (let k = 0; k < n * n; k++) H[k] = M.lo + ((d[k * 4] << 8) | d[k * 4 + 1]) / 65535 * (M.hi - M.lo);
    const t = (f) => { const x = tl.load(`/assets/terrain/${L.seed}_${f}.webp`); x.flipY = false; x.anisotropy = 8; x.wrapS = x.wrapT = THREE.ClampToEdgeWrapping; return x; };
    return { ...M, n, H, tN: t('n'), tM: t('m'), tA: t('a') };
  })());
  return bakeCache.get(L.seed);
}
/* sun shadow over a baked land (round 7d): every texel marches toward the level's sun over the heights; faces and
   valleys behind a ridge go into shade, so the mountain reads in big masses of light and shadow instead of only in
   fine lines (it looked like a pencil sketch). Soft edges from the closest miss of the ray. Cached per land and sun. */
function sunShadow(B, sd) {
  const key = sd.x.toFixed(3) + ',' + sd.y.toFixed(3) + ',' + sd.z.toFixed(3);
  B.tS = B.tS || new Map(); if (B.tS.has(key)) return B.tS.get(key);
  const n = B.n, H = B.H, cell = B.size / (n - 1), hl = Math.hypot(sd.x, sd.z) || 1e-6;
  const dx = sd.x / hl, dz = sd.z / hl, rise = Math.max(sd.y, 0.02) / hl * cell, top = B.hi;
  const at = (u, v) => {
    if (u < 0 || v < 0 || u > n - 1.001 || v > n - 1.001) return -1e9;
    const i = u | 0, j = v | 0, fu = u - i, fv = v - j, k = j * n + i;
    return H[k] * (1 - fu) * (1 - fv) + H[k + 1] * fu * (1 - fv) + H[k + n] * (1 - fu) * fv + H[k + n + 1] * fu * fv;
  };
  const S = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const h0 = H[j * n + i] + 1.5; let sh = 1, t = 1.5;
    while (true) {
      const ry = h0 + t * rise; if (ry > top) break;
      const u = i + dx * t, v = j + dz * t; if (u < 0 || v < 0 || u > n - 1 || v > n - 1) break;
      const d = ry - at(u, v);
      sh = Math.min(sh, d / Math.max(t * cell * 0.05, 3.0) + 0.5);   /* penumbra grows with distance to the occluder; bumps under ~3 m are left to the slope's own shading */
      if (sh <= 0) { sh = 0; break; }
      t += 0.7 + t * 0.08;
    }
    S[j * n + i] = Math.min(1, sh);
  }
  const out = new Uint8Array(n * n);   /* a light 3x3 blur: soft, not stair-stepped, edges */
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let a = 0, w = 0;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const u = i + x, v = j + y; if (u < 0 || v < 0 || u >= n || v >= n) continue; const ww = (x || y) ? 1 : 2; a += S[v * n + u] * ww; w += ww; }
    out[j * n + i] = Math.round(a / w * 255);
  }
  const tex = new THREE.DataTexture(out, n, n, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.needsUpdate = true;
  B.tS.set(key, tex); return tex;
}
/* deterministic value noise */
function hash(x, y, s) { let h = (x * 374761393 + y * 668265263 + s * 982451653) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function ridged(x, y, s, oct = 6) {
  let v = 0, a = 0.5, f = 1, w = 1;
  for (let o = 0; o < oct; o++) { let n = 1 - Math.abs(vnoise(x * f, y * f, s + o) * 2 - 1); n *= n * w; w = Math.min(1, n * 2); v += n * a; a *= 0.5; f *= 2.03; }
  return v;
}
function fbm(x, y, s, oct = 5) { let v = 0, a = 0.5, f = 1; for (let o = 0; o < oct; o++) { v += vnoise(x * f, y * f, s + o * 7) * a; a *= 0.5; f *= 2.1; } return v; }

const STYLE = {
  tropic: { ridge: 0.45, beach: 1, forest: 0.85, snow: 0, sharp: 1.3, tint: [1, 1, 1], ft: [0.42, 0.88, 0.32], mt: [0.92, 1.22, 0.45], tree: 0.66, fc: '#2f7426', mc: '#7cb236' },
  rocky: { ridge: 0.75, beach: 0.5, forest: 0.45, snow: 0, sharp: 1.1, tint: [0.95, 0.95, 0.92], ft: [0.42, 0.7, 0.34], mt: [1.0, 1.12, 0.52], tree: 0.45, fc: '#4a6e30', mc: '#8aa548' },
  alpine: { ridge: 1, beach: 0.15, forest: 0.6, snow: 1, sharp: 0.85, tint: [0.92, 0.94, 0.98], ft: [0.3, 0.62, 0.3], mt: [0.85, 1.2, 0.48], tree: 0.66, fc: '#4c9a30', mc: '#84c03a' },
  sandbar: { ridge: 0, beach: 1, forest: 0, snow: 0, sharp: 1, tint: [1, 1, 1] },
  cliff: { ridge: 0.55, beach: 0, forest: 0.6, snow: 0, sharp: 1.1, tint: [0.96, 0.95, 0.92] },
};

export { sunShadow };
export class Terrain {
  constructor() {
    this.group = new THREE.Group(); this.group.name = 'terrain'; this.lands = []; this.floor = null;
    this.hazeU = { uHazeCol: { value: new THREE.Color(0.7, 0.78, 0.85) }, uHazeK: { value: 0.00032 } };
  }
  /* aerial perspective: far land fades into the sky's horizon colour */
  setHaze(color, k) { this.hazeU.uHazeCol.value.copy(color); this.hazeU.uHazeK.value = k; }
  clear() { this.group.traverse(m => m.geometry?.dispose()); for (const L of this.lands) if (L.bake) { L.bake.tN.dispose(); L.bake.tM.dispose(); L.bake.tA.dispose(); } this.group.clear(); this.lands = []; this.floor = null; }
  /* height of one landmass at world (x, z); -Infinity outside it */
  landHeight(L, x, z) {
    const v = this.rawHeight(L, x, z);
    if (!this.pads?.length || !isFinite(v)) return v;
    /* level shelves cut into the land where a building stands (the lake hut): flat inside r, easing back to the
       natural ground over the next 3 m */
    let h = v;
    for (const [px, pz, pr, py] of this.pads) {
      const d = Math.hypot(x - px, z - pz); if (d >= pr + 3) continue;
      /* dead level only under the building (70 % of r); the rest of the shelf keeps a rocky, uneven top */
      const core = 1 - smooth(pr * 0.7, pr, d), bump = (fbm(x * 0.45, z * 0.45, 7) - 0.5) * 1.1 + (fbm(x * 1.7, z * 1.7, 9) - 0.5) * 0.35;
      h += (py + (1 - core) * bump - h) * (1 - smooth(pr, pr + 3, d));
    }
    return h;
  }
  rawHeight(L, x, z) {
    if (L.bake) {
      const B = L.bake, u = ((x - B.x) / B.size + 0.5) * (B.n - 1), v = ((z - B.z) / B.size + 0.5) * (B.n - 1);
      if (u < 0 || v < 0 || u > B.n - 1 || v > B.n - 1) return -Infinity;
      const i = Math.min(B.n - 2, u | 0), j = Math.min(B.n - 2, v | 0), fu = u - i, fv = v - j, k = j * B.n + i, H = B.H;
      const y = H[k] * (1 - fu) * (1 - fv) + H[k + 1] * fu * (1 - fv) + H[k + B.n] * (1 - fu) * fv + H[k + B.n + 1] * fu * fv;
      return y <= L.base + 0.01 ? -Infinity : y;
    }
    const dx = (x - L.x) / L.r, dz = (z - L.z) / L.r, d = Math.hypot(dx, dz * L.squash);
    if (d > 1.15) return -Infinity;
    const S = STYLE[L.style];
    const warp = fbm(dx * 2 + 9, dz * 2 - 4, L.seed) * 0.35;
    const fall = Math.max(0, 1 - Math.pow(Math.min(1, (d + warp * 0.5) / 1.0), S.sharp * 2));
    if (L.style === 'sandbar') return L.base + (L.h - L.base) * Math.pow(fall, 0.7) * (0.8 + 0.2 * fbm(dx * 6, dz * 6, L.seed));
    const r = ridged(dx * 2.2 + L.seed, dz * 2.2 - L.seed, L.seed) * S.ridge + fbm(dx * 3, dz * 3, L.seed + 3) * (1 - S.ridge * 0.6);
    if (L.style === 'cliff') {
      /* a rolling grass top that stops at a ragged rock wall: the wall line wanders (coves, buttresses) */
      const e = d + warp * 0.55 + (fbm(dx * 9, dz * 9, L.seed + 21) - 0.5) * 0.05;
      const top = L.h * (0.42 + 0.58 * Math.pow(Math.max(0, 1 - e / 0.9), 0.7) * (0.55 + 0.7 * r));
      const wall = 1 - smooth(0.84, 0.9, e);
      return L.base + (top - L.base) * wall + (1 - wall) * fbm(dx * 14, dz * 14, L.seed + 5) * 3;
    }
    const t = L.base + (L.h - L.base) * Math.pow(fall, 1.4) * (0.35 + 0.95 * r);
    /* a gentle shelf at the waterline (beaches, rock platforms): the slope near sea level is cut to a third */
    return t * (1 - (0.45 + 0.35 * S.beach) * Math.exp(-((t / 2.6) ** 2)));
  }
  groundAt(x, z) {
    let h = this.floor ?? -60;
    for (const L of this.lands) { const v = this.landHeight(L, x, z); if (v > h) h = v; }
    return h;
  }
  /* list: [x, z, radius, height, style, seed?, squash?] ; floor: sea floor depth (lagoon/reef) or null */
  async build(list, { floor = null, sky = null, pads = null, houses = null } = {}) {
    this.clear(); this.sky = sky; this.floor = floor; this.pads = pads ? [...pads] : []; this.sites = [];
    const mats = {};
    const mat = L => (L.bake ? this.material(L.style, L) : mats[L.style] || (mats[L.style] = this.material(L.style)));
    /* all landmasses first, so each mesh can step under the others where they overlap */
    for (const [x, z, r, h, style = 'rocky', seed = 1, squash = 1] of list) this.lands.push({ x, z, r, h, style, seed, squash, base: style === 'sandbar' ? (floor ?? -3) : -14 });
    await Promise.all(this.lands.map(async L => { if (L.r >= 300 && style0(L.style)) L.bake = await loadBake(L).catch(() => null); }));
    for (const H of houses || []) this.findSites(H);
    for (const [li, L] of this.lands.entries()) {
      if (L.bake) { this.tiles(L, li, mat(L)); continue; }
      const { x, z, r, h, style, seed } = L;
      const far = Math.hypot(x, z - 300) - r;
      const N = style === 'sandbar' ? 64 : style === 'cliff' ? 384 : far > 2500 ? 128 : far > 900 ? 192 : 256;
      const size = r * 2.3, pos = new Float32Array((N + 1) * (N + 1) * 3), blend = new Float32Array((N + 1) * (N + 1) * 4), idx = [];
      const H = new Float32Array((N + 1) * (N + 1));
      const others = this.lands.filter((o, k) => k !== li && Math.hypot(o.x - x, o.z - z) < (o.r * 1.15 + r * 1.2));
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const wx = x + (i / N - 0.5) * size, wz = z + (j / N - 0.5) * size;
        let y = this.landHeight(L, wx, wz); if (!isFinite(y)) y = L.base;
        /* where another landmass is higher (or level with it, by order) this one steps 0.8 m under it:
           two surfaces at the same height flicker against each other */
        for (const o of others) { const v = this.landHeight(o, wx, wz); if (isFinite(v) && (v > y || (v > y - 0.05 && this.lands.indexOf(o) < li))) y = Math.min(y, v - 0.8); }
        /* the same under a sea floor plane (lagoon): edges that reach the floor go just below it */
        if (floor != null && y < floor + 0.05) y = floor - 0.8;
        H[j * (N + 1) + i] = y; pos.set([wx, y, wz], (j * (N + 1) + i) * 3);
      }
      const S = STYLE[style], step = size / N;
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const k = j * (N + 1) + i, y = H[k];
        const hx = H[j * (N + 1) + Math.min(N, i + 1)] - H[j * (N + 1) + Math.max(0, i - 1)], hz = H[Math.min(N, j + 1) * (N + 1) + i] - H[Math.max(0, j - 1) * (N + 1) + i];
        const slope = Math.hypot(hx, hz) / (2 * step);
        const n = fbm(i * 0.11, j * 0.11, seed + 11);
        let sand = (1 - smooth(1.2 + S.beach * 3.5, 3 + S.beach * 6, y + n * 2)) * (1 - smooth(0.35, 0.7, slope)) * (S.beach > 0 ? 1 : 0.2);
        let snow = S.snow * smooth(h * 0.55, h * 0.72, y + n * h * 0.12) * (1 - smooth(0.9, 1.4, slope) * 0.6);
        let rock = smooth(0.45 - S.ridge * 0.1, 0.9, slope + n * 0.25) + S.ridge * 0.3 * smooth(h * 0.35, h * 0.6, y);
        let grass = Math.max(0, 1 - rock) * S.forest;
        if (style === 'sandbar') { sand = 1; rock = grass = snow = 0; }
        const tot = sand + grass + rock + snow + 1e-4;
        blend.set([sand / tot, grass / tot, rock / tot, snow / tot], k * 4);
      }
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
      /* crease: the change of slope across a cell (+ on ridges and edges, - in hollows), for crisp crevice and ridge lines */
      const cav = new Float32Array((N + 1) * (N + 1)), cell = size / N, W = N + 1;
      for (let j = 1; j < N; j++) for (let i = 1; i < N; i++) { const k = j * W + i; cav[k] = -(H[k - 1] + H[k + 1] + H[k - W] + H[k + W] - 4 * H[k]) / cell; }
      const g = new THREE.BufferGeometry(); g.setAttribute('aCav', new THREE.BufferAttribute(cav, 1));
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('blend', new THREE.BufferAttribute(blend, 4)); g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat(L)); m.receiveShadow = true; m.name = 'land-' + style;
      this.group.add(m);
    }
    return this;
  }
  /* building plots: walk in from the sea toward the land's centre (within an arc that faces `toward`), step a few
     metres past the shore, and keep spots whose footprint is nearly level and clear of other plots. Each plot becomes
     a pad (a level shelf cut into the ground) so the floor sits on the ground, never on stilts of air or sunk. */
  findSites({ model, land, n = 1, r = 7, toward = [0, 600], inset = [6, 30], arc = 1.4, seed = 1, face = 0, maxH = null }) {
    const L = this.lands[land]; if (!L) return;
    let st = (seed * 9301 + land * 49297) % 233280; const R = () => ((st = (st * 9301 + 49297) % 233280) / 233280);
    const a0 = Math.atan2(toward[1] - L.z, toward[0] - L.x), found = [];
    const g = (x, z) => { let h = -60; for (const o of this.lands) { const v = this.landHeight(o, x, z); if (v > h) h = v; } return h; };
    for (let k = 0; k < 600 && found.length < n; k++) {
      const a = a0 + (R() - 0.5) * arc, ca = Math.cos(a), sa = Math.sin(a);
      let d = L.r * 1.2, x = 0, z = 0;
      for (; d > 0; d -= 2) { x = L.x + ca * d; z = L.z + sa * d; if (g(x, z) > 1.2) break; }
      if (d <= 0) continue;
      const inl = r + inset[0] + R() * (inset[1] - inset[0]); x -= ca * inl; z -= sa * inl;
      let lo = Infinity, hi = -Infinity;
      for (let q = 0; q < 9; q++) { const qa = q * Math.PI / 4, qr = q === 8 ? 0 : r; const y = g(x + Math.cos(qa) * qr, z + Math.sin(qa) * qr); lo = Math.min(lo, y); hi = Math.max(hi, y); }
      if (lo < 2.2 || hi - lo > Math.max(1.6, r * 0.6) || (maxH != null && hi > maxH)) continue;   /* a hillside plot becomes a shelf cut into the slope */
      if ([...this.pads].some(p => Math.hypot(p[0] - x, p[1] - z) < p[2] + r + 6)) continue;
      const py = (lo + hi) / 2 + 0.15;
      this.pads.push([x, z, r, py]);
      /* the front looks out to sea, more or less (yaw: model +z toward the water) */
      found.push({ model, x, z, y: py, yaw: Math.atan2(ca, sa) + face + (R() - 0.5) * 0.5 });
    }
    this.sites.push(...found);
  }
  /* an eroded land as 4 x 4 tiles, each with three detail levels picked by distance (THREE.LOD): near tiles at the
     bake's own spacing, so ridges and gullies have real silhouettes instead of long straight facets; far tiles at a
     quarter. A skirt hangs from every tile edge so neighbours at different levels never show a crack. */
  tiles(L, li, material) {
    const T = 4, C = 96, NF = T * C, size = L.r * 2.3, step = size / NF;
    const others = this.lands.filter((o, k) => k !== li && Math.hypot(o.x - L.x, o.z - L.z) < (o.r * 1.15 + L.r * 1.2));
    const H = new Float32Array((NF + 1) * (NF + 1));
    for (let j = 0; j <= NF; j++) for (let i = 0; i <= NF; i++) {
      const wx = L.x + (i / NF - 0.5) * size, wz = L.z + (j / NF - 0.5) * size;
      let y = this.landHeight(L, wx, wz); if (!isFinite(y)) y = L.base;
      for (const o of others) { const v = this.landHeight(o, wx, wz); if (isFinite(v) && (v > y || (v > y - 0.05 && this.lands.indexOf(o) < li))) y = Math.min(y, v - 0.8); }
      if (this.floor != null && y < this.floor + 0.05) y = this.floor - 0.8;
      H[j * (NF + 1) + i] = y;
    }
    const tileGeo = (ti, tj, st) => {
      const n = C / st, pos = [], idx = [], at = (i, j) => H[(tj * C + j * st) * (NF + 1) + ti * C + i * st];
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(L.x + ((ti * C + i * st) / NF - 0.5) * size, at(i, j), L.z + ((tj * C + j * st) / NF - 0.5) * size);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
      /* skirt: a copy of the edge ring lowered by a few metres, stitched to the edge (both windings: seen from either side) */
      const ring = [];
      for (let i = 0; i <= n; i++) ring.push(i);
      for (let j = 1; j <= n; j++) ring.push(j * (n + 1) + n);
      for (let i = n - 1; i >= 0; i--) ring.push(n * (n + 1) + i);
      for (let j = n - 1; j >= 1; j--) ring.push(j * (n + 1));
      const drop = 6 + st * 5, base = pos.length / 3;
      ring.forEach(k => pos.push(pos[k * 3], pos[k * 3 + 1] - drop, pos[k * 3 + 2]));
      for (let q = 0; q < ring.length; q++) { const a = ring[q], b = ring[(q + 1) % ring.length], c = base + q, d = base + (q + 1) % ring.length; idx.push(a, c, b, b, c, d, a, b, c, b, d, c); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('blend', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 4), 4));
      g.setAttribute('aCav', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
      g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
      return g;
    };
    const tsz = size / T;
    for (let tj = 0; tj < T; tj++) for (let ti = 0; ti < T; ti++) {
      /* tiles that are all under the sea are skipped */
      let top = -Infinity;
      for (let j = 0; j <= C; j += 4) for (let i = 0; i <= C; i += 4) top = Math.max(top, H[(tj * C + j) * (NF + 1) + ti * C + i]);
      if (top < -2) continue;
      const lod = new THREE.LOD();
      [[1, 0], [2, 700 + tsz * 0.5], [4, 1900 + tsz * 0.5]].forEach(([st, d]) => {
        const m = new THREE.Mesh(tileGeo(ti, tj, st), material); m.receiveShadow = true; m.name = 'land-' + L.style;
        /* the geometry is in world space: the LOD measures from its own position, so put that at the tile's centre */
        const cx = L.x + ((ti + 0.5) / T - 0.5) * size, cz = L.z + ((tj + 0.5) / T - 0.5) * size;
        m.position.set(-cx, 0, -cz); lod.position.set(cx, 0, cz);
        lod.addLevel(m, d);
      });
      this.group.add(lod);
    }
  }
  material(style, L = null) {
    const S = STYLE[style], B = L?.bake;
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, color: new THREE.Color(...S.tint), fog: false, envMapIntensity: 1.5 });  /* own capped haze below, no scene fog on top */
    const u = {
      tSand: { value: tex('aerial_beach_01_diff', true) }, tGrass: { value: tex('aerial_grass_rock_diff', true) }, tRock: { value: tex('aerial_rocks_02_diff', true) }, tSnow: { value: tex('snow_field_aerial_diff', true) },
      nRock: { value: tex('aerial_rocks_02_nor') }, nGrass: { value: tex('aerial_grass_rock_nor') },
      /* sea-cliff walls: a layered cliff scan on the steep faces (Poly Haven cliff_side) and heath on the tops */
      tCliff: { value: tex('cliff_side_diff', true) }, nCliff: { value: tex('cliff_side_nor') }, uCliff: { value: style === 'cliff' ? 1 : 0 },
      /* baked lands: normal map and masks over the land's square; uBox = x, z, size, on; uSnow = snow on, snow line / grass top (m), forest */
      tBN: { value: B ? B.tN : null }, tBM: { value: B ? B.tM : null }, tBA: { value: B ? B.tA : null }, tBS: { value: B && this.sky ? sunShadow(B, this.sky.sunDir) : null }, uBS: { value: B && this.sky ? 1 : 0 },
      /* vegetation palette per style: forest and meadow tints on the grass scan, treeline (fraction of the snow line) */
      uFT: { value: new THREE.Vector3(...(S.ft || [0.45, 0.62, 0.4])) }, uMT: { value: new THREE.Vector3(...(S.mt || [0.95, 1.1, 0.62])) },
      /* round 7c-2: true greens (the grass scan averages brown; tinting it only ever gave olive): its light and dark detail on these */
      uFC: { value: new THREE.Color(S.fc || '#3c6a2c') }, uMC: { value: new THREE.Color(S.mc || '#6f9a3a') }, uVeg: { value: new THREE.Vector4(0, 0, 0, S.tree ?? 0.6) },
      uBox: { value: new THREE.Vector4(B ? B.x : 0, B ? B.z : 0, B ? B.size : 1, B ? 1 : 0) },
      uSnow: { value: new THREE.Vector3(S.snow, L ? (S.snow ? L.h * 0.58 : L.h * 1.3) : 1, S.forest) },
    };
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, u, this.hazeU);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 blend; attribute float aCav; varying vec4 vBlend; varying vec3 vWP; varying vec3 vWN; varying float vCav;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBlend = blend; vCav = aCav; vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tSand, tGrass, tRock, tSnow, nRock, nGrass, tBN, tBM, tBA, tBS, tCliff, nCliff; uniform float uCliff, uBS; uniform vec3 uFT, uMT, uFC, uMC; uniform vec4 uVeg; uniform vec4 uBox; uniform vec3 uSnow; uniform vec3 uHazeCol; uniform float uHazeK; varying vec4 vBlend; varying vec3 vWP; varying vec3 vWN; varying float vCav;\nvec4 tp3(sampler2D t, vec3 p, vec3 w) { return texture2D(t, p.zy) * w.x + texture2D(t, p.xz) * w.y + texture2D(t, p.xy) * w.z; }')
        .replace('#include <map_fragment>', `
          vec2 wuv = vWP.xz;
          float sunSh = 1.0;   /* the baked sun shadow, applied to the sun alone in the light loop */
          float camD = length(vWP - cameraPosition), nearK = 1.0 - smoothstep(35.0, 240.0, camD);   /* close-up detail */
          /* baked lands: the landform's normal and masks, per pixel (the mesh is coarser than the bake) */
          vec3 nB = vec3(0.0, 1.0, 0.0), mB = vec3(0.0); float curv = vCav, vegK = 0.0, crownN = 0.5;
          if (uBox.w > 0.5) {
            vec2 buv = (vWP.xz - uBox.xy) / uBox.z + 0.5;
            vec3 tn = texture2D(tBN, buv).rgb * 2.0 - 1.0; { vec3 tn2 = texture2D(tBN, buv, 2.0).rgb * 2.0 - 1.0; float fr = smoothstep(900.0, 3200.0, camD); tn = mix(tn, tn2, 0.3 * (1.0 - fr)); float rg = 1.15 + 0.75 * fr; nB = normalize(vec3(tn.r * rg, tn.b, tn.g * rg)); }   /* relief a little stronger: faces separate into light and shade */
            /* where the mesh itself stands much steeper than the bake says (a tall sea wall inside a texel or two of the
               bake), trust the mesh: the wall reads as bedded rock, not as a smooth green slope */
            { vec3 fN = normalize(cross(dFdx(vWP), dFdy(vWP))); fN *= sign(fN.y + 1e-4); float wm = smoothstep(0.12, 0.32, nB.y - fN.y); nB = normalize(mix(nB, fN, wm)); }   /* the triangle's own normal: vertex normals smooth a wall into its top and foot */
            mB = texture2D(tBM, buv).rgb;
            if (uBS > 0.5) sunSh = mix(0.06, 1.0, texture2D(tBS, buv).r);
            vec2 ts = max(1.5 / vec2(textureSize(tBN, 0)), fwidth(buv) * 1.5);
            curv = (texture2D(tBN, buv + vec2(ts.x, 0.0)).r - texture2D(tBN, buv - vec2(ts.x, 0.0)).r + texture2D(tBN, buv + vec2(0.0, ts.y)).g - texture2D(tBN, buv - vec2(0.0, ts.y)).g) * 2.0;
          }
          vec3 gN = uBox.w > 0.5 ? nB : normalize(vWN);
          /* two scales of each scan so tiling breaks up at distance */
          vec3 cS = mix(texture2D(tSand, wuv * 0.045).rgb, texture2D(tSand, wuv * 0.006).rgb, 0.4);
          vec3 cG = mix(texture2D(tGrass, wuv * 0.02).rgb, texture2D(tGrass, wuv * 0.0031).rgb, 0.5);
          /* rock is mapped from three sides so cliffs show strata instead of streaks */
          vec3 an = abs(gN); an = pow(an, vec3(4.0)); an /= an.x + an.y + an.z;
          vec3 cR = (texture2D(tRock, wuv * 0.018).rgb * 0.5 + texture2D(tRock, wuv * 0.0027).rgb * 0.5) * an.y
                  + (texture2D(tRock, vWP.zy * vec2(0.018, 0.03)).rgb * 0.6 + texture2D(tRock, vWP.zy * 0.004).rgb * 0.4) * an.x
                  + (texture2D(tRock, vWP.xy * vec2(0.018, 0.03)).rgb * 0.6 + texture2D(tRock, vWP.xy * 0.004).rgb * 0.4) * an.z;
          /* rock with life in it: warm and cool patches at the scale of a whole slope, layered strata, dark water
             streaks down the steep faces, lichen and grass on the ledges, and more contrast in the scan itself */
          {
            float m1 = texture2D(tGrass, wuv * 0.00042 + 0.17).g, m2 = texture2D(tRock, wuv * 0.0021 + 0.61).r;
            float strata = 0.5 + 0.5 * sin(vWP.y * 0.11 + (m2 - 0.5) * 6.0 + vWP.x * 0.004);
            vec3 rt = mix(vec3(0.84, 0.88, 0.97), vec3(1.1, 0.97, 0.82), smoothstep(0.3, 0.7, m1)) * mix(0.93, 1.05, strata);
            float ledge = smoothstep(0.55, 0.85, gN.y);
            rt = mix(rt, vec3(0.86, 1.0, 0.72), ledge * 0.4 * (1.0 - vBlend.w));
            float lr = dot(cR, vec3(0.333));
            cR = max(mix(vec3(lr), cR, 1.35), 0.0) * rt;
            cG *= mix(vec3(0.88, 1.02, 0.8), vec3(1.06, 1.0, 0.84), smoothstep(0.35, 0.65, m2));
          }
          /* sea cliffs: the walls are the layered cliff scan (two scales, the beds a little wavy), weathered toward a
             warm grey, darker and wetter near the sea; the tops are
             coastal heath: grass broken by heather, gorse and bare earth patches */
          float wallW = 0.0;
          if (uCliff > 0.5) {
            wallW = smoothstep(0.35, 0.65, 1.0 - gN.y);
            float wob = (texture2D(tGrass, wuv * 0.004).g - 0.5) * 6.0;
            vec2 sx = vec2(vWP.z, vWP.y + wob) / 11.0, sz = vec2(vWP.x, vWP.y + wob) / 11.0;
            vec3 cx = texture2D(tCliff, sx).rgb * 0.62 + texture2D(tCliff, sx * 0.27 + 0.3).rgb * 0.38;
            vec3 cz = texture2D(tCliff, sz).rgb * 0.62 + texture2D(tCliff, sz * 0.27 + 0.3).rgb * 0.38;
            float ax = an.x / max(an.x + an.z, 1e-3);
            vec3 cc = mix(cz, cx, ax);
            float lc = dot(cc, vec3(0.333));
            cc = mix(vec3(lc), cc, 0.36) * vec3(1.06, 1.0, 0.92) * 1.18;
            cc *= mix(0.62, 1.0, smoothstep(0.5, 6.0, vWP.y));                                   /* wet foot */
            cR = mix(cR, cc, wallW);
            float h1 = texture2D(tGrass, wuv * 0.006 + 0.4).g, h2 = texture2D(tRock, wuv * 0.011 + 0.7).r, h3 = texture2D(tGrass, wuv * 0.025).r;
            cG = mix(cG, cG * vec3(0.95, 0.72, 0.85), smoothstep(0.55, 0.7, h1) * 0.7);               /* heather */
            cG = mix(cG, cG * vec3(1.35, 1.2, 0.55), smoothstep(0.62, 0.75, h2) * 0.6);               /* gorse */
            cG = mix(cG, cG * vec3(1.05, 0.9, 0.75), smoothstep(0.6, 0.8, h3) * 0.4);                /* bare earth */
          }
          /* crags: the layered rock scan on the steep faces of every other land, at two scales (26 m and 110 m) so the
             faces read as broken, bedded rock from the course and from across the bay; cool granite grey where it
             snows, warmer elsewhere, with more contrast than the aerial scan */
          float cragW = 0.0, cragA = 0.0;
          if (uCliff < 0.5) {
            cragW = smoothstep(0.28, 0.58, 1.0 - gN.y);
            float wob = (texture2D(tGrass, wuv * 0.003).g - 0.5) * 16.0;
            vec2 sx = vec2(vWP.z, vWP.y + wob) / 26.0, sz = vec2(vWP.x, vWP.y + wob) / 26.0;
            vec3 a3 = abs(gN); cragA = a3.x / max(a3.x + a3.z, 1e-3);
            vec3 cc = mix(texture2D(tCliff, sz).rgb * 0.6 + texture2D(tCliff, sz * 0.236 + 0.37).rgb * 0.4,
                          texture2D(tCliff, sx).rgb * 0.6 + texture2D(tCliff, sx * 0.236 + 0.37).rgb * 0.4, cragA);
            float lc = dot(cc, vec3(0.333));
            cc = uSnow.x > 0.5 ? mix(vec3(lc), cc, 0.62) * vec3(1.05, 0.99, 0.92) : mix(vec3(lc), cc, 0.4) * vec3(1.02, 0.99, 0.94);
            cc = max(cc - lc + (lc - 0.36) * 1.25 + 0.5, 0.0);                      /* crisp darks, bright faces */
            /* colour in the rock: rusty iron stains and ochre bands, pale granite, green-grey lichen, in patches */
            float q1 = texture2D(tGrass, wuv * 0.0016 + 0.53).g, q2 = texture2D(tRock, vec2(wuv.x + vWP.y * 0.7, wuv.y) * 0.0042 + 0.11).r;
            cc *= mix(vec3(1.0), vec3(1.16, 0.97, 0.8), smoothstep(0.5, 0.72, q1) * 0.85);
            cc *= mix(vec3(1.0), vec3(1.1, 1.06, 0.96), smoothstep(0.55, 0.75, q2));
            cc = mix(cc, cc * vec3(0.9, 1.08, 0.88), smoothstep(0.35, 0.15, q2) * 0.6);
            /* warm brown-olive low on the mountain, cooler blue-grey granite toward the summit */
            float alt = uSnow.x > 0.5 ? clamp(vWP.y / max(uSnow.y, 1.0), 0.0, 1.5) : 0.0;
            cc *= mix(vec3(1.05, 1.0, 0.93), vec3(0.99, 0.99, 1.02), smoothstep(0.15, 0.95, alt));
            cR = mix(cR, cc * dot(cR, vec3(0.333)) / max(dot(cc, vec3(0.333)), 0.05) * 0.5 + cc * 0.5, cragW * (uSnow.x > 0.5 ? 0.72 : 0.5));
          }
          /* breaks up the big flat colour fields: soft light and dark patches at two scales */
          float patchN = texture2D(tGrass, wuv * 0.0007).g * 0.6 + texture2D(tRock, wuv * 0.0013 + 0.3).r * 0.4;
          vec3 cN = texture2D(tSnow, wuv * 0.01).rgb * 1.08;
          vec4 bw = vBlend;
          /* baked (eroded) lands: the surface is chosen per pixel from the landform: snow lies on the gentler
             slopes and in the gullies above the snow line, ridges and steep faces are bare rock, sediment fans are
             pale scree, forest and grass below; gullies are shaded darker and ridges catch the light */
          /* baked (eroded) lands, layered the way real mountains read (round 7c): sand at the shore, dense forest on the
             lower slopes (higher up the gullies, lower on the ridges, a ragged treeline), bright meadow on the gentler
             ground above it, bare rock only on the steep faces and high ridges (dark water streaks down them), pale
             scree under the faces, and snow on top */
          if (uBox.w > 0.5) {
            /* zones (grass, rock, snow) follow the broad shape of the mountain: the slope of a smoothed normal (about 12-25 m).
               Per-gully zones striped every face green, brown and white (round 7e) */
            vec2 zuv = (vWP.xz - uBox.xy) / uBox.z + 0.5; vec3 zt = texture2D(tBN, zuv, 3.5).rgb * 2.0 - 1.0; mB = mix(mB, texture2D(tBM, zuv, 3.5).rgb, 0.85);
            float slope = 1.0 - normalize(vec3(zt.r, zt.b, zt.g)).y, nz = texture2D(tRock, wuv * 0.0019).r - 0.5, nz2 = texture2D(tGrass, wuv * 0.0045).g - 0.5;
            float nz3 = texture2D(tRock, wuv * 0.013 + 0.29).r - 0.5;
            float sand = (1.0 - smoothstep(1.5, 4.5, vWP.y + nz * 3.0)) * (1.0 - smoothstep(0.18, 0.4, slope));
            float se = vWP.y - uSnow.y + nz * 140.0 + nz3 * 36.0 + mB.r * 45.0 + mB.g * 30.0 - mB.b * 30.0, sw = max(5.0, fwidth(se) * 1.5);
            float sl = slope + nz2 * 0.15 + nz3 * 0.08 - clamp(curv, -0.3, 0.3) * 0.08, slw = max(0.035, fwidth(sl) * 1.5);
            float sMax = 0.68 + 0.14 * smoothstep(0.0, 220.0, se);   /* high up the cap holds on steeper ground: summits read white, not streaked */
            float snow = uSnow.x * smoothstep(-sw, sw, se) * (1.0 - smoothstep(sMax - slw, sMax + slw, sl));
            /* vegetation reaches higher in the gullies, stops lower on ridges; steep faces stay bare */
            float tl = uSnow.y * uVeg.w, te = vWP.y - tl + nz * 120.0 + nz3 * 30.0 - mB.r * 70.0 + mB.b * 50.0, tw = max(18.0, fwidth(te) * 1.5);
            float vs = slope + nz2 * 0.2 + nz3 * 0.1, vsw = max(0.04, fwidth(vs) * 1.5);
            float forest = (1.0 - smoothstep(-tw, tw, te)) * (1.0 - smoothstep(0.72 - vsw, 0.72 + vsw, vs));
            float meadow = (1.0 - forest) * (1.0 - smoothstep(0.58 - vsw, 0.58 + vsw, vs)) * (1.0 - smoothstep(uSnow.y * 0.75, uSnow.y * 1.05, vWP.y + nz * 90.0));
            float veg = clamp(forest + meadow, 0.0, 1.0) * uSnow.z;
            /* rock outcrops and bands break up the steep grass (a 50-degree slope under one smooth green read as velvet) */
            float oc = tp3(tRock, vWP * 0.0062 + 0.47, an).r * 0.65 + tp3(tGrass, vWP * 0.021 + 0.83, an).g * 0.35;
            float band = 0.5 + 0.5 * sin(vWP.y * 0.09 + oc * 5.0);
            float outcrop = smoothstep(0.5, 0.62, oc * 0.85 + band * 0.06 + slope * 0.3) * smoothstep(0.34, 0.54, slope);
            veg *= 1.0 - outcrop * 0.8;
            bw = vec4(sand, veg * (1.0 - sand) * (1.0 - snow), 0.0, snow);
            bw.z = max(0.0, 1.0 - bw.x - bw.y - bw.w);
            /* forest: the aerial grass scan pushed to the style's canopy green, in clumps of crowns and darker hollows */
            vec3 vw = pow(abs(nB), vec3(3.0)); vw /= vw.x + vw.y + vw.z;   /* three-sided mapping: a top-down map smears into downward streaks on steep slopes */
            float cl = tp3(tRock, vWP * 0.055 + 0.13, vw).r, cl2 = tp3(tGrass, vWP * 0.013 + 0.41, vw).g, cl3 = tp3(tRock, vWP * 0.021 + 0.57, vw).r;
            float gl = clamp(dot(mix(tp3(tGrass, vWP * 0.02, vw).rgb, tp3(tGrass, vWP * 0.0031, vw).rgb, 0.5), vec3(0.299, 0.587, 0.114)) / 0.125, 0.65, 1.35);   /* the scan's own light and dark, around 1; capped (its bright rocks and flowers glittered) */
            vec3 cF = uFC * mix(0.75, 1.2, gl) * mix(0.72, 1.3, smoothstep(0.25, 0.75, cl)) * mix(0.8, 1.15, cl3);   /* crowns and gaps, stands */
            vec3 cM = uMC * mix(0.8, 1.2, gl) * mix(0.82, 1.15, cl2) * mix(0.9, 1.08, cl3);
            cM = mix(cM, cM * vec3(1.12, 1.0, 0.7), smoothstep(0.62, 0.8, cl2) * 0.5);                       /* drier patches */
            /* texture that still reads from 1-3 km (the 18 m crown grain is gone by then and the green went flat): stands of
               darker fir, canopy mottling at 80 m and 300 m, sunlit and dry patches in the meadow */
            {
              float t1 = tp3(tRock, vWP * 0.012 + 0.21, vw).r, t2 = tp3(tGrass, vWP * 0.0036 + 0.63, vw).g, t3 = tp3(tRock, vWP * 0.0044 + 0.77, vw).r;
              float ta = texture2D(tGrass, vec2(0.5), 14.0).g, tb = texture2D(tRock, vec2(0.5), 14.0).r;
              float m80 = clamp(t1 / max(tb, 0.02) - 1.0, -0.6, 0.6), m300 = clamp(t2 / max(ta, 0.02) - 1.0, -0.6, 0.6), st = smoothstep(-0.12, 0.18, t3 / max(tb, 0.02) - 1.0);
              float m30 = clamp(dot(tp3(tGrass, vWP * 0.033 + 0.52, vw).rgb, vec3(0.333)) / max(dot(texture2D(tGrass, vec2(0.5), 14.0).rgb, vec3(0.333)), 0.02) - 1.0, -0.6, 0.6);   /* the grass scan's own tufts and bare spots at 30 m */
              cF *= 1.0 + m30 * 0.4; cM *= 1.0 + m30 * 0.6;
              float m700 = clamp(tp3(tRock, vWP * 0.0015 + 0.39, vw).r / max(tb, 0.02) - 1.0, -0.6, 0.6); cF *= (1.0 + m80 * 0.55) * (1.0 + m300 * 0.4) * (1.0 + m700 * 0.45);
              cF = mix(cF, cF * vec3(0.5, 0.72, 0.62), st * 0.75);                 /* fir stands: darker, bluer */
              cM *= (1.0 + m80 * 0.55) * (1.0 + m300 * 0.45) * (1.0 + m700 * 0.35);
              cM = mix(cM, cM * vec3(1.25, 1.08, 0.6), smoothstep(0.1, 0.4, m300) * 0.6);   /* sun-dried grass */
            }
            crownN = cl;
            cG = mix(cM, cF, forest / max(forest + meadow, 1e-3));
            /* water streaks down the faces and darker, wetter rock low down */
            float hz = cragA > 0.5 ? vWP.z : vWP.x;
            float st = texture2D(tRock, vec2(hz * 0.045, vWP.y * 0.0035) + 0.21).r;
            cR *= mix(1.0, mix(0.93, 1.04, st), smoothstep(0.35, 0.6, slope));
            /* scree: sediment on the gentler ground under the faces, a paler broken grey */
            float scree = mB.g * (1.0 - smoothstep(0.45, 0.7, slope)) * (1.0 - snow);
            cR = mix(cR, vec3(dot(cR, vec3(0.333))) * vec3(1.18, 1.15, 1.1), scree * 0.3);
            bw.z += bw.y * scree * 0.12; bw.y *= 1.0 - scree * 0.12;
            vegK = bw.y * (0.4 + 0.6 * forest / max(forest + meadow, 1e-3));
          }
          else if (uCliff < 0.5) { float cl = texture2D(tRock, wuv * 0.055 + 0.13).r; cG = mix(uMC, uFC, 0.45) * mix(0.85, 1.15, clamp(dot(cG, vec3(0.299, 0.587, 0.114)) / 0.125, 0.65, 1.35)) * mix(0.6, 1.25, cl); vegK = bw.y * 0.7; crownN = cl; }   /* small islands: the same greens */
          /* wet sand and darker rock at the waterline */
          float wetLine = 1.0 - smoothstep(-0.2, 0.9, vWP.y);
          cS *= mix(1.0, 0.62, wetLine);
          /* swash: a lace of white foam left on the shore just above the waterline */
          float laceN = texture2D(tRock, wuv * 0.11).r;
          float lace = smoothstep(-0.25, 0.05, vWP.y) * (1.0 - smoothstep(0.15, 0.6, vWP.y + (laceN - 0.5) * 0.5)) * smoothstep(0.3, 0.6, laceN + 0.15);
          diffuseColor.rgb *= (cS * bw.x + cG * bw.y + cR * bw.z + cN * bw.w) * (0.78 + patchN * 0.5);
          if (uBox.w > 0.5) diffuseColor.rgb *= mix(1.0, mix(0.93, 0.74, smoothstep(900.0, 3200.0, camD)), mB.r * smoothstep(0.12, 0.4, 1.0 - nB.y) * (1.0 - bw.w * 0.6));
          /* creases: crevices and gullies dark, ridge and ledge edges catching the light: the crisp lines that read at range */
          {
            float ck = clamp(curv * (uBox.w > 0.5 ? 2.0 : 2.2), -1.0, 1.0) * (1.0 - bw.x) * smoothstep(1.0, 4.0, vWP.y);
            diffuseColor.rgb *= mix(1.0, uBox.w > 0.5 ? 0.96 : 0.82, max(-ck, 0.0) * (1.0 - bw.w * 0.7)) * (1.0 + max(ck, 0.0) * (uBox.w > 0.5 ? 0.0 : 0.12));
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95), lace * 0.85);
          /* punch (round 7d): close up, the scans' own fine grain at 6-9 m repeats (the broad layers alone went soft and
             muddy near the course); everywhere, a little more saturation and contrast so the land reads vivid and crisp */
          if (nearK > 0.0) {
            float dg = dot(tp3(tGrass, vWP * 0.16 + 0.31, an).rgb, vec3(0.333)), dr = dot(tp3(tRock, vWP * 0.11 + 0.17, an).rgb, vec3(0.333));
            float ga = dot(texture2D(tGrass, vec2(0.5), 14.0).rgb, vec3(0.333)), ra = dot(texture2D(tRock, vec2(0.5), 14.0).rgb, vec3(0.333));   /* each scan's mean (its last mip) */
            float det = (dg / max(ga, 0.02) - 1.0) * bw.y * 0.55 + (dr / max(ra, 0.02) - 1.0) * bw.z * 0.5;
            diffuseColor.rgb *= 1.0 + clamp(det, -0.45, 0.45) * nearK;
          }
          {
            float lu = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
            float farK = smoothstep(300.0, 2500.0, camD);   /* more at range, where the haze takes colour out */
            diffuseColor.rgb = max(mix(vec3(lu), diffuseColor.rgb, 1.32 + 0.18 * farK) * mix(0.88, 1.1, smoothstep(0.02, 0.22, lu)), 0.0);
          }
          #if defined(TDBG) && TDBG >= 5
          diffuseColor.rgb = vec3(0.6);
          #endif
        `)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (uBox.w > 0.5) normal = normalize((viewMatrix * vec4(nB, 0.0)).xyz);   /* the eroded landform's own normal, finer than the mesh */
          {
            vec3 nr = texture2D(nRock, vWP.xz * 0.018).xyz * 2.0 - 1.0, ng = texture2D(nGrass, vWP.xz * 0.02).xyz * 2.0 - 1.0;
            /* fine bumps fade out with distance: far slopes would otherwise glitter as the bumps alias */
            float nf = 1.0 - smoothstep(250.0, 1300.0, length(vWP - cameraPosition));
            vec3 tn = normalize(mix(vec3(0.0, 0.0, 1.0), nr, bw.z * 0.8 * nf) + vec3(ng.xy * bw.y * 0.6 * nf, 0.0));
            if (nearK > 0.0) {   /* fine relief close up: tufts, stones and cracks at 6-9 m repeats */
              vec3 ng2 = texture2D(nGrass, vWP.xz * 0.16 + 0.31).xyz * 2.0 - 1.0, nr2 = texture2D(nRock, vWP.xz * 0.11 + 0.17).xyz * 2.0 - 1.0;
              tn = normalize(tn + vec3(ng2.xy * bw.y * 0.7 + nr2.xy * bw.z * 0.6, 0.0) * nearK);
            }
            if (uCliff > 0.5 && wallW > 0.0) {
              float wob = (texture2D(tGrass, vWP.xz * 0.004).g - 0.5) * 6.0;
              vec3 a3 = abs(gN); float ax = a3.x / max(a3.x + a3.z, 1e-3);
              vec3 nc = mix(texture2D(nCliff, vec2(vWP.x, vWP.y + wob) / 11.0).xyz, texture2D(nCliff, vec2(vWP.z, vWP.y + wob) / 11.0).xyz, ax) * 2.0 - 1.0;
              tn = normalize(mix(tn, nc, wallW * 0.9 * nf));
            }
            /* crowns: forest and scrub stand up in relief (bump from the clump pattern, ~4 m tall), lit by the sun, so the
               green reads as trees at any range instead of a flat smear */
            /* the slope of the crown pattern from the texture itself at a fixed 3 m spacing (screen-space dFdx works per
               2x2 pixel block and shimmered as the camera moved) */
            #ifndef NOCROWN
            if (vegK > 0.01) {
              const float e = 3.0; vec2 q = vWP.xz * 0.055 + 0.13;
              float gx = texture2D(tRock, q + vec2(e * 0.055, 0.0)).r - texture2D(tRock, q - vec2(e * 0.055, 0.0)).r;
              float gz = texture2D(tRock, q + vec2(0.0, e * 0.055)).r - texture2D(tRock, q - vec2(0.0, e * 0.055)).r;
              vec3 tilt = vec3(-gx, 0.0, -gz) * (4.0 / (2.0 * e)) * vegK * gN.y * gN.y;   /* the top-down crown pattern only where the ground is not steep */
              normal = normalize(normal + (viewMatrix * vec4(tilt, 0.0)).xyz);
            }
            #endif
            if (cragW > 0.0) {
              float wob = (texture2D(tGrass, vWP.xz * 0.003).g - 0.5) * 16.0;
              vec3 nc = mix(texture2D(nCliff, vec2(vWP.x, vWP.y + wob) / 26.0).xyz, texture2D(nCliff, vec2(vWP.z, vWP.y + wob) / 26.0).xyz, cragA) * 2.0 - 1.0;
              float nf2 = 1.0 - smoothstep(1200.0, 5500.0, length(vWP - cameraPosition));
              tn = normalize(mix(tn, nc, cragW * 0.85 * nf2));
            }
            /* perturb the view-space normal in the plane of the surface (cheap, no tangents) */
            vec3 t = normalize(cross(normal, vec3(0.0, 0.0, 1.0)) + 1e-4), b = cross(normal, t);
            normal = normalize(normal * tn.z + t * tn.x + b * tn.y);
          }`)
        .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight );\n\t\tif ( UNROLLED_LOOP_INDEX == 0 ) directLight.color *= sunSh;'))
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          /* warm bounce light: the faces turned from the sun keep their own colour instead of going sky-blue grey */
          reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * 0.9 + diffuseColor.rgb * vec3(1.0, 0.9, 0.74) * 0.3;   /* less flat fill: sunlit against shaded faces */
          if (uBox.w > 0.5) {   /* sky occlusion from the bake: valleys and gullies in soft shade, ridges open (depth at range) */
            float ao = texture2D(tBA, (vWP.xz - uBox.xy) / uBox.z + 0.5).r;
            float aoF = smoothstep(900.0, 3200.0, camD); reflectedLight.indirectDiffuse *= mix(mix(0.48, 0.3, aoF), 1.08, ao); reflectedLight.directDiffuse *= mix(mix(0.72, 0.5, aoF), 1.0, ao);
            #if defined(TDBG) && TDBG == 6
            reflectedLight.directDiffuse = vec3(sunSh); reflectedLight.indirectDiffuse = vec3(0.0); reflectedLight.directSpecular = vec3(0.0);
            #endif
          }`)
        .replace('#include <fog_fragment>', `
          {
            float hd = length(vWP - cameraPosition);
            float hk = min(1.0 - exp(-hd * uHazeK * 0.8), 0.34) * (1.0 - 0.3 * smoothstep(0.0, 500.0, vWP.y));  /* capped: far ridges keep their shading */
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uHazeCol, hk);
          }
          #if defined(TDBG) && TDBG < 5
          gl_FragColor.rgb = TDBG == 1 ? gN * 0.5 + 0.5 : TDBG == 2 ? diffuseColor.rgb : TDBG == 3 ? normal * 0.5 + 0.5 : vec3(bw.x, bw.y + bw.w, bw.z + bw.w);
          #endif
`);
      const dbg = new URLSearchParams(location.search).get('tdbg'); if (dbg) sh.fragmentShader = '#define TDBG ' + dbg + '\n' + sh.fragmentShader; if (new URLSearchParams(location.search).has('nocrown')) sh.fragmentShader = '#define NOCROWN\n' + sh.fragmentShader;
    };
    return m;
  }
}
function style0(st) { return st !== 'sandbar' && st !== 'cliff'; }
function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
