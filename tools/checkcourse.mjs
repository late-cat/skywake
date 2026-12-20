// Checks every level's stages against the land: arches, pickups, targets, starts and the straight legs between
// them must be in open water (ground at least 1.6 m under the surface; 0.6 m over sandbars).
import { PLAY, SESSION_ORDER } from '../src/world/sessions.js';
import { Terrain } from '../src/world/terrain.js';
let bad = 0;
for (const id of SESSION_ORDER) {
  const P = PLAY[id], T = new Terrain();
  for (const [x, z, r, h, style = 'rocky', seed = 1, squash = 1] of P.land) T.lands.push({ x, z, r, h, style, seed, squash, base: style === 'sandbar' ? (P.floor ?? -3) : -14 });
  T.floor = P.floor ?? null;
  const g = (x, z) => T.groundAt(x, z);
  const rocks = P.rocks || [];
  const check = (what, x, z, min = -1.6) => {
    const h = g(x, z); const rock = rocks.find(([rx, rz, rr]) => Math.hypot(rx - x, rz - z) < rr + 1.5);
    if (h > min || rock) { bad++; console.log(`${id}: ${what} at (${x.toFixed(0)}, ${z.toFixed(0)}) ground ${h.toFixed(2)}${rock ? ' ROCK' : ''}`); }
  };
  P.stages.forEach((S, si) => {
    const pts = [[S.start.x, S.start.z], ...(S.gates || []).map(q => [q.x, q.z]), ...(S.target ? [[S.target.x, S.target.z]] : [])];
    check(`stage ${si + 1} start`, S.start.x, S.start.z);
    for (const q of S.gates || []) { check(`stage ${si + 1} arch`, q.x, q.z, -0.6); const nx = 1; check(`stage ${si + 1} arch foot`, q.x + (q.w || 4), q.z, -0.6); check(`stage ${si + 1} arch foot`, q.x - (q.w || 4), q.z, -0.6); }
    for (const p of S.pickups || []) check(`stage ${si + 1} ${p.kind}`, p.x, p.z, -0.6);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1], n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 6);
      for (let k = 1; k < n; k++) { const x = x0 + (x1 - x0) * k / n, z = z0 + (z1 - z0) * k / n; if (g(x, z) > -0.6) { bad++; console.log(`${id}: stage ${si + 1} leg ${i} crosses land at (${x.toFixed(0)}, ${z.toFixed(0)}) ground ${g(x, z).toFixed(2)}`); break; } }
    }
  });
  for (const m of P.traffic?.moored || []) check('moored ' + m[0], m[1], m[2]);
  console.log(`${id}: checked`);
}
console.log(bad ? `${bad} problems` : 'all clear');
