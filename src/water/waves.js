// The sea's wave field, shared by the GPU (ocean shader) and the CPU (flight physics, buoys, camera).
// A sum of Gerstner waves: y = A sin(th), x += Q A Dx cos(th), z += Q A Dz cos(th),
// th = k (D . p) - w t + phi, w = sqrt(g k) (deep water).
export const G = 9.81;
export const MAX_WAVES = 16;

/* small seeded RNG so a preset always gives the same sea */
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 >>> 0) / 4294967296); }

/**
 * Build a wave set from a preset.
 * preset: { seed, steep, swell: { amp, len, dir, spread, count }, wind: { amp, len, dir, spread, count } }
 * amp in metres (crest height of the biggest wave), len in metres, dir in degrees (direction the waves travel).
 */
export function makeWaves(preset) {
  const r = rng(preset.seed ?? 7);
  const waves = [];
  for (const kind of ['swell', 'wind']) {
    const s = preset[kind]; if (!s || !s.count) continue;
    for (let i = 0; i < s.count; i++) {
      const f = s.count === 1 ? 0 : i / (s.count - 1);
      const len = s.len * Math.pow(0.55, f * (kind === 'swell' ? 1.6 : 2.6)) * (0.9 + 0.2 * r());
      const amp = s.amp * Math.pow(len / s.len, kind === 'swell' ? 1.15 : 0.9) * (0.75 + 0.5 * r());
      const ang = (s.dir + (r() * 2 - 1) * s.spread * (0.4 + f)) * Math.PI / 180;
      const k = 2 * Math.PI / len;
      /* s.speed: phase speed for waves slowed by shallow water (a reef or point), so a board can stay on a face */
      const w = s.speed ? k * Math.min(s.speed * (0.85 + 0.15 * f), Math.sqrt(G / k)) : Math.sqrt(G * k);
      waves.push({ dx: Math.cos(ang), dz: Math.sin(ang), k, A: amp, w, phi: r() * Math.PI * 2, Q: 0 });
    }
  }
  waves.sort((a, b) => b.A - a.A);
  waves.length = Math.min(waves.length, MAX_WAVES);
  /* steepness shared so the sum never loops over itself */
  const sumKA = waves.reduce((a, w) => a + w.k * w.A, 0) || 1;
  const steep = preset.steep ?? 0.6;
  for (const w of waves) w.Q = steep / sumKA;
  return waves;
}

/** Re-share the steepness after amplitudes change (the Big One grows), so crests never loop over. */
export function restoreSteepness(waves, steep) {
  const sumKA = waves.reduce((a, w) => a + w.k * w.A, 0) || 1;
  for (const w of waves) w.Q = steep / sumKA;
}

/** Pack a wave set into two vec4 uniform arrays for the shader. */
export function packWaves(waves, u0, u1) {
  for (let i = 0; i < MAX_WAVES; i++) {
    const w = waves[i];
    if (w) { u0[i].set(w.dx, w.dz, w.k, w.A); u1[i].set(w.Q, w.w, w.phi, 1); }
    else { u0[i].set(1, 0, 1, 0); u1[i].set(0, 0, 0, 0); }
  }
}

export class WaveField {
  constructor(waves = []) { this.set(waves); this.time = 0; this.scale = 1; }
  set(waves) { this.waves = waves; }
  /* displacement of the surface point that starts at (x, z) */
  displace(x, z, t = this.time, out = { x: 0, y: 0, z: 0 }) {
    let dx = 0, dy = 0, dz = 0; const s = this.scale;
    for (const w of this.waves) {
      const th = w.k * (w.dx * x + w.dz * z) - w.w * t + w.phi;
      const c = Math.cos(th), sn = Math.sin(th), qa = w.Q * w.A * s;
      dx += qa * w.dx * c; dz += qa * w.dz * c; dy += w.A * s * sn;
    }
    out.x = dx; out.y = dy; out.z = dz; return out;
  }
  /* height of the water surface at world (x, z): invert the horizontal Gerstner shift */
  height(x, z, t = this.time) {
    let px = x, pz = z; const d = this._d || (this._d = { x: 0, y: 0, z: 0 });
    for (let i = 0; i < 4; i++) { this.displace(px, pz, t, d); px = x - d.x; pz = z - d.z; }
    return this.displace(px, pz, t, d).y;
  }
  /* height of only the long waves (length >= minLen): the swell a rider follows, ignoring chop */
  heightLong(x, z, minLen = 12, t = this.time) {
    const kMax = 2 * Math.PI / minLen, s = this.scale;
    let px = x, pz = z, y = 0;
    for (let it = 0; it < 4; it++) {
      let dx = 0, dz = 0; y = 0;
      for (const w of this.waves) {
        if (w.k > kMax) continue;
        const th = w.k * (w.dx * px + w.dz * pz) - w.w * t + w.phi, c = Math.cos(th), qa = w.Q * w.A * s;
        dx += qa * w.dx * c; dz += qa * w.dz * c; y += w.A * s * Math.sin(th);
      }
      px = x - dx; pz = z - dz;
    }
    return y;
  }
  /* surface normal by central differences of height */
  normal(x, z, t = this.time, e = 0.25) {
    const hx = this.height(x + e, z, t) - this.height(x - e, z, t);
    const hz = this.height(x, z + e, t) - this.height(x, z - e, t);
    const nx = -hx / (2 * e), nz = -hz / (2 * e), l = Math.hypot(nx, 1, nz);
    return { x: nx / l, y: 1 / l, z: nz / l };
  }
  /* orbital velocity of the surface water at world (x, z) (m/s); depth > 0 decays it like e^(-k d) */
  velocity(x, z, depth = 0, t = this.time) {
    let vx = 0, vy = 0, vz = 0; const s = this.scale;
    for (const w of this.waves) {
      const th = w.k * (w.dx * x + w.dz * z) - w.w * t + w.phi;
      const dec = Math.exp(-w.k * Math.max(0, depth)), aw = w.A * s * w.w * dec;
      /* d/dt of the displacement: horizontal from Q A D cos(th), vertical from A sin(th) */
      vx += w.Q * aw * w.dx * Math.sin(th); vz += w.Q * aw * w.dz * Math.sin(th); vy += -aw * Math.cos(th);
    }
    return { x: vx, y: vy, z: vz };
  }
}

/* sea presets, one per session (tuned in play) */
export const SEAS = {
  glass: { seed: 3, steep: 0.35, swell: { amp: 0.06, len: 26, dir: 20, spread: 25, count: 3 }, wind: { amp: 0.018, len: 3.2, dir: 40, spread: 70, count: 9 } },
  reef: { seed: 11, steep: 0.5, swell: { amp: 0.32, len: 42, dir: 10, spread: 18, count: 5 }, wind: { amp: 0.05, len: 5, dir: 35, spread: 60, count: 9 } },
  swell: { seed: 5, steep: 0.55, swell: { amp: 0.8, len: 70, dir: 90, spread: 12, count: 6, speed: 7.2 }, wind: { amp: 0.08, len: 7, dir: 110, spread: 55, count: 9 } },
  point: { seed: 21, steep: 0.66, swell: { amp: 0.75, len: 55, dir: 75, spread: 8, count: 6, speed: 6.2 }, wind: { amp: 0.06, len: 6, dir: 60, spread: 50, count: 9 } },
  chop: { seed: 9, steep: 0.72, swell: { amp: 0.26, len: 38, dir: -15, spread: 20, count: 4 }, wind: { amp: 0.11, len: 5.5, dir: 10, spread: 50, count: 12 } },
  lake: { seed: 31, steep: 0.3, swell: { amp: 0.03, len: 18, dir: 30, spread: 30, count: 3 }, wind: { amp: 0.012, len: 2.6, dir: 50, spread: 80, count: 9 } },
  lagoon: { seed: 41, steep: 0.45, swell: { amp: 0.14, len: 30, dir: 20, spread: 20, count: 4 }, wind: { amp: 0.03, len: 4, dir: 40, spread: 60, count: 9 } },
  sharks: { seed: 71, steep: 0.55, swell: { amp: 0.36, len: 45, dir: 15, spread: 20, count: 5 }, wind: { amp: 0.06, len: 5, dir: 30, spread: 60, count: 10 } },
  night: { seed: 91, steep: 0.4, swell: { amp: 0.1, len: 30, dir: 10, spread: 25, count: 4 }, wind: { amp: 0.02, len: 3.5, dir: 40, spread: 70, count: 9 } },
  big: { seed: 17, steep: 0.64, swell: { amp: 1.1, len: 95, dir: 90, spread: 8, count: 6, speed: 6.8 }, wind: { amp: 0.07, len: 7, dir: 115, spread: 50, count: 9 } },
};
