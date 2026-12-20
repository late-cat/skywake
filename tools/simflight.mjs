// Headless check of the flight model: the autopilot flies each sea from a standstill; prints take-off,
// ride height, wing depth, speed, falls and battery. Usage: node tools/simflight.mjs [wing] [mast] [secs]
import { WaveField, makeWaves, SEAS } from '../src/water/waves.js';
import { Flight, Autopilot } from '../src/board/flight.js';
const [wing = 'big', mast = 'short', secs = 60, mode = 'power', pr = '0'] = process.argv.slice(2); const pumpRel = pr === '1';
for (const sea of Object.keys(SEAS)) {
  const field = new WaveField(makeWaves(SEAS[sea]));
  const fl = new Flight(field, { wing, mast }); const ap = new Autopilot(fl);
  ap.target = { x: 0, z: 5000 };
  const dt = 1 / 120; let glideT = 0, tTake = null, uTake = 0, hs = [], wd = [], us = [], falls = [], touch = 0, breach = 0;
  for (let i = 0; i < secs * 120; i++) {
    field.time += dt; const inp = ap.update(dt);
    if (mode === 'glide' && tTake != null) { inp.throttle = fl.s.u < 3.2 && fl.s.ff < 0.5; const ph = fl.s.t % 1.0; inp.pump = fl.s.u < 5.2 && ph < dt; if (fl.s.ff > 0.8) glideT += dt; }
    if (mode === 'release' && tTake != null && fl.s.t - tTake > 4) { inp.throttle = false; inp.pump = pumpRel && fl.s.t % 0.9 < dt; }
    fl.step(dt, inp);
    for (const e of fl.events) {
      if (e.type === 'takeoff' && tTake == null) { tTake = fl.s.t; uTake = fl.s.u; }
      if (e.type === 'fall') { if (mode === 'release') tTake = null; falls.push(`${e.reason}@${fl.s.t.toFixed(1)}`); fl.reset(fl.s.x, fl.s.z, fl.s.yaw); }
      if (e.type === 'touchdown') touch++; if (e.type === 'breach') breach++;
    }
    fl.events.length = 0;
    if (tTake != null && fl.s.ff > 0.9) { hs.push(fl.s.h); wd.push(fl.s.wingDepth); us.push(fl.s.u); }
  }
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN, mn = a => Math.min(...a), mx = a => Math.max(...a);
  console.log(`${sea.padEnd(6)} takeoff ${tTake?.toFixed(1)}s @${(uTake * 3.6).toFixed(1)}km/h | h ${avg(hs).toFixed(2)} [${mn(hs).toFixed(2)},${mx(hs).toFixed(2)}] | wing ${mn(wd).toFixed(2)}..${mx(wd).toFixed(2)} | ${(avg(us) * 3.6).toFixed(1)}km/h | touch ${touch} breach ${breach} falls ${falls.length} ${falls.slice(0, 4).join(' ')} | batt ${(100 * fl.s.battery / fl.batteryJ).toFixed(0)}% | glide ${glideT.toFixed(0)}s | flying ${(hs.length / 120 / secs * 100).toFixed(0)}%`);
}
