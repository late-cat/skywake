// Water look test: the six session seas and skies, the code-built eFoil flying an S-curve on the
// shared wave field, the rider posed in a surf stance, the mast wake, and a chase camera.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Ocean } from '../../src/water/ocean.js';
import { WaveField, makeWaves, SEAS } from '../../src/water/waves.js';
import { Pipeline } from '../../src/render/pipeline.js';
import { loadSky, applySky } from '../../src/world/sky.js';
import { createEFoil } from '../../src/board/efoilModel.js';
import { loadRider, createRemote } from '../../src/rider/rider.js';
import { SESSIONS, SESSION_ORDER, hdriUrl } from '../../src/world/sessions.js';

const qs = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, Number(qs.get('dpr')) || 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = { neutral: THREE.NeutralToneMapping, agx: THREE.AgXToneMapping }[qs.get('tm')] ?? THREE.ACESFilmicToneMapping;
renderer.info.autoReset = false;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 40000);
const pipe = new Pipeline(renderer, { samples: 4 });
pipe.setSize(innerWidth, innerHeight);
const ocean = new Ocean();
const field = new WaveField();

const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 0.5, far: 60 });
sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.015;
scene.add(sun, sun.target);

/* board and rider */
const board = new THREE.Group(); board.rotation.order = 'YXZ'; scene.add(board);
const efoil = createEFoil({ wing: 'medium', mast: 'short' });
board.add(efoil.group);
let rider = null;
loadRider('/assets/models/rider_a_rig.glb').then(r => {
  rider = r; rider.params.deckY = efoil.dims.deckY; efoil.group.add(r.root);
  const hand = r.bones.RightHand;
  if (hand) { const rem = createRemote(); const s = 1 / hand.getWorldScale(new THREE.Vector3()).x; rem.scale.setScalar(s); rem.position.set(0, 0.06 * s, 0.02 * s); hand.add(rem); }
}).catch(e => console.warn('rider failed to load', e));

/* session state */
const skyCache = new Map();
let current = null, skyAlt = 0;
async function setSession(id, alt = skyAlt) {
  const S = SESSIONS[id]; current = id; skyAlt = alt;
  const sid = S.skies[alt] || S.skies[0];
  const key = sid + ':' + S.sunAz;
  if (!skyCache.has(key)) skyCache.set(key, await loadSky(hdriUrl(sid), renderer, { sunAz: S.sunAz }));
  const sky = skyCache.get(key);
  applySky(scene, sky, sun, { sunIntensity: S.sunIntensity });
  ocean.setSky(sky); ocean.setLook(S.look);
  field.set(makeWaves(SEAS[S.sea])); ocean.setWaves(field.waves);
  renderer.toneMappingExposure = S.exposure;
  ocean.trail.length = 0;
  ui();
}

/* flight along an S-curve, height following the swell (not every ripple) */
const st = { x: 0, z: 0, yaw: 0, speed: 7.6, hS: 0, pitch: 0, roll: 0, t: 0 };
const fwd = new THREE.Vector3(), side = new THREE.Vector3(), tmp = new THREE.Vector3();
function flight(dt) {
  st.t += dt;
  const turn = 0.24 * Math.sin(st.t * 0.19) + 0.1 * Math.sin(st.t * 0.47 + 1.3);
  st.yaw += turn * dt;
  fwd.set(Math.sin(st.yaw), 0, Math.cos(st.yaw)); side.set(fwd.z, 0, -fwd.x);
  st.x += fwd.x * st.speed * dt; st.z += fwd.z * st.speed * dt;
  const h = field.height(st.x, st.z);
  st.hS += (h - st.hS) * (1 - Math.exp(-dt / 0.45));
  const ha = field.height(st.x + fwd.x * 1.6, st.z + fwd.z * 1.6), hb = field.height(st.x - fwd.x * 1.6, st.z - fwd.z * 1.6);
  const pitch = Math.atan2(ha - hb, 3.2) * 0.55 + 0.025;
  st.pitch += (pitch - st.pitch) * (1 - Math.exp(-dt / 0.3));
  const roll = THREE.MathUtils.clamp(turn * st.speed * 0.13, -0.5, 0.5);
  st.roll += (roll - st.roll) * (1 - Math.exp(-dt / 0.25));
  board.position.set(st.x, st.hS + 0.42, st.z);
  board.rotation.set(-st.pitch, st.yaw, st.roll);
  efoil.propeller.rotation.z += dt * 55;
  if (rider) {
    Object.assign(rider.params, { t: st.t, crouch: 0.62 + 0.08 * Math.sin(st.t * 0.9), carve: st.roll * 1.2, lean: st.pitch * -2 });
    rider.pose();
  }
  /* wake from where the mast cuts the water */
  board.updateMatrixWorld();
  const mastW = tmp.set(0, -0.3, efoil.dims.mastZ).applyMatrix4(board.matrixWorld);
  ocean.addTrail(mastW.x, mastW.z, 1, dt);
}

/* cameras */
let camMode = 'chase';
const controls = new OrbitControls(camera, renderer.domElement); controls.enabled = false; controls.enableDamping = true;
const camPos = new THREE.Vector3(0, 2, -5), look = new THREE.Vector3();
function updateCamera(dt) {
  if (camMode === 'orbit') { controls.target.lerp(board.position, 1 - Math.exp(-dt * 4)); controls.update(); return; }
  const k = 1 - Math.exp(-dt * 3.2);
  const want = camMode === 'chase'
    ? tmp.copy(board.position).addScaledVector(fwd, -4.4).addScaledVector(side, 0.55).add(new THREE.Vector3(0, 1.45, 0))
    : tmp.copy(board.position).addScaledVector(side, -5.5).addScaledVector(fwd, 1.2).add(new THREE.Vector3(0, 0.55, 0));
  const wh = field.height(want.x, want.z); want.y = Math.max(want.y, wh + 0.35);
  camPos.lerp(want, k); camera.position.copy(camPos);
  look.copy(board.position).addScaledVector(fwd, camMode === 'chase' ? 2.2 : 0.3).add(new THREE.Vector3(0, camMode === 'chase' ? 0.55 : 0.35, 0));
  camera.lookAt(look);
}

/* UI */
function ui() {
  const sEl = document.getElementById('sessions'), oEl = document.getElementById('opts');
  sEl.innerHTML = ''; oEl.innerHTML = '';
  for (const id of SESSION_ORDER) {
    const b = document.createElement('button'); b.textContent = SESSIONS[id].title; if (id === current) b.className = 'on';
    b.onclick = () => setSession(id, 0); sEl.appendChild(b);
  }
  const S = SESSIONS[current];
  S.skies.forEach((sid, i) => { const b = document.createElement('button'); b.textContent = `Sky ${'AB'[i]}: ${sid.replace('_puresky', '')}`; if (i === skyAlt) b.className = 'on'; b.onclick = () => setSession(current, i); oEl.appendChild(b); });
  for (const m of ['chase', 'side', 'orbit']) {
    const b = document.createElement('button'); b.textContent = { chase: 'Chase camera', side: 'Side camera', orbit: 'Free orbit (drag)' }[m]; if (m === camMode) b.className = 'on';
    b.onclick = () => { camMode = m; controls.enabled = m === 'orbit'; if (m === 'orbit') { controls.target.copy(board.position); } ui(); }; oEl.appendChild(b);
  }
  const p = document.createElement('button'); p.textContent = paused ? 'Play' : 'Pause'; p.onclick = () => { paused = !paused; ui(); }; oEl.appendChild(p);
}
let paused = false;

addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); pipe.setSize(innerWidth, innerHeight); });

/* main loop */
const timer = new THREE.Timer(); let fpsT = 0, frames = 0;
const info = document.getElementById('info');
await setSession(qs.get('s') && SESSIONS[qs.get('s')] ? qs.get('s') : 'swell', 0);
document.getElementById('loading').style.opacity = 0; setTimeout(() => document.getElementById('loading').remove(), 700);
renderer.setAnimationLoop(t => {
  timer.update(t); renderer.info.reset();
  const dt = Math.min(timer.getDelta(), 1 / 20);
  if (!paused) { field.time += dt; flight(dt); }
  updateCamera(dt);
  sun.position.copy(board.position).addScaledVector(sun.userData.dir || new THREE.Vector3(0, 1, 0), 25); sun.target.position.copy(board.position);
  ocean.update(field.time, camera);
  pipe.render(scene, camera, ocean);
  frames++; fpsT += dt;
  if (fpsT > 0.5) { info.textContent = `${Math.round(frames / fpsT)} fps · ${renderer.info.render.triangles.toLocaleString()} tris · ${renderer.info.render.calls} draws`; frames = 0; fpsT = 0; }
});
window.__sky = { scene, camera, board, ocean, field, setSession, state: st };
