// The ocean surface: a camera-following polar mesh displaced by the shared Gerstner wave field.
// Shading: Fresnel sky reflection, GGX sun glint, light through thin crests, refraction of what is
// under the water (mast, wing, reef) with depth absorption, Jacobian foam on crests, a foam wake behind
// the mast, and haze into the horizon colour of the sky in the view direction.
// Waves too small for a pixel fade out, and their slope energy turns into roughness (no mirror patches far away).
import * as THREE from 'three';
import { MAX_WAVES, packWaves } from './waves.js';

export const TRAIL_N = 48;
export const OBJ_N = 12;
export const SPL_N = 24;   /* splash marks: churned white water from impacts, strokes and kicks */


/* the water parting at the mast (or the hull before take-off): a small pressure hump in front, a slot
   trough right behind, and two crests spreading at the Kelvin angle (~19 deg) that fade over ~8 m */
const BOW = /* glsl */`
uniform vec4 uBow;   /* mast x, z, forward x, forward z */
uniform vec4 uBowK;  /* strength 0..1, hull 0..1, speed (m/s), turn -1..1 */
float bowH(vec2 p) {
  if (uBowK.x < 0.01) return 0.0;
  vec2 r = p - uBow.xy; float rr = dot(r, r);
  if (rr > 480.0) return 0.0;
  vec2 F = uBow.zw, R = vec2(-F.y, F.x);
  float a = -dot(r, F), sd = dot(r, R), d = abs(sd);
  float sf = clamp(uBowK.z / 7.0, 0.15, 1.7);              /* faster: a taller pile in front, deeper slot, longer and higher arms */
  float hw = 0.04 + uBowK.y * 0.3;                         /* half width of what pushes the water */
  float fl = 0.004 + 0.007 * sf;                           /* how far the pile reaches forward */
  float h = (0.04 + 0.07 * sf) * exp(-((a + 0.06 * sf) * (a + 0.06 * sf)) / fl - max(d - hw, 0.0) * max(d - hw, 0.0) / (0.006 + 0.004 * sf)) * step(a, 0.05);
  if (a > 0.0) {
    float slot = exp(-max(d - hw * 0.6, 0.0) * max(d - hw * 0.6, 0.0) / (0.006 + 0.02 * a)) * exp(-a / (0.6 + uBowK.y + sf * 0.8)) * smoothstep(0.0, 0.2, a);
    float side = 1.0 + uBowK.w * sign(sd) * 0.55;            /* carving: the outside arm piles up, the inside one flattens */
    float dc = hw + 0.04 + uBowK.y * 0.06 + a * 0.35, w = 0.045 + a * (0.04 + 0.025 * sf);
    float arm = exp(-(d - dc) * (d - dc) / (w * w)) * exp(-a / (1.4 + 3.6 * sf)) * (0.72 + 0.28 * cos(a * 7.0 / sf - d * 9.0)) * side
              * mix(0.3, 1.0, smoothstep(0.0, 0.5 + uBowK.y * 0.5, a));   /* the crest builds behind the hull instead of hugging its rails */
    float inner = exp(-(d - dc * 0.6) * (d - dc * 0.6) / (w * w * 1.5)) * exp(-a / (1.2 + 2.0 * sf));
    h += -(0.06 + 0.07 * sf) * slot + (0.05 + 0.08 * sf) * arm - 0.03 * inner;
  }
  return h * uBowK.x * (1.0 + uBowK.y * 0.4);
}`;

function polarGrid() {
  /* rings: 0.2 m apart near the centre, then growing geometrically out to ~30 km */
  const radii = [0];
  for (let i = 1; i <= 60; i++) radii.push(i * 0.2);
  while (radii[radii.length - 1] < 30000) radii.push(radii[radii.length - 1] * 1.045 + 0.05);
  const A = 320, pos = [], idx = [];
  pos.push(0, 0, 0);
  for (let r = 1; r < radii.length; r++) for (let a = 0; a < A; a++) {
    const t = a / A * Math.PI * 2; pos.push(Math.cos(t) * radii[r], 0, Math.sin(t) * radii[r]);
  }
  for (let a = 0; a < A; a++) idx.push(0, 1 + (a + 1) % A, 1 + a);
  for (let r = 1; r < radii.length - 1; r++) for (let a = 0; a < A; a++) {
    const i0 = 1 + (r - 1) * A + a, i1 = 1 + (r - 1) * A + (a + 1) % A, i2 = 1 + r * A + a, i3 = 1 + r * A + (a + 1) % A;
    idx.push(i0, i1, i2, i1, i3, i2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return g;
}

const vert = /* glsl */`
${BOW}
uniform vec4 uW0[${MAX_WAVES}];
uniform vec4 uW1[${MAX_WAVES}];
uniform float uTime;
uniform vec2 uCenter;
varying vec3 vWorld;
varying vec2 vRest;
varying float vJ;
varying float vViewZ;
void main() {
  vec2 p = position.xz + uCenter;
  float dist = length(position.xz);
  float spacing = 0.2 + dist * 0.045;
  vec3 d = vec3(0.0);
  float jxx = 1.0, jzz = 1.0, jxz = 0.0;
  for (int i = 0; i < ${MAX_WAVES}; i++) {
    vec4 a = uW0[i]; vec4 b = uW1[i];
    float L = 6.2831853 / a.z;
    float A = a.w * smoothstep(2.0 * spacing, 5.0 * spacing, L);
    float th = a.z * dot(a.xy, p) - b.y * uTime + b.z;
    float c = cos(th), s = sin(th), qa = b.x * A;
    d.x += qa * a.x * c; d.z += qa * a.y * c; d.y += A * s;
    float wa = b.x * a.z * A * s;
    jxx -= wa * a.x * a.x; jzz -= wa * a.y * a.y; jxz -= wa * a.x * a.y;
  }
  vec3 wp = vec3(p.x + d.x, d.y + bowH(p), p.y + d.z);
  vRest = p; vJ = jxx * jzz - jxz * jxz; vWorld = wp;
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const frag = /* glsl */`
#include <common>
#include <packing>
${BOW}
uniform vec4 uW0[${MAX_WAVES}];
uniform vec4 uW1[${MAX_WAVES}];
uniform float uTime;
uniform sampler2D uEnv;
uniform mat3 uEnvRot;
uniform sampler2D uScene;
uniform sampler2D uSceneDepth;
uniform vec4 uProj;      /* P00, P11, P20, P21 of the camera's projection */
uniform mat4 uCamWorld;  /* camera.matrixWorld */
/* world height of the scene point seen at screen uv at view depth z */
float sampleY(vec2 uv, float z) {
  vec2 ndc = uv * 2.0 - 1.0;
  vec3 v = vec3((ndc.x + uProj.z) * z / uProj.x, (ndc.y + uProj.w) * z / uProj.y, -z);
  return (uCamWorld * vec4(v, 1.0)).y;
}
uniform vec2 uRes;
uniform float uNear, uFar;
uniform vec2 uBoard; uniform float uDbg; uniform vec4 uSpl[${SPL_N}]; uniform vec4 uSplB[${SPL_N}]; uniform int uSplN;   /* x, z, age, life | r0, r1, strength, kind (1: an impact: hollow + wave rings) */
uniform vec4 uHull; uniform vec2 uHullK; uniform vec2 uHullS; uniform vec4 uSwim; uniform vec4 uSwimK;   /* swimmer: head xz, hips xz; in water, speed, kick, - */ uniform vec3 uNoShore[16];  /* sea life xz + radius: an animal under the surface is not a reef */
  /* board xz: no shore foam over its own submerged foil */
uniform vec3 uSunDir, uSunColor, uSkyAmb;
uniform float uSunPower;
uniform vec3 uDeep, uScatter, uAbsorb;
uniform float uRough, uHaze, uFoamJ, uFoam, uDetail, uWindDir, uReflect;
uniform vec4 uTrail[${TRAIL_N}];
uniform int uTrailN;
uniform vec3 uTrailBox;
uniform vec4 uShadow;   /* board shadow on the water: xz centre, yaw, strength */
uniform vec2 uShadowSize;
uniform vec4 uShadowB;   /* the rider's body: unit direction xz from the board shadow, length, strength */
uniform vec4 uObj[${OBJ_N}];  /* things standing in the water (buoys, rocks): xz, radius, strength */
uniform int uObjN;
uniform vec3 uGlow;          /* bioluminescence in churned water (night) */
vec2 gWakeDir; float gWakeRip;
varying vec3 vWorld;
varying vec2 vRest;
varying float vJ;
varying float vViewZ;

float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
/* integer hash of a cell index: exact at any distance from the origin (the old fract(p * 456.21) hash ran out of
   float precision a few hundred metres out, where the fine foam cells collapsed into flat square blocks) */
float hash2(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  uint h = q.x * 1597334677u ^ q.y * 3812015801u;
  h ^= h >> 16; h *= 0x7feb352du; h ^= h >> 15; h *= 0x846ca68bu; h ^= h >> 16;
  return float(h >> 8) * (1.0 / 16777216.0);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
/* bubbly foam: inverted cellular distance broken up by value noise */
float cells(vec2 p) {
  vec2 i = floor(p), f = fract(p); float m = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y); vec2 r = o + vec2(hash2(i + o), hash2(i + o + 17.0)) - f; m = min(m, dot(r, r));
  }
  return sqrt(m);
}
/* metres of water under one pixel (set at the top of main); the foam's fine cells fade to their average once
   they shrink below a few pixels, so seen from high up the foam reads as soft patches, not flickering speckle */
float gFw = 0.01, gFoamBlur = 0.0, gChurn = 0.0;
float foamTex(vec2 p, float s) {
  float px = gFw * s;
  float k1 = 1.0 - smoothstep(0.06, 0.25, px * 3.1), k2 = 1.0 - smoothstep(0.06, 0.25, px * 7.3);
  float c = mix(0.55, 1.0 - cells(p * 3.1 + vec2(uTime * 0.05, 0.0)), k1);
  float c2 = mix(0.55, 1.0 - cells(p * 7.3 - vec2(0.0, uTime * 0.08)), k2);
  float n = vnoise(p * 0.9) * 0.6 + vnoise(p * 2.3) * 0.4;
  gFoamBlur = (1.0 - k1 * k2) * 0.22;
  return clamp(c * 0.55 + c2 * 0.35 + n * 0.5 - 0.25, 0.0, 1.0);
}
/* white water (round 8b, owner: the white must read as foam, not flat paint). Voronoi with wobbling seeds: F1, F2
   and the cell's hash. The seeds drift so the bubbles slowly swell, merge and part like real froth */
vec3 cells2(vec2 p, float spd) {
  vec2 i = floor(p), f = fract(p); float m1 = 8.0, m2 = 8.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), h = vec2(hash2(i + o), hash2(i + o + 17.0));
    vec2 r = o + 0.5 + 0.4 * sin(uTime * spd + 6.2831 * h) - f; float d = dot(r, r);
    if (d < m1) { m2 = m1; m1 = d; id = h.x; } else if (d < m2) m2 = d;
  }
  return vec3(sqrt(m1), sqrt(m2), id);
}
/* churned white water: dens 0..1 how much there is, age 0 fresh (dense white, bubbles showing in it) .. 1 old
   (only clumps and a web of threads left), churn: how fast it boils. Fresh foam is never one flat white: clumps of
   froth with dark water between, threads joining them, single bubbles inside; fine detail fades to its average once
   it gets smaller than a few pixels so it never sparkles in the distance */
float whiteWater(vec2 p, float dens, float age, float churn) {
  float px = gFw;
  /* bent cells: foam lace is curly, straight cell edges read as cracked glass */
  vec2 wq = vec2(vnoise(p * 2.3), vnoise(p * 2.3 + 19.0)) - 0.5, wq2 = vec2(vnoise(p * 6.1 + 7.0), vnoise(p * 6.1 - 5.0)) - 0.5;
  vec3 c1 = cells2(p * 4.2 + wq * 0.8 + wq2 * 0.35, 0.4 + churn * 1.4);            /* clumps, ~25 cm */
  vec3 c2 = cells2(p * 22.0 + 3.7 + wq2 * 1.2, 0.7 + churn * 2.4);               /* bubbles, ~4 cm */
  vec3 c3 = cells2(p * 50.0 - 8.1, 1.0 + churn * 3.0);                           /* small bubbles */
  float a1 = 1.0 - smoothstep(0.1, 0.32, px * 4.2), a2 = 1.0 - smoothstep(0.1, 0.32, px * 22.0), a3 = 1.0 - smoothstep(0.1, 0.32, px * 50.0);
  float web = 1.0 - smoothstep(0.0, 0.08 + px * 4.2 * 1.5, c1.y - c1.x);         /* threads between the clumps */
  float n = vnoise(p * 1.6 + 2.3 + wq) * 0.38 + vnoise(p * 4.3 - 1.1 + wq * 1.5) * 0.36 + vnoise(p * 10.0 + 4.0 + wq2 * 2.0) * 0.26;   /* clumps from smooth noise only: cell borders in the coverage drew dark cracks */
  float cov = n * 0.85 + 0.08;                                                    /* clumps shaped mostly by noise: an even cell pattern read as cobblestones */
  float thr = mix(0.22, 0.7, age) + (1.0 - dens) * 0.42;
  float body = smoothstep(thr, thr + 0.1 + 0.07 * age, cov) * (0.78 + 0.22 * smoothstep(thr + 0.08, thr + 0.3, n + 0.15));   /* thick in the clumps, thinning to see-through at the edges */
  /* dark openings: some cells tear open and show the water through the froth */
  float tn = vnoise(p * 6.5 + wq * 2.5) * 0.65 + vnoise(p * 15.0 - wq2 * 3.0) * 0.35;
  float hole = a1 * smoothstep(0.64 - age * 0.14, 0.72 - age * 0.14, tn);                  /* ragged tears, not round holes */
  float pop = a2 * step(c2.z, 0.08) * (1.0 - smoothstep(0.1, 0.3, c2.x + tn * 0.2));          /* single popped bubbles */
  body *= (1.0 - hole * 0.9) * (1.0 - pop * 0.7);
  /* threads only next to froth, and torn: never a web over the whole patch */
  float thread = web * a1 * smoothstep(thr - 0.16, thr - 0.03, cov) * smoothstep(0.38, 0.62, vnoise(p * 5.0 + wq * 3.0)) * mix(0.65, 0.85, age);
  float f = max(body, thread);
  /* bubbles of every size: walls bright, insides darker and see-through, unevenly so it never reads as tiles */
  float w2 = 1.0 - smoothstep(0.0, 0.18 + px * 22.0 * 1.5, c2.y - c2.x), w3 = 1.0 - smoothstep(0.0, 0.22 + px * 50.0 * 1.5, c3.y - c3.x);
  /* the white is grainy all through: every bubble a slightly different white, darker see-through insides, bright
     walls (smooth even white plates read as glossy ice or a mirror) */
  float grain = a2 * (1.0 - w2) * (0.3 + 0.45 * c2.z) + a3 * (1.0 - w3) * (0.25 + 0.3 * c3.z);
  float tone = 1.0 - grain * (0.42 + 0.2 * vnoise(p * 2.0 + 9.0)) * body * (1.0 - age * 0.3);
  return clamp(f * tone, 0.0, 1.0) * smoothstep(0.0, 0.1, dens);
}
vec3 sky(vec3 d, float lod) {
  d = uEnvRot * d; d.y = max(d.y, 0.003);
  return textureLod(uEnv, equirectUv(normalize(d)), lod).rgb;
}
vec3 waveNormal(vec2 p, float px, out float lost) {
  float nx = 0.0, nz = 0.0, ny = 1.0; lost = 0.0;
  for (int i = 0; i < ${MAX_WAVES}; i++) {
    vec4 a = uW0[i]; vec4 b = uW1[i];
    float L = 6.2831853 / a.z;
    float fa = smoothstep(1.5 * px, 4.0 * px, L);
    float A = a.w * fa;
    lost += (1.0 - fa) * (a.z * a.w) * (a.z * a.w);
    float th = a.z * dot(a.xy, p) - b.y * uTime + b.z;
    float c = cos(th), s = sin(th), wa = a.z * A;
    nx -= a.x * wa * c; nz -= a.y * wa * c; ny -= b.x * wa * s;
  }
  /* small wind waves, normal only, faded by the pixel footprint so they never sparkle */
  for (int j = 22 - DETAIL_N; j < 22; j++) {
    float fj = float(j);
    float L = 4.6 * pow(0.84, fj);
    float k = 6.2831853 / L;
    float kA0 = k * L * 0.0075 * uDetail;
    float fade = smoothstep(1.5 * px, 5.0 * px, L);
    lost += (1.0 - fade) * kA0 * kA0;
    if (fade <= 0.0) continue;
    float ang = uWindDir + (hash1(fj + 3.7) - 0.5) * 2.6;
    vec2 D = vec2(cos(ang), sin(ang));
    float w = sqrt(9.81 * k);
    float A = L * 0.0075 * uDetail * fade;
    float th = k * dot(D, p) - w * uTime + hash1(fj * 1.91) * 6.2831853;
    float c = cos(th);
    nx -= D.x * k * A * c; nz -= D.y * k * A * c;
  }
  return normalize(vec3(nx, ny, nz));
}
vec2 gWakeT;
float wake(vec2 p) {
  if (uTrailN < 2 || distance(p, uTrailBox.xy) > uTrailBox.z) return 0.0;
  /* distance to the mast's path (nearest point on the polyline), and the age of the water there */
  float bd = 1e9, ba = 0.0, bs = 0.0; vec2 bq = p;
  for (int i = 0; i < ${TRAIL_N - 1}; i++) {
    if (i >= uTrailN - 1) break;
    vec4 A = uTrail[i], B = uTrail[i + 1];
    vec2 ab = B.xy - A.xy; float t = clamp(dot(p - A.xy, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
    vec2 q = A.xy + ab * t; float d = length(p - q);
    if (d < bd) { bd = d; bq = q; ba = mix(A.z, B.z, t); bs = mix(A.w, B.w, t); gWakeT = ab / max(length(ab), 1e-4); }
  }
  /* a thin white line right behind the mast, splitting into two faint diverging edges */
  /* bs > 1: the hull is in the water (before take-off): a wider, whiter, boat-like wake */
  float hull = clamp(bs - 1.0, 0.0, 1.0);
  float wid = 1.0 + hull * 3.0;
  float cw = 1.0 + hull * 1.6;
  float core = (1.0 - smoothstep(0.03 * cw, (0.1 + ba * 0.09) * cw, bd)) * exp(-ba * (1.5 - hull * 0.4));
  float sep = (0.1 + ba * (0.5 + hull * 0.5)) * mix(1.0, 2.5, hull);
  float arm = exp(-pow((bd - sep) / ((0.05 + ba * 0.06) * (1.0 + hull * 1.2)), 2.0)) * exp(-ba * (0.85 - hull * 0.3)) * (0.6 + hull * 0.2);
  /* V ripples: rings spreading out from the path, inside the arms */
  float env = (1.0 - smoothstep(sep * 1.4 + 0.3, sep * 1.9 + 0.8, bd)) * exp(-ba * 0.45) * min(bs, 1.2);
  gWakeDir = bd > 1e-3 ? (p - bq) / bd : vec2(0.0);
  gWakeRip = sin(bd * 16.0 - ba * 7.0) * env * 0.22;
  return min(bs, 1.0) * max(core, arm);
}
void main() {
  gFw = max(length(fwidth(vRest)), 1e-4);
  vec3 V = normalize(cameraPosition - vWorld);
  float px = max(length(fwidth(vRest)), 0.002);
  float lost;
  gWakeDir = vec2(0.0); gWakeRip = 0.0;
  float wk = wake(vRest);
  vec3 N = waveNormal(vRest, px, lost);
  if (uBowK.x > 0.01) {   /* tilt the normal by the bow wave's slope */
    float e = 0.04, h0 = bowH(vRest);
    vec2 g = vec2(bowH(vRest + vec2(e, 0.0)) - h0, bowH(vRest + vec2(0.0, e)) - h0) / e;
    N = normalize(N + vec3(-g.x, 0.0, -g.y));
  }
  /* a swimmer in the water (round 8, owner: the water must answer the body). The body is a capsule from the feet to
     the head along the hips->head line; around it: a lacy white edge where the water wraps the body, a crescent of
     white water pushed ahead of the head, the flutter kick's boil of froth behind the feet, a V wake off the head,
     choppy rings stirred off the body (they also wobble what is seen of the body under the surface), and milky
     aerated water over and around the body, so the submerged arms and back read as in the water, not on it */
  float swimFoam = 0.0, swimAer = 0.0, swimAge = 0.0, swimChurn = 0.0;
  if (uSwimK.x > 0.01) {
    vec2 H = uSwim.xy, P = uSwim.zw, ax = H - P; float L = max(length(ax), 0.3); vec2 f = ax / L, sd = vec2(-f.y, f.x);
    vec2 r = vRest - P; float al = dot(r, f), ac = dot(r, sd);
    float alc = clamp(al, -1.0, L + 0.08);
    vec2 off = vec2(al - alc, ac); float ol = length(off);
    float db = ol - mix(0.12, 0.24, smoothstep(-0.95, -0.2, alc));        /* metres from the body's skin at the waterline */
    vec2 rdir = (off.x * f + off.y * sd) / max(ol, 1e-3);
    float k = uSwimK.x, spd = uSwimK.y, kick = uSwimK.z;
    vec2 rh = vRest - H; float ah = dot(rh, f), ch = dot(rh, sd), behind = -ah;
    float wash = exp(-abs(db) * 11.0);
    float bow = exp(-pow((length(vec2(ah * 1.3, ch)) - 0.24) / 0.08, 2.0)) * smoothstep(-0.05, 0.12, ah) * (0.35 + 0.65 * spd);
    float boil = exp(-pow((al + 1.15) / 0.42, 2.0)) * exp(-pow(ac / (0.26 + max(-al - 1.0, 0.0) * 0.25), 2.0)) * kick;
    float vline = exp(-pow((abs(ch) - behind * 0.36 - 0.18) / (0.04 + behind * 0.025), 2.0)) * smoothstep(0.1, 0.5, behind) * exp(-behind * 0.35) * spd;
    float stir = exp(-max(db, 0.0) * 2.4);
    float rip = (sin(db * 13.0 - uTime * 4.5) * 0.16 * smoothstep(0.35, 0.12, gFw * 13.0) + (vnoise(vRest * 6.0 + uTime * 1.2) - 0.5) * 0.3) * stir;   /* slow and wide enough not to shimmer */
    N = normalize(N + vec3(rdir.x, 0.0, rdir.y) * rip * k + vec3(sd.x, 0.0, sd.y) * vline * 0.3 * sin(behind * 26.0 - uTime * 6.0) * sign(ch));
    /* how much white water and how old it looks; textured with the splash foam below (whiteWater) */
    float fresh = wash * 1.0 + bow * 1.0 + boil * 1.3, trail = vline * 0.8;
    swimFoam = k * clamp(fresh + trail, 0.0, 1.0);
    swimAge = (fresh * 0.12 + trail * 0.55) / max(fresh + trail, 1e-3);
    swimChurn = kick * k;
    swimAer = k * clamp(exp(-max(db, 0.0) * 5.0) * 0.75 + boil * 0.6 + bow * 0.4, 0.0, 0.85);
  }
  /* splash marks (round 8): where something hit the water, a patch of churned white water spreads and breaks up into
     lace as it ages, aerated milky water under it; an impact also punches a hollow for a moment and sends rings out */
  float splFoam = 0.0, splAer = 0.0, splHole = 0.0, sDens = 0.0, sAgeW = 0.0, sW = 0.0, sFresh = 0.0; vec2 sDisp = vec2(0.0);
  for (int i = 0; i < ${SPL_N}; i++) {
    if (i >= uSplN) break;
    vec4 a = uSpl[i], b = uSplB[i]; float age = a.z, k = clamp(age / a.w, 0.0, 1.0);
    vec2 dq = vRest - a.xy; float d = length(dq);
    float R = b.x + (b.y - b.x) * sqrt(k);
    float ringR = b.x + age * 2.6;
    if (d > max(R * 1.3, ringR + 0.6) + 0.3) continue;
    float edge = vnoise(vRest * 3.0 + a.xy) * 0.5 + vnoise(vRest * 7.0 - a.xy) * 0.3;
    float disc = 1.0 - smoothstep(R * 0.55, R * 1.05, d + (edge - 0.4) * R * 0.45);
    float fade = pow(1.0 - k, 1.4) * b.z * smoothstep(0.0, 0.12, age);          /* in over a tenth of a second, out with age */
    vec2 dir = dq / max(d, 1e-3);
    float w = disc * fade;
    if (b.w > 0.5) {   /* an impact throws its white water out in rays */
      float ray = vnoise(dir * 4.0 + a.xy) * 0.6 + vnoise(dir * 11.0 - a.xy) * 0.4;
      w *= mix(1.0, 0.55 + 0.75 * ray, smoothstep(0.25, 0.0, k) * smoothstep(R * 0.25, R * 0.8, d));
    }
    sDens = max(sDens, w); sAgeW += k * w; sW += w; sFresh = max(sFresh, w * (1.0 - k));
    sDisp += dq * (1.0 - 1.0 / (1.0 + 0.8 * sqrt(k))) * w;                     /* the froth is carried outward as the patch spreads */
    splAer = max(splAer, disc * fade * 0.8);
    float chop = (vnoise(vRest * 6.0 + uTime * 1.4 + a.xy) - 0.5) * disc * fade * 0.45;   /* the churned surface is choppy (slow: fast fine chop flickered) */
    N = normalize(N + vec3(dir.x, 0.0, dir.y) * chop);
    if (b.w > 0.5) {
      float ring = exp(-pow((d - ringR) / (0.18 + age * 0.08), 2.0)) * exp(-age * 0.7) * b.z;
      N = normalize(N + vec3(dir.x, 0.0, dir.y) * ring * 0.6 * sin((d - ringR) * 10.0) * smoothstep(0.4, 0.15, gFw * 10.0));
      float hole = exp(-pow(d / max(b.x * 0.8, 0.2), 2.0)) * max(0.0, 1.0 - age / 0.45) * smoothstep(0.0, 0.06, age);   /* the hollow the body punches */
      N = normalize(N - vec3(dir.x, 0.0, dir.y) * hole * 1.2);
      splHole = max(splHole, hole * b.z);
    }
  }
  /* one white-water texture for the splashes and the swimmer together, so overlapping patches merge as one froth */
  float wDens = max(sDens, swimFoam);
  if (wDens > 0.004) {
    float sAge = sW > 1e-4 ? sAgeW / sW : 0.5;
    float age = (sAge * sDens + swimAge * swimFoam) / max(sDens + swimFoam, 1e-4);
    vec2 fp = vRest - (sW > 1e-4 ? sDisp / sW : vec2(0.0)) + vec2(uTime * 0.07, -uTime * 0.05);
    splFoam = whiteWater(fp, min(wDens * 1.3, 1.0), age, max(swimChurn, sFresh));
    float cloud = vnoise(fp * 2.2 + 5.0) * 0.6 + vnoise(fp * 5.0) * 0.4;      /* the bubbles under it are uneven clouds, not a flat disc */
    splAer *= 0.45 + 0.75 * cloud; swimAer *= 0.6 + 0.6 * cloud;
  }
  swimFoam = 0.0;
  gChurn = clamp(max(wDens * 1.3, max(splAer, swimAer) * 0.9), 0.0, 1.0);
  /* water standing up around buoys and rocks: a foam collar and small rings */
  float objFoam = 0.0;
  for (int i = 0; i < ${OBJ_N}; i++) {
    if (i >= uObjN) break;
    vec4 o = uObj[i]; vec2 dq = vWorld.xz - o.xy; float dl = length(dq); float d = dl - o.z;
    if (d > o.z * 3.0 + 2.5) continue;
    vec2 dir = dq / max(dl, 1e-3);
    float rip = sin(d * 9.0 - uTime * 3.2) * exp(-max(d, 0.0) * 0.9) * 0.18 * o.w;
    N = normalize(N + vec3(dir.x, 0.0, dir.y) * rip);
    float collar = exp(-abs(d) * (3.4 / max(o.z, 0.3))) * (0.6 + 0.25 * sin(uTime * 2.1 + float(i)));   /* a thin lapping line at the contact, a ring, never a filled disc (a small float showed a white skirt) */
    float ph = fract(uTime * 0.32 + float(i) * 0.37);                     /* a broken foam ring drifting outward */
    collar = max(collar, exp(-pow((d - ph * o.z * 2.2) * (6.0 / max(o.z, 0.3)), 2.0)) * (1.0 - ph) * 0.7);
    objFoam = max(objFoam, collar * o.w);
  }
  if (gWakeRip != 0.0) N = normalize(N + vec3(gWakeDir.x, 0.0, gWakeDir.y) * gWakeRip * smoothstep(0.12, 0.03, px));
  float rough = sqrt(uRough * uRough + lost * 0.7 + min(gFw * gFw * 2.0 + gFw * 0.06, 0.07));   /* glints soften where a pixel covers more water */
  /* round 8b (owner: the churned water flickered like a mirror): aerated, broken water is rough and matte; it
     mirrors almost nothing, so its reflection is blurred and weak and its sun glint spreads out */
  rough = mix(rough, 0.55, gChurn);
  float NdV = max(dot(N, V), 1e-3);
  float F = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
  F *= uReflect * (1.0 - 0.6 * gChurn);

  /* reflection: sky, blurred where the surface is rough (including roughness from faded waves) */
  vec3 R = reflect(-V, N);
  vec3 refl = sky(R, clamp(rough * 9.0, 0.0, 6.0));

  /* sun glint (GGX) */
  vec3 Hh = normalize(V + uSunDir);
  float NdH = max(dot(N, Hh), 0.0), NdL = max(dot(N, uSunDir), 0.0);
  float a = clamp(rough, 0.03, 0.6); float a2 = a * a;
  float dd = NdH * NdH * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * dd * dd);
  float Fs = 0.02 + 0.98 * pow(1.0 - max(dot(Hh, V), 0.0), 5.0);
  vec3 spec = uSunColor * uSunPower * D * Fs * NdL / max(4.0 * NdV * max(NdL, 1e-3), 1e-3) * NdL;

  /* the board and rider's shadow: blocks the sun's glint and the light scattered just under the surface */
  float shadow = 0.0;
  if (uShadow.w > 0.0) {
    vec2 dq = vWorld.xz - uShadow.xy; float cy = cos(uShadow.z), sy = sin(uShadow.z);
    vec2 lq = vec2(dq.x * cy - dq.y * sy, dq.x * sy + dq.y * cy) / uShadowSize;
    shadow = (1.0 - smoothstep(0.55, 1.0, length(lq))) * uShadow.w;
    /* the rider's body: a tapering streak cast along the sun from the board */
    float bt = clamp(dot(dq, uShadowB.xy) / max(uShadowB.z, 0.01), 0.0, 1.0);
    float bw = mix(0.17, 0.27, smoothstep(0.1, 0.65, bt)) * (1.0 - smoothstep(0.82, 1.0, bt) * 0.45);
    float bd = length(dq - uShadowB.xy * bt * uShadowB.z);
    shadow = max(shadow, (1.0 - smoothstep(bw * 0.55, bw, bd)) * uShadowB.w);
  }
  spec *= 1.0 - shadow * 0.92;
  /* water body: deep colour lit by the sky, plus light through thin crests facing away from the sun */
  float crestH = clamp(vWorld.y * 1.2 + 0.35, 0.0, 1.0);
  float through = pow(clamp(dot(V, -normalize(uSunDir + N * 0.6)), 0.0, 1.0), 3.0);
  vec3 body = uDeep * uSkyAmb + uScatter * (uSunColor * uSunPower * 0.012 * through * crestH * (1.0 - shadow) + uSkyAmb * (0.12 + 0.25 * crestH) * (1.0 - shadow * 0.45));

  /* what is under the surface (mast, wing, reef) seen through the water */
  vec2 suv = gl_FragCoord.xy / uRes;
  /* the bend grows with the depth of what is seen: a float's or hull's part just under the waterline stays joined to
     it (round 8: a full-size shift drew a buoy's under-water half as a pale ghost beside it) */
  float th0 = max(-perspectiveDepthToViewZ(texture(uSceneDepth, suv).r, uNear, uFar) - vViewZ, 0.0);
  vec2 ruv = suv + N.xz * 0.05 / (1.0 + vViewZ * 0.08) * (0.12 + 0.88 * smoothstep(0.05, 1.6, th0));   /* a little wobble even just under */
  float sd = texture(uSceneDepth, ruv).r;
  float sz = -perspectiveDepthToViewZ(sd, uNear, uFar);
  /* only what lies under the surface may show through it: a sample that is nearer than the water, or that sits
     above the waterline (the board, the rider's feet), would paint a wobbling ghost of them onto the water */
  bool bad = sz < vViewZ || sampleY(ruv, sz) > vWorld.y + 0.04;
  bool none = false;
  if (bad) { ruv = suv; sd = texture(uSceneDepth, suv).r; sz = -perspectiveDepthToViewZ(sd, uNear, uFar); none = sz < vViewZ || sampleY(suv, sz) > vWorld.y + 0.04; }
  float thick = (sd >= 0.99999 || none) ? 1e4 : max(sz - vViewZ, 0.0);
  vec3 T = exp(-uAbsorb * thick);
  vec3 refr = none ? body : texture(uScene, ruv).rgb;
  vec3 col = mix(refr * T + body * (1.0 - T), refl, F) + spec;
  col *= 1.0 - shadow * 0.55;   /* reads on the surface too (fine bubbles and silt in the top layer take the shade) */
  /* aerated water round a swimmer: milky turquoise that veils the submerged body */
  if (swimAer > 0.001) col = mix(col, col * 0.55 + uScatter * uSkyAmb * 1.3 + uSunColor * 0.025 + 0.04, swimAer * 0.7);
  if (splAer > 0.001) col = mix(col, col * 0.5 + uScatter * uSkyAmb * 1.4 + uSunColor * 0.03 + 0.05, min(splAer, 1.0) * 0.75);
  col *= 1.0 - splHole * 0.35;

  /* foam: crests where the Jacobian folds, and the wake behind the mast */
  float crest = smoothstep(uFoamJ + 0.35, uFoamJ - 0.1, vJ) * uFoam;
  float foam = 0.0;
  if (crest > 0.002) { float ft = foamTex(vRest * 0.55, 0.55); foam = clamp(crest * smoothstep(0.25 - gFoamBlur, 0.7 + gFoamBlur, ft + crest * 0.35), 0.0, 1.0) * (1.0 - gFoamBlur * 1.2); }
  if (wk > 0.001) {
    /* fine bubbles, torn into patches so the wake reads as churned water, not painted lines */
    /* streaked along the path (water torn backwards), not round marble blobs; older water keeps only the threads */
    vec2 Tq = vec2(dot(vRest, gWakeT), dot(vRest, vec2(-gWakeT.y, gWakeT.x)));
    float fb = foamTex(Tq * vec2(2.0, 4.5) + 7.0, 4.5) * 0.55 + foamTex(vRest * 7.0 - 3.0, 7.0) * 0.45;
    foam = max(foam, clamp(wk * smoothstep(0.4, 0.78, fb + wk * 0.3) * 1.3, 0.0, 0.9));
    /* aerated water under the foam glows a lighter green-blue */
    col = mix(col, col * 0.7 + uScatter * uSkyAmb * 0.9 + 0.03, clamp(wk * 1.4, 0.0, 0.5));
  }
  /* the hull where it sits in the water: aerated water hides the white hull, a broken foam line hugs the rails,
     and moving, white water peels off the tail. uHull: board centre xz + forward; uHullK: wet, motion */
  if (uHullK.x > 0.02) {
    vec2 r = vRest - uHull.xy, F = uHull.zw; float a = dot(r, F), d = abs(dot(r, vec2(-F.y, F.x)));
    /* 1 on the rail outline: the board's own planform (efoilModel planform(): square tail, pointed nose), as a distance
       in metres scaled by the half width. Round 8: a fixed 0.84 x 0.33 rounded box drew the ring 12 cm off the board */
    float uu = clamp((a / uHullS.x + 1.0) * 0.5, 0.0, 1.0);
    float ww = uHullS.y * (uu < 0.55 ? 0.93 + 0.07 * sin(uu / 0.55 * 1.5708) : sqrt(max(0.0, 1.0 - pow((uu - 0.55) / 0.45, 2.2))));
    float q = 1.0 + max(d - ww, abs(a) - uHullS.x) / uHullS.y;
    float k = uHullK.x, m = uHullK.y;
    float inHull = 1.0 - smoothstep(0.92, 1.12, q);
    col = mix(col, body * 1.1 + uScatter * uSkyAmb * 0.3, inHull * k * (0.45 + 0.35 * m));
    float ring = exp(-pow((q - 1.04 - max(-a, 0.0) * 0.05 * m) / (0.07 + 0.05 * m), 2.0));
    float tail = -a - 0.8;
    float wash = exp(-pow(d / (0.2 + max(tail, 0.0) * 0.12), 2.0)) * smoothstep(-0.1, 0.15, tail) * exp(-max(tail, 0.0) * 1.2) * m;
    float fr = foamTex(vRest * 6.5 + vec2(uTime * 0.4, 0.0), 6.5) * 0.5 + vnoise(vRest * 9.0 + uTime * 0.3) * 0.5;
    foam = max(foam, clamp(max(ring * (0.35 + 0.6 * m), wash * 0.85) * k * smoothstep(0.2, 0.62, fr + 0.12) * 1.25, 0.0, 0.9));
    /* at rest (round 8, owner: more water working round the idle board): the swell laps up the rails in a broken
       line that swells and ebbs along the hull, and soft patches of old foam drift in a halo round it */
    float idle = k * (1.0 - m);
    if (idle > 0.02) {
      float lapW = 0.55 + 0.45 * sin(uTime * 2.2 + a * 4.0 + d * 6.0);
      float lap = exp(-pow((q - 1.1) / (0.12 + 0.12 * lapW), 2.0)) * (0.6 + 0.4 * lapW);   /* 4-8 cm of white water hugging the rails */
      float halo = exp(-max(q - 1.08, 0.0) * 1.5) * smoothstep(0.95, 1.08, q);                 /* old foam drifting ~25 cm round it */
      float fh = foamTex(vRest * 3.2 + vec2(uTime * 0.12, -uTime * 0.08), 3.2) * 0.6 + vnoise(vRest * 5.0 - uTime * 0.25) * 0.4;
      /* lacy: bubbles and gaps (a smooth band read as a white frame round the board) */
      float fl = foamTex(vRest * 11.0 + vec2(uTime * 0.3, uTime * 0.17), 11.0) * 0.55 + vnoise(vRest * 17.0 - uTime * 0.5) * 0.45;
      foam = max(foam, clamp(lap * smoothstep(0.42, 0.64, fl + lapW * 0.08) + halo * smoothstep(0.5, 0.74, fh) * smoothstep(0.35, 0.6, fl) * 0.8, 0.0, 0.85) * idle);
      col = mix(col, col * 0.75 + uScatter * uSkyAmb * 0.7 + 0.02, halo * idle * 0.4);   /* stirred water glows lighter */
    }
  }
  foam = max(foam, max(swimFoam, min(splFoam, 0.97)));
  /* shore: where land or reef comes close under the surface the water breaks white, in bands that surge with the waves */
  float shore = 0.0;
  if (thick < 400.0) {
    float vd = thick * max(V.y, 0.02);                                       /* vertical water depth over the ground */
    float reach = 0.9 + min(vViewZ * 0.004, 0.7);                                     /* a little wider far away so the surf line still reads (not more: a 3 m shelf would turn white) */
    float sn = foamTex(vRest * 0.9 + 3.0, 0.9);
    float edge = 1.0 - smoothstep(0.0, reach, vd + (sn - 0.5) * reach * 0.5);
    /* bands of broken water rolling in toward the beach, and a fainter outer line where the swell first trips */
    float surge = smoothstep(0.35, 0.95, sin(vd * 6.0 / reach - uTime * 1.4 + sn * 4.0)) * (1.0 - smoothstep(reach * 1.2, reach * 3.0, vd));
    float outer = smoothstep(0.6, 0.98, sin(vd * 2.2 / reach - uTime * 0.9 + sn * 3.0)) * smoothstep(reach * 1.5, reach * 2.6, vd) * (1.0 - smoothstep(reach * 3.0, reach * 4.5, vd));
    shore = max(edge, max(surge * 0.9, outer * 0.5) * (1.0 - smoothstep(1.6, 2.6, vd))) * smoothstep(3.0, 7.0, length(vWorld.xz - uBoard));   /* surf only close in, never over a wide shallow shelf */
    float keep = 1.0;
    for (int i = 0; i < 16; i++) { vec3 a = uNoShore[i]; if (a.z > 0.0) keep *= smoothstep(a.z * 0.7, a.z * 1.25, length(vWorld.xz - a.xy)); }
    shore *= keep;
    /* a float's part just under the waterline: the water over it shows its own colour, not the sky (reflections carry
       only the sky, so a red buoy's lower half read as a pale ghost at a low angle) */
    /* the same for the board's hull in the water: tinted by the water over it, never bright white or sky */
    float nearB = (1.0 - smoothstep(1.1, 1.8, length(vRest - uHull.xy))) * clamp(uHullK.x, 0.0, 1.0);
    float objK = max(1.0 - keep, nearB) * (1.0 - smoothstep(0.05, 0.8, thick));
    /* seen through the sunlit top layer (bubbles, silt, the surface's own scatter): darker and sea-green, with the
       sky's reflection still on top at a grazing angle */
    vec3 under = refr / (1.0 + refr * 0.6) * exp(-uAbsorb * 2.6) * vec3(0.6, 0.85, 0.86) + body * 0.6;   /* a sunlit white hull is HDR-bright: compress it first */
    if (!none) col = mix(col, mix(under, refl, F * 0.6), objK * 0.9);
    if (shore > 0.01) { float fs = foamTex(vRest * 2.6 + 5.0, 2.6) * 0.6 + foamTex(vRest * 0.7 - 2.0, 0.7) * 0.4; foam = max(foam, clamp(shore * smoothstep(0.18, 0.6, fs + shore * 0.35) * 1.15, 0.0, 0.95)); }
  }
  if (objFoam > 0.01) { float fo = foamTex(vRest * 5.0 + 11.0, 5.0) * 0.45 + vnoise(vRest * 3.5 - uTime * 0.2) * 0.35 + vnoise(vRest * 11.0) * 0.2; foam = max(foam, clamp(objFoam * smoothstep(0.42, 0.9, fo + objFoam * 0.1), 0.0, 0.7)); }   /* lacy and broken, never a solid white skirt */
  foam *= 1.0 - smoothstep(60.0, 400.0, vViewZ) * 0.6 * (1.0 - shore);
  vec3 foamCol = uSkyAmb * 0.95 + uSunColor * uSunPower * 0.022 * max(dot(N, uSunDir), 0.0);
  col = mix(col, foamCol * (1.0 + shore * 0.35), foam);
  /* night: churned water glows */
  if (uGlow.r + uGlow.g + uGlow.b > 0.0) col += uGlow * (foam * 1.3 + wk * 0.6) * (0.6 + 0.4 * vnoise(vRest * 4.0 + uTime));

  /* haze into the sky's horizon colour in this direction */
  float dist = length(vWorld - cameraPosition);
  vec3 hz = sky(normalize(vec3(-V.x, 0.06, -V.z)), 3.0);   /* the same colour the cloud dome lays over the horizon */
  col = mix(col, hz, 1.0 - exp(-dist * uHaze));
  col = clamp(col, 0.0, 30000.0);
  if (uDbg > 0.5) col = vec3(shore, min(thick * max(V.y, 0.02), 4.0) / 4.0, foam) * 4.0;  /* debug: shore mask, depth, foam */
  gl_FragColor = vec4(col, 1.0);
}`;

export class Ocean {
  constructor({ detail = 22 } = {}) {
    const u0 = Array.from({ length: MAX_WAVES }, () => new THREE.Vector4());
    const u1 = Array.from({ length: MAX_WAVES }, () => new THREE.Vector4());
    this.uniforms = {
      uW0: { value: u0 }, uW1: { value: u1 }, uTime: { value: 0 }, uCenter: { value: new THREE.Vector2() },
      uEnv: { value: null }, uEnvRot: { value: new THREE.Matrix3() },
      uScene: { value: null }, uSceneDepth: { value: null }, uProj: { value: new THREE.Vector4(1, 1, 0, 0) }, uCamWorld: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uBoard: { value: new THREE.Vector2(0, 0) }, uHull: { value: new THREE.Vector4(0, 0, 0, 1) }, uHullK: { value: new THREE.Vector2(0, 0) }, uHullS: { value: new THREE.Vector2(0.72, 0.3) }, uSwim: { value: new THREE.Vector4() }, uSpl: { value: Array.from({ length: SPL_N }, () => new THREE.Vector4()) }, uSplB: { value: Array.from({ length: SPL_N }, () => new THREE.Vector4()) }, uSplN: { value: 0 }, uSwimK: { value: new THREE.Vector4() }, uNoShore: { value: Array.from({ length: 16 }, () => new THREE.Vector3()) }, uDbg: { value: 0 }, uBow: { value: new THREE.Vector4(0, 0, 0, 1) }, uBowK: { value: new THREE.Vector4(0, 0, 0, 0) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color(1, 1, 1) }, uSunPower: { value: 6 }, uSkyAmb: { value: new THREE.Color(0.5, 0.6, 0.7) },
      uDeep: { value: new THREE.Color(0.012, 0.05, 0.07) }, uScatter: { value: new THREE.Color(0.05, 0.42, 0.36) }, uAbsorb: { value: new THREE.Vector3(0.55, 0.11, 0.075) },
      uRough: { value: 0.07 }, uHaze: { value: 0.00028 }, uFoamJ: { value: 0.32 }, uFoam: { value: 1 }, uDetail: { value: 1 }, uWindDir: { value: 0.6 }, uReflect: { value: 1 },
      uTrail: { value: Array.from({ length: TRAIL_N }, () => new THREE.Vector4()) }, uTrailN: { value: 0 }, uTrailBox: { value: new THREE.Vector3(0, 0, 0) },
      uShadow: { value: new THREE.Vector4(0, 0, 0, 0) }, uShadowSize: { value: new THREE.Vector2(0.45, 1.0) }, uShadowB: { value: new THREE.Vector4(0, 1, 0, 0) },
      uObj: { value: Array.from({ length: OBJ_N }, () => new THREE.Vector4()) }, uObjN: { value: 0 }, uGlow: { value: new THREE.Color(0, 0, 0) },
    };
    this.material = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: this.uniforms, defines: { DETAIL_N: detail } });
    this.mesh = new THREE.Mesh(polarGrid(), this.material);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 1; this.mesh.name = 'ocean';
    this.trail = []; this._trailT = 0;
  }
  setDetail(n) { this.material.defines.DETAIL_N = n; this.material.needsUpdate = true; }
  /* shadow of the board + rider on the water, cast along the sun from height h above the surface */
  setShadow(x, z, h, yaw, sunDir, strength = 1, rider = true) {
    const k = h / Math.max(sunDir.y, 0.15);
    this.uniforms.uShadow.value.set(x - sunDir.x * k, z - sunDir.z * k, yaw, strength * Math.exp(-h * 0.35));
    this.uniforms.uShadowSize.value.set(0.42 + h * 0.06, 0.95 + h * 0.08 + 0.6 / Math.max(sunDir.y, 0.25) * 0.3);
    /* body streak: the rider (~1.65 m) standing on the board, cast along the sun */
    const hx = -sunDir.x, hz = -sunDir.z, hl = Math.hypot(hx, hz) || 1;
    const len = Math.min(7, 1.65 * hl / Math.max(sunDir.y, 0.12));
    this.uniforms.uShadowB.value.set(hx / hl, hz / hl, len, rider ? strength * Math.exp(-h * 0.25) : 0);
  }
  /* objects in the water, nearest first: [{x, z, r, s}] */
  setObjects(list) {
    const arr = this.uniforms.uObj.value, n = Math.min(list.length, OBJ_N);
    for (let i = 0; i < n; i++) arr[i].set(list[i].x, list[i].z, list[i].r, list[i].s ?? 1);
    this.uniforms.uObjN.value = n;
  }
  /* splash marks: [{x, z, t, life, r0, r1, s, kind}] */
  setSplashes(list) {
    const A = this.uniforms.uSpl.value, B = this.uniforms.uSplB.value, n = Math.min(list.length, SPL_N);
    for (let i = 0; i < n; i++) { const f = list[i]; A[i].set(f.x, f.z, f.t, f.life); B[i].set(f.r0, f.r1, f.s * (f.e ?? 1), f.kind || 0); }
    this.uniforms.uSplN.value = n;
  }
  setWaves(waves) { packWaves(waves, this.uniforms.uW0.value, this.uniforms.uW1.value); }
  setSky(sky) {
    const u = this.uniforms;
    u.uEnv.value = sky.texture; u.uEnvRot.value.copy(sky.envRot); u.uSunDir.value.copy(sky.sunDir);
    u.uSunColor.value.copy(sky.sunColor); u.uSkyAmb.value.copy(sky.ambient);
  }
  setLook(look = {}) {
    const u = this.uniforms;
    u.uGlow.value.setRGB(0, 0, 0); u.uReflect.value = 1;
    for (const [k, v] of Object.entries(look)) {
      const key = 'u' + k[0].toUpperCase() + k.slice(1);
      if (!u[key]) continue;
      if (u[key].value?.set && Array.isArray(v)) u[key].value.set(...v); else u[key].value = v;
    }
  }
  setBow(x, z, fx, fz, k, hull, speed = 0, turn = 0) { this.uniforms.uBow.value.set(x, z, fx, fz); this.uniforms.uBowK.value.set(k, hull, speed, turn); }
  /* record the mast's path for the wake (strength 0 when the board is not cutting the water) */
  addTrail(x, z, strength, dt) {
    this._trailT += dt;
    for (const p of this.trail) p.age += dt;
    if (this._trailT > 0.12 || !this.trail.length) { this._trailT = 0; this.trail.unshift({ x, z, age: 0, s: strength }); }
    else { this.trail[0].x = x; this.trail[0].z = z; this.trail[0].s = strength; }
    while (this.trail.length > TRAIL_N || (this.trail.length && this.trail[this.trail.length - 1].age > 10)) this.trail.pop();
  }
  update(t, camera, res) {
    const u = this.uniforms;
    u.uTime.value = t;
    const snap = 0.2;
    u.uCenter.value.set(Math.round(camera.position.x / snap) * snap, Math.round(camera.position.z / snap) * snap);
    u.uNear.value = camera.near; u.uFar.value = camera.far;
    { camera.updateMatrixWorld(); const e = camera.projectionMatrix.elements; u.uProj.value.set(e[0], e[5], e[8], e[9]); u.uCamWorld.value.copy(camera.matrixWorld); }
    if (res) u.uRes.value.copy(res);
    const tr = this.trail, arr = u.uTrail.value; let cx = 0, cz = 0;
    for (let i = 0; i < tr.length; i++) { arr[i].set(tr[i].x, tr[i].z, tr[i].age, tr[i].s); cx += tr[i].x; cz += tr[i].z; }
    u.uTrailN.value = tr.length;
    if (tr.length) {
      cx /= tr.length; cz /= tr.length; let r = 0;
      for (const p of tr) r = Math.max(r, Math.hypot(p.x - cx, p.z - cz) + 0.3 + p.age * 0.5);
      u.uTrailBox.value.set(cx, cz, r);
    }
  }
}

/* Foam meshes that lie on the water (boat wakes, bow sheets): the vertex shader finds the water height itself, from
   the same waves and the same distance fade as the ocean mesh, so the CPU sends only x, z and a lift above the surface
   (position.y). Saves thousands of wave lookups per frame and matches the drawn water exactly. */
export function onWater(mat, ocean) {
  const U = ocean.uniforms;
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uW0: U.uW0, uW1: U.uW1, uTime: U.uTime, uCenter: U.uCenter });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
uniform vec4 uW0[${MAX_WAVES}]; uniform vec4 uW1[${MAX_WAVES}]; uniform float uTime; uniform vec2 uCenter;
vec3 gDisp(vec2 p, float spacing) {
  vec3 d = vec3(0.0);
  for (int i = 0; i < ${MAX_WAVES}; i++) {
    vec4 a = uW0[i]; vec4 b = uW1[i];
    float A = a.w * smoothstep(2.0 * spacing, 5.0 * spacing, 6.2831853 / a.z);
    float th = a.z * dot(a.xy, p) - b.y * uTime + b.z, qa = b.x * A;
    d.x += qa * a.x * cos(th); d.z += qa * a.y * cos(th); d.y += A * sin(th);
  }
  return d;
}
float waterY(vec2 x) {
  float spacing = 0.2 + length(x - uCenter) * 0.045; vec2 p = x;
  for (int k = 0; k < 3; k++) { vec3 d = gDisp(p, spacing); p = x - d.xz; }
  return gDisp(p, spacing).y;
}`).replace('#include <begin_vertex>', 'vec3 transformed = vec3(position.x, position.y + waterY(position.xz), position.z);');
  };
  mat.customProgramCacheKey = () => 'onwater';
  return mat;
}
