// Inflatable race arches, built in code: one tube of inflated chambers (seams every ~0.9 m) rising from two
// floating pontoons and curving over the top, a printed banner hanging under the crown, pennants on top, an
// LED strip along the inside edge whose lights chase toward the next arch, and guy lines to the water.
// Animated: the arch bobs and tilts on the swell; the next arch breathes and its LEDs run; passing it squashes
// the arch, flashes it white then green and throws confetti (the confetti lives in holo.js).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const COL = { gate: 0xff5a1f, pump: 0xffc21a, finish: 0x23c46e, channel: 0x23c46e };
const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const canvasTex = (w, h, draw, srgb = true) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };

/* seams and a white crown band along the tube (u = along the length, v = around) */
let seamTex = null;
function seams() {
  if (seamTex) return seamTex;
  seamTex = canvasTex(256, 64, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, 0, 3, h); g.fillRect(w - 2, 0, 2, h);
    g.fillStyle = 'rgba(255,255,255,0.0)';
  });
  seamTex.wrapS = THREE.RepeatWrapping; return seamTex;
}
/* the printed PVC skin, one chamber per repeat (u along the tube, v around it: v 0.25 and 0.75 are the faces
   the rider sees): the arch colour, welded seams with stitching, a white side stripe, a round badge per
   chamber, and a faint fabric weave; plus a bump map for the raised welds and the weave */
const skinCache = {};
function skin(kind) {
  if (skinCache[kind]) return skinCache[kind];
  const col = '#' + new THREE.Color(COL[kind] ?? COL.gate).getHexString(), W = 256, H = 256;
  const map = canvasTex(W, H, (g) => {
    g.fillStyle = col; g.fillRect(0, 0, W, H);
    /* soft shading of the inflated chamber: slightly darker toward the seams */
    const sh = g.createLinearGradient(0, 0, W, 0); sh.addColorStop(0, 'rgba(0,0,0,0.16)'); sh.addColorStop(0.12, 'rgba(0,0,0,0)'); sh.addColorStop(0.88, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.16)'); g.fillStyle = sh; g.fillRect(0, 0, W, H);
    /* white racing stripes along both faces, with a thin dark keyline */
    for (const v of [0.25, 0.75]) { g.fillStyle = 'rgba(255,255,255,0.96)'; g.fillRect(0, H * v - 14, W, 9); g.fillRect(0, H * v + 5, W, 9); g.fillStyle = 'rgba(12,34,48,0.55)'; g.fillRect(0, H * v - 3, W, 6); }
    /* a badge on the top of each chamber: white disc with a dark wave mark */
    const bx = W / 2, by = H * 0.5; g.fillStyle = '#ffffff'; g.beginPath(); g.ellipse(bx, by, 34, 30, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#0c2230'; g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(bx - 20, by + 6); g.bezierCurveTo(bx - 8, by - 16, bx + 4, by + 18, bx + 20, by - 6); g.stroke();
    /* welded seam at the chamber ends, with stitch dashes either side */
    g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(0, 0, 4, H); g.fillRect(W - 3, 0, 3, H);
    g.fillStyle = 'rgba(255,255,255,0.35)'; for (let y = 0; y < H; y += 10) { g.fillRect(9, y, 2, 5); g.fillRect(W - 12, y + 5, 2, 5); }
    /* weave: fine cross-hatching noise */
    const im = g.getImageData(0, 0, W, H), d = im.data;
    for (let i = 0; i < W * H; i++) { const x = i % W, y = (i / W) | 0, n = ((x + y) & 3 ? 0 : 6) + ((x - y) & 3 ? 0 : 6) + Math.random() * 6 - 9; d[i * 4] += n; d[i * 4 + 1] += n; d[i * 4 + 2] += n; }
    g.putImageData(im, 0, 0);
  });
  const bump = canvasTex(W, H, (g) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
    const im = g.getImageData(0, 0, W, H), d = im.data;
    for (let i = 0; i < W * H; i++) { const x = i % W, y = (i / W) | 0, n = 128 + ((x + y) % 4 < 2 ? 10 : -10) + ((x - y + 1024) % 4 < 2 ? 8 : -8) + (x < 5 || x > W - 5 ? 70 : 0); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = n; }
    g.putImageData(im, 0, 0);
  }, false);
  for (const t of [map, bump]) t.wrapS = THREE.RepeatWrapping;
  return (skinCache[kind] = { map, bump });
}
/* flags: coloured cloth that ripples in the wind (vertex shader; uv.x = 0 at the pole, 1 at the free edge) */
const flagU = { uFlagT: { value: 0 } };
function flagMat(tex, amp = 1) {
  const m = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.75 });
  m.onBeforeCompile = sh => {
    sh.uniforms.uFlagT = flagU.uFlagT; sh.uniforms.uAmp = { value: amp };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uFlagT; uniform float uAmp;').replace('#include <begin_vertex>', `#include <begin_vertex>
      { float k = uv.x, ph = modelMatrix[3].x * 0.7 + modelMatrix[3].z * 0.3, t = uFlagT;
        float gust = 0.75 + 0.25 * sin(t * 0.7 + ph);
        transformed.z += (sin(k * 6.5 - t * 8.5 + ph) * 0.11 + sin(k * 13.0 - t * 15.0 + ph * 1.7) * 0.035) * k * uAmp * gust;
        transformed.y += sin(k * 4.0 - t * 6.0 + ph) * 0.03 * k * uAmp; }`);
  };
  m.customProgramCacheKey = () => 'flag' + amp;
  return m;
}
const FLAG_COLS = ['#ff5a1f', '#16b3ad', '#ffc21a', '#1f3f8f', '#e8366b'];
function pennantTex(a, b) {
  return canvasTex(256, 128, (g, W, H) => {
    g.fillStyle = a; g.fillRect(0, 0, W, H); g.fillStyle = b; g.fillRect(0, H * 0.38, W, H * 0.24);
    g.fillStyle = '#ffffff'; g.fillRect(0, H * 0.32, W, H * 0.05); g.fillRect(0, H * 0.63, W, H * 0.05);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, 10, H);   /* the hem at the pole */
  });
}
function featherTex(a, b) {
  return canvasTex(128, 512, (g, W, H) => {
    g.fillStyle = a; g.fillRect(0, 0, W, H);
    g.fillStyle = b; g.beginPath(); g.moveTo(W, H * 0.55); g.bezierCurveTo(W * 0.3, H * 0.65, W * 0.4, H * 0.85, W, H); g.lineTo(W, H * 0.55); g.fill();
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 12, H);
    g.save(); g.translate(W * 0.56, H * 0.52); g.rotate(-Math.PI / 2); g.font = 'italic 900 64px "Barlow Condensed", Arial Narrow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#ffffff'; g.fillText('SKYWAKE', 0, 0); g.restore();
  });
}
/* LED strip: bright dots on dark, scrolled along u to make the lights run */
let ledTex = null;
function leds() {
  if (ledTex) return ledTex;
  ledTex = canvasTex(128, 16, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) { const x = i * 16 + 8, gr = g.createRadialGradient(x, 8, 0, x, 8, 8); const k = (i + 1) / 8; gr.addColorStop(0, `rgba(255,255,255,${0.25 + 0.75 * k})`); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x - 8, 0, 16, 16); }
  }, false);
  ledTex.wrapS = THREE.RepeatWrapping; return ledTex;
}
function bannerTex(kind, n, ch = 192, safe = 1) {
  /* the panel is cut to the arch's curve: the print sits in its lower part, scaled into the width that is
     still full at the top of the lettering (safe = that width / the panel's width) */
  return canvasTex(1024, ch, (g, w, h0) => {
    const fin = kind === 'finish', acc = kind === 'pump' ? '#ffc21a' : '#ff5a1f';
    const gr = g.createLinearGradient(0, 0, 0, h0); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#e8eef2'); g.fillStyle = gr; g.fillRect(0, 0, w, h0);
    if (fin) { for (let i = 0; i < 32; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#14181c' : '#ffffff'; g.fillRect(i * 32, h0 - 48 + j * 24, 32, 24); } }
    else { g.fillStyle = acc; g.fillRect(0, h0 - 18, w, 18); g.fillStyle = '#0c2230'; g.fillRect(0, h0 - 22, w, 4); }
    const h = 150, sc = Math.max(0.5, safe * 0.94);
    g.save(); g.translate(w / 2, h0 - 30 - h / 2); g.scale(sc, sc); g.translate(-w / 2, -h / 2);
    g.font = 'italic 900 96px "Barlow Condensed", Arial Narrow, sans-serif'; g.textBaseline = 'middle';
    g.fillStyle = '#0c2230'; g.textAlign = 'left'; g.fillText('SKY', fin ? 250 : 60, h / 2 + 4);
    const sw = g.measureText('SKY').width; g.fillStyle = '#ff7a2a'; g.fillText('WAKE', (fin ? 250 : 60) + sw, h / 2 + 4);
    g.textAlign = 'right'; g.fillStyle = '#0c2230';
    g.fillText(fin ? 'FINISH' : kind === 'pump' ? 'PUMP' : String(n).padStart(2, '0'), w - (fin ? 120 : 60), h / 2 + 4);
    if (!fin) { g.font = '700 30px Barlow, Arial, sans-serif'; g.textAlign = 'center'; g.fillStyle = '#5a7380'; g.fillText('CUP · EFOIL SERIES', w / 2 + 40, h / 2 + 6); }
    g.restore();
  });
}

/* the arch's centre line: up the left column, a rounded crown, down the right (x across, y up) */
function archCurve(w, H) {
  const r = Math.min(w * 0.95, 2.6), pts = [];
  pts.push(new THREE.Vector3(-w, -0.2, 0), new THREE.Vector3(-w, H * 0.35, 0), new THREE.Vector3(-w, H - r, 0));
  for (let i = 1; i < 12; i++) { const a = Math.PI - i / 12 * Math.PI / 2; pts.push(new THREE.Vector3(-w + r + Math.cos(a) * r, H - r + Math.sin(a) * r, 0)); }
  pts.push(new THREE.Vector3(-w + r, H, 0), new THREE.Vector3(w - r, H, 0));
  for (let i = 1; i < 12; i++) { const a = Math.PI / 2 - i / 12 * Math.PI / 2; pts.push(new THREE.Vector3(w - r + Math.cos(a) * r, H - r + Math.sin(a) * r, 0)); }
  pts.push(new THREE.Vector3(w, H - r, 0), new THREE.Vector3(w, H * 0.35, 0), new THREE.Vector3(w, -0.2, 0));
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.2);
}
/* a tube whose radius swells between seams, like inflated chambers */
function chamberTube(curve, R, chamber = 0.9, segs = 220, radial = 22, inset = 0) {
  const len = curve.getLength(), frames = curve.computeFrenetFrames(segs, false);
  const pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, p = curve.getPointAt(t), s = t * len;
    const ph = (s / chamber) % 1, r = R * (0.93 + 0.07 * Math.sin(ph * Math.PI)) - inset;
    const N = frames.normals[i], B = frames.binormals[i];
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
      const nx = c * N.x + sn * B.x, ny = c * N.y + sn * B.y, nz = c * N.z + sn * B.z;
      pos.push(p.x + nx * r, p.y + ny * r, p.z + nz * r); nor.push(nx, ny, nz); uv.push(s / chamber, j / radial);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}

/* the inflatable foot under each column: a lathe profile from the column radius down and out over the float */
function footGeo(R) {
  const pts = [[R * 1.04, 0.86], [R * 1.08, 0.62], [R * 1.3, 0.42], [0.5, 0.28], [0.62, 0.2], [0.68, 0.13], [0.64, 0.06], [0.0, 0.05]].map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(pts, 40);
}
const footMats = new Map();
function footMat(tint) {
  const k = tint.getHexString(); if (footMats.has(k)) return footMats.get(k);
  /* seams: eight welded gores down the skirt, darker at the weld */
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.fillStyle = '#' + k; g.fillRect(0, 0, 256, 64);
  const sh = g.createLinearGradient(0, 0, 0, 64); sh.addColorStop(0, 'rgba(255,255,255,0.10)'); sh.addColorStop(1, 'rgba(0,0,0,0.18)'); g.fillStyle = sh; g.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 8; i++) { const x = i * 32; g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x, 0, 2, 64); g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x + 2, 0, 1, 64); }
  g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(0, 40, 256, 5);   /* a white stripe round the skirt */
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8;
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: t, roughness: 0.45, clearcoat: 0.3, clearcoatRoughness: 0.35, envMapIntensity: 0.65, side: THREE.DoubleSide });
  footMats.set(k, m); return m;
}
let ponM = null;
function ponMat() {
  if (ponM) return ponM;
  /* dark rubber float: a fine grain and a lighter rubbing strake round the outside */
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.fillStyle = '#2b3136'; g.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 1400; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${0.03 + Math.random() * 0.05})`; g.fillRect(Math.random() * 256, Math.random() * 64, 2, 1); }
  g.fillStyle = '#4a535b'; g.fillRect(0, 28, 256, 8);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 1); t.anisotropy = 8;
  ponM = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: t, roughness: 0.6, clearcoat: 0.25, clearcoatRoughness: 0.5 });
  return ponM;
}
const ROPE_M = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.85 });

export function makeArch(kind, w, n) {
  const H = Math.max(4.2, Math.min(5.4, w * 1.05)), R = 0.36;
  const root = new THREE.Group(); root.name = 'arch';
  const tint = new THREE.Color(COL[kind] ?? COL.gate);
  /* glossy PVC: saturated colour, a clear coat that catches the sky, only a hint of sheen (more washes it pink) */
  const SK = skin(kind); SK.map.repeat.set(1, 1);
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: SK.map, bumpMap: SK.bump, bumpScale: 0.6, roughness: 0.42, clearcoat: 0.3, clearcoatRoughness: 0.3, sheen: 0.08, sheenRoughness: 0.6, sheenColor: tint.clone(), emissive: tint.clone(), emissiveIntensity: 0, envMapIntensity: 0.65 });   /* semi-gloss PVC: a mirror coat washed the orange to pale pink under a bright sky */
  const curve = archCurve(w, H);
  const tube = new THREE.Mesh(chamberTube(curve, R), mat); tube.castShadow = true; root.add(tube);
  /* white sleeves on the columns just above the pontoons */
  const sleeveM = new THREE.MeshPhysicalMaterial({ color: 0xf6f4ee, roughness: 0.5, clearcoat: 0.4, sheen: 0.4 });
  for (const sx of [-1, 1]) {
    const sl = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.06, R * 1.06, 0.42, 24, 1, true), sleeveM); sl.position.set(sx * w, 0.98, 0); root.add(sl);
    /* the column's foot: an inflated skirt flaring from the column out over the float, so the tube grows out
       of the base instead of standing in a flat disc */
    const foot = new THREE.Mesh(footGeo(R), footMat(tint)); foot.position.set(sx * w, 0, 0); foot.castShadow = true; root.add(foot);
    /* pontoon: a fat ring float, a white grab rope round it and four handle loops */
    const pon = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.21, 16, 40), ponMat()); pon.rotation.x = Math.PI / 2; pon.position.set(sx * w, 0.02, 0); root.add(pon);
    const rope = new THREE.Mesh(new THREE.TorusGeometry(0.66 + 0.2, 0.022, 6, 48), ROPE_M); rope.rotation.x = Math.PI / 2; rope.position.set(sx * w, 0.08, 0); root.add(rope);
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4, lp = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.018, 5, 12, Math.PI), ROPE_M);
      lp.position.set(sx * w + Math.cos(a) * 0.87, 0.08, Math.sin(a) * 0.87); lp.rotation.set(0, -a + Math.PI / 2, 0); root.add(lp); }
    /* pennant on top of each column: the pole stands in the tube's crown (no gap) */
    const r = Math.min(w * 0.95, 2.6), px = sx * (w - r * 0.42), dx = Math.abs(px) - (w - r), cy = dx > 0 ? H - r + Math.sqrt(Math.max(0, r * r - dx * dx)) : H;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.026, 1.25, 8), new THREE.MeshStandardMaterial({ color: 0xe6e6e6, metalness: 0.9, roughness: 0.25 })); pole.position.set(px, cy + R * 0.55 + 0.6, 0); root.add(pole);
    /* a two-tone pennant flying off the pole (it ripples in the shader) */
    const fl0 = 1.05, fg = new THREE.PlaneGeometry(fl0, 0.5, 16, 2); fg.translate(-sx * fl0 / 2, 0, 0);
    { const fp = fg.attributes.position, fu = fg.attributes.uv; for (let i = 0; i < fp.count; i++) { const k = Math.abs(fp.getX(i)) / fl0; fp.setY(i, fp.getY(i) * (1 - k * 0.7)); fu.setX(i, k); } fg.computeVertexNormals(); }
    const ci = (n + (sx > 0 ? 1 : 0)) % FLAG_COLS.length;
    const flag = new THREE.Mesh(fg, flagMat(kind === 'finish' ? pennantTex('#23c46e', '#ffffff') : pennantTex(FLAG_COLS[ci], FLAG_COLS[(ci + 2) % FLAG_COLS.length]), 1));
    flag.position.set(px, cy + R * 0.55 + 1.0, 0); flag.userData.side = sx; root.add(flag);
    /* a tall feather flag on the float, outside the column */
    const fh = 2.6, fw = 0.62, ff = new THREE.PlaneGeometry(fw, fh, 8, 14); ff.translate(fw / 2, fh / 2 + 0.55, 0);
    { const fp = ff.attributes.position, fu = ff.attributes.uv; for (let i = 0; i < fp.count; i++) { const x = fp.getX(i), y = fp.getY(i), top = fh + 0.55, t = clamp01((y - (top - 0.75)) / 0.75), b = clamp01((0.55 + 0.4 - y) / 0.4);
        const wd = fw * Math.sqrt(Math.max(0.0, 1 - t * t)) * (1 - 0.35 * b); fp.setX(i, x / fw * wd); fu.setX(i, x / fw); } }
    ff.computeVertexNormals();
    const fc = FLAG_COLS[(n + (sx > 0 ? 3 : 1)) % FLAG_COLS.length];
    const feather = new THREE.Mesh(ff, flagMat(featherTex(fc, kind === 'finish' ? '#23c46e' : '#0c2230'), 0.55));
    feather.position.set(sx * (w + 0.62), 0.05, 0); feather.rotation.y = sx > 0 ? 0 : Math.PI; root.add(feather);
    const fpole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, fh + 0.7, 8), new THREE.MeshStandardMaterial({ color: 0x2b2f33, metalness: 0.6, roughness: 0.4 }));
    fpole.position.set(sx * (w + 0.62), (fh + 0.7) / 2 + 0.05, 0); root.add(fpole);
    /* guy ropes, fore and aft, from the column to small anchor floats */
    const ropeM = new THREE.MeshStandardMaterial({ color: 0xd9d4c8, roughness: 0.85 }), floatM = new THREE.MeshPhysicalMaterial({ color: tint, roughness: 0.4, clearcoat: 0.6 });
    for (const sz of [-1, 1]) {
      const a = new THREE.Vector3(sx * w, H * 0.45, sz * R * 0.6), b = new THREE.Vector3(sx * (w + 0.9), 0.05, sz * 2.6), d = b.clone().sub(a);
      const ln = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, d.length(), 5), ropeM);
      ln.position.copy(a).addScaledVector(d, 0.5); ln.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()); root.add(ln);
      const fl = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 10), floatM); fl.position.copy(b); fl.scale.y = 0.8; fl.userData.anchor = true; root.add(fl);
    }
  }
  /* LED strip along the inside of the arch (offset toward its centre) */
  const ledCurve = new THREE.CatmullRomCurve3(curve.getPoints(80).map(p => { const v = p.clone(); v.x *= (w - R * 0.95) / w; v.y = Math.min(v.y, H - R * 0.95); return v; }));
  const ledT = leds().clone(); ledT.needsUpdate = true; ledT.wrapS = THREE.RepeatWrapping; ledT.repeat.set(curve.getLength() / 0.5, 1);
  const ledM = new THREE.MeshBasicMaterial({ map: ledT, color: new THREE.Color(0.3, 0.9, 1).multiplyScalar(2), toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const led = new THREE.Mesh(new THREE.TubeGeometry(ledCurve, 160, 0.05, 6, false), ledM); root.add(led);
  /* banner: a padded panel cut to the arch's own inner line, so its top and shoulders tuck into the tube
     (no loose rectangle, no straps); the print sits in the full-width lower band, both faces read right */
  const r = Math.min(w * 0.95, 2.6), ri = r - R + 0.07, cx = w - r, cyc = H - r, yTop = H - R + 0.07;
  const half = y => (y > cyc ? cx + Math.sqrt(Math.max(0, ri * ri - (y - cyc) ** 2)) : w - R + 0.07);
  const hb = Math.min(1.5, Math.max(1.05, w * 0.3)), yb = yTop - hb - 0.07, hw = half(yb) - 0.05;
  const shape = new THREE.Shape(), cr = 0.12;
  shape.moveTo(-hw + cr, yb);
  shape.lineTo(hw - cr, yb); shape.quadraticCurveTo(hw, yb, hw, yb + cr);
  for (let i = 0; i <= 24; i++) { const y = yb + cr + (yTop - yb - cr) * i / 24; shape.lineTo(Math.min(hw, half(y)), y); }
  for (let i = 24; i >= 0; i--) { const y = yb + cr + (yTop - yb - cr) * i / 24; shape.lineTo(-Math.min(hw, half(y)), y); }
  shape.quadraticCurveTo(-hw, yb, -hw + cr, yb);
  const chPx = Math.max(64, Math.round(1024 * (yTop - yb) / (2 * hw)));
  /* lettering is ~150 px tall above a 30 px hem: find the panel's width at the top of it */
  let safe = 1;
  for (let k = 0; k < 4; k++) { const letterTop = yb + (30 + 150 * safe * 0.94) / chPx * (yTop - yb); safe = Math.min(1, (half(Math.min(letterTop, yTop - 0.05)) - 0.12) / hw); }
  const bt = bannerTex(kind, n, chPx, safe), bannerM = new THREE.MeshStandardMaterial({ map: bt, roughness: 0.6 });
  const pad = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 6 }), new THREE.MeshStandardMaterial({ color: 0xf2f4f5, roughness: 0.7 }));
  pad.position.z = -0.025; root.add(pad);
  const face = new THREE.ShapeGeometry(shape, 6), fu = face.attributes.uv, fpp = face.attributes.position;
  for (let i = 0; i < fu.count; i++) fu.setXY(i, (fpp.getX(i) + hw) / (2 * hw), (fpp.getY(i) - yb) / (yTop - yb));
  for (const side of [1, -1]) {
    const f = new THREE.Mesh(side > 0 ? face : face.clone(), bannerM); f.position.z = side * 0.04;
    if (side < 0) { f.rotation.y = Math.PI; } root.add(f);
  }
  root.userData = { ...root.userData, mat, ledM, ledT, kind, w, H, t: Math.random() * 10, passT: -1, on: 0, tint };
  root.traverse(o => { if (o.isMesh && o !== led) o.castShadow = true; });
  /* the anchor floats' places (the course reads them), then the static parts merged: every child is fixed to the
     root (the flags ripple in their shader), so parts that share a look become one draw. ~35 meshes -> ~12 */
  root.userData.anchors = root.children.filter(m => m.userData.anchor).map(m => m.position.clone());
  mergeStatic(root, led);
  return root;
}
/* materials alike in everything but identity (a new plain material per pole or rope) count as one */
function matKey(m) { return m.map || m.bumpMap || m.transparent ? m.uuid : [m.type, m.color?.getHexString(), m.roughness, m.metalness, m.clearcoat ?? '', m.side].join('|'); }
function mergeStatic(root, keep) {
  const groups = new Map();
  for (const m of root.children) {
    if (!m.isMesh || m === keep) continue;
    const g = m.geometry, sig = matKey(m.material) + '#' + Object.keys(g.attributes).sort().join(',') + (g.index ? 'i' : 'n');
    if (!groups.has(sig)) groups.set(sig, []); groups.get(sig).push(m);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const geos = list.map(m => { m.updateMatrix(); const g = m.geometry.clone(); for (const k of Object.keys(g.morphAttributes)) delete g.morphAttributes[k]; return g.applyMatrix4(m.matrix); });
    const merged = mergeGeometries(geos); if (!merged) continue;
    const one = new THREE.Mesh(merged, list[0].material); one.castShadow = true; one.receiveShadow = list[0].receiveShadow;
    for (const m of list) root.remove(m); root.add(one);
  }
}

const WHITE = new THREE.Color(1, 1, 1), GREEN = new THREE.Color(COL.finish), NEXT_LED = new THREE.Color(0.35, 0.95, 1), IDLE_LED = new THREE.Color(0.25, 0.45, 0.55), DONE_LED = new THREE.Color(0.3, 1, 0.55), PUMP_LED = new THREE.Color(1, 0.8, 0.2);
/* per frame: next = this is the arch to fly next; locked = not yet open (stunt stage) */
export function animateArch(a, dt, next, locked) {
  const u = a.userData; u.t += dt;
  u.on += ((next ? 1 : 0) - u.on) * (1 - Math.exp(-dt * 4));
  let sy = 1, sx = 1;
  if (u.passT >= 0) {
    u.passT += dt; const k = u.passT;
    /* squash and rebound */
    sy = 1 - 0.12 * Math.exp(-k * 5) * Math.cos(k * 18); sx = 1 + 0.05 * Math.exp(-k * 5) * Math.cos(k * 18);
    const fl = Math.max(0, 1 - k * 2.2);
    u.mat.color.copy(WHITE).lerp(GREEN, Math.min(1, k * 3)); u.mat.emissive.copy(WHITE).lerp(GREEN, Math.min(1, k * 2));
    u.mat.emissiveIntensity = 0.12 + fl * 1.6;
    u.ledM.color.copy(DONE_LED).multiplyScalar(1.4);
  } else {
    const br = 1 + u.on * 0.018 * Math.sin(u.t * 3.2);
    sy = br; sx = br;
    u.mat.emissive.copy(u.tint); u.mat.emissiveIntensity = locked ? 0.02 : u.on * (0.12 + 0.1 * Math.sin(u.t * 5));
    u.ledM.color.copy(locked ? IDLE_LED : u.kind === 'pump' ? PUMP_LED : u.on > 0.5 ? NEXT_LED : IDLE_LED).multiplyScalar(locked ? 0.4 : 0.6 + u.on * 1.8);
  }
  u.ledT.offset.x -= dt * (0.6 + u.on * 2.4);
  a.scale.set(sx, sy, 1);
  flagU.uFlagT.value = performance.now() / 1000;
}
export function passArch(a) { a.userData.passT = 0; }
