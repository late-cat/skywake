// Things to collect over the water: gold coins (credits and points), battery cells (+25% charge), boost bolts
// (refill the boost) and golden shells (three hidden per level, kept in the save). They float at chest height,
// spin and bob with a soft glow, and when the rider passes they zip up, flash and burst into sparks.
import * as THREE from 'three';

const canvasTex = (s, draw) => { const c = document.createElement('canvas'); c.width = c.height = s; draw(c.getContext('2d'), s); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
let shared = null;
function assets() {
  if (shared) return shared;
  /* coin face: embossed star and rim on gold */
  const face = canvasTex(256, (g, s) => {
    const c = s / 2, gr = g.createRadialGradient(c * 0.8, c * 0.7, 10, c, c, c); gr.addColorStop(0, '#fff1b8'); gr.addColorStop(0.55, '#f2c04e'); gr.addColorStop(1, '#a8741c');
    g.fillStyle = gr; g.beginPath(); g.arc(c, c, c, 0, 7); g.fill();
    g.lineWidth = 10; g.strokeStyle = 'rgba(120,70,10,.55)'; g.beginPath(); g.arc(c, c, c - 22, 0, 7); g.stroke();
    g.fillStyle = 'rgba(255,250,220,.95)'; g.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 34 : 78; g.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r); }
    g.closePath(); g.fill(); g.strokeStyle = 'rgba(140,80,10,.6)'; g.lineWidth = 5; g.stroke();
  });
  const glow = canvasTex(128, (g, s) => { const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2); gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(0.25, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, s, s); });
  /* relief for the face: the star and an inner ring stand up from the field (normal map from a height map) */
  const reliefN = (() => {
    const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), m = S / 2;
    g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
    g.strokeStyle = '#fff'; g.lineWidth = 12; g.beginPath(); g.arc(m, m, m - 22, 0, 7); g.stroke();
    g.filter = 'blur(2px)'; g.fillStyle = '#fff'; g.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 34 : 78; g.lineTo(m + Math.cos(a) * r, m + Math.sin(a) * r); }
    g.closePath(); g.fill();
    const hd = g.getImageData(0, 0, S, S).data, out = g.createImageData(S, S), H = (x, y) => hd[((Math.min(S - 1, Math.max(0, y)) * S) + Math.min(S - 1, Math.max(0, x))) * 4] / 255;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * 3, dy = (H(x, y + 1) - H(x, y - 1)) * 3, l = Math.hypot(dx, dy, 1), k = (y * S + x) * 4;
      out.data[k] = (-dx / l * 0.5 + 0.5) * 255; out.data[k + 1] = (dy / l * 0.5 + 0.5) * 255; out.data[k + 2] = (1 / l * 0.5 + 0.5) * 255; out.data[k + 3] = 255;
    }
    g.filter = 'none'; g.putImageData(out, 0, 0);
    const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
  })();
  /* polished gold: mirror metal that catches the sky and the sun, a faint warm self-glow so it reads in shade */
  const gold = new THREE.MeshPhysicalMaterial({ color: 0xffc94a, metalness: 1, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.08, emissive: 0x6a4205, emissiveIntensity: 0.35, envMapIntensity: 1.6 });
  const faceM = new THREE.MeshPhysicalMaterial({ map: face, normalMap: reliefN, normalScale: new THREE.Vector2(1.4, 1.4), metalness: 1, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1, emissive: 0x5a3806, emissiveIntensity: 0.3, envMapIntensity: 1.6 });
  const coin = new THREE.CylinderGeometry(0.34, 0.34, 0.07, 48); coin.rotateX(Math.PI / 2);
  const rim = new THREE.TorusGeometry(0.325, 0.03, 12, 56);
  /* four-point twinkle and a soft ring, for the glints and the pick-up burst */
  const twinkle = canvasTex(64, (g, S) => { const m = S / 2; const gr = g.createRadialGradient(m, m, 0, m, m, m); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,250,220,.7)'); gr.addColorStop(1, 'rgba(255,240,200,0)'); g.fillStyle = gr;
    g.beginPath(); g.moveTo(m, 0); g.quadraticCurveTo(m + 3, m - 3, S, m); g.quadraticCurveTo(m + 3, m + 3, m, S); g.quadraticCurveTo(m - 3, m + 3, 0, m); g.quadraticCurveTo(m - 3, m - 3, m, 0); g.fill(); });
  const ringT = canvasTex(128, (g, S) => { const m = S / 2; const gr = g.createRadialGradient(m, m, m * 0.6, m, m, m); gr.addColorStop(0, 'rgba(255,230,160,0)'); gr.addColorStop(0.7, 'rgba(255,236,170,.9)'); gr.addColorStop(1, 'rgba(255,230,160,0)'); g.fillStyle = gr; g.fillRect(0, 0, S, S); });
  /* battery cell: white body, green charge band, metal cap */
  const batt = new THREE.Group();
  const bodyM = new THREE.MeshPhysicalMaterial({ color: 0xf4f6f4, roughness: 0.35, clearcoat: 0.8 }), bandM = new THREE.MeshStandardMaterial({ color: 0x3dff9a, emissive: 0x2bd47a, emissiveIntensity: 1.4 }), capM = new THREE.MeshStandardMaterial({ color: 0xb8c0c6, metalness: 1, roughness: 0.3 });
  const b1 = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.62, 32), bodyM); batt.add(b1);
  const b2 = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.3, 32), bandM); b2.position.y = -0.1; batt.add(b2);
  const b3 = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 20), capM); b3.position.y = 0.35; batt.add(b3);
  /* boost bolt: an extruded lightning bolt */
  const sh = new THREE.Shape(); [[0.05, 0.5], [-0.22, 0.02], [-0.02, 0.02], [-0.1, -0.5], [0.22, 0.06], [0.02, 0.06], [0.12, 0.5]].forEach(([x, y], i) => i ? sh.lineTo(x, y) : sh.moveTo(x, y)); sh.closePath();
  const bolt = new THREE.ExtrudeGeometry(sh, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 3 }); bolt.translate(0, 0, -0.05);
  const boltM = new THREE.MeshPhysicalMaterial({ color: 0x8fe8ff, emissive: 0x2aa8ff, emissiveIntensity: 1.6, roughness: 0.2, clearcoat: 1 });
  /* golden scallop shell with a pearl */
  const shell = new THREE.Group();
  const sp = new THREE.Shape(); sp.moveTo(0, -0.28); for (let i = 0; i <= 24; i++) { const a = Math.PI * 0.12 + i / 24 * Math.PI * 0.76, r = 0.42 + 0.03 * Math.cos(i * Math.PI); sp.lineTo(Math.cos(a) * r, -0.28 + Math.sin(a) * r); } sp.closePath();
  const sg = new THREE.ExtrudeGeometry(sp, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 4 });
  { const p = sg.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i) + 0.28, a = Math.atan2(y, x); p.setZ(i, p.getZ(i) + Math.abs(Math.sin(a * 13)) * 0.04 + Math.hypot(x, y) * 0.12); } sg.computeVertexNormals(); }
  const shellM = new THREE.MeshPhysicalMaterial({ color: 0xffd27a, metalness: 1, roughness: 0.18, emissive: 0x6a4208, emissiveIntensity: 0.9, iridescence: 0.4 });
  shell.add(new THREE.Mesh(sg, shellM));
  const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 16), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.12, clearcoat: 1, iridescence: 1, emissive: 0x444444 })); pearl.position.set(0, -0.12, 0.12); shell.add(pearl);
  shared = { coin, rim, gold, faceM, twinkle, ringT, batt, bolt, boltM, shell, glow, glowCol: { coin: 0xffd36a, battery: 0x4dffa0, boost: 0x5ad8ff, shell: 0xffe08a } };
  return shared;
}
function makeOne(kind) {
  const A = assets(), g = new THREE.Group();
  let body;
  if (kind === 'coin') {
    body = new THREE.Mesh(A.coin, [A.gold, A.faceM, A.faceM]);
    for (const z of [0.036, -0.036]) { const r = new THREE.Mesh(A.rim, A.gold); r.position.z = z; r.scale.z = 0.6; body.add(r); }
  }
  else if (kind === 'battery') { body = A.batt.clone(); body.rotation.z = 0.35; }
  else if (kind === 'boost') { body = new THREE.Mesh(A.bolt, A.boltM); body.scale.setScalar(1.2); }
  else { body = A.shell.clone(); body.scale.setScalar(1.25); }
  const spin = new THREE.Group(); spin.add(body); g.add(spin);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: A.glow, color: A.glowCol[kind], transparent: true, opacity: kind === 'shell' ? 0.9 : 0.55, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  halo.scale.setScalar(kind === 'shell' ? 2.6 : kind === 'coin' ? 1.7 : 1.9); g.add(halo);
  /* glints: little four-point stars that blink around the rim */
  const glints = [];
  if (kind === 'coin' || kind === 'shell') for (let i = 0; i < 4; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: A.twinkle, color: new THREE.Color(0xfff2c0).multiplyScalar(2.2), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    sp.userData = { a: i * 1.57, ph: Math.random() * 6, sp: 1.4 + Math.random() }; g.add(sp); glints.push(sp);
  }
  g.userData = { spin, halo, glints };
  return g;
}

export class Pickups {
  constructor(parent) { this.group = new THREE.Group(); this.group.name = 'pickups'; parent.add(this.group); this.list = []; this.t = 0; this.fx = []; this.fxGroup = new THREE.Group(); parent.add(this.fxGroup); }
  clear() { this.group.clear(); this.list = []; this.fxGroup.clear(); this.fx = []; }
  /* the pick-up burst: gold sparks flying out, a flash ring, and the value floating up */
  burst(p, b) {
    const A = assets(), col = { coin: 0xffd76a, battery: 0x6dffb0, boost: 0x7ae2ff, shell: 0xffe9a0 }[p.kind], at = p.o.position.clone(), hot = new THREE.Color(col).multiplyScalar(2.5);
    const sprite = (map, c, s) => { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })); sp.scale.setScalar(s); sp.position.copy(at); this.fxGroup.add(sp); return sp; };
    for (let i = 0; i < (p.kind === 'shell' ? 26 : 16); i++) {
      const a = Math.random() * Math.PI * 2, e = Math.random() * 1.2 - 0.2, v = 2.5 + Math.random() * 3.5;
      this.fx.push({ o: sprite(A.twinkle, hot, 0.35 + Math.random() * 0.4), v: new THREE.Vector3(Math.cos(a) * Math.cos(e) * v, Math.sin(e) * v + 1.5, Math.sin(a) * Math.cos(e) * v), life: 0.7 + Math.random() * 0.5, t: 0, kind: 'spark' });
    }
    const ring = sprite(A.ringT, col, 0.6); this.fx.push({ o: ring, life: 0.45, t: 0, kind: 'ring' });
    const label = { coin: '+25', battery: '+25%', boost: 'BOOST', shell: 'SHELL!' }[p.kind];
    const c = document.createElement('canvas'); c.width = 256; c.height = 96; const g = c.getContext('2d');
    g.font = 'italic 800 64px "Barlow Condensed", Arial Narrow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 8; g.strokeStyle = 'rgba(40,20,0,.55)'; g.strokeText(label, 128, 50); g.fillStyle = '#' + new THREE.Color(col).getHexString(); g.fillText(label, 128, 50);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const txt = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false, toneMapped: false })); txt.scale.set(1.3, 0.49, 1); txt.position.copy(at).add(new THREE.Vector3(0, 0.6, 0)); txt.renderOrder = 9; this.fxGroup.add(txt);
    this.fx.push({ o: txt, life: 1.0, t: 0, kind: 'text', tex: t });
  }
  updateFx(dt) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i]; f.t += dt; const k = f.t / f.life;
      if (k >= 1) { this.fxGroup.remove(f.o); f.o.material.dispose(); f.tex?.dispose(); this.fx.splice(i, 1); continue; }
      if (f.kind === 'spark') { f.v.y -= 6 * dt; f.v.multiplyScalar(Math.exp(-dt * 2)); f.o.position.addScaledVector(f.v, dt); f.o.material.opacity = (1 - k) * (0.6 + 0.4 * Math.sin(f.t * 40)); f.o.material.rotation += dt * 4; }
      else if (f.kind === 'ring') { f.o.scale.setScalar(0.6 + k * 3.2); f.o.material.opacity = (1 - k) * (1 - k); }
      else { f.o.position.y += dt * 1.1; f.o.material.opacity = k < 0.7 ? 1 : (1 - k) / 0.3; }
    }
  }
  /* list: [{ kind, x, z }]; found: shell ids already in the save (not shown again) */
  build(list, prefix, found = []) {
    this.clear();
    list.forEach((p, i) => {
      const id = `${prefix}:${i}`;
      if (p.kind === 'shell' && found.includes(id)) return;
      const o = makeOne(p.kind); o.position.set(p.x, 1.3, p.z); this.group.add(o);
      this.list.push({ ...p, id, o, taken: false, k: 0, ph: Math.random() * 6 });
    });
  }
  /* b: the board (x, y, z); returns the pickups taken this frame */
  update(dt, field, b, cam) {
    this.t += dt; const got = []; this.updateFx(dt);
    for (const p of this.list) {
      const o = p.o, u = o.userData;
      if (p.taken) {
        if (!p.burst) { p.burst = true; this.burst(p, b); }
        p.k += dt / 0.32; if (p.k >= 1) { o.visible = false; continue; }
        /* zip up toward the rider's chest and shrink */
        o.position.lerp(new THREE.Vector3(b.x, b.y + 1.4, b.z), 1 - Math.exp(-dt * 14));
        const s = 1 + p.k * 0.6; u.spin.scale.setScalar(Math.max(0.01, (1 - p.k) * s)); u.halo.material.opacity = (1 - p.k) * 1.2; u.spin.rotation.y += dt * 25;
        continue;
      }
      const dC = (o.position.x - cam.x) ** 2 + (o.position.z - cam.z) ** 2; o.visible = dC < 600 * 600;
      if (!o.visible) continue;
      const wy = field.height(p.x, p.z);
      o.position.y = wy + 1.25 + Math.sin(this.t * 2.1 + p.ph) * 0.12;
      u.spin.rotation.y = this.t * (p.kind === 'coin' ? 2.6 : 1.4) + p.ph;
      if (p.kind === 'shell') u.halo.material.opacity = 0.7 + 0.3 * Math.sin(this.t * 4 + p.ph);
      else if (p.kind === 'coin') u.halo.material.opacity = 0.5 + 0.15 * Math.sin(this.t * 3 + p.ph);
      /* glints wander round the rim and blink */
      for (const gl of u.glints) {
        const G = gl.userData, a = G.a + this.t * 0.7, w = Math.max(0, Math.sin(this.t * G.sp * 2.2 + G.ph));
        gl.position.set(Math.cos(a) * 0.36, Math.sin(a) * 0.36, 0.08); gl.material.opacity = Math.min(1, w * w * 1.6); gl.scale.setScalar(0.3 + w * 0.62); gl.material.rotation = this.t * 1.5 + G.ph;
      }
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      if (d < (p.kind === 'coin' ? 1.7 : 2.0) && b.y > wy - 1.2) { p.taken = true; p.k = 0; got.push(p); }
    }
    return got;
  }
  /* nearest still on the water (for the radar) */
  each(fn) { for (const p of this.list) if (!p.taken) fn(p); }
}
