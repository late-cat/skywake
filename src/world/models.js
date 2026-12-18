// Ready-made models (Sketchfab CC BY 4.0 and custom): loaded once, normalised so the long axis runs along +Z (the bow),
// the base sits at y = 0 and the footprint is centred, scaled to a real size in metres.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const raw = new Map();
export function loadRaw(name) {
  if (!raw.has(name)) raw.set(name, loader.loadAsync(`/assets/models/${name}.glb`).then(g => { g.scene.updateMatrixWorld(true); return g.scene; }).catch(e => { console.warn('model failed', name, e); return null; }));
  return raw.get(name);
}
/* how each model is stored: which axis is its length, which way its bow faces, its real size */
export const SPEC = {
  boat_riva: { axis: 'x', sign: -1, size: 7.6, by: 'len' },
  boat_fast: { axis: 'x', sign: -1, size: 8.5, by: 'len' },
  runabout: { axis: 'x', sign: 1, size: 7.8, by: 'len' },
  jetski_a: { axis: 'x', sign: 1, size: 3.2, by: 'len' },
  jetski_b: { axis: 'z', sign: 1, size: 3.2, by: 'len' },
  sailboat: { axis: 'z', sign: 1, size: 9.5, by: 'len' },
  balloon_b: { axis: 'y', size: 21, by: 'height' },
  airliner: { axis: 'x', sign: -1, size: 57, by: 'len' },
  seaplane: { axis: 'x', sign: -1, size: 8.3, by: 'len' },
  palm: { axis: 'y', size: 9, by: 'height' },
  lifeguard: { axis: 'y', size: 4.6, by: 'height' },
  pier: { axis: 'z', sign: 1, size: 24, by: 'len' },
  dockhouse: { axis: 'y', size: 7.4, by: 'height' },   /* real scale already: a stilt house (local z 0) with its jetty running to -z */
  beach_bar: { axis: 'y', size: 3.6, by: 'height' },
  beach_sit: { axis: 'y', size: 1.05, by: 'height' }, beach_stand: { axis: 'y', size: 1.8, by: 'height' }, beach_wave: { axis: 'y', size: 1.9, by: 'height' },
  beach_sit2: { axis: 'y', size: 1.05, by: 'height' }, beach_couple: { axis: 'y', size: 1.75, by: 'height' }, coach: { axis: 'y', size: 1.75, by: 'height' },
  beach_lie: { axis: 'y', size: 0.3, by: 'height' }, beach_kid: { axis: 'y', size: 1.3, by: 'height' },
  /* round 7 */
  fishboat: { axis: 'z', sign: -1, size: 10.5, by: 'len' }, wakeboat: { axis: 'z', sign: 1, size: 7.1, by: 'len' },
  steamer: { axis: 'z', sign: 1, size: 62, by: 'len' }, kayak: { axis: 'x', sign: 1, size: 3.6, by: 'len' },
  log_a: { axis: 'x', sign: 1, size: 6, by: 'len' }, log_b: { axis: 'x', sign: 1, size: 6, by: 'len' },
  logcabin: { axis: 'y', size: 5.9, by: 'height' }, cottage: { axis: 'y', size: 6.4, by: 'height' }, rocklight: { axis: 'y', size: 36, by: 'height' },
};
/* a normalised copy (or a part of the model: `part` matches mesh or node names) */
export async function proto(name, { part = null, size = null, axis = null, sign = null, by = null } = {}) {
  const src = await loadRaw(name); if (!src) return null;
  const sp = { ...(SPEC[name] || { axis: 'y', by: 'height', size: 1 }), ...(axis ? { axis } : {}), ...(sign ? { sign } : {}), ...(size ? { size } : {}), ...(by ? { by } : {}) };
  const g = new THREE.Group();
  src.traverse(o => {
    if (!o.isMesh) return;
    if (part) { let hit = false; for (let n = o; n; n = n.parent) if (part.test(n.name || '')) { hit = true; break; } if (!hit) return; }
    const geo = o.geometry.clone();
    /* meshopt stores positions and normals quantized (normalized ints): baking a transform into those clamps them
       to [-1, 1], so turn them back into floats first */
    for (const k of ['position', 'normal', 'tangent']) {
      const a = geo.getAttribute(k); if (!a || a.array instanceof Float32Array) continue;
      const f = new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) f[i * a.itemSize + j] = a.getComponent(i, j);
      geo.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize));
    }
    geo.applyMatrix4(o.matrixWorld);
    const m = new THREE.Mesh(geo, o.material); m.castShadow = true; m.receiveShadow = true; g.add(m);
  });
  if (!g.children.length) return null;
  /* turn the bow to +Z */
  const rot = new THREE.Matrix4();
  if (sp.axis === 'x') rot.makeRotationY(sp.sign > 0 ? -Math.PI / 2 : Math.PI / 2);
  else if (sp.axis === 'z' && sp.sign < 0) rot.makeRotationY(Math.PI);
  if (!rot.equals(new THREE.Matrix4())) for (const m of g.children) m.geometry.applyMatrix4(rot);
  const box = new THREE.Box3(); for (const m of g.children) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox); }
  const s3 = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const k = sp.by === 'height' ? sp.size / s3.y : sp.size / s3.z;
  for (const m of g.children) { m.geometry.translate(-c.x, -box.min.y, -c.z); m.geometry.scale(k, k, k); m.geometry.computeBoundingSphere(); m.geometry.computeBoundingBox(); }
  g.userData.size = s3.multiplyScalar(k);
  return g;
}
export const cloneProto = p => { const g = new THREE.Group(); for (const m of p.children) { const c = new THREE.Mesh(m.geometry, m.material); c.castShadow = m.castShadow; c.receiveShadow = true; g.add(c); } g.userData.size = p.userData.size; return g; };
/* a soft round glow texture (balloon burners, lamps) */
let glowT = null;
export function glowTex() {
  if (glowT) return glowT;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  glowT = new THREE.CanvasTexture(c); return glowT;
}
/* a name tag that faces the camera */
export function nameTag(text, color = '#ffffff') {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.fillStyle = 'rgba(6,18,26,.72)'; g.beginPath(); g.roundRect(8, 10, 240, 44, 22); g.fill();
  g.font = 'italic 800 32px "Barlow Condensed", Arial Narrow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = color; g.fillText(text, 128, 33);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true })); s.scale.set(1.6, 0.4, 1); s.renderOrder = 10;
  return s;
}
