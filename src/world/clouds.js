// A moving cloud deck over the HDRI sky, so every level's sky has depth and drift: lit cumulus on a
// plane 1.6 km up (self-shadowed toward the sun, silver edges near it, thinning into the horizon haze),
// high cirrus streaks above it, and stars on clear night sky. One dome around the camera, drawn after
// the land (depth-tested, no depth write), premultiplied alpha over the sky background.
import * as THREE from 'three';

/* per level: cover 0..1, scale (bigger = smaller clouds), speed, dark (storm shading), cirrus, stars, bright */
const LOOKS = {
  glass: { cover: 0.4, scale: 1.0, speed: 0.6, dark: 0.1, cirrus: 0.55, bright: 1.1 },
  lake: { cover: 0.34, scale: 1.4, speed: 0.8, dark: 0.12, cirrus: 0.3, bright: 1.15 },
  reef: { cover: 0.46, scale: 1.1, speed: 1.0, dark: 0.12, cirrus: 0.25, bright: 1.1 },
  lagoon: { cover: 0.5, scale: 1.2, speed: 0.9, dark: 0.1, cirrus: 0.35, bright: 1.15 },
  swell: { cover: 0.55, scale: 0.9, speed: 1.4, dark: 0.22, cirrus: 0.6, bright: 1.0 },
  point: { cover: 0.5, scale: 1.0, speed: 1.2, dark: 0.18, cirrus: 0.4, bright: 1.05 },
  sharks: { cover: 0.72, scale: 0.8, speed: 1.3, dark: 0.55, cirrus: 0.2, bright: 0.85 },
  chop: { cover: 0.62, scale: 1.3, speed: 3.0, dark: 0.35, cirrus: 0.7, bright: 0.95, stretch: 2.2 },
  night: { cover: 0.32, scale: 1.0, speed: 0.5, dark: 0.75, cirrus: 0.25, stars: 1, bright: 0.5 },
  big: { cover: 0.66, scale: 0.75, speed: 1.6, dark: 0.42, cirrus: 0.45, bright: 1.0 },
};

const vert = /* glsl */`
varying vec3 vDir;
void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const frag = /* glsl */`
uniform float uTime, uCover, uScale, uDark, uCirrus, uStars, uBright, uStretch;
uniform vec3 uSunDir, uSunCol, uHor, uAmb; uniform sampler2D uEnv; uniform mat3 uEnvRot; uniform float uBg, uHz;
varying vec3 vDir;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
/* lattice wrapped to 0..288 so the hash keeps its precision far from the origin (no straight streaks) */
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); i = mod(i, 289.0); vec2 j = mod(i + 1.0, 289.0);
  return mix(mix(h21(i), h21(vec2(j.x, i.y)), f.x), mix(h21(vec2(i.x, j.y)), h21(j), f.x), f.y); }
float fbm(vec2 p) { float v = 0.0, a = 0.5; mat2 R = mat2(0.8, 0.6, -0.6, 0.8); for (int i = 0; i < 5; i++) { v += vn(p) * a; p = R * p * 2.03; a *= 0.5; } return v; }
void main() {
  vec3 d = normalize(vDir);
  float up = d.y;
  vec3 col = vec3(0.0); float a = 0.0;
  if (up > 0.0) {
    /* cumulus deck */
    float t = 1600.0 / max(up, 0.035);
    vec2 p = d.xz * t; p.x /= uStretch;
    vec2 wind = mod(vec2(uTime * 6.0, uTime * 2.5), 289.0 / (0.00042 * uScale));
    vec2 q = (p + wind) * 0.00042 * uScale;
    float base = fbm(q) + 0.35 * fbm(q * 3.1 + 7.0) - 0.18;
    float dens = smoothstep(1.0 - uCover, 1.0 - uCover + 0.32, base);
    /* light: march a step toward the sun; denser there = this side is in shade */
    vec2 sq = q + normalize(uSunDir.xz + 1e-4) * 0.06;
    float toward = smoothstep(1.0 - uCover, 1.0 - uCover + 0.32, fbm(sq) * 1.1 - 0.12);  /* one fbm is enough for the shading step */
    float lit = clamp(1.0 - (toward - dens * 0.4) * 1.4, 0.15, 1.0);
    float sunAmt = max(dot(d, uSunDir), 0.0);
    float hl = dot(uHor, vec3(0.2126, 0.7152, 0.0722));
    vec3 litC = uSunCol * hl * (1.5 + pow(sunAmt, 6.0) * 2.5) * uBright + uAmb * 0.35;
    vec3 shC = mix(uAmb * 0.75 + uHor * 0.25, uHor * 0.35, uDark) * uBright;
    vec3 cc = mix(shC, litC, lit * (1.0 - uDark * 0.6));
    cc += uSunCol * hl * pow(sunAmt, 24.0) * (1.0 - dens) * 6.0 * dens;          /* silver edges */
    /* far clouds melt into the horizon colour and thin out */
    float far = smoothstep(9000.0, 38000.0, t);
    cc = mix(cc, uHor * 1.05, far * 0.8);
    float ca = dens * (1.0 - far * 0.7) * smoothstep(0.0, 0.06, up);
    /* cirrus: thin streaks high up, behind the cumulus */
    float t2 = 7000.0 / max(up, 0.035);
    vec2 r = d.xz * t2 * vec2(0.00011, 0.00034) + vec2(uTime * 0.004, 0.0);
    float ci = smoothstep(0.55, 0.85, fbm(r + fbm(r * 2.0) * 0.6)) * uCirrus * smoothstep(0.02, 0.2, up) * 0.55;
    vec3 ciC = mix(uHor * 1.1, uSunCol * hl * 1.8, 0.4 + 0.6 * pow(sunAmt, 3.0)) * uBright;
    col = ciC * ci * (1.0 - ca) + cc * ca;
    a = ca + ci * (1.0 - ca);
    /* stars in the clear */
    if (uStars > 0.0) {
      vec2 sp = vec2(atan(d.z, d.x) * 380.0, asin(up) * 380.0);
      vec2 cell = floor(sp); float h = h21(cell);
      float s = step(0.993, h) * smoothstep(0.5, 0.0, length(fract(sp) - 0.5)) * (0.5 + 0.5 * sin(uTime * (2.0 + h * 5.0) + h * 40.0));
      s *= smoothstep(0.03, 0.25, up) * (1.0 - a) * uStars * (0.4 + 1.6 * fract(h * 97.0));
      col += vec3(0.75, 0.82, 1.0) * s * 0.9;
    }
  }
  /* horizon haze: the sky images darken in a band just above the horizon (and the far sea mirrors it), which read
     as a grey strip between sea and sky; cover it with the sky's own colour a few degrees up, in this direction.
     The ocean hazes its far water into the same colour, so sea and sky meet without a seam. */
  if (uHz > 0.0) {
    vec3 hd = uEnvRot * normalize(vec3(d.x, 0.06, d.z));
    vec2 huv = vec2(atan(hd.z, hd.x) * 0.15915494 + 0.5, asin(clamp(hd.y, -1.0, 1.0)) * 0.31830989 + 0.5);
    vec3 hz = textureLod(uEnv, huv, 3.0).rgb * uBg;
    float k = (1.0 - smoothstep(-0.005, 0.085, up)) * uHz;
    col += hz * k * (1.0 - a); a += k * (1.0 - a);
  }
  gl_FragColor = vec4(col, a);
}`;

export class Clouds {
  constructor() {
    this.u = {
      uTime: { value: 0 }, uCover: { value: 0.4 }, uScale: { value: 1 }, uDark: { value: 0 }, uCirrus: { value: 0.4 }, uStars: { value: 0 },
      uBright: { value: 1 }, uStretch: { value: 1 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) }, uHor: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(1, 1, 1) },
      uEnv: { value: null }, uEnvRot: { value: new THREE.Matrix3() }, uBg: { value: 1 }, uHz: { value: 0 },
    };
    const geo = new THREE.SphereGeometry(20000, 64, 20, 0, Math.PI * 2, 0, Math.PI * 0.52);
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: this.u, vertexShader: vert, fragmentShader: frag, side: THREE.BackSide, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, toneMapped: false,
    }));
    this.mesh.name = 'clouds'; this.mesh.frustumCulled = false; this.mesh.renderOrder = -5;
    this.speed = 1;
  }
  set(id, sky, dim = 1) {
    const L = LOOKS[id] || LOOKS.glass, u = this.u;
    u.uCover.value = L.cover; u.uScale.value = L.scale; u.uDark.value = L.dark; u.uCirrus.value = L.cirrus;
    u.uStars.value = L.stars || 0; u.uBright.value = L.bright * dim; u.uStretch.value = L.stretch || 1; this.speed = L.speed;
    u.uSunDir.value.copy(sky.sunDir); u.uSunCol.value.copy(sky.sunColor); u.uHor.value.copy(sky.horizon); u.uAmb.value.copy(sky.ambient);
    u.uEnv.value = sky.texture; u.uEnvRot.value.copy(sky.envRot); u.uBg.value = dim; u.uHz.value = 0.9;
  }
  update(dt, camera) { this.u.uTime.value += dt * this.speed; this.mesh.position.copy(camera.position); }
}
