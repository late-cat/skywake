// Sky from a Poly Haven puresky HDRI: one texture for the background, the ocean's reflections and
// (through PMREM) image lighting on the rider and board. The loader also finds the sun in the image
// so the directional light, shadows and the sun glint on the water line up with the sky.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

const CLAMP = 900; /* texel cap: a visible sun overflows half floats and fills PMREM with Inf (lesson) */

export async function loadSky(url, renderer, { rotation = 0, sunAz = null } = {}) {
  /* sunAz (radians, world atan2(z, x)): turn the sky so its sun sits at that azimuth */
  const src = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(url);
  const { width: W, height: H, data } = src.image;
  const ch = data.length / (W * H);

  /* sun: brightest texel in the upper half (row 0 is the top of the image) */
  let best = -1, bx = 0, by = 0;
  for (let y = 0; y < H / 2; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * ch, l = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
    if (l > best) { best = l; bx = x; by = y; }
  }
  const texDir = (x, y) => {
    const u = (x + 0.5) / W, v = 1 - (y + 0.5) / H;
    const lat = (v - 0.5) * Math.PI, az = (u - 0.5) * 2 * Math.PI;
    return new THREE.Vector3(Math.cos(lat) * Math.cos(az), Math.sin(lat), Math.cos(lat) * Math.sin(az));
  };
  /* sun colour: average of the hot spot around the peak, normalised to luminance 1 */
  const sunCol = new THREE.Color(0, 0, 0); let n = 0;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const x = (bx + dx + W) % W, y = Math.min(H - 1, Math.max(0, by + dy)), i = (y * W + x) * ch;
    sunCol.r += data[i]; sunCol.g += data[i + 1]; sunCol.b += data[i + 2]; n++;
  }
  const sl = sunCol.r * 0.2126 + sunCol.g * 0.7152 + sunCol.b * 0.0722 || 1;
  sunCol.setRGB(sunCol.r / sl, sunCol.g / sl, sunCol.b / sl);

  /* sky ambient (cosine-weighted upper hemisphere) and horizon colour, from a coarse sampling */
  const amb = new THREE.Color(0, 0, 0); let wsum = 0;
  for (let y = 0; y < H / 2; y += 4) for (let x = 0; x < W; x += 8) {
    const d = texDir(x, y); const i = (y * W + x) * ch; const w = Math.max(d.y, 0) * Math.cos((0.5 - (1 - (y + 0.5) / H)) * Math.PI);
    amb.r += Math.min(data[i], 20) * w; amb.g += Math.min(data[i + 1], 20) * w; amb.b += Math.min(data[i + 2], 20) * w; wsum += w;
  }
  amb.multiplyScalar(1 / wsum);
  const hor = new THREE.Color(0, 0, 0); let hn = 0; const hy = Math.floor(H * 0.47);
  for (let x = 0; x < W; x += 4) { const i = (hy * W + x) * ch; hor.r += Math.min(data[i], 20); hor.g += Math.min(data[i + 1], 20); hor.b += Math.min(data[i + 2], 20); hn++; }
  hor.multiplyScalar(1 / hn);

  /* clamped half-float copy with mipmaps (the ocean reads blurred levels for haze) */
  const half = new Uint16Array(W * H * 4);
  for (let p = 0, q = 0; p < W * H; p++, q += ch) {
    half[p * 4] = THREE.DataUtils.toHalfFloat(Math.min(data[q], CLAMP));
    half[p * 4 + 1] = THREE.DataUtils.toHalfFloat(Math.min(data[q + 1], CLAMP));
    half[p * 4 + 2] = THREE.DataUtils.toHalfFloat(Math.min(data[q + 2], CLAMP));
    half[p * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const tex = new THREE.DataTexture(half, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.flipY = true; tex.mapping = THREE.EquirectangularReflectionMapping; tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
  src.dispose();

  if (sunAz != null) { const d0 = texDir(bx, by); rotation = Math.atan2(d0.z, d0.x) - sunAz; }
  const euler = new THREE.Euler(0, rotation, 0);
  const sunDir = texDir(bx, by).applyEuler(euler).normalize();
  /* matches three's background: sample direction = transpose(R) * world direction */
  const envRot = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(euler)).transpose();

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromEquirectangular(tex).texture; pmrem.dispose();

  return { texture: tex, envMap, euler, envRot, sunDir, sunColor: sunCol, sunPeak: best, ambient: amb, horizon: hor };
}

/* apply a loaded sky to a scene and a sun light */
export function applySky(scene, sky, sun, { sunIntensity = 3.2, envIntensity = 1 } = {}) {
  scene.background = sky.texture; scene.backgroundRotation.copy(sky.euler);
  scene.environment = sky.envMap; scene.environmentRotation.copy(sky.euler); scene.environmentIntensity = envIntensity;
  if (sun) { sun.color.copy(sky.sunColor); sun.intensity = sunIntensity; sun.userData.dir = sky.sunDir.clone(); }
}
