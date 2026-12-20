// Round 7: eroded mountains. For each big landmass (r >= 300 m) of every level: sample the game's own height function
// on a 1024 grid, run hydraulic erosion (rain droplets carve gullies and drop sediment at the foot, after Sebastian
// Lague's droplet method) and a little thermal slumping, keep the coast as it was, then bake:
//   <seed>_h.png   512^2 heights for the mesh and collisions (16 bit split over R = high byte, G = low byte)
//   <seed>_n.webp  2048^2 world-space normal map (R = x, G = z, B = y): the landform's detail at any distance
//   <seed>_m.webp  2048^2 masks: R = water flow (gullies), G = sediment (scree, fans), B = ridges
// and public/assets/terrain/manifest.json. Usage: node tools/erode.mjs [seed]   (one seed: one worker)
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import sharp from 'sharp';
import { Terrain } from '../src/world/terrain.js';
import { PLAY } from '../src/world/sessions.js';

const OUT = process.env.OUT || 'public/assets/terrain'; fs.mkdirSync(OUT, { recursive: true });
/* round 7b: 2048 (erosion on the finer grid, so gullies and ridges are half the size and the maps twice as sharp) */
const N = +(process.env.N || 2048), HN = 512, RS = N / 1024;
const jobs = [];
for (const [lvl, P] of Object.entries(PLAY)) for (const [x, z, r, h, style = 'rocky', seed = 1, squash = 1] of P.land || [])
  if (r >= 300 && style !== 'sandbar' && style !== 'cliff') jobs.push({ lvl, x, z, r, h, style, seed, squash, base: -14 });
const only = process.argv[2];
if (!only) {
  /* one process per landmass, run in parallel */
  await Promise.all(jobs.map(j => new Promise(res => { const p = spawn(process.execPath, [process.argv[1], String(j.seed)], { stdio: 'inherit' }); p.on('exit', res); })));
  const man = {};
  for (const j of jobs) { const f = `${OUT}/${j.seed}.json`; if (fs.existsSync(f)) { man[j.seed] = JSON.parse(fs.readFileSync(f, 'utf8')); fs.rmSync(f); } }
  fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify(man));
  console.log('manifest', Object.keys(man).join(' '));
  process.exit(0);
}
const L = jobs.find(j => String(j.seed) === only); if (!L) process.exit(1);
const T = new Terrain(); T.lands = [L]; T.pads = null;
const size = L.r * 2.3, cell = size / (N - 1), t0 = Date.now();
/* gradient noise, ridged and domain-warped, each octave turned so no grid shows (the game's value noise leaves
   square creases on big mountains) */
const ih = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 982451653) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function perlin(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, f = t => t * t * t * (t * (t * 6 - 15) + 10);
  const g = (ix, iy, dx, dy) => { const a = ih(ix, iy, s) * 6.2831853; return Math.cos(a) * dx + Math.sin(a) * dy; };
  const u = f(xf), v = f(yf), n00 = g(xi, yi, xf, yf), n10 = g(xi + 1, yi, xf - 1, yf), n01 = g(xi, yi + 1, xf, yf - 1), n11 = g(xi + 1, yi + 1, xf - 1, yf - 1);
  return (n00 + (n10 - n00) * u) + ((n01 + (n11 - n01) * u) - (n00 + (n10 - n00) * u)) * v;
}
function fbmP(x, y, s, oct) { let v = 0, a = 0.5, f = 1; for (let o = 0; o < oct; o++) { const c = Math.cos(o * 0.7), sn = Math.sin(o * 0.7); v += perlin((x * c - y * sn) * f, (x * sn + y * c) * f, s + o * 7) * a; a *= 0.5; f *= 2.03; } return v; }
function ridgedP(x, y, s, oct = 8) {
  let v = 0, a = 0.5, f = 1, w = 1;
  for (let o = 0; o < oct; o++) { const c = Math.cos(o * 0.9 + 0.3), sn = Math.sin(o * 0.9 + 0.3);
    let n = 1 - Math.abs(perlin((x * c - y * sn) * f + o * 3.1, (x * sn + y * c) * f - o * 1.7, s + o) * 1.6); n *= n * w; w = Math.min(1, n * 2.2); v += n * a; a *= 0.5; f *= 2.07; }
  return v;
}
const STY = { tropic: { ridge: 0.45, sharp: 1.3 }, rocky: { ridge: 0.75, sharp: 1.1 }, alpine: { ridge: 1, sharp: 0.85 } };
function mountain(x, z) {
  const dx = (x - L.x) / L.r, dz = (z - L.z) / L.r, S = STY[L.style] || STY.rocky;
  const wx = dx + fbmP(dx * 1.6 + 5, dz * 1.6, L.seed + 50, 4) * 0.35, wz = dz + fbmP(dx * 1.6, dz * 1.6 - 5, L.seed + 60, 4) * 0.35;
  const d = Math.hypot(wx, wz * L.squash);
  const fall = Math.max(0, 1 - Math.pow(Math.min(1, d), S.sharp * 2));
  const r = ridgedP(wx * 2.0 + L.seed, wz * 2.0 - L.seed, L.seed) * S.ridge + (fbmP(wx * 3, wz * 3, L.seed + 3, 6) + 0.5) * (1 - S.ridge * 0.6);
  return L.base + (L.h - L.base) * Math.pow(fall, 1.4) * (0.3 + 1.0 * r);
}
/* the game's heights (the coast keeps them), and the new mountain body above them, in metres */
const H0 = new Float32Array(N * N), HB = new Float32Array(N * N); let hMax = 0;
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = L.x + (i / (N - 1) - 0.5) * size, z = L.z + (j / (N - 1) - 0.5) * size;
  let y = T.rawHeight(L, x, z); if (!isFinite(y)) y = L.base;
  const k = j * N + i; H0[k] = y;
  const w = Math.min(1, Math.max(0, (y - 2) / 20)); HB[k] = y + (Math.max(mountain(x, z), y * 0.6) - y) * w * w * (3 - 2 * w);
  hMax = Math.max(hMax, HB[k]);
}
/* erosion works on heights in units of the tallest peak (0..1, as in Lague's method) */
/* erosion runs on heights in units where a typical slope is a few hundredths per cell, as in Lague's method */
const EX = 8 * RS, sc = (hMax - L.base) / EX, H = new Float32Array(N * N); for (let k = 0; k < N * N; k++) H[k] = (HB[k] - L.base) / sc;
const flow = new Float32Array(N * N), dep = new Float32Array(N * N);
let seedR = L.seed * 7919 + 13; const rnd = () => ((seedR = (seedR * 1103515245 + 12345) >>> 0) / 4294967296);
const RAD = 3, brush = [];
{ let ws = 0; for (let y = -RAD; y <= RAD; y++) for (let x = -RAD; x <= RAD; x++) { const d = Math.hypot(x, y); if (d <= RAD) { const w = 1 - d / RAD; brush.push([x, y, w]); ws += w; } } for (const b of brush) b[2] /= ws; }
const P = { inertia: 0.05, cap: 6, minCap: 0.001, dep: 0.1, ero: 0.5, evap: 0.015 / RS, grav: 4, life: Math.round(110 * RS) };
const DROPS = Math.round(3e6 * (N / 1024) ** 2);
function hg(x, y, o) {   /* bilinear height and gradient */
  const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, k = iy * N + ix;
  const a = H[k], b = H[k + 1], c = H[k + N], d = H[k + N + 1];
  o.gx = (b - a) * (1 - fy) + (d - c) * fy; o.gy = (c - a) * (1 - fx) + (d - b) * fx; o.h = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy; return o;
}
const o = { gx: 0, gy: 0, h: 0 };
for (let it = 0; it < DROPS; it++) {
  let x = 2 + rnd() * (N - 5), y = 2 + rnd() * (N - 5), dx = 0, dy = 0, speed = 1, water = 1, sed = 0;
  for (let life = 0; life < P.life; life++) {
    const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, k = iy * N + ix;
    hg(x, y, o); const h = o.h;
    if (h * sc + L.base < -2) break;   /* reached the sea */
    dx = dx * P.inertia - o.gx * (1 - P.inertia); dy = dy * P.inertia - o.gy * (1 - P.inertia);
    const len = Math.hypot(dx, dy); if (len < 1e-9) break; dx /= len; dy /= len;
    x += dx; y += dy; if (x < 2 || y < 2 || x > N - 4 || y > N - 4) break;
    const dh = hg(x, y, o).h - h;
    const cap = Math.max(-dh * speed * water * P.cap, P.minCap);
    if (sed > cap || dh > 0) {
      const amt = dh > 0 ? Math.min(dh, sed) : (sed - cap) * P.dep; sed -= amt;
      H[k] += amt * (1 - fx) * (1 - fy); H[k + 1] += amt * fx * (1 - fy); H[k + N] += amt * (1 - fx) * fy; H[k + N + 1] += amt * fx * fy;
      dep[k] += amt;
    } else {
      const amt = Math.min((cap - sed) * P.ero, -dh);
      for (const [bx, by, w] of brush) { const c = (iy + by) * N + ix + bx; if (c < 0 || c >= N * N) continue; const d = Math.min(H[c], amt * w); H[c] -= d; sed += d; }
    }
    flow[k] += water * speed;
    speed = Math.sqrt(Math.max(0, speed * speed + dh * P.grav)); water *= 1 - P.evap;
  }
}
/* thermal slumping: slopes past the angle of repose shed material downhill (scree under the walls) */
const talus = 1.25 * cell / sc;   /* rise per cell (~51 degrees) */
for (let pass = 0; pass < 6; pass++) for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
  const k = j * N + i; let best = 0, bk = -1;
  for (const nk of [k - 1, k + 1, k - N, k + N]) { const d = H[k] - H[nk]; if (d > best) { best = d; bk = nk; } }
  if (best > talus) { const m = (best - talus) * 0.25; H[k] -= m; H[bk] += m; dep[bk] += m * 0.5; }
}
/* back to metres; the coast (below ~3 m) keeps the game's own shape */
const E = new Float32Array(N * N);
const ss = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
for (let k = 0; k < N * N; k++) { const w = ss(3, 25, H0[k]); E[k] = H0[k] + (H[k] * sc + L.base - H0[k]) * w; }
/* a hill-shade preview for checking by eye */
if (process.env.SHADE) { const sb = Buffer.alloc(N * N); for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) { const k = j * N + i, gx = (E[k + 1] - E[k - 1]) / (2 * cell), gz = (E[k + N] - E[k - N]) / (2 * cell), l = Math.hypot(gx, 1, gz); sb[k] = Math.max(0, Math.min(255, 255 * ((-gx * -0.6 + 1 * 0.7 + -gz * -0.4) / l))); } await sharp(sb, { raw: { width: N, height: N, channels: 1 } }).png().toFile(`/tmp/shade_${L.seed}.png`); }
/* ambient occlusion (round 7c): how much open sky each point sees, from the horizon angle in 8 directions out to
   80 cells; valleys, gullies and cliff feet sit in soft shade and ridges stay bright: depth at any distance */
{
  const AN = N / 2, ao = Buffer.alloc(AN * AN), STEPS = [1, 2, 3, 5, 8, 12, 17, 24, 33, 45, 60, 80];
  for (let j = 0; j < AN; j++) for (let i = 0; i < AN; i++) {
    const x0 = i * 2, y0 = j * 2, h0 = E[y0 * N + x0]; let occ = 0;
    for (let d = 0; d < 8; d++) { const an = d / 8 * Math.PI * 2 + 0.3, dx = Math.cos(an), dy = Math.sin(an); let tm = 0;
      for (const st of STEPS) { const x = Math.round(x0 + dx * st), y = Math.round(y0 + dy * st); if (x < 0 || y < 0 || x >= N || y >= N) break; const t = (E[y * N + x] - h0) / (st * cell); if (t > tm) tm = t; }
      occ += tm / Math.sqrt(1 + tm * tm); }
    ao[j * AN + i] = Math.round(255 * Math.max(0, 1 - occ / 8));
  }
  await sharp(ao, { raw: { width: AN, height: AN, channels: 1 } }).webp({ quality: 90 }).toFile(`${OUT}/${L.seed}_a.webp`);
}
/* heights 512^2 */
let lo = 1e9, hi = -1e9; const HS = new Float32Array(HN * HN);
for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) { const x = i / (HN - 1) * (N - 1), y = j / (HN - 1) * (N - 1), ix = Math.min(N - 2, x | 0), iy = Math.min(N - 2, y | 0), fx = x - ix, fy = y - iy, k = iy * N + ix;
  const v = E[k] * (1 - fx) * (1 - fy) + E[k + 1] * fx * (1 - fy) + E[k + N] * (1 - fx) * fy + E[k + N + 1] * fx * fy; HS[j * HN + i] = v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
const hb = Buffer.alloc(HN * HN * 3);
for (let k = 0; k < HN * HN; k++) { const q = Math.round((HS[k] - lo) / (hi - lo) * 65535); hb[k * 3] = q >> 8; hb[k * 3 + 1] = q & 255; hb[k * 3 + 2] = 0; }
await sharp(hb, { raw: { width: HN, height: HN, channels: 3 } }).png({ compressionLevel: 9 }).toFile(`${OUT}/${L.seed}_h.png`);
/* normals and masks N^2 */
const nb = Buffer.alloc(N * N * 3), mb = Buffer.alloc(N * N * 3);
/* masks scaled by their 97th percentile over the land (not the max: a few river mouths would dim the rest) */
const pct = (A, q) => { const v = []; for (let k = 0; k < N * N; k += 7) if (A[k] > 0) v.push(A[k]); v.sort((a, b) => a - b); return v[Math.floor(v.length * q)] || 1; };
const fl = Math.log(1 + pct(flow, 0.97)), dq = pct(dep, 0.97);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const k = j * N + i, l = E[j * N + Math.max(0, i - 1)], r = E[j * N + Math.min(N - 1, i + 1)], u = E[Math.max(0, j - 1) * N + i], d = E[Math.min(N - 1, j + 1) * N + i];
  let nx = -(r - l) / (2 * cell), nz = -(d - u) / (2 * cell), ny = 1; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
  nb[k * 3] = Math.round((nx * 0.5 + 0.5) * 255); nb[k * 3 + 1] = Math.round((nz * 0.5 + 0.5) * 255); nb[k * 3 + 2] = Math.round((ny * 0.5 + 0.5) * 255);
  const lap = (l + r + u + d - 4 * E[k]) / (cell * cell);   /* < 0 on ridges, > 0 in hollows */
  mb[k * 3] = Math.round(255 * Math.min(1, Math.log(1 + flow[k]) / fl));
  mb[k * 3 + 1] = Math.round(255 * Math.min(1, dep[k] / dq));
  mb[k * 3 + 2] = Math.round(255 * Math.min(1, Math.max(0, -lap * 6)));
}
await sharp(nb, { raw: { width: N, height: N, channels: 3 } }).webp({ quality: 92 }).toFile(`${OUT}/${L.seed}_n.webp`);
await sharp(mb, { raw: { width: N, height: N, channels: 3 } }).webp({ quality: 88 }).toFile(`${OUT}/${L.seed}_m.webp`);
fs.writeFileSync(`${OUT}/${L.seed}.json`, JSON.stringify({ lvl: L.lvl, x: L.x, z: L.z, size, n: HN, lo: +lo.toFixed(3), hi: +hi.toFixed(3) }));
console.log(`land ${L.seed} (${L.lvl}, r ${L.r}) eroded in ${((Date.now() - t0) / 1000).toFixed(1)} s, heights ${lo.toFixed(1)}..${hi.toFixed(1)} m`);
