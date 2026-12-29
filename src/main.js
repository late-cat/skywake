// Skywake: boot, the frame loop (fixed 120 Hz physics, interpolated rendering), and the game's states:
// title (autopilot rider in Palm Bay) -> levels / free ride / shop / records -> level card -> intro (letterbox
// shots, coach Mara) -> stages (stage clear -> next stage) -> result (next level) -> ... -> Sunset Point ->
// ending fly-over -> results card. Falls: the rider swims back and climbs onto the board.
import * as THREE from 'three';
import { Ocean, SPL_N } from './water/ocean.js';
import { WaveField, makeWaves, SEAS, restoreSteepness } from './water/waves.js';
import { Spray } from './water/spray.js';
import { Pipeline } from './render/pipeline.js';
import { loadSky, applySky } from './world/sky.js';
import { SESSIONS, SESSION_ORDER, STARS, hdriUrl, PLAY, GEAR, RANKS, SHOP, BOARDS, MEDALS, SEA_LOOK, SEA_NAME } from './world/sessions.js';
import { Traffic } from './world/traffic.js';
import { Props } from './world/props.js';
import { Story, cineCam, cineLength } from './game/story.js';
import { Course } from './world/course.js';
import { SeaLife } from './world/sealife.js';
import { createEFoil } from './board/efoilModel.js';
import { Flight, Autopilot, ASSIST } from './board/flight.js';
import { Input } from './board/input.js';
import { loadRider, createRemote, FallAnim } from './rider/rider.js';
import { Balance } from './rider/balance.js';
import { ChaseCamera } from './game/camera.js';
import { Run } from './game/run.js';
import { Audio } from './audio/audio.js';
import { Clouds } from './world/clouds.js';

const qs = new URLSearchParams(location.search);
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const fmtT = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/* ---------- save ---------- */
const BASE_GEAR = ['wing:big', 'mast:short', 'battery:standard', 'prop:cruise'];
const BASE_OWN = ['livery:white', 'suit:black', 'stripe:none', 'glow:none'];
const DEFAULT_SETTINGS = { quality: 'auto', master: 0.8, music: 0.5, sfx: 0.9, amb: 0.8, camera: 'chase', shake: true, invert: false, keys: true, spray: 'normal', life: true, fov: 55, fps: false, rules: 'real', assist: 'normal', units: 'kmh', hudScale: 1, radar: true, compass: true, voice: true };
const DEFAULT_SAVE = { v: 2, unlocked: 1, best: {}, results: {}, gear: { wing: 'big', mast: 'short', battery: 'standard', prop: 'cruise' }, have: BASE_GEAR, own: BASE_OWN, look: { livery: 'white', suit: 'black', stripe: 'none', glow: 'none' }, credits: 0, shells: [], stats: { dist: 0, flyDist: 0, top: 0, falls: 0, time: 0, tricks: 0, passes: 0, sharks: 0, escorts: 0 }, settings: DEFAULT_SETTINGS };
let save;
try {
  const raw = JSON.parse(localStorage.getItem('skywake.save') || '{}');
  save = { ...structuredClone(DEFAULT_SAVE), ...raw };
  save.settings = { ...DEFAULT_SETTINGS, ...raw.settings }; save.stats = { ...DEFAULT_SAVE.stats, ...raw.stats }; save.look = { ...DEFAULT_SAVE.look, ...raw.look };
  save.own = [...new Set([...BASE_OWN, ...(raw.own || [])])];
  if (!raw.v) { /* round 1 saves: unlock up to the level after the furthest passed one in the new order */
    const passed = Object.keys(save.best).map(id => SESSION_ORDER.indexOf(id)).filter(i => i >= 0);
    save.unlocked = Math.max(1, passed.length ? Math.max(...passed) + 2 : 1); save.v = 2;
  }
} catch { save = structuredClone(DEFAULT_SAVE); }
/* every level is open from the start (owner, 14 Dec 2026: judges play the public build) */
save.unlocked = SESSION_ORDER.length;
/* a one-time welcome bonus so anyone can try the shop's looks straight away */
if (!save.bonus1) { save.credits = (save.credits || 0) + 10000; save.bonus1 = true; try { localStorage.setItem('skywake.save', JSON.stringify(save)); } catch { } }
/* and every setup (wings, masts, batteries, propellers) can be chosen on the level card */
save.have = [...new Set([...save.have, ...Object.entries(GEAR).flatMap(([slot, opts]) => opts.map(o => `${slot}:${o[0]}`))])];
const writeSave = () => { try { localStorage.setItem('skywake.save', JSON.stringify(save)); } catch { /* private mode */ } };
const shopItem = id => SHOP.find(i => i.id === id);

/* ---------- renderer ---------- */
/* internal resolution = CSS pixels x scale: on a Retina screen 2.0 is full sharpness. The floor (min) keeps the picture
   crisp when the frame rate dips: a slightly lower frame rate beats a blurry, pixelated image. */
const DPR = Math.min(devicePixelRatio || 1, 2);
const QUALITY = { high: { scale: Math.max(1.5, DPR), max: Math.max(2, DPR), min: 1.0, detail: 22, shadow: 2048 }, medium: { scale: Math.max(1.2, DPR * 0.8), max: Math.max(1.5, DPR), min: 0.92, detail: 16, shadow: 1024 }, low: { scale: 0.85, max: 1.2, min: 0.75, detail: 10, shadow: 1024 } };
let qName = save.settings.quality === 'auto' ? 'medium' : save.settings.quality;
let Q = QUALITY[qName];
/* reversed depth (float, far = 0): full precision out to the far mountains, so distant shores and slopes don't flicker */
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.info.autoReset = false;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x9fb4c0, 0.00016);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, renderer.capabilities.reversedDepthBuffer ? 0.1 : 0.35, 40000);
const pipe = new Pipeline(renderer, { samples: 4, scale: Number(qs.get('scale')) || Q.scale });
pipe.setSize(innerWidth, innerHeight);
const ocean = new Ocean({ detail: Q.detail });
const field = new WaveField();
const spray = new Spray(24000);
spray.setViewport(innerHeight * pipe.scale, camera.fov);
const course = new Course(scene);
const life = new SeaLife(scene);
const traffic = new Traffic(scene); traffic.ocean = ocean; traffic.cam = camera;
const props = new Props(scene, renderer);
const story = new Story();
story.voice = t => audio.sayLine(t); story.stopVoice = () => audio.stopVoice();   /* coach Mara speaks her lines */

const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true; sun.shadow.mapSize.set(Q.shadow, Q.shadow);
Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 0.5, far: 60 });
sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.015;
scene.add(sun, sun.target);
/* a soft sky bounce from the side away from the sun, so backlit cliffs and hills keep their detail instead of going black */
const fill = new THREE.DirectionalLight(0xffffff, 0); scene.add(fill, fill.target);
const clouds = new Clouds(); scene.add(clouds.mesh);
const LAND_HAZE = { bay: 0.00004, glacier: 0.00004, sunset: 0.00005, lake: 0.0001, night: 0.00012, sharks: 0.00018, chop: 0.0002, big: 0.00018, swell: 0.00016 };

/* ---------- board, rider, flight ---------- */
const board = new THREE.Group(); board.rotation.order = 'YXZ'; scene.add(board);
let efoil = null, rider = null, fallAnim = null, remoteScreen = null;
const balance = new Balance();
Object.assign(balance.params, { deckY: 0.115, stance: 0.58, ankleH: 0.008, toeDip: 0.0 });
const flight = new Flight(field, save.gear);
const autopilot = new Autopilot(flight);
const input = new Input(renderer.domElement);
const camCtl = new ChaseCamera(camera);
const audio = new Audio();

function lookOpts() {
  const L = save.look, st = shopItem('stripe:' + L.stripe), gl = L.glow;
  return { livery: L.livery, stripe: L.stripe, stripeColor: L.livery === 'white' || L.livery === 'gold' ? '#14181c' : '#ffffff', glow: gl === 'none' ? null : gl, _st: st };
}
let hull = 'cruiser';
function buildBoard(gear, h = hull) {
  hull = h;
  if (efoil) board.remove(efoil.group);
  efoil = createEFoil({ wing: gear.wing, mast: gear.mast, look: { ...lookOpts(), hull } });
  board.add(efoil.group);
  if (rider && !fallAnim?.active) efoil.group.add(rider.root);
  balance.params.deckY = efoil.dims.deckY;
  flight.setGear(gear);
  applyGameplay();
}
function applySuit() { if (rider) rider.setSuit(shopItem('suit:' + save.look.suit)?.color); }
function applyGameplay() {
  const st = save.settings;
  flight.forgiving = st.rules === 'forgiving';
  flight.assistOn = st.assist !== 'off';
  flight.assist = Math.min(1, ASSIST[flight.gear.wing] * (st.assist === 'strong' ? 1.3 : 1));
}
buildBoard(save.gear);

/* ---------- sessions ---------- */
const skyCache = new Map();
let sky = null, sessionId = null, run = null, def = null, bigBase = null, mode = 'loading', freeRide = false;
/* error catcher: anything that throws is kept with where it happened (level, stage, mode), logged once, and shown on the
   ?stats=1 line, so a reviewer's "errors" can be pinned to a place */
const errors = []; window.__errors = errors;
function keepError(msg) {
  const where = `${sessionId || '-'}:${run?.stage ?? '-'}:${mode}`, key = where + msg;
  if (errors.some(e => e.key === key) || errors.length > 30) return;
  errors.push({ key, where, msg: String(msg).slice(0, 300), t: Math.round(performance.now() / 1000) }); console.error('[skywake]', where, msg);
}
window.addEventListener('error', e => keepError(e.message + (e.filename ? ` @${e.filename.split('/').pop()}:${e.lineno}` : '')));
window.addEventListener('unhandledrejection', e => keepError('promise: ' + (e.reason?.stack || e.reason)));
async function getSky(id) {
  const S = SESSIONS[id], sid = S.skies[0], key = sid + ':' + S.sunAz;
  if (!skyCache.has(key)) skyCache.set(key, loadSky(hdriUrl(sid), renderer, { sunAz: S.sunAz }));
  return skyCache.get(key);
}
function surfPoints(P) {
  const pts = [];
  for (const [x, z, r] of P.rocks || []) pts.push([x, z, r * 2]);
  for (const [x, z] of P.cliffs || []) for (let k = -1; k <= 1; k++) pts.push([x - 50, z + k * 60, 40]);
  for (const [x, z, r, h, style] of P.land || []) {
    if (style === 'sandbar' || r > 900) continue;
    for (let a = 0; a < 8; a++) pts.push([x + Math.cos(a * 0.785) * r * 0.85, z + Math.sin(a * 0.785) * r * 0.85, Math.min(60, r * 0.4)]);
  }
  return pts;
}
/* the horizon's tint at a set brightness: the HDR horizon itself is far over 1 and haze made from it was pure white,
   which bleached every island and mountain (round 7b) */
function hazeTint(h, k) { const m = Math.max(h.r, h.g, h.b, 1e-3); return new THREE.Color(h.r / m, h.g / m, h.b / m).lerp(new THREE.Color(0.8, 0.85, 0.9), 0.25).multiplyScalar(k); }
async function setScene(id, withCourse) {
  const S = SESSIONS[id], P = PLAY[id];
  sky = await getSky(id);
  applySky(scene, sky, sun, { sunIntensity: S.sunIntensity, envIntensity: S.env ?? 1 });
  scene.backgroundIntensity = S.bg ?? 1;
  { const h = sky.horizon.clone(), m = Math.max(h.r, h.g, h.b, 1e-3); fill.color.copy(h.multiplyScalar(1 / m)).lerp(new THREE.Color(1, 1, 1), 0.35); fill.intensity = (S.sunIntensity ?? 3) * 0.28; }
  ocean.setSky(sky); ocean.setLook(S.look);
  setSea(S.sea, S.look, false);
  renderer.toneMappingExposure = S.exposure;
  spray.setLight(sky, S.sunIntensity); spray.clear();
  scene.fog.color.copy(hazeTint(sky.horizon, 0.62 * Math.max(0.3, S.bg ?? 1)));
  scene.fog.density = id === 'glacier' ? 0.00006 : 0.00008;
  ocean.trail.length = 0;
  if (withCourse) await course.buildLevel(P, field, sky);
  else await course.scenery(P, sky);
  await Promise.all([props.setup(P, course.terrain, id === 'bay' ? { x: -40, z: 600 } : id === 'glacier' ? { x: -60, z: 750 } : { x: -60, z: 900 }), traffic.setup(P.traffic || {})]);
  if (freeRide && P.floor != null) course.floorY = P.floor;
  clouds.set(id, sky, S.bg ?? 1);
  course.terrain.setHaze(hazeTint(sky.horizon, 0.72 * (S.bg ?? 1)), LAND_HAZE[id] ?? 0.00007);
  await life.setup(save.settings.life ? { ...(P.life || {}), hunt: withCourse && !freeRide && P.life?.hunt, floorAt: (x, z) => course.groundAt(x, z) } : {});
  await precompile();
  audio.setWorld({ surf: surfPoints(P), buoys: course.buoys.map(b => [b.position.x, b.position.z]), gulls: P.audio?.gulls ?? true, night: P.audio?.night ?? false, calm: P.audio?.calm ?? (S.sea === 'glass' ? 0.9 : S.sea === 'chop' || S.sea === 'big' ? 0.1 : 0.5) });
}
/* build every shader of the level before it plays (hidden things too: pooled boats, wakes, splashes), so nothing
   compiles mid-run; a first-time shader build is a visible freeze on a laptop */
async function precompile() {
  const hidden = [], roots = [scene, ocean.mesh, traffic.wakes, spray.points, course.holo.group];
  for (const r of roots) r.traverse(o => { if (!o.visible) { hidden.push(o); o.visible = true; } });
  try { for (const r of roots) await renderer.compileAsync(r, camera, scene); } catch (e) { console.warn('precompile', e); }
  for (const o of hidden) o.visible = false;
}
/* every camera (chase, cinematic, title, result): never under the water or inside the land. Inside a hill or cliff it
   slides toward the rider until it is clear; then it stays at least 0.6 m above the waves and 1.5 m above the ground. */
const camTmp = new THREE.Vector3(), camLook = new THREE.Vector3();
function keepCameraClear(b) {
  const p = camera.position;
  camera.getWorldDirection(camLook).multiplyScalar(10).add(p);
  let moved = false;
  if (b && course.groundAt(p.x, p.z) + 1.5 > p.y) {
    camTmp.set(b.x, b.y + 1.6, b.z);
    for (let i = 0; i < 14 && course.groundAt(p.x, p.z) + 1.5 > p.y; i++) { p.lerp(camTmp, 0.25); moved = true; }
  }
  const minY = Math.max(field.height(p.x, p.z) + 0.6, course.groundAt(p.x, p.z) + 1.5);
  if (p.y < minY) { p.y = minY; moved = true; }
  if (moved) { const r = camera.up.clone(); camera.lookAt(camLook); camera.up.copy(r); }
}
/* the sea: waves from a preset (round 3's seas), surface look, and a gentle ramp when the waves grow */
let seaKey = 'glass', seaRamp = null, seaFoam = 0.6, rogueK = 1, rogueSaid = -1;
function seaAmp(k) { field.waves.forEach((w, i) => (w.A = bigBase[i] * k)); restoreSteepness(field.waves, SEAS[seaKey].steep); ocean.setWaves(field.waves); }
function setSea(key, look, ramp) {
  const before = field.waves?.length ? field.waves[0].A : 0;
  seaKey = SEAS[key] ? key : 'glass';
  field.set(makeWaves(SEAS[seaKey])); bigBase = field.waves.map(w => w.A);
  ocean.setLook(look); seaFoam = look.foam ?? 0.8; ocean.uniforms.uFoam.value = seaFoam;
  const from = ramp && before > 0 ? clamp(before / bigBase[0], 0.3, 1) : 1;
  seaRamp = from < 0.97 ? { t: 0, from, over: 5 } : null;
  seaAmp(from);
}
/* coins in a row climb a scale; the HUD counter pops */
let coinStep = 0, coinLast = -9, clock = 0;
function popHud(sel) { const e = $(sel)?.parentElement || $(sel); if (!e) return; e.classList.remove('pop'); void e.offsetWidth; e.classList.add('pop'); }
function resetRide(x = 0, z = 0, yaw = 0) {
  if (fallAnim?.active || fallAnim?.phase) fallAnim.end();
  flight.reset(x, z, yaw); balance.reset(); camCtl.snap(); spray.clear(); ocean.trail.length = 0;
  fallT = 0; balance.params.cheer = 0; balance.params.grab = 0;
}

/* ---------- UI ---------- */
const layers = ['title', 'sessions', 'freeride', 'card', 'shop', 'records', 'controls', 'hud', 'pause', 'settings', 'result', 'final'];
/* leaving a finished ride for a menu: the ride is over (the frame loop must not report it again) */
function leaveRun() { countT = -1; input.enabled = true; $('#count').className = ''; run = null; story.hide(); story.letterbox(false); course.clearStage(); camCtl.wide = 0; $('#clear').className = ''; }
function show(...ids) {
  for (const l of layers) $('#' + l).classList.toggle('on', ids.includes(l));
  if (ids.includes('hud') || ids.includes('pause')) audio.setMusic('ride');
  else if (ids.length) audio.setMusic('menu');
}
/* every control gives a hover tick and a click (audio.click drops the repeats when a handler also clicks) */
const UI_SEL = 'button, [data-act], [data-tab], .chip, .grid > *, .tabs > div, .b';
/* browsers keep audio locked until the first click or key: unlock on any gesture, then the menu music starts */
const unlockAudio = () => { audio.start(); $('#sndHint')?.classList.add('off'); for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.removeEventListener(ev, unlockAudio, true); };
for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, unlockAudio, true);
let hoverEl = null;
document.addEventListener('pointerover', e => { const el = e.target.closest(UI_SEL); if (el && el !== hoverEl && !el.classList.contains('locked')) audio.hover(); hoverEl = el; });
document.addEventListener('pointerdown', e => { const el = e.target.closest(UI_SEL); if (!el) return; audio.start(); const a = el.dataset?.act; audio.click(['back', 'closeSettings', 'quit', 'title'].includes(a) ? 'back' : 'ok'); }, true);
let backTo = 'title';
/* a click skips the level intro */
document.addEventListener('pointerdown', e => { if (mode === 'intro' && !e.target.closest('button')) endIntro(); });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  audio.start(); audio.click();
  const act = b.dataset.act;
  ({
    play: () => openCard(continueId()),
    free: openFree,
    sessions: openSessions,
    shop: () => { backTo = $('#card').classList.contains('on') ? 'card' : 'title'; openShop(); },
    records: openRecords,
    controls: () => { backTo = mode === 'paused' ? 'pause' : 'title'; show('controls'); },
    settings: () => { backTo = mode === 'paused' ? 'pause' : 'title'; openSettings(); },
    closeSettings: () => { show(backTo); },
    back: () => {
      const on = layers.find(l => $('#' + l).classList.contains('on'));
      if (on === 'card') { if (mode === 'card-from-grid') openSessions(); else toTitleMenu(); }
      else if (on === 'shop' && backTo === 'card') openCard(sessionId, mode === 'card-from-grid');
      else if (on === 'controls' && backTo === 'pause') show('pause');
      else if (run) toTitle(); else toTitleMenu();
    },
    ride: startSession,
    resume: () => togglePause(false),
    restart: () => { togglePause(false); restartSession(); },
    retryStage: () => { togglePause(false); retryStage(); },
    quit: () => toTitle(),
    title: () => toTitle(),
  })[act]?.();
});
function continueId() {
  const firstOpen = SESSION_ORDER.find((id, i) => i < save.unlocked && !save.best[id]);
  return firstOpen || SESSION_ORDER[Math.min(save.unlocked, SESSION_ORDER.length) - 1];
}
function rankName() { const total = SESSION_ORDER.reduce((a, id) => a + (save.results[id]?.score || 0), 0); return RANKS.filter(([t]) => total >= t).pop()[1]; }
function refreshWallet() {
  $('#tCredits').textContent = save.credits.toLocaleString(); $('#tRank').textContent = rankName();
  $$('.credits').forEach(e => (e.textContent = save.credits.toLocaleString()));
  const passed = SESSION_ORDER.filter(id => save.best[id]).length;
  $('#tShells').textContent = `${save.shells.length} / ${totalShells()}`;
  $('#playSub').textContent = passed ? `continue: ${SESSIONS[continueId()].title}` : 'start the first level';
  $('#lvlSub').textContent = `${passed} / ${SESSION_ORDER.length} passed`;
}
function toTitleMenu() { show('title'); mode = 'title'; refreshWallet(); }
const totalShells = () => SESSION_ORDER.reduce((a, id) => a + PLAY[id].stages.reduce((b, S) => b + (S.pickups || []).filter(p => p.kind === 'shell').length, 0), 0);
const levelShells = id => [save.shells.filter(x => x.startsWith(id + ':')).length, PLAY[id].stages.reduce((b, S) => b + (S.pickups || []).filter(p => p.kind === 'shell').length, 0)];
function medalOf(id, score) { const m = MEDALS[id] || []; return score >= m[2] ? 'gold' : score >= m[1] ? 'silver' : score >= m[0] ? 'bronze' : ''; }
const starStr = n => '★'.repeat(n) + `<i>${'★'.repeat(5 - n)}</i>`;
function levelCards(grid, onPick, filter = () => true) {
  grid.innerHTML = '';
  SESSION_ORDER.forEach((id, i) => {
    const d = document.createElement('div'); const locked = i >= save.unlocked || !filter(id);
    d.className = 'scard' + (locked ? ' locked' : '');
    d.style.backgroundImage = `url(/assets/levels/${id}.webp), url(/assets/thumbs/${SESSIONS[id].skies[0]}.webp)`;
    const [sh, shT] = levelShells(id), md = save.best[id] ? medalOf(id, save.best[id]) : '';
    d.innerHTML = `<div class="reg">${SESSIONS[id].region || 'Coast'} · ${SESSIONS[id].time || ''}</div><div class="stars">${starStr(STARS[id])}</div><div class="in"><div class="n">LEVEL ${i + 1} · ${PLAY[id].stages.length} STAGES</div><div class="t">${SESSIONS[id].title}</div><div class="s">${locked ? 'Locked: pass the level before' : save.best[id] ? `Best ${save.best[id].toLocaleString()}` : PLAY[id].teaches}</div><div class="sh"><span class="shell"></span>${sh} / ${shT}${md ? `<span class="medal ${md}"></span>` : ''}</div></div>${save.best[id] ? '<div class="done">✓</div>' : ''}`;
    if (!locked) d.onclick = () => { audio.start(); audio.click(); onPick(id); };
    grid.appendChild(d);
  });
}
function openSessions() { leaveRun(); refreshWallet(); levelCards($('#sessions .grid'), id => openCard(id, true)); show('sessions'); mode = 'menu'; }
function openFree() { leaveRun(); levelCards($('#freeride .grid'), id => { freeRide = true; sessionId = id; def = { ...PLAY[id], kind: 'free', time: 0 }; startSession(); }); show('freeride'); mode = 'menu'; }
function openCard(id, fromGrid) {
  leaveRun(); freeRide = false; sessionId = id; def = PLAY[id];
  const S = SESSIONS[id], i = SESSION_ORDER.indexOf(id);
  $('#card .pic').style.backgroundImage = `url(/assets/levels/${id}.webp), url(/assets/thumbs/${S.skies[0]}.webp)`;
  $('#card .n').textContent = `LEVEL ${i + 1} OF ${SESSION_ORDER.length} · ${(S.region || 'Coast').toUpperCase()}`;
  $('#card .pic .stars').innerHTML = starStr(STARS[id]);
  $('#card h2').textContent = S.title; $('#card .goal').textContent = def.goal;
  $('#card .teach').textContent = 'Teaches: ' + def.teaches;
  $('#card .tip').innerHTML = def.stages.map((st, k) => `<div><b>${k + 1}</b>${st.title}<i>${st.goal}</i></div>`).join('');
  $('#card .board').innerHTML = `<span>Board</span>${BOARDS[def.board]?.name || def.board}<i>${BOARDS[def.board]?.desc || ''}</i>`;
  $('#card .best').textContent = save.best[id] ? `Best score ${save.best[id].toLocaleString()}` : def.reward ? `First pass bonus: ${def.reward} credits` : '';
  const gearEl = $('#card .gear'); gearEl.innerHTML = '';
  for (const [slot, opts] of Object.entries(GEAR)) {
    const lab = document.createElement('div'); lab.className = 'lab'; lab.textContent = slot === 'prop' ? 'Propeller' : slot[0].toUpperCase() + slot.slice(1);
    const chips = document.createElement('div'); chips.className = 'chips';
    for (const [val, name, desc] of opts) {
      const c = document.createElement('div'); const have = save.have.includes(`${slot}:${val}`);
      c.className = 'chip' + (save.gear[slot] === val ? ' on' : '') + (have ? '' : ' lock'); c.textContent = name; c.title = have ? desc : 'Unlocked by a later level, or buy it in the shop';
      if (have) c.onclick = () => { audio.click(); save.gear[slot] = val; writeSave(); buildBoard(save.gear, def.board); openCard(id, fromGrid); };
      chips.appendChild(c);
    }
    gearEl.append(lab, chips);
  }
  buildBoard(save.gear, def.board);
  show('card'); mode = fromGrid ? 'card-from-grid' : 'card';
  getSky(id); /* start loading the sky while the card is read */
}
/* shop */
let shopCat = 'Foils';
function openShop() {
  refreshWallet();
  const tabs = $('#shopTabs'); tabs.innerHTML = '';
  for (const c of ['Foils', 'Boards', 'Suits', 'Decor']) { const t = document.createElement('div'); t.textContent = c; t.className = c === shopCat ? 'on' : ''; t.onclick = () => { audio.click(); shopCat = c; openShop(); }; tabs.appendChild(t); }
  const grid = $('#shop .shopgrid'); grid.innerHTML = '';
  for (const it of SHOP.filter(i => i.cat === shopCat)) {
    const [slot, val] = it.id.split(':'); const isGear = it.cat === 'Foils';
    const owned = isGear ? save.have.includes(it.id) : save.own.includes(it.id);
    const equipped = isGear ? save.gear[slot] === val : save.look[slot] === val;
    const d = document.createElement('div'); d.className = 'item' + (equipped ? ' eq' : '');
    const sw = it.color ? `background:linear-gradient(135deg, ${it.color}, ${it.color}cc 60%, #0006)` : '';
    d.innerHTML = `<div class="sw" style="${sw}">${it.color ? '' : it.name.split(' ')[0]}</div><div class="nm">${it.name}</div><div class="ds">${it.desc}</div><div class="act"></div>`;
    const act = d.querySelector('.act');
    if (equipped) act.innerHTML = '<span class="tagEq">EQUIPPED</span>';
    else if (owned) { const b = document.createElement('button'); b.className = 'b'; b.textContent = 'Equip'; b.onclick = () => { audio.click(); equip(slot, val, isGear); }; act.append(document.createElement('span'), b); }
    else {
      const pr = document.createElement('div'); pr.className = 'pr'; pr.innerHTML = `<span class="coin"></span>${it.price.toLocaleString()}`;
      const b = document.createElement('button'); b.className = 'b main'; b.textContent = 'Buy'; if (save.credits < it.price) b.disabled = true;
      b.onclick = () => { if (save.credits < it.price) return; save.credits -= it.price; (isGear ? save.have : save.own).push(it.id); audio.coin(); equip(slot, val, isGear); };
      act.append(pr, b);
    }
    grid.appendChild(d);
  }
  show('shop'); if (mode !== 'card-from-grid') mode = mode === 'card' ? 'card' : 'menu';
}
function equip(slot, val, isGear) {
  if (isGear) save.gear[slot] = val; else save.look[slot] = val;
  writeSave(); buildBoard(save.gear); applySuit(); openShop();
}
/* records */
function openRecords() {
  const st = save.stats, passed = SESSION_ORDER.filter(id => save.best[id]).length;
  const cards = [[`${(st.dist / 1000).toFixed(1)} km`, 'Distance on the water'], [`${(st.flyDist / 1000).toFixed(1)} km`, 'Distance flying'], [speedTxt(st.top), 'Top speed'], [fmtT(st.time), 'Time riding'],
    [st.tricks.toLocaleString(), 'Tricks landed'], [st.falls.toLocaleString(), 'Falls'], [`${passed} / ${SESSION_ORDER.length}`, 'Levels passed'], [`${save.shells.length} / ${totalShells()}`, 'Golden shells']];
  $('#records .stats').innerHTML = cards.map(([v, k]) => `<div class="stat"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
  $('#records .table').innerHTML = '<div class="h">Level</div><div class="h">Best score · medal</div><div class="h">Best stunt · coins · shells</div>' +
    SESSION_ORDER.map(id => { const r = save.results[id], md = save.best[id] ? medalOf(id, save.best[id]) : '', [sh, shT] = levelShells(id); return `<div>${SESSIONS[id].title}</div><div>${save.best[id] ? save.best[id].toLocaleString() : '-'} ${md ? `<span class="medal ${md}"></span>` : ''}</div><div>${r ? `${r.stunt || '-'} · ${r.coins || 0} coins` : '-'} · ${sh}/${shT} shells</div>`; }).join('');
  show('records'); mode = 'menu';
}
/* settings */
let setTab = 'graphics';
$('#setTabs').addEventListener('click', e => { const t = e.target.closest('[data-tab]'); if (!t) return; setTab = t.dataset.tab; audio.click(); openSettings(); });
function openSettings() {
  const st = save.settings;
  $$('#setTabs [data-tab]').forEach(t => t.classList.toggle('on', t.dataset.tab === setTab));
  $$('#settings [data-page]').forEach(p => (p.style.display = p.dataset.page === setTab ? '' : 'none'));
  const seg = (key, opts) => {
    const el = $(`[data-set="${key}"]`); el.innerHTML = '';
    for (const [v, label] of opts) { const c = document.createElement('div'); c.className = 'chip' + (st[key] === v ? ' on' : ''); c.textContent = label; c.onclick = () => { audio.click(); st[key] = v; applySettings(); openSettings(); }; el.appendChild(c); }
  };
  seg('quality', [['auto', 'Auto'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]);
  seg('spray', [['high', 'High'], ['normal', 'Normal'], ['low', 'Low']]);
  seg('life', [[true, 'On'], [false, 'Off']]); seg('fps', [[false, 'Off'], [true, 'On']]);
  seg('rules', [['real', 'Real'], ['forgiving', 'Forgiving']]);
  seg('assist', [['normal', 'Normal'], ['strong', 'Strong'], ['off', 'Off (expert)']]);
  seg('units', [['kmh', 'km/h'], ['knots', 'Knots'], ['mph', 'mph']]);
  seg('camera', [['chase', 'Chase'], ['close', 'Close']]);
  seg('shake', [[true, 'On'], [false, 'Off']]); seg('invert', [[false, 'Off'], [true, 'On']]);
  seg('radar', [[true, 'On'], [false, 'Off']]); seg('compass', [[true, 'On'], [false, 'Off']]); seg('voice', [[true, 'On'], [false, 'Off']]); seg('keys', [[true, 'On'], [false, 'Off']]);
  for (const k of ['master', 'music', 'sfx', 'amb', 'fov', 'hudScale']) { const r = $(`[data-set="${k}"]`); r.value = st[k]; r.oninput = () => { st[k] = Number(r.value); applySettings(); }; }
  show('settings');
}
function applySettings() {
  const st = save.settings;
  audio.vol = { master: qs.has('mute') ? 0 : st.master, music: st.music, sfx: st.sfx, amb: st.amb, voice: st.voice !== false }; audio.applyVolume(); if (st.voice === false) audio.stopVoice();
  camCtl.mode = st.camera; camCtl.shake = st.shake; camCtl.baseFov = st.fov; input.invertLean = st.invert;
  document.documentElement.style.setProperty('--hud', st.hudScale);
  $('#hud').classList.toggle('nomap', !st.radar); $('#hud').classList.toggle('min', !st.compass);
  const qn = st.quality === 'auto' ? qName : st.quality;
  if (qn !== qName || st.quality !== 'auto') setQuality(qn);
  applyGameplay(); updateKeys();
  writeSave();
}
function setQuality(qn) {
  qName = qn; Q = QUALITY[qn];
  pipe.scale = Q.scale; pipe.setSize(innerWidth, innerHeight); spray.setViewport(innerHeight * pipe.scale, camera.fov);
  ocean.setDetail(Q.detail);
  sun.shadow.mapSize.set(Q.shadow, Q.shadow); sun.shadow.map?.dispose(); sun.shadow.map = null;
}
const UNITS = { kmh: [3.6, 'KM/H'], knots: [1.944, 'KNOTS'], mph: [2.237, 'MPH'] };
const speedTxt = u => `${Math.round(u * UNITS[save.settings.units][0])} ${UNITS[save.settings.units][1].toLowerCase()}`;

/* ---------- flow ---------- */
function fade(to, ms = 600) { const f = $('#fade'); f.style.transition = `opacity ${ms}ms`; f.style.opacity = to; return new Promise(r => setTimeout(r, ms)); }
async function toTitle() {
  await fade(1, 400);
  leaveRun(); mode = 'title'; freeRide = false; sessionId = 'bay';
  buildBoard(save.gear, 'cruiser');
  await setScene('bay', false);
  resetRide(-30, 60, 0.3); titleCam.a = 0;
  life.dolphinCool = 0.6; life.eager = true; life.viewAt = camera.position; life.viewCam = camera;   /* the home screen: the pod arrives at once, first leap within ~2 s */
  toTitleMenu(); await fade(0, 900);
}
/* the seaplane's line for Glacier Lake's last stage: [x, z, y, t] (comes in over the rider, lands, taxis to the pier) */
const SEAPLANE = [[-110, 1950, 70, 0], [-190, 1450, 34, 9], [-255, 1120, 9, 15], [-270, 920, 0, 19.5], [-262, 720, 0, 28], [-200, 450, 0, 42], [-110, 170, 0, 60], [-58, 12, 0, 78], [-56, 6, 0, 999]];
async function startSession() {
  life.eager = false;
  audio.start(); audio.whoosh(0.9);
  await fade(1, 450);
  leaveRun();
  buildBoard(save.gear, def.board || hull);
  await setScene(sessionId, true);
  resetRide();
  run = new Run(sessionId, def, course, flight, { free: freeRide });
  camCtl.wide = 0;
  updateKeys(); keysT = 0;
  if (freeRide) {
    mode = 'play'; show('hud'); buildHud(); await fade(0, 700);
    hudMsg(`Free ride · ${SESSIONS[sessionId].title}`, 'good'); setTimeout(() => hudMsg('Explore. Esc to leave.', 'info'), 900);
    return;
  }
  /* the intro: letterbox shots over the level while the coach talks, then stage 1 */
  const st0 = def.stages[0]; resetRide(st0.start.x, st0.start.z, st0.start.yaw);
  course.buildStage(st0, field, `${sessionId}:0`, save.shells);
  mode = 'intro'; introT = 0; show(); story.letterbox(true);
  $('#introTitle').innerHTML = `<small>LEVEL ${SESSION_ORDER.indexOf(sessionId) + 1} · ${SESSIONS[sessionId].region.toUpperCase()} · ${SESSIONS[sessionId].time.toUpperCase()}</small>${SESSIONS[sessionId].title}`;
  $('#introTitle').className = 'on';
  await fade(0, 900);
  story.say(def.story?.intro || [], { wait: false });
}
let introT = 0;
function endIntro() {
  if (mode !== 'intro') return;
  story.hide(); story.letterbox(false); $('#introTitle').className = '';
  fade(1, 250).then(() => { beginStage(0, true); fade(0, 500); });
}
/* stage i: its arches and pickups, the rider at its start; battery topped up between stages */
function beginStage(i, fresh = false) {
  const S = def.stages[i]; if (!S) return;
  const prevBatt = flight.s.battery;
  course.buildStage(S, field, `${sessionId}:${i}`, save.shells);
  resetRide(S.start.x, S.start.z, S.start.yaw);
  traffic.escort.reset(); traffic.escort.nOverride = S.escort ?? (S.kind === 'race' ? 3 : null);
  const J = flight.batteryJ;
  if (S.battery != null) flight.s.battery = J * S.battery;
  else if (!fresh) flight.s.battery = Math.max(i === run.stage && run.stageBatt != null ? run.stageBatt : prevBatt, J * 0.7);
  run.stageBatt = flight.s.battery;
  /* the stage's own sea: a new stage builds up from the last one's waves; a retry starts it fresh */
  setSea(S.sea || SESSIONS[sessionId].sea, { ...SESSIONS[sessionId].look, ...(SEA_LOOK[S.sea] || {}) }, !fresh && i !== run.stage);
  run.beginStage(i); life.bit = false; life.biteT = 0;
  /* sharks only hunt on their own stage (Shark reef); elsewhere they keep their distance */
  if (life.cfg) life.cfg.hunt = !!(PLAY[sessionId].life?.hunt && S.sharks && !freeRide && save.settings.life);
  camCtl.wide = S.kind === 'channel' ? 1 : 0;
  traffic.seaplane && (traffic.group.remove(traffic.seaplane.o), traffic.seaplane = null);
  if (S.kind === 'race' && def.traffic?.rival) { countdown(); traffic.startRace(def.traffic.rival, S.race).then(() => { if (countT < 0) traffic.go(); }); }
  else { countT = -1; input.enabled = true; $('#count').className = ''; }
  if (/seaplane/i.test(S.title) && def.props?.seaplane) traffic.startSeaplane(SEAPLANE);
  audio.setWorld({ ...audio.world, buoys: course.buoys.map(b => [b.position.x, b.position.z]) });
  mode = 'play'; show('hud'); buildHud();
  $('#stageCard').innerHTML = `<small>STAGE ${i + 1} / ${def.stages.length}</small><b>${S.title}</b><span>${S.goal}</span>`;
  $('#stageCard').className = ''; void $('#stageCard').offsetWidth; $('#stageCard').className = 'on';
  if (S.say) setTimeout(() => { if (run && run.stage === i) story.say(S.say); }, 1400);
}
/* the race start: 3, 2, 1, go (the rider can't leave before go) */
let countT = -1;
function countdown() { countT = 3.2; input.enabled = false; }
function retryStage() { if (!run || freeRide) return restartSession(); $('#clear').className = ''; fade(1, 300).then(() => { beginStage(run.stage); fade(0, 400); }); }
function restartSession() {
  if (!run) return;
  if (freeRide) { resetRide(); return; }
  fade(1, 300).then(() => { const free = run.free; run = new Run(sessionId, def, course, flight, { free }); flight.s.battery = flight.batteryJ; beginStage(0, true); fade(0, 400); });
}
function stageClear() {
  const c = run.lastClear;
  mode = 'stageclear'; audio.sting(true); balance.params.cheer = 1; props.cheer(flight.s.x, flight.s.z, 400);
  $('#clear').innerHTML = `<small>STAGE ${run.stage + 1} CLEAR</small><b>${c.title}</b><span>+${c.bonus.toLocaleString()} stage bonus · ${fmtT(c.time)}${c.coins ? ` · ${c.coins} coins` : ''}</span>`;
  $('#clear').className = 'on';
  setTimeout(() => {
    if (!run || run.status !== 'stageclear') return;
    fade(1, 500).then(() => { $('#clear').className = ''; beginStage(run.stage + 1); fade(0, 600); });
  }, 2800);
}
function togglePause(on = mode === 'play') {
  if (on && mode === 'play') { mode = 'paused'; show('pause'); }
  else if (!on && mode === 'paused') { mode = 'play'; show('hud'); timer.reset?.(); }
}
let keysT = 0, keysOn = true;
function updateKeys() {
  $('#keys').innerHTML = save.settings.keys && keysOn ? '<span><kbd>Mouse</kbd>/<kbd>Space</kbd> throttle · <kbd>W</kbd><kbd>S</kbd> height · <kbd>A</kbd><kbd>D</kbd> carve</span> <span><kbd>Shift</kbd> boost · <kbd>F</kbd> jump · <kbd>E</kbd> pump · <kbd>C</kbd> camera</span> <span>in the air <kbd>A</kbd><kbd>D</kbd> spin, <kbd>W</kbd><kbd>S</kbd> grab · <kbd>R</kbd> retry · <kbd>Esc</kbd> pause</span>' : '';
}
function addStats(r) {
  const st = save.stats;
  st.dist += r.dist || 0; st.flyDist += r.flyDist || 0; st.top = Math.max(st.top, r.top || 0); st.falls += r.falls || 0; st.time += r.time || 0; st.tricks += r.tricks || 0;
}
function finishSession() {
  if (!run || run.reported) return;
  run.reported = true;
  const r = run.result, i = SESSION_ORDER.indexOf(sessionId);
  mode = 'result'; story.hide(); $('#stageCard').className = ''; $('#clear').className = '';
  audio.sting(r.won);
  addStats(r);
  let earned = 0;
  const md = r.won ? medalOf(sessionId, r.score) : '';
  if (r.won) {
    const first = !save.best[sessionId];
    save.best[sessionId] = Math.max(save.best[sessionId] || 0, r.score);
    const old = save.results[sessionId] || {};
    save.results[sessionId] = { score: Math.max(old.score || 0, r.score), battery: r.battery, glide: Math.max(old.glide || 0, r.bestGlide), face: Math.max(old.face || 0, r.bestFace), coins: Math.max(old.coins || 0, r.coins), stunt: r.bestStunt || old.stunt || '' };
    save.unlocked = Math.max(save.unlocked, Math.min(SESSION_ORDER.length, i + 2));
    earned = Math.round(r.score / 10) + r.coins * 10 + (first ? (def.reward || 500) : 0); save.credits += earned; save.stats.passes++;
    balance.params.cheer = 1; props.cheer(flight.s.x, flight.s.z, 600);
    $('#result .big').textContent = sessionId === 'sunset' ? 'Skywake Cup champion' : 'Level passed';
    $('#result .why').innerHTML = md ? `<span class="medal ${md}"></span>${md[0].toUpperCase() + md.slice(1)} medal` : 'Score more for a medal next time';
  } else {
    $('#result .big').textContent = r.why || 'Try again';
    $('#result .why').textContent = r.why === 'A shark got too close' ? 'Keep your speed up: sharks close in on a slow or fallen rider.' : `Stage ${r.stage + 1} of ${r.stageCount}: retry it from its start, or restart the level.`;
  }
  writeSave();
  $('#result .earn').innerHTML = earned ? `<span class="coin"></span>+${earned.toLocaleString()} credits · ${save.credits.toLocaleString()} total` : '';
  const kv = [['Style points', r.style.toLocaleString()], ...(r.won ? [['Finish bonus (battery)', r.bonus.toLocaleString()], ['Score', r.score.toLocaleString()]] : []),
    ['Stages', `${r.won ? r.stageCount : r.stage} / ${r.stageCount}`], ['Time', fmtT(r.time)], ['Stunts landed', r.stunts], ...(r.bestStunt ? [['Best stunt', r.bestStunt]] : []),
    ['Coins', r.coins], ['Golden shells', `${levelShells(sessionId)[0]} / ${levelShells(sessionId)[1]}`], ['Top speed', speedTxt(r.top)], ['Falls', r.falls]];
  $('#result .kv').innerHTML = kv.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
  const row = $('#result .row'); row.innerHTML = '';
  const btn = (label, fn, main) => { const b = document.createElement('button'); b.className = 'b' + (main ? ' main' : ''); b.textContent = label; b.onclick = () => { audio.click(); fn(); }; row.appendChild(b); };
  if (r.won && sessionId === 'sunset') btn('Finish', () => { leaveRunKeepWorld(); startEnding(); }, true);
  else if (r.won) btn('Next level', () => { sessionId = SESSION_ORDER[i + 1]; def = PLAY[sessionId]; freeRide = false; startSession(); }, true);
  if (!r.won) btn('Retry stage', () => { run.reported = false; retryStage(); }, true);
  btn(r.won ? 'Ride again' : 'Restart level', () => { run.reported = false; restartSession(); });
  btn('Levels', openSessions);
  btn('Shop', () => { leaveRun(); backTo = 'title'; openShop(); });
  setTimeout(() => {
    if (mode !== 'result') return;
    show('result');
    if (r.won && def.story?.outro) story.say(def.story.outro, { wait: false });
  }, 1100);
}
function leaveRunKeepWorld() { run = null; story.hide(); $('#clear').className = ''; }
function leaveFree() { if (run) { addStats(run.finishFree?.() || { ...run, time: run.time }); writeSave(); } toTitle(); }
let endT = 0;
async function startEnding() { mode = 'ending'; endT = 0; show(); save.done = true; writeSave(); }
function showFinal() {
  mode = 'final';
  const total = SESSION_ORDER.reduce((a, id) => a + (save.results[id]?.score || 0), 0);
  const glide = Math.max(0, ...SESSION_ORDER.map(id => save.results[id]?.glide || 0));
  const face = Math.max(0, ...SESSION_ORDER.map(id => save.results[id]?.face || 0));
  $('#final .rank').textContent = rankName();
  $('#final .kv').innerHTML = [...SESSION_ORDER.map(id => [SESSIONS[id].title, (save.results[id]?.score || 0).toLocaleString()]), ['Total', total.toLocaleString()], ['Longest free glide', `${glide.toFixed(1)} s`], ['Best wave ride', `${face.toFixed(1)} s`], ['Credits', save.credits.toLocaleString()]]
    .map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
  show('final');
}

/* ---------- HUD ---------- */
const msgsEl = $('#msgs'), feedEl = $('#feed');
function hudMsg(text, kind = 'info', pts = 0) {
  if (kind === 'trick') {
    const d = document.createElement('div'); d.innerHTML = text + (pts ? `<span>+${pts}</span>` : '');
    feedEl.prepend(d); while (feedEl.children.length > 5) feedEl.lastChild.remove(); setTimeout(() => d.remove(), 3400); return;
  }
  const d = document.createElement('div'); d.className = 'msg ' + kind; d.innerHTML = text + (pts ? `<span class="pts">+${pts}</span>` : '');
  msgsEl.appendChild(d); while (msgsEl.children.length > 3) msgsEl.firstChild.remove();
  setTimeout(() => d.remove(), 2500);
}
/* speedometer arcs: 270 degrees, from bottom-left round to bottom-right */
const arcPath = (r, f0, f1) => {
  const a0 = (135 + f0 * 270) * Math.PI / 180, a1 = (135 + f1 * 270) * Math.PI / 180;
  const p = a => `${100 + Math.cos(a) * r} ${100 + Math.sin(a) * r}`;
  return `M ${p(a0)} A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}`;
};
$('#spTrack').setAttribute('d', arcPath(80, 0, 1));
{ let t = ''; for (let i = 0; i <= 8; i++) { const a = (135 + i / 8 * 270) * Math.PI / 180; t += `<line x1="${100 + Math.cos(a) * 68}" y1="${100 + Math.sin(a) * 68}" x2="${100 + Math.cos(a) * (i % 2 ? 72 : 74)}" y2="${100 + Math.sin(a) * (i % 2 ? 72 : 74)}" stroke="rgba(255,255,255,${i % 2 ? 0.3 : 0.6})" stroke-width="2"/>`; } $('#spTicks').innerHTML = t; }
/* compass strip: 4 px per degree, two turns so it wraps */
const PXD = 4;
let hdgTxt = '';
{ let h = ''; for (let d = -360; d <= 720; d += 5) {
    const x = (d + 360) * PXD, n = ((d % 360) + 360) % 360;
    h += `<div class="tick${n % 90 === 0 ? ' big' : n % 15 === 0 ? ' m' : ''}" style="left:${x}px"></div>`;
    if (n % 45 === 0) h += `<div class="lbl${n === 0 ? ' n' : n % 90 ? ' ic' : ''}" style="left:${x}px">${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][n / 45]}</div>`;
    else if (n % 30 === 0) h += `<div class="lbl num" style="left:${x}px">${n}</div>`;   /* bearings between the letters */
  } $('#compass .strip').innerHTML = h + '<div class="mk" id="cmk"></div>'; }
function buildHud() {
  const dots = $('#dots'); dots.innerHTML = '';
  if (course.gates.length > 1 && !freeRide) for (const g of course.gates) { const i = document.createElement('i'); if (g.pump) i.classList.add('pump'); dots.appendChild(i); }
  const sg = $('#stages'); sg.innerHTML = '';
  if (run && !freeRide) def.stages.forEach((S, k) => { const d = document.createElement('i'); d.className = k < run.stage ? 'ok' : k === run.stage ? 'nx' : ''; d.title = S.title; sg.appendChild(d); });
  $('#feed').innerHTML = ''; $('#banner').className = '';
  $('#hud').classList.toggle('free', freeRide);
}
const radar = $('#radar canvas').getContext('2d');
let hudT = 0, radarT = 0, bannerKey = '', warnBeepT = 0;
function updateHud(dt, menace) {
  if (!run) return;
  const s = flight.s;
  for (const m of run.msgs) hudMsg(m.text, m.kind, m.pts);
  run.msgs.length = 0;
  keysT += dt; $('#keys').style.opacity = keysT > 14 ? 0 : 1;
  hudT += dt; if (hudT < 0.05) return; hudT = 0;
  const S = run.S;
  $('#goal .t').textContent = freeRide ? `Free ride · ${SESSIONS[sessionId].title}` : `${SESSIONS[sessionId].title} · stage ${run.stage + 1} / ${def.stages.length}`;
  $('#goal .st').textContent = S ? S.title : '';
  $('#goal .g').textContent = run.goalText();
  const left = S?.time ? Math.max(0, S.time - run.stageTime) : null, tm = $('#goal .tm');
  tm.textContent = left != null ? `${fmtT(left)} left` : fmtT(run.time); tm.classList.toggle('low', left != null && left < 15);
  $('#goal .pt').textContent = `${Math.round(run.style).toLocaleString()} pts`;
  $('#coinN').textContent = run.coins; $('#shellN').textContent = `${levelShells(sessionId)[0]} / ${levelShells(sessionId)[1]}`;
  $('#boostBar i').style.width = `${s.boost * 100}%`; $('#boostG').classList.toggle('on', !!s.boosting); $('#boostG').classList.toggle('ready', s.boost > 0.98);
  const dots = $('#dots').children;
  for (let i = 0; i < dots.length; i++) { dots[i].classList.toggle('ok', !!course.gates[i]?.passed); dots[i].classList.toggle('nx', i === course.next); }
  /* gauges */
  const [uk, ul] = UNITS[save.settings.units], kmh = s.u * 3.6;
  $('#spd').textContent = Math.round(s.u * uk); $('#spdU').textContent = ul;
  $('#spArc').setAttribute('d', arcPath(80, 0, Math.max(0.001, clamp(kmh / 40, 0, 1))));
  $('#thArc').setAttribute('d', arcPath(89, 0, Math.max(0.001, s.thr)));
  const fm = $('#flyMode'); const flying = s.ff > 0.8;
  fm.textContent = fallAnim?.active ? (fallAnim.phase === 'swim' || fallAnim.phase === 'reach' ? 'SWIMMING BACK' : ['climb', 'kneel', 'rise', 'stand', 'steady'].includes(fallAnim.phase) ? 'CLIMBING ON' : 'IN THE WATER') : s.mode !== 'ride' ? 'IN THE WATER' : flying ? (s.thr < 0.05 ? 'GLIDING' : 'FLYING') : s.u > 1.5 ? 'PLANING' : 'ON THE BOARD'; fm.classList.toggle('hull', !flying);
  const b = s.battery / flight.batteryJ, drain = s.thr * flight.prop.P || flight.prop.P * 0.45;
  const secs = freeRide ? Infinity : s.battery / drain;
  $('#battBar i').style.width = `${b * 100}%`; $('#battBar i').style.background = b > 0.3 ? '' : b > 0.15 ? '#f2b84b' : '#ff6f5c';
  $('#battTxt').textContent = freeRide ? '∞' : `${Math.round(b * 100)}% · ${fmtT(Math.min(secs, 5999))}`;
  const bal = clamp(s.balance ?? 1, 0, 1);
  $('#balBar i').style.width = `${bal * 100}%`; $('#balTxt').textContent = bal > 0.8 ? 'Steady' : bal > 0.5 ? 'Wobbly' : bal > 0.25 ? 'Losing it' : 'Falling!';
  /* ride height: 0 = hull on the water, sweet zone around the target, right end = wing at the surface */
  const hRel = flying ? clamp(s.h / flight.mastLen, 0, 1) : 0;
  $('#heightG i').style.left = `${hRel * 100}%`; $('#hTxt').textContent = `${Math.max(0, Math.round(s.h * 100))} cm`;
  /* pump cue: a ring fills toward the ideal moment for the next pump */
  const lane = course.gates[course.next]?.pump, gliding = flying && s.thr < 0.05;
  const pc = $('#pumpCue'); pc.style.opacity = lane || gliding ? 1 : 0;
  if (lane || gliding) { const since = s.t - s.lastPump, k = clamp(since / 0.85, 0, 1); pc.querySelector('i').style.transform = `scale(${k})`; pc.querySelector('.ring').style.borderColor = since > 0.55 && since < 1.6 ? '#4dffa0' : '#f2b84b'; }
  /* chain */
  const ch = $('#chain');
  ch.style.opacity = run.chain > 0 && run.chainT > 0 ? 1 : 0;
  if (run.chain > 0) { ch.querySelector('.x').textContent = `x${run.mult.toFixed(1)}`; ch.querySelector('.p').textContent = `chain ${run.chain}`; ch.querySelector('.bar i').style.width = `${run.chainT / 4 * 100}%`; }
  /* compass and next marker */
  const hdg = ((-s.yaw * 180 / Math.PI) % 360 + 360) % 360;
  $('#compass .strip').style.transform = `translateX(${260 - (hdg + 360) * PXD}px)`;
  { const hv = String(Math.round(hdg) % 360).padStart(3, '0') + '°'; if (hdgTxt !== hv) { hdgTxt = hv; $('#hdg').textContent = hv; } }
  const np = freeRide ? null : course.nextPoint(), ar = $('#arrow'), mk = $('#cmk');
  if (np) {
    const brg = Math.atan2(np.x - s.x, np.z - s.z);
    let bd = ((-brg * 180 / Math.PI) % 360 + 360) % 360; let rel = bd - hdg; rel = ((rel + 540) % 360) - 180;
    /* past the band's edge the diamond becomes a pulsing chevron at the edge, pointing the way to turn */
    const lim = 54, edge = Math.abs(rel) > lim, isT = !course.gates[course.next];
    mk.style.display = ''; mk.style.left = `${(hdg + clamp(rel, -lim, lim) + 360) * PXD}px`;
    mk.className = `mk${isT ? ' t' : ''}${edge ? (rel < 0 ? ' edge l' : ' edge r') : ''}`;
    const nm = course.gates[course.next] ? (course.gates.length > 1 ? `ARCH ${course.next + 1}` : run.S?.kind === 'race' ? 'FINISH' : 'ARCH') : run.S?.kind === 'channel' ? 'CHANNEL' : 'BUOY';
    const nd = $('#nextd'), dv = Math.round(Math.hypot(np.x - s.x, np.z - s.z)), key = nm + dv + isT;
    if (nd.dataset.k !== key) { nd.dataset.k = key; nd.className = isT ? 't' : ''; nd.innerHTML = `<span class="k">${nm}</span><b>${dv}</b><span class="u">m</span>`; }
    const ang = wrap(brg - camCtl.yaw);
    ar.style.opacity = Math.abs(ang) > 0.5 ? 1 : 0; ar.style.transform = `rotate(${-ang}rad)`;
  } else { mk.style.display = 'none'; const nd = $('#nextd'); if (nd.dataset.k) { nd.dataset.k = ''; nd.innerHTML = ''; } ar.style.opacity = 0; }
  /* banner: the most urgent warning */
  const stall = !flight.forgiving && flying && s.relT > 0.5 && s.u < 5 && s.vSurf > -0.05;
  const key = countT > 0 || fallAnim?.active ? (menace > 0.6 && life.cfg.hunt ? 'SHARK CLOSE: GET BACK ON' : '') : menace > 0.6 && life.cfg.hunt ? 'SHARK CLOSE: KEEP FLYING' : s.warn > 0.4 ? 'BREACH: FLY LOWER (W)' : s.slipT > 0.08 ? 'SLIPPING: EASE THE CARVE' : (s.slowT > 0.8 ? 'HOLD THE TRIGGER' : stall ? 'STALLING: PUMP OR THROTTLE' : (!freeRide && b < 0.12 && b > 0 ? 'LOW BATTERY' : ''));
  const bn = $('#banner');
  if (key !== bannerKey) { bannerKey = key; bn.textContent = key; bn.className = key ? 'on' : ''; if (key) audio.warnBeep(); }
  $('#warn').style.boxShadow = `inset 0 0 160px rgba(255,110,80,${(s.warn * 0.5 + (s.slipT > 0.1 ? 0.3 : 0) + (1 - bal) * 0.25).toFixed(2)})`;
  /* radar */
  radarT += 0.05; if (radarT >= 0.1) { radarT = 0; drawRadar(s); }
}
function drawRadar(s) {
  const c = radar, W = 380, R = 180, range = 140, k = R / range;
  c.clearRect(0, 0, W, W);
  c.save(); c.translate(W / 2, W / 2);
  c.beginPath(); c.arc(0, 0, R, 0, Math.PI * 2); c.fillStyle = 'rgba(4,16,24,.55)'; c.fill(); c.strokeStyle = 'rgba(127,243,255,.35)'; c.lineWidth = 2; c.stroke();
  c.clip();
  for (const r of [0.33, 0.66]) { c.beginPath(); c.arc(0, 0, R * r, 0, Math.PI * 2); c.strokeStyle = 'rgba(255,255,255,.08)'; c.stroke(); }
  /* world -> radar: heading up */
  const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
  const P = (x, z) => { const dx = x - s.x, dz = z - s.z; return [-(dx * cy - dz * sy) * k, -(dx * sy + dz * cy) * k]; };
  /* land */
  for (const L of course.terrain.lands) {
    if (L.style === 'sandbar') { const [x, y] = P(L.x, L.z); c.fillStyle = 'rgba(240,220,170,.28)'; c.beginPath(); c.ellipse(x, y, L.r * k, L.r / L.squash * k, -s.yaw, 0, Math.PI * 2); c.fill(); continue; }
    const [x, y] = P(L.x, L.z); if (Math.hypot(x, y) - L.r * k > R) continue; c.fillStyle = 'rgba(120,150,110,.45)'; c.beginPath(); c.arc(x, y, L.r * 0.8 * k, 0, Math.PI * 2); c.fill();
  }
  for (const r of course.rocks) { const [x, y] = P(r.x, r.z); c.fillStyle = 'rgba(200,190,170,.7)'; c.beginPath(); c.arc(x, y, Math.max(3, r.r * k), 0, Math.PI * 2); c.fill(); }
  /* gates */
  if (!freeRide) course.gates.forEach((g, i) => {
    const [a, b] = g.buoys.map(o => P(o.position.x, o.position.z));
    c.strokeStyle = g.passed ? 'rgba(77,255,160,.55)' : i === course.next ? '#7ff3ff' : g.pump ? 'rgba(242,184,75,.8)' : 'rgba(255,255,255,.45)';
    c.lineWidth = i === course.next ? 5 : 3; c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke();
  });
  if (course.target && !freeRide) { const [x, y] = P(course.target.x, course.target.z); c.fillStyle = '#4dffa0'; c.beginPath(); c.arc(x, y, 7, 0, Math.PI * 2); c.fill(); }
  course.pickups.each(p => { const [x, y] = P(p.x, p.z); if (Math.hypot(x, y) > R) return; c.fillStyle = { coin: '#ffd27a', shell: '#fff2c4', battery: '#4dffa0', boost: '#7ff3ff' }[p.kind]; c.beginPath(); c.arc(x, y, p.kind === 'coin' ? 2.5 : 5, 0, Math.PI * 2); c.fill(); });
  for (const b of traffic.list) { const [x, y] = P(b.x, b.z); if (Math.hypot(x, y) > R) continue; c.fillStyle = b.kind === 'moored' ? 'rgba(255,255,255,.45)' : '#ffffff'; c.fillRect(x - 4, y - 4, 8, 8); }
  for (const f of [...traffic.riders, ...(traffic.rival ? [traffic.rival] : [])]) { const [x, y] = P(f.x, f.z); if (Math.hypot(x, y) > R) continue; c.fillStyle = f === traffic.rival ? '#ff9b4a' : '#c9b6ff'; c.beginPath(); c.arc(x, y, f === traffic.rival ? 6 : 4, 0, Math.PI * 2); c.fill(); }
  /* sea life */
  for (const a of life.list) {
    if (!a.o.visible) continue; const [x, y] = P(a.x, a.z); if (Math.hypot(x, y) > R) continue;
    c.fillStyle = a.kind === 'shark' ? '#ff6f5c' : a.kind === 'dolphin' ? '#7ff3ff' : 'rgba(180,230,200,.6)';
    c.beginPath(); c.arc(x, y, a.kind === 'shark' ? 6 : 4, 0, Math.PI * 2); c.fill();
  }
  c.restore();
  /* the rider */
  c.save(); c.translate(W / 2, W / 2); c.fillStyle = '#f2b84b'; c.beginPath(); c.moveTo(0, -13); c.lineTo(9, 10); c.lineTo(0, 5); c.lineTo(-9, 10); c.closePath(); c.fill(); c.restore();
}

/* ---------- falls: thrown off, under, up, a few strokes back to the board, climb on, kneel, stand ---------- */
let fallT = 0;
const FALL_TEXT = { touchdown: 'Hard touchdown', nosedive: 'Nose dive', slip: 'The wing slipped out', rock: 'Hit the rocks', breach: 'Breached', stall: 'Stalled: keep pushing', balance: 'Lost your balance', aground: 'The wing struck the sand', beach: 'Ran aground', boat: 'Hit a boat!', jetski: 'Hit a jet ski!', landing: 'Landed sideways', rider: 'Collided with a rider', ice: 'Hit an ice floe', log: 'Hit a drifting log: jump it with F', rope: 'Caught the rope: jump it with F', pot: 'Hit a pot buoy' };
function startFall(reason) {
  if (!rider || !['play', 'stageclear'].includes(mode)) return;
  if (mode === 'play') mode = 'falling';
  fallT = 0; flight.s.recover = false; balance.params.cheer = 0; balance.params.grab = 0;
  const fwd = new THREE.Vector3(Math.sin(flight.s.yaw), 0, Math.cos(flight.s.yaw));
  board.updateMatrixWorld(true);
  fallAnim.start(scene, board, fwd, flight.s.u, reason);
  /* the board slaps down as the rider leaves it */
  { const s = flight.s, bx = s.x, bz = s.z, by = field.height(bx, bz), k = clamp(0.4 + s.u / 8, 0.4, 1.4);
    spray.burst(bx, by, bz, Math.round(160 * k), { vx: fwd.x * s.u * 0.4, vz: fwd.z * s.u * 0.4, vy: 2.4 * k, spread: 1.6, size: 0.024, mist: 0.9, mistSize: 1.0 });
    spray.crown(bx, by, bz, Math.round(120 * k), { r: 0.5, out: 1.8 * k, vy: 1.8 * k, size: 0.02 });
    addFoam(bx, bz, 0.6, 2.2, 5, 1.0, 1); }
  hudMsg(FALL_TEXT[reason] || 'Fall', 'warn'); (window.__fallLog ||= []).push(reason + '@' + Math.round(flight.s.x) + ',' + Math.round(flight.s.z));
  camCtl.addTrauma(0.32); audio.duck(0.35, 2.4);
}
const swimLimbs = ['LeftHand', 'RightHand', 'LeftToeBase', 'RightToeBase'].map(n => ({ n, p: new THREE.Vector3(), prev: null, out: false, dripT: 0 }));
let swimFoamT = 0, swimPrev = null, pourT = 0, dripT = 0, wetK = 0; const swimV = new THREE.Vector3(), swimH = new THREE.Vector3(), swimP = new THREE.Vector3(), swimSt = { k: 0, spd: 0, kick: 0 };
function swimWater(dt, swimming) {
  const B = rider.bones; if (!B || dt <= 0) return;
  for (const L of swimLimbs) {
    const bone = B[L.n]; if (!bone) continue;
    bone.getWorldPosition(L.p);
    const wy = field.height(L.p.x, L.p.z), y = L.p.y - wy, hand = L.n.endsWith('Hand'); L.foamT = (L.foamT || 0) - dt;
    if (!L.prev) { L.prev = L.p.clone(); L.out = y > 0.02; continue; }
    const vx = (L.p.x - L.prev.x) / dt, vy = (L.p.y - L.prev.y) / dt, vz = (L.p.z - L.prev.z) / dt, sp = Math.hypot(vx, vy, vz);
    if (hand) {
      /* the stroke under the surface: a fast hand near the top churns the water over it, and the catch (the hand
         turning from reaching forward to pulling back) throws a small crown */
      const fx = -Math.cos(fallAnim.yaw ?? 0), fz = Math.sin(fallAnim.yaw ?? 0), along = vx * fx + vz * fz;
      if (swimming && y > -0.32 && y < 0.05) {
        const k = clamp((sp - 0.5) / 2, 0, 1) * (1 - clamp(-y / 0.32, 0, 1));
        for (let n = 0; n < 1; n++) if (Math.random() < dt * 45 * k) spray.add(L.p.x + (Math.random() - 0.5) * 0.16, wy + 0.02, L.p.z + (Math.random() - 0.5) * 0.16, vx * 0.3 + (Math.random() - 0.5) * 0.6, 0.7 + Math.random() * 1.2 * (0.5 + k), vz * 0.3 + (Math.random() - 0.5) * 0.6, { size: 0.012 + Math.random() * 0.016, life: 0.65, alpha: 0.9 });
        if (L.along > 0.35 && along < 0.05 && y > -0.25) {
          spray.crown(L.p.x, wy, L.p.z, 60, { r: 0.1, out: 1.0, vy: 1.5, size: 0.014, life: 0.7 });
          for (let n = 0; n < 3; n++) spray.add(L.p.x + (Math.random() - 0.5) * 0.15, wy + 0.08, L.p.z + (Math.random() - 0.5) * 0.15, vx * 0.15, 0.5 + Math.random() * 0.4, vz * 0.15, { size: 0.12 + Math.random() * 0.1, life: 0.55, kind: 1, alpha: 0.55, grow: 0.6 });   /* the white splash itself */
          addFoam(L.p.x, L.p.z, 0.15, 0.9, 3.2, 1.0, 1); audio.splash(0.16, L.p);
        }
      }
      L.along = along;
      if (L.out && y <= 0.02 && swimming) {   /* the catch: the hand spears in */
        spray.crown(L.p.x, wy, L.p.z, 110, { r: 0.1, out: 1.2 + sp * 0.15, vy: 1.6 + Math.min(sp, 4) * 0.22, size: 0.016, life: 0.8, vx: vx * 0.15, vz: vz * 0.15 });
        spray.burst(L.p.x, wy + 0.02, L.p.z, 18, { vx: vx * 0.2, vz: vz * 0.2, vy: 0.9, spread: 0.5, size: 0.012, life: 0.55, mist: 0 });
        addFoam(L.p.x, L.p.z, 0.12, 0.8, 3, 1.0, 1); audio.splash(0.12, L.p);
      } else if (!L.out && y > 0.03) {   /* the hand comes out at the hip: a sheet of water off the arm */
        spray.burst(L.p.x, wy + 0.03, L.p.z, 22, { vx: vx * 0.3, vz: vz * 0.3, vy: 0.7, spread: 0.35, size: 0.012, life: 0.6, mist: 0 });
      }
      if (y > 0.04) { L.dripT -= dt; if (L.dripT <= 0) { L.dripT = 0.025; spray.add(L.p.x, L.p.y - 0.03, L.p.z, vx * 0.5, vy * 0.4 - 0.3, vz * 0.5, { size: 0.007 + Math.random() * 0.007, life: 0.6, alpha: 0.85, floor: wy }); } }   /* drips off the recovering arm */
    } else if (swimming && Math.abs(y) < 0.2 && Math.abs(vy) > 0.35 && Math.random() < dt * 40) {   /* the kick breaks the surface */
      spray.add(L.p.x, wy + 0.05, L.p.z, (Math.random() - 0.5) * 0.3, 0.4 + Math.random() * 0.4, (Math.random() - 0.5) * 0.3, { size: 0.1 + Math.random() * 0.1, life: 0.45, kind: 1, alpha: 0.5, grow: 0.7 });   /* the kick's white splash */
      if (!(L.foamT > 0)) { L.foamT = 0.45; addFoam(L.p.x, L.p.z, 0.12, 0.6, 2.6, 0.95); }
      for (let n = 0; n < 2; n++) spray.add(L.p.x + (Math.random() - 0.5) * 0.1, wy + 0.02, L.p.z + (Math.random() - 0.5) * 0.1, (Math.random() - 0.5) * 0.8, 0.8 + Math.abs(vy) * 0.6 + Math.random() * 0.6, (Math.random() - 0.5) * 0.8, { size: 0.01 + Math.random() * 0.012, life: 0.55, alpha: 0.9 });
    }
    L.out = y > 0.02; L.prev.copy(L.p);
  }
  /* churned water behind the body while it moves */
  swimFoamT -= dt;
  if (swimming && swimFoamT <= 0) {
    swimFoamT = 0.3; const h = B.Hips.getWorldPosition(swimV); addFoam(h.x, h.z, 0.3, 1.0, 3.5, 0.85);   /* lingering froth behind him; the water shader does the rest */
  }
  /* the bow of white water at the head is drawn by the water shader (uSwim) */
}
function updateFall(dt) {
  fallT += dt;
  const ev = fallAnim.update(dt, field, input.state.throttle) || {};
  if (ev.splash) {
    const sp = ev.splash;
    /* the body plunges in: a tall burst, a crown thrown out, mist, a foam patch, then the arms slap a moment later */
    /* round 8 (owner: a full-size man hitting the water): the body punches a hollow and shoves water up and out as a
       curtain of heavy sheets; at speed he skids first, ploughing a trench and fanning spray ahead; the hollow
       closes and throws a column up; the curtain falls back; a wide patch of churned white water spreads with wave
       rings and breaks up into lace over several seconds */
    const u = flight.s.u, k = clamp(0.85 + u / 8, 0.95, 1.8), fx = Math.sin(flight.s.yaw), fz = Math.cos(flight.s.yaw), wy0 = field.height(sp.x, sp.z);
    addFoam(sp.x, sp.z, 0.7, 2.6 * k, 7.5, 1.3, 1);
    spray.crown(sp.x, wy0, sp.z, Math.round(1100 * k), { r: 0.45, out: 2.4 * k, vy: 4.2 * k, size: 0.028, life: 1.6, vx: fx * u * 0.12, vz: fz * u * 0.12 });   /* the curtain: heavy sheets */
    spray.burst(sp.x, wy0, sp.z, Math.round(260 * k), { vx: fx * u * 0.2, vz: fz * u * 0.2, vy: 3.2 * k, spread: 1.6, size: 0.032, life: 1.5, mist: 0.5, mistSize: 1.0 });
    for (let n = 0; n < 22; n++) { const a = Math.random() * 6.283, r = 0.2 + Math.random() * 0.7; spray.add(sp.x + Math.cos(a) * r, wy0 + 0.2 + Math.random() * 0.9, sp.z + Math.sin(a) * r, Math.cos(a) * 1.4 + fx * u * 0.1, 1.0 + Math.random() * 1.8, Math.sin(a) * 1.4 + fz * u * 0.1, { size: 0.3 + Math.random() * 0.35, life: 0.9, kind: 1, alpha: 0.42, grow: 1.3 }); }   /* the white body of the splash */
    /* at speed: the skid, a trench of white water and spray fanned ahead along the line of travel */
    for (let n = 1; n <= 3; n++) setTimeout(() => { if (u < 3) return; const d = n * 0.55 * Math.min(u / 6, 1.6), x = sp.x + fx * d, z = sp.z + fz * d, wy = field.height(x, z);
      spray.crown(x, wy, z, Math.round(220 * k / n), { r: 0.3, out: 1.6, vy: 2.6 / Math.sqrt(n), size: 0.026, life: 1.2, vx: fx * u * 0.35, vz: fz * u * 0.35 }); addFoam(x, z, 0.4, 1.4 * k, 6, 1.0, 1); }, n * 60);
    /* the hollow closes: a column thrown straight up, then the curtain lands as a wider ring */
    setTimeout(() => { const wy = field.height(sp.x, sp.z); spray.burst(sp.x, wy, sp.z, Math.round(260 * k), { vy: 5.5 * k, spread: 0.45, size: 0.03, life: 1.6, mist: 0.9, mistSize: 0.8 }); audio.splash(0.5, sp); }, 380);
    setTimeout(() => { const wy = field.height(sp.x, sp.z); spray.crown(sp.x, wy, sp.z, Math.round(420 * k), { r: 1.3 * k, out: 1.2, vy: 1.3, size: 0.024, life: 0.9 }); addFoam(sp.x, sp.z, 1.4 * k, 3.6 * k, 7, 1.1, 1); audio.splash(0.35, sp); }, 750);
    audio.splash(1, sp); setTimeout(() => audio.bubbles(), 900);
    const ax = sp.x + (Math.random() - 0.5) * 1.2, az = sp.z + (Math.random() - 0.5) * 1.2;
    setTimeout(() => { spray.crown(ax, sp.y, az, 200, { r: 0.3, out: 2.2, vy: 2.8, size: 0.03 }); addFoam(ax, az, 0.4, 1.4, 4, 1.0, 1); audio.splash(0.45, { x: ax, y: sp.y, z: az }); }, 280);
  }
  /* back on the board: water keeps dripping off the elbows, hands, knees and the suit's hem for a few seconds,
     onto the deck or into the sea (where each drop leaves a tiny ring) */
  if (dripT > 0 && rider.bones) {
    dripT -= dt; const a = clamp(dripT / 6, 0, 1), deckY = board.position.y + (efoil?.dims.deckY ?? 0.1);
    for (const n of ['LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftLeg', 'RightLeg', 'Hips', 'Spine1']) {
      if (Math.random() > a * a * dt * 9) continue; const b = rider.bones[n]; if (!b) continue; b.getWorldPosition(swimV);
      const onDeck = Math.hypot(swimV.x - board.position.x, swimV.z - board.position.z) < 0.75, wy = field.height(swimV.x, swimV.z), fl = onDeck ? Math.max(wy, deckY) : wy;
      spray.add(swimV.x + (Math.random() - 0.5) * 0.06, swimV.y - 0.04, swimV.z + (Math.random() - 0.5) * 0.06, 0, -0.2, 0, { size: 0.005 + Math.random() * 0.006, life: 1.2, alpha: 0.8, floor: fl });
      if (!onDeck && Math.random() < 0.25) addFoam(swimV.x, swimV.z, 0.02, 0.22, 1.1, 0.6, 1);
    }
  }
  /* swimming (round 8, owner: nothing reacted to his strokes): the water answers the body, tracked from the bones.
     A hand entering the water throws a small crown, a hand leaving it streams water off the arm through the
     recovery, kicks churn white at the feet, and churned foam trails behind the body */
  if (fallAnim.phase === 'swim' || fallAnim.phase === 'reach') swimWater(dt, fallAnim.phase === 'swim');
  if (fallAnim.inWater && ['plunge', 'swim', 'reach', 'climb'].includes(fallAnim.phase)) wetK = 1;
  if (ev.climb) { flight.s.recover = true; const p = ev.climb, wy = field.height(p.x, p.z); spray.crown(p.x, wy, p.z, 260, { r: 0.35, out: 1.5, vy: 1.8, size: 0.013, life: 0.8 }); for (let n = 0; n < 4; n++) spray.add(p.x + (Math.random() - 0.5) * 0.5, wy + 0.1, p.z + (Math.random() - 0.5) * 0.5, 0, 0.6, 0, { size: 0.22, life: 0.6, kind: 1, alpha: 0.5, grow: 0.8 }); addFoam(p.x, p.z, 0.35, 1.3, 5, 1.0, 1); audio.splash(0.4, p); }
  /* legs kicking at the tail, and water pouring off the body as it comes up onto the deck */
  if (ev.kick) { const p = ev.kick, wy = field.height(p.x, p.z); spray.crown(p.x, wy, p.z, 40, { r: 0.12, out: 0.9, vy: 1.3, size: 0.014 }); spray.add(p.x, wy + 0.06, p.z, 0, 0.5, 0, { size: 0.16, life: 0.5, kind: 1, alpha: 0.5, grow: 0.7 }); addFoam(p.x, p.z, 0.2, 0.7, 1.8, 0.75); }
  if (ev.pour) { const p = ev.pour, wy = field.height(p.x, p.z); spray.crown(p.x, wy, p.z, 80, { r: 0.35, out: 1.0, vy: 1.2, size: 0.016 }); audio.splash(0.25, p); pourT = 1.1; }
  /* hauling out: water runs off the suit for a second, in streams from the torso and legs, and splashes where it lands */
  if (pourT > 0 && rider.bones) {
    pourT -= dt; const a = clamp(pourT / 1.1, 0, 1); if (pourT <= 0) dripT = 6;
    if (Math.random() < dt * 6) { const h = rider.bones.Hips.getWorldPosition(swimV); addFoam(h.x, h.z, 0.25, 1.0, 3, 0.9); }
    for (const n of ['Spine1', 'Hips', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftForeArm', 'RightForeArm']) {
      const b = rider.bones[n]; if (!b || Math.random() > a * dt * 70) continue; b.getWorldPosition(swimV); const wy = field.height(swimV.x, swimV.z);
      if (swimV.y < wy + 0.05) continue;
      spray.add(swimV.x + (Math.random() - 0.5) * 0.18, swimV.y - 0.05, swimV.z + (Math.random() - 0.5) * 0.18, (Math.random() - 0.5) * 0.3, -0.3 - Math.random() * 0.4, (Math.random() - 0.5) * 0.3, { size: 0.006 + Math.random() * 0.009, life: 0.7, alpha: 0.75, floor: wy });
      if (Math.random() < 0.12) spray.add(swimV.x, wy + 0.04, swimV.z, 0, 0.3, 0, { size: 0.12 + Math.random() * 0.08, life: 0.4, kind: 1, alpha: 0.45, grow: 0.6 });
    }
  }
  if (ev.stood || fallT > 26) {
    const s = flight.s;
    if (fallAnim.active || fallAnim.phase) fallAnim.end();
    flight.recoverAt(s.x, s.z, s.yaw); balance.reset(); ocean.trail.length = 0;
    if (mode === 'falling') mode = 'play';
  }
}
/* stunt pose and cheers */
let cheerT = 0;

/* ---------- spray sources ---------- */
let mastAcc = 0, railAcc = 0, mistAcc = 0, sheetAcc = 0, churnAcc = 0;
const tw = {};
const sprayK = () => ({ high: 1.35, normal: 1, low: 0.5 })[save.settings.spray] || 1;
function emitSpray(dt) {
  const s = flight.s; if (s.mode !== 'ride') return;
  const K = sprayK();
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), rx = -fz, rz = fx;
  /* where the mast slices the surface: a fine rooster tail straight back, two fan sheets peeling off
     either side at the bow-wave angle, and mist hanging behind */
  if (s.ff > 0.5 && s.u > 1.8 && s.pod.depth > 0.02) {
    const k = clamp((s.u - 1.8) / 5, 0, 1.4);
    mastAcc += dt * (650 * k + s.warn * 400) * K;
    while (mastAcc >= 1) {
      mastAcc--; const side = (Math.random() - 0.5) * 2, up = Math.random();
      spray.add(s.mast.x + fx * 0.02, s.mast.y + 0.01, s.mast.z + fz * 0.02, -fx * s.u * (0.18 + up * 0.12) + rx * side * 0.35, 0.9 + up * (1.2 + s.u * 0.38), -fz * s.u * (0.18 + up * 0.12) + rz * side * 0.35, { size: 0.012 + Math.random() * 0.02, life: 0.5 + Math.random() * 0.5, alpha: 0.9 });
    }
    sheetAcc += dt * 900 * k * K;
    while (sheetAcc >= 1) {
      sheetAcc--; const sd = Math.random() < 0.5 ? -1 : 1, sv = 0.9 + s.u * 0.2 + Math.random() * 0.35, back = s.u * (0.28 + Math.random() * 0.1);
      spray.add(s.mast.x + rx * sd * 0.03, s.mast.y + 0.01, s.mast.z + rz * sd * 0.03, rx * sd * sv - fx * back, 0.7 + s.u * 0.08 + Math.random() * 0.45, rz * sd * sv - fz * back, { size: 0.01 + Math.random() * 0.016, life: 0.4 + Math.random() * 0.3, alpha: 0.85 });
    }
    mistAcc += dt * 34 * k * K;
    while (mistAcc >= 1) { mistAcc--; spray.add(s.mast.x - fx * 0.4 + (Math.random() - 0.5) * 0.3, s.mast.y + 0.12, s.mast.z - fz * 0.4, -fx * s.u * 0.3 + (Math.random() - 0.5) * 0.5, 0.35 + Math.random() * 0.3, -fz * s.u * 0.3, { size: 0.25 + Math.random() * 0.2, life: 1.2 + Math.random() * 0.6, kind: 1, alpha: 0.13, grow: 1.8 }); }
  }
  /* planing spray off the rails before take-off */
  if (s.wet > 0.05 && s.u > 1.0) {
    railAcc += dt * 650 * s.wet * clamp((s.u - 1.0) / 3, 0, 1.3) * K;
    while (railAcc >= 1) {
      railAcc--; const sd = Math.random() < 0.5 ? -1 : 1, lz = 0.05 + Math.random() * 0.55;
      flight.toWorld(sd * 0.31, 0.02, lz, tw);
      spray.add(tw.x, tw.y, tw.z, -rx * sd * (0.9 + s.u * 0.35) - fx * s.u * 0.25, 0.55 + Math.random() * (0.45 + s.u * 0.3), -rz * sd * (0.9 + s.u * 0.35) - fz * s.u * 0.25, { size: 0.009 + Math.random() * 0.016, life: 0.55 + Math.random() * 0.45, alpha: 0.85 });
    }
  }
  /* the propeller near the surface throws a churning plume */
  const pd = s.pod.depth;
  if (s.thr > 0.1 && pd < 0.28) {
    const k = s.thr * clamp(1 - pd / 0.28, 0, 1);
    churnAcc += dt * 750 * k * K;
    while (churnAcc >= 1) {
      churnAcc--; const a = Math.random() * Math.PI * 2, r = Math.random() * 0.25;
      spray.add(s.pod.x - fx * 0.25 + Math.cos(a) * r * 0.5, s.mast.y + 0.02, s.pod.z - fz * 0.25 + Math.sin(a) * r * 0.5, -fx * (1.5 + s.u * 0.5) + (Math.random() - 0.5) * 1.2, 0.6 + Math.random() * 1.6, -fz * (1.5 + s.u * 0.5) + (Math.random() - 0.5) * 1.2, { size: 0.008 + Math.random() * 0.016, life: 0.4 + Math.random() * 0.4, alpha: 0.85 });
    }
  }
}
function flightEvent(e) {
  const s = flight.s;
  if (e.type === 'takeoff') audio.whoosh(0.35);
  if (e.type === 'touchdown') { flight.toWorld(0, 0, 0.2, tw); spray.burst(tw.x, tw.y, tw.z, Math.round(80 + 180 * e.str), { vx: Math.sin(s.yaw) * s.u * 0.4, vz: Math.cos(s.yaw) * s.u * 0.4, vy: 1.8 + e.str * 1.6, spread: 1.6, mist: 0.8 }); audio.splash(0.35 + e.str * 0.4, tw); balance.jolt(e.str); camCtl.addTrauma(0.25 * e.str); }
  if (e.type === 'breach') { spray.burst(s.mast.x, s.mast.y, s.mast.z, 110, { vy: 2.4, spread: 1.2, size: 0.03, mist: 0.6 }); audio.splash(0.3, s.mast); }
  if (e.type === 'pump') audio.whoosh(0.25 + e.q * 0.3);
  if (e.type === 'jump') {
    spray.burst(s.mast.x, s.mast.y, s.mast.z, 220, { vx: Math.sin(s.yaw) * s.u * 0.3, vz: Math.cos(s.yaw) * s.u * 0.3, vy: 3.0, spread: 1.0, size: 0.026, mist: 1.0 });
    spray.crown(s.mast.x, s.mast.y, s.mast.z, 120, { r: 0.3, out: 1.5, vy: 1.8, size: 0.02 }); addFoam(s.mast.x, s.mast.z, 0.4, 1.6, 3, 0.9);
    audio.whoosh(0.85); audio.splash(0.35, s.mast); camCtl.addTrauma(0.12);
  }
  if (e.type === 'land' && e.ok) {
    flight.toWorld(0, 0, 0, tw); const k = 0.6 + e.str * 0.8;
    spray.burst(tw.x, field.height(tw.x, tw.z), tw.z, Math.round(260 * k), { vx: Math.sin(s.yaw) * s.u * 0.35, vz: Math.cos(s.yaw) * s.u * 0.35, vy: 2.2 + e.str * 1.8, spread: 1.8, size: 0.026, mist: 1.1, mistSize: 1.1 });
    spray.crown(tw.x, field.height(tw.x, tw.z), tw.z, Math.round(160 * k), { r: 0.5, out: 2.0 * k, vy: 1.6 * k, size: 0.022 }); addFoam(tw.x, tw.z, 0.6, 2.4, 4, 1);
    audio.splash(0.45 + e.str * 0.4, tw); balance.jolt(e.str * 0.8); camCtl.addTrauma(0.15 + e.str * 0.2);
    props.cheer(s.x, s.z); cheerT = 1.1;
  }
  if (e.type === 'fall') { startFall(e.reason); }
  if (e.type === 'empty' && run && !run.saidEmpty) { run.saidEmpty = true; hudMsg('Battery empty: glide and pump', 'warn'); }
}

/* ---------- cameras for title and ending ---------- */
const titleCam = { a: 0, pos: new THREE.Vector3(), first: true };
function updateTitleCam(dt, b) {
  titleCam.a += dt * 0.045;
  const r = 7.5 + Math.sin(titleCam.a * 0.7) * 2.2, a = titleCam.a + b.yaw * 0.3;
  const want = new THREE.Vector3(b.x + Math.sin(a) * r, b.y + 1.3 + Math.sin(titleCam.a * 0.5) * 0.5, b.z + Math.cos(a) * r);
  want.y = Math.max(want.y, field.height(want.x, want.z) + 0.6);
  if (titleCam.first || titleCam.pos.distanceTo(want) > 40) { titleCam.pos.copy(want); titleCam.first = false; }
  titleCam.pos.lerp(want, 1 - Math.exp(-dt * 1.2));
  camera.position.copy(titleCam.pos); camera.up.set(0, 1, 0); camera.lookAt(b.x, b.y + 0.7, b.z);
  /* frame the rider right of centre, clear of the wordmark and menu */
  if (['title', 'menu'].includes(mode)) camera.rotateY(0.24 * Math.min(1, innerWidth / innerHeight / 1.6));
  if (camera.fov !== 50) { camera.fov = 50; camera.updateProjectionMatrix(); }
}
let titleRetarget = 0;
function titlePilot(dt) {
  titleRetarget -= dt;
  const s = flight.s;
  if (titleRetarget <= 0 || Math.hypot(autopilot.target.x - s.x, autopilot.target.z - s.z) < 25) {
    titleRetarget = 18; const h = s.yaw + (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.6);
    autopilot.target = { x: s.x + Math.sin(h) * 160, z: s.z + Math.cos(h) * 160 };
    if (Math.hypot(s.x + 90, s.z - 380) > 190) autopilot.target = { x: -90, z: 380 };
  }
}
const endCam = { pos: new THREE.Vector3() };
function updateEnding(dt, b) {
  endT += dt;
  if (endT < dt * 1.5) endCam.pos.copy(camera.position);
  const back = new THREE.Vector3(-Math.sin(b.yaw), 0, -Math.cos(b.yaw));
  const want = new THREE.Vector3(b.x, b.y, b.z).addScaledVector(back, 6 + endT * 3).add(new THREE.Vector3(0, 1.5 + endT * endT * 0.35, 0));
  endCam.pos.lerp(want, 1 - Math.exp(-dt * 1.5));
  camera.position.copy(endCam.pos); camera.up.set(0, 1, 0); camera.lookAt(b.x + Math.sin(b.yaw) * endT * 6, b.y + endT * 0.6, b.z + Math.cos(b.yaw) * endT * 6);
  if (endT > 9 && mode === 'ending') { mode = 'final-wait'; fade(1, 900).then(() => { showFinal(); fade(0, 700); }); }
}

/* ---------- frame loop ---------- */
const timer = new THREE.Timer();
const STEP = 1 / 120;
let acc = 0;
const vis = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
const idle = { throttle: false, lean: 0, steer: 0, pump: false };
const endingInp = { throttle: true, lean: -0.3, steer: 0, pump: false };
const frameEvents = [];
const objs = [];
const foamPatches = [], foamWait = [];
/* splash marks on the water (the ocean's own churned-water patches, SPL_N at a time). kind 1: an impact (a hollow
   and wave rings). Round 8b (owner: patches appeared and then vanished at once): a mark fades in, a small mark that
   lands in a young one of its kind feeds it instead of taking a slot, and when the slots are full the faintest mark
   (oldest, farthest, weakest) fades out over a third of a second before the new one takes its place: never a cut */
function addFoam(x, z, r0, r1, life, s = 1, kind = 0, tag = null) {
  if (tag) { let n = 0; for (const p of foamPatches) if (p.tag === tag && !p.out) n++; if (n >= 10) return; }   /* boat wakes never crowd out the rider's own water */
  if (r1 < 1.2) for (const p of foamPatches) {
    if (p.out || p.kind !== kind || p.t > p.life * 0.5) continue;
    if (Math.hypot(p.x - x, p.z - z) < Math.min(p.r1, r1) * 0.5 + 0.1) {
      if (kind === 0) { const k = p.t / p.life, L = Math.max(p.life, p.t + life * 0.7); p.life = L; p.t = k * L; }   /* same look, lives longer (impacts keep their age: the rings run on it) */
      p.s = Math.min(Math.max(p.s, s) + 0.05, 1.4); return;
    }
  }
  const f = { x, z, r0, r1, life, s, kind, tag, t: 0, e: 0, out: 0 };
  if (foamPatches.length < SPL_N) { foamPatches.push(f); return; }
  if (tag) return;
  let dying = 0; for (const p of foamPatches) if (p.out) dying++;
  if (dying <= foamWait.length) {
    const cp = camera.position; let wi = -1, wv = -1e9;
    for (let i = 0; i < foamPatches.length; i++) { const p = foamPatches[i]; if (p.out) continue; const v = p.t / p.life + Math.hypot(p.x - cp.x, p.z - cp.z) / 120 - p.s * 0.2; if (v > wv) { wv = v; wi = i; } }
    if (wi >= 0) foamPatches[wi].out = s >= 1.1 ? 0.12 : 0.35;   /* a big impact should not wait long */
  }
  foamWait.push(f); if (foamWait.length > 6) foamWait.shift();
}
let bowK = 0, bowH = 0, bowS = 0, bowT = 0, dynT = 0, dynN = 0, dynMs = 0, statsT = 0, frames = 0, propAng = 0;
const auto = qs.has('auto');
let turtleT = 0;

function frame(dt) {
  clock += dt;
  const inp = input.update(dt);
  if (mode === 'intro' && (input.took('Escape') || input.took('Enter') || input.took('Space'))) endIntro();
  if (input.took('Escape')) { if (mode === 'play' && freeRide) leaveFree(); else if (mode === 'play') togglePause(true); else if (mode === 'paused') togglePause(false); }
  if (mode === 'play' && input.took('KeyC')) { camCtl.mode = camCtl.mode === 'chase' ? 'close' : 'chase'; save.settings.camera = camCtl.mode; writeSave(); }
  if (mode === 'play' && input.took('KeyR')) { if (freeRide) restartSession(); else retryStage(); }
  if (mode === 'play' && input.took('KeyH')) { keysOn = !keysOn; keysT = 0; updateKeys(); }
  if (mode === 'title' && input.took('Enter')) { audio.start(); openCard(continueId()); }
  input.pressed.clear();

  const menuWorld = ['title', 'menu', 'card', 'card-from-grid'].includes(mode);
  const sim = menuWorld || ['play', 'falling', 'ending', 'final-wait', 'result', 'intro', 'stageclear'].includes(mode);
  const riding = mode === 'play' || mode === 'stageclear';
  let menace = 0;
  if (sim) {
    /* the Big One: the set grows out of deep water and its crest starts to break */
    const GS = run && !freeRide && run.S?.grow ? run.S : null;
    /* a new stage's sea builds up over a few seconds instead of popping in */
    let rk = 1;
    if (seaRamp) { seaRamp.t += dt; rk = seaRamp.from + (1 - seaRamp.from) * smooth(0, seaRamp.over, seaRamp.t); if (seaRamp.t >= seaRamp.over) seaRamp = null; seaAmp(rk); }
    /* a rogue set (Sunset's swell glide): every so often a bigger set rolls through for a few seconds */
    const RG = run && !freeRide && !GS && run.S?.rogue && run.status === 'play' ? run.S.rogue : null;
    if (RG) {
      const T = run.stageTime % RG.every, k = 1 + (RG.k - 1) * Math.sin(Math.PI * clamp((T - RG.at) / RG.len, 0, 1));
      if (Math.abs(k - rogueK) > 0.002) { rogueK = k; field.waves[0].A = bigBase[0] * k * rk; if (field.waves[1]) field.waves[1].A = bigBase[1] * (1 + (k - 1) * 0.6) * rk; restoreSteepness(field.waves, SEAS[seaKey].steep); ocean.setWaves(field.waves); }
      const cyc = Math.floor(run.stageTime / RG.every);
      if (T > RG.at - 4 && T < RG.at && rogueSaid !== cyc) { rogueSaid = cyc; hudMsg('A bigger set is coming: ride the faces!', 'warn'); }
    } else if (rogueK !== 1) { rogueK = 1; seaAmp(1); }
    if (GS && run.status === 'play') {
      const gr = GS.grow, g = gr.from + (gr.to - gr.from) * smooth(0, gr.over, run.stageTime);
      field.waves[0].A = bigBase[0] * g * rk; if (field.waves[1]) field.waves[1].A = bigBase[1] * (1 + (g - 1) * 0.5) * rk;
      restoreSteepness(field.waves, SEAS[seaKey].steep); ocean.setWaves(field.waves);
      ocean.uniforms.uFoam.value = seaFoam * (1 + smooth(gr.over * 0.5, GS.time || 80, run.stageTime) * 1.5);
    }
    /* the race countdown */
    if (countT > 0) {
      const before = Math.ceil(countT); countT -= dt; const now = Math.ceil(countT);
      $('#count').textContent = countT > 0.2 ? Math.max(1, now - 0) : 'GO!'; $('#count').className = 'on';
      if (now !== before && now > 0) audio.chime(false);
      if (countT <= 0) { countT = -1; input.enabled = true; traffic.go(); audio.chime(true); hudMsg('GO!', 'good'); setTimeout(() => ($('#count').className = ''), 500); }
    }
    if (menuWorld) titlePilot(dt);
    const start = { x: flight.s.x, z: flight.s.z };
    acc += dt; let n = 0;
    let pump = input.takePump(), jumpK = input.takeJump();
    const fg = flight.forgiving;
    if (menuWorld || mode === 'ending' || mode === 'final-wait' || mode === 'intro' || mode === 'stageclear' || (auto && mode === 'play')) flight.forgiving = true;
    while (acc >= STEP && n < 12) {
      acc -= STEP; n++;
      field.time += STEP;
      let ctl;
      if (menuWorld || (auto && mode === 'play')) ctl = autopilot.update(STEP);
      else if (riding && countT <= 0) { ctl = { throttle: inp.throttle, lean: inp.lean, steer: inp.steer, pump, boost: inp.boost, jump: jumpK }; pump = false; jumpK = false; }
      else if (mode === 'ending' || mode === 'final-wait') ctl = endingInp;
      else ctl = idle;
      if (auto && mode === 'play') { const np = course.nextPoint(); if (np) autopilot.target = { x: np.x, z: np.z + 4 }; }
      flight.step(STEP, ctl);
      if (freeRide) flight.s.battery = flight.batteryJ;
      if (!fallAnim?.active) balance.step(STEP, flight.s, ctl);
      if (run && mode === 'play') run.step(STEP, flight.s);
      else if (run && mode === 'falling' && run.status === 'play') { run.time += STEP; run.stageTime += STEP; }
      frameEvents.push(...flight.events); flight.events.length = 0;
    }
    flight.forgiving = fg;
    if (n === 12) acc = 0;
    const S0 = flight.s;
    const cev = mode === 'play' && !freeRide ? course.update(dt, field, start, S0) : (course.update(dt, field, null, S0), []);
    const rockE = cev.find(e => e.type === 'rock');
    if (rockE && S0.mode === 'ride' && mode === 'play') { flight.fall(rockE.what || 'rock'); frameEvents.push(...flight.events); flight.events.length = 0; }
    /* the ground: islands and sandbars under the board and the wing */
    if (S0.mode === 'ride' && (mode === 'play' || menuWorld)) {
      const g = course.groundAt(S0.x, S0.z);
      const wingY = S0.y - flight.mastLen * Math.cos(S0.pitch) - 0.02;
      if (g > S0.y - 0.08) { if (menuWorld) autopilot.target = { x: -90, z: 380 }; else { flight.fall('beach'); frameEvents.push(...flight.events); flight.events.length = 0; } }
      else if (g > wingY && mode === 'play') { flight.fall('aground'); frameEvents.push(...flight.events); flight.events.length = 0; }
    }
    for (const e of frameEvents) flightEvent(e);
    /* coins, batteries, boosts and golden shells */
    for (const p of course.pickups.update(dt, field, S0, camera.position)) {
      if (!run || freeRide) continue;
      run.pickup(p);
      if (p.kind === 'battery') S0.battery = Math.min(flight.batteryJ, S0.battery + flight.batteryJ * 0.25);
      if (p.kind === 'boost') S0.boost = 1;
      if (p.kind === 'shell' && !save.shells.includes(p.id)) { save.shells.push(p.id); writeSave(); }
      if (p.kind === 'coin') { coinStep = clock - coinLast < 1.6 ? coinStep + 1 : 0; coinLast = clock; audio.coin(coinStep); popHud('#coinN'); } else { audio.chime(true); if (p.kind === 'shell') popHud('#shellN'); }
    }
    /* turtles near the surface: running one over costs points */
    if (run && mode === 'play' && S0.mode === 'ride') {
      turtleT -= dt;
      for (const a of life.list) if (a.kind === 'turtle' && turtleT <= 0 && a.o.visible && Math.hypot(a.o.position.x - S0.x, a.o.position.z - S0.z) < 1.3 && a.o.position.y > S0.y - flight.mastLen - 0.35) { run.hit('turtle'); turtleT = 4; audio.splash(0.3, S0); }
    }
    /* sea life */
    const lr = life.update(dt, field, S0, { falling: mode === 'falling', active: mode === 'play' || menuWorld, spray });
    menace = lr.menace;
    for (const e of life.events) {
      if (e.type === 'dolphin-splash') {
        /* seen from 10-30 m away, so the drops are big and many; a body of 2 m throws a lot of water */
        const fx = e.vx * 0.12, fz = e.vz * 0.12;
        if (e.exit) {   /* bursting out: a plume thrown forward with the body, a sheet off both flanks, mist and a foam ring */
          spray.burst(e.x, e.y, e.z, 420, { vx: e.vx * 0.4, vz: e.vz * 0.4, vy: 4.2, spread: 1.1, size: 0.034, life: 1.4, mist: 1.4, mistSize: 1.3 });
          spray.crown(e.x, e.y, e.z, 320, { r: 0.4, out: 2.2, vy: 2.6, size: 0.03, vx: e.vx * 0.3, vz: e.vz * 0.3 });
          addFoam(e.x, e.z, 0.5, 2.2, 3.4, 1.0);
          setTimeout(() => { const y = field.height(e.x + fx * 3, e.z + fz * 3); spray.burst(e.x + fx * 3, y, e.z + fz * 3, 160, { vx: e.vx * 0.3, vz: e.vz * 0.3, vy: 2.4, spread: 0.8, size: 0.028, life: 1.1, mist: 0.8, mistSize: 1.0 }); }, 120);
        } else {        /* diving back in: a wide crown, a tall jet, the column falling back, foam */
          spray.crown(e.x, e.y, e.z, 560, { r: 0.45, out: 2.6, vy: 3.4, size: 0.032, vx: e.vx * 0.2, vz: e.vz * 0.2 });
          spray.burst(e.x, e.y, e.z, 300, { vx: e.vx * 0.15, vz: e.vz * 0.15, vy: 5.2, spread: 0.5, size: 0.03, life: 1.5, mist: 1.5, mistSize: 1.4 });
          addFoam(e.x, e.z, 0.6, 2.6, 3.8, 1.0);
          setTimeout(() => { const y = field.height(e.x, e.z); spray.burst(e.x + fx * 2, y, e.z + fz * 2, 220, { vy: 3.6, spread: 0.4, size: 0.03, life: 1.2, mist: 1.0, mistSize: 1.2 }); spray.crown(e.x + fx * 2, y, e.z + fz * 2, 200, { r: 0.3, out: 1.6, vy: 1.8, size: 0.026 }); }, 260);
        }
        audio.splash(e.exit ? 0.4 : 0.6, e); if (Math.random() < 0.35) audio.dolphin(e);
      }
      if (e.type === 'dolphin-drip') { const fl = field.height(e.x, e.z); for (let k = 0; k < 8; k++) spray.add(e.x + (Math.random() - 0.5) * 0.6, e.y - 0.15 + Math.random() * 0.3, e.z + (Math.random() - 0.5) * 0.6, e.vx * (0.7 + Math.random() * 0.25), -0.4 + Math.random() * 0.9, e.vz * (0.7 + Math.random() * 0.25), { size: 0.018 + Math.random() * 0.022, life: 1.3, alpha: 0.9, floor: fl }); }
      if (e.type === 'dolphins') { const d = life.dolphins[0]; if (d) audio.dolphin(d); }
      if (e.type === 'escort') save.stats.escorts++;
    }
    if (run && (mode === 'play' || mode === 'falling') && run.status === 'play') { const lev = life.events.filter(e => e.type === 'shark' || e.type === 'escort' || e.type === 'dolphins'); if (lev.length) run.events([], lev); }
    life.events.length = 0;
    if (run && mode === 'play' && run.status === 'play') { run.events(frameEvents, cev); for (const e of cev) if (e.type === 'gate') { const g = course.gates[e.index]; audio.gate({ x: g.x, y: 1.2, z: g.z }, e.index === course.gates.length - 1); } run.check(flight.s); }
    /* report a stage clear or the end of the level once */
    if (run && !freeRide && !run.reported) {
      if (run.status === 'stageclear' && mode !== 'stageclear') stageClear();
      else if (run.status === 'won' || run.status === 'failed') finishSession();
    }
    frameEvents.length = 0;
  }

  /* interpolated board */
  const P = flight.prev, S = flight.s, a = clamp(acc / STEP, 0, 1);
  vis.x = P.x + (S.x - P.x) * a; vis.y = P.y + (S.y - P.y) * a; vis.z = P.z + (S.z - P.z) * a;
  vis.yaw = P.yaw + wrap(S.yaw - P.yaw) * a; vis.pitch = P.pitch + (S.pitch - P.pitch) * a; vis.roll = P.roll + (S.roll - P.roll) * a;
  board.position.set(vis.x, vis.y, vis.z); board.rotation.set(-vis.pitch, vis.yaw, vis.roll);
  /* the rider's weight on the board while climbing back on: the tail dips, it rolls a little */
  if (fallAnim?.active && fallAnim.tip) { board.rotation.x += fallAnim.tip.pitch; board.rotation.z += fallAnim.tip.roll; board.position.y -= fallAnim.tip.sink; }
  /* propeller: the blades turn at a speed the eye can follow; a blur disc takes over as the revs rise */
  if (efoil) {
    const spin = S.thr * 95 + S.u * 3;
    propAng += dt * Math.min(spin, 11 + spin * 0.04); efoil.propeller.rotation.z = propAng;
    if (efoil.blur) { efoil.blur.material.opacity = clamp((spin - 6) / 35, 0, 1); efoil.blur.rotation.z = Math.random() * 6.28; }
  }
  board.updateMatrixWorld(true);
  if (rider) {
    /* the rider looks toward the next gate */
    const np = run && !freeRide ? course.nextPoint() : null;
    balance.params.gaze = np && !S.jump ? clamp(wrap(Math.atan2(np.x - S.x, np.z - S.z) - S.yaw), -0.7, 0.7) : 0;
    const bp = balance.params;
    cheerT = Math.max(0, cheerT - dt);
    const wantCheer = cheerT > 0 || mode === 'stageclear' || (mode === 'result' && run?.result?.won) || mode === 'ending' ? 1 : 0;
    bp.cheer = (bp.cheer || 0) + (wantCheer - (bp.cheer || 0)) * (1 - Math.exp(-dt * 6));
    const J = S.jump; bp.grab = (bp.grab || 0) + ((J?.grab ? 1 : 0) - (bp.grab || 0)) * (1 - Math.exp(-dt * 12)); if (J?.grab) bp.grabKind = J.grab.startsWith('Nose') ? 'nose' : 'tail';
    if (fallAnim?.active) updateFall(dt);
    else { balance.present(a); if (mode === 'ending' || mode === 'final-wait') bp.armOut = 0.2; rider.pose(); }
  }
  /* the suit dries over about half a minute once he is out of the water */
  if (rider) { if (!(fallAnim?.active && fallAnim.inWater && ['plunge', 'swim', 'reach', 'climb'].includes(fallAnim.phase))) wetK = Math.max(0, wetK - dt / 32); rider.setWet(Math.min(1, wetK * 1.4)); }
  if (remoteScreen) { const b = S.battery / flight.batteryJ; remoteScreen.emissive.setHex(b > 0.4 ? 0x1f8a4a : b > 0.15 ? 0x9a6a10 : 0x8a2015); }

  /* cameras */
  if (mode === 'intro') { introT += dt; if (cineCam(def.cine || [], introT, camera, field)) { camCtl.snap(); endIntro(); } }
  else if (['title', 'menu', 'card', 'card-from-grid', 'loading'].includes(mode)) updateTitleCam(dt, vis);
  else if (mode === 'ending' || mode === 'final-wait' || mode === 'final') updateEnding(dt, vis);
  else if (mode !== 'paused') { camCtl.baseFov = save.settings.fov + (S.boosting ? 9 : 0) + (S.jump ? 4 : 0); camCtl.update(dt, vis, S, field); }
  if (window.__camRel) { /* test hook: camera offset in the board frame [right, up, back, lookUp] */
    const [r, u, bk, lu = 0] = window.__camRel, sy = Math.sin(vis.yaw), cy = Math.cos(vis.yaw);
    camera.position.set(vis.x - cy * r - sy * bk, vis.y + u, vis.z + sy * r - cy * bk);
    camera.lookAt(vis.x, vis.y + lu, vis.z);
  }
  if (!window.__camAt && !window.__camRel) keepCameraClear(vis);
  if (window.__camAt) { const a = window.__camAt; camera.position.set(a[0], a[1], a[2]); camera.lookAt(a[3], a[4], a[5]); }
  camera.updateMatrixWorld();

  /* the swimmer in the water (round 8): head and hips for the ocean's swimmer disturbance, faded in by how deep the
     hips are (so it fades out as he climbs onto the board), with his speed and how hard he kicks */
  { let k = 0, spd = 0, kick = 0;
    if (fallAnim?.active && rider && rider.root.parent === scene && rider.bones) {
      rider.bones.Head.getWorldPosition(swimH); rider.bones.Hips.getWorldPosition(swimP);
      const fx = -Math.cos(fallAnim.yaw ?? 0), fz = Math.sin(fallAnim.yaw ?? 0);
      if (Math.hypot(swimH.x - swimP.x, swimH.z - swimP.z) < 0.25) { swimP.x = swimH.x - fx * 0.5; swimP.z = swimH.z - fz * 0.5; }   /* upright (treading): lay the axis along the facing */
      const depth = field.height(swimP.x, swimP.z) - swimP.y;
      k = smooth(-0.3, 0.08, depth) * smooth(-0.6, -0.1, field.height(swimH.x, swimH.z) - swimH.y - 0.6);
      if (swimPrev && dt > 0) spd = clamp(Math.hypot(swimP.x - swimPrev.x, swimP.z - swimPrev.z) / dt / 1.1, 0, 1);
      swimPrev = swimPrev || new THREE.Vector3(); swimPrev.copy(swimP);
      kick = fallAnim.phase === 'swim' ? 1 : fallAnim.phase === 'reach' ? 0.4 : fallAnim.phase === 'climb' ? 0.55 : 0.3;
    } else swimPrev = null;
    const e = 1 - Math.exp(-dt * 4);
    swimSt.k += (k - swimSt.k) * e; swimSt.spd += (spd - swimSt.spd) * (1 - Math.exp(-dt * 2)); swimSt.kick += (kick - swimSt.kick) * e;
    ocean.uniforms.uSwim.value.set(swimH.x, swimH.z, swimP.x, swimP.z); ocean.uniforms.uSwimK.value.set(swimSt.k, swimSt.spd, swimSt.kick, 0); }

  /* water reacting to the board */
  if (sim) {
    emitSpray(dt);
    spray.update(dt);
    const hull = S.wet > 0.05 && S.u > 0.6;
    if (S.mode === 'ride' && (hull || S.ff > 0.5)) {
      if (hull) { flight.toWorld(0, 0, -0.55, tw); ocean.addTrail(tw.x, tw.z, 1 + S.wet * clamp(S.u / 3, 0, 1), dt); }
      else ocean.addTrail(S.mast.x, S.mast.z, clamp(S.u / 4, 0.3, 1), dt);
    } else if (swimSt.k > 0.3 && swimSt.spd > 0.15) ocean.addTrail(swimP.x - (swimH.x - swimP.x) * 0.8, swimP.z - (swimH.z - swimP.z) * 0.8, 0.5 * swimSt.spd, dt);   /* the swimmer's churned wake */
    else ocean.addTrail(S.mast.x, S.mast.z, 0, dt);
    /* the bow wave: the hull pushes water before take-off, the mast slices it in flight */
    const fx = Math.sin(S.yaw), fz = Math.cos(S.yaw);
    let bk = 0, bh = 0;
    if (S.mode === 'ride' && hull) { bk = clamp(S.wet * S.u / 2, 0, 1); bh = 1; flight.toWorld(0, 0, 0.42, tw); }
    else if (S.mode === 'ride' && S.ff > 0.5 && S.pod.depth > 0.02) { bk = clamp((S.u - 1.5) / 5, 0, 1); tw.x = S.mast.x; tw.z = S.mast.z; }
    bowK += (bk - bowK) * (1 - Math.exp(-dt * 6)); bowH += (bh - bowH) * (1 - Math.exp(-dt * 4));
    bowS += (S.u - bowS) * (1 - Math.exp(-dt * 3)); bowT += (clamp(-S.yawRate * 0.9, -1, 1) - bowT) * (1 - Math.exp(-dt * 4));
    ocean.setBow(bk > 0 ? tw.x : S.mast.x, bk > 0 ? tw.z : S.mast.z, fx, fz, bowK, bowH, bowS, bowT);
  } else ocean.setBow(0, 0, 0, 1, 0, 0);
  /* foam collars: buoys, rocks, shark fins, the mast and a surfacing propeller */
  objs.length = 0; course.objects(camera.position.x, camera.position.z, objs); life.objects(objs);
  /* a swimmer: the water laps round the head and shoulders */
  if (fallAnim?.active && rider && rider.root.parent === scene && rider.bones) for (const [n, r] of [['Head', 0.2], ['LeftShoulder', 0.2], ['RightShoulder', 0.2], ['Hips', 0.24]]) {
    const p = rider.bones[n]?.getWorldPosition(swimV); if (!p) continue; const dy = p.y - field.height(p.x, p.z);
    const s = clamp(Math.min(dy + 0.35, 0.3 - dy) / 0.12, 0, 1) * (1.0 - Math.abs(dy) / 0.5);
    if (s > 0.01) objs.unshift({ x: p.x, z: p.z, r, s, ns: 0, d: 0 });
  }
  traffic.view = camera.position; traffic.course = course;
  /* the craft around the player run in play (and behind the menus, on the title sea), not in cut scenes */
  traffic.escortOn = ['play', 'falling', 'stageclear'].includes(mode) || (menuWorld && mode !== 'loading');
  /* whoever is in the water stays clear of the hulls */
  if (fallAnim?.active && rider && rider.root.parent === scene) traffic.keepOut(rider.root.position, 0.7);
  for (const e of traffic.update(dt, field, S, sim ? spray : null, addFoam, objs, S)) {
    if (e.type === 'hit' && mode === 'play' && S.mode === 'ride' && !(S.jump && S.h > 1.2)) { flight.fall(e.what); }
    if (e.type === 'rival-won' && run && mode === 'play') run.events([], [e]);
  }
  /* the engines of the nearest craft under way */
  { const cp = camera.position, near = [];
    for (const b of traffic.list) { if (b.kind === 'moored' || b.v < 1 || !b.o.visible) continue; const dx = cp.x - b.x, dz = cp.z - b.z, d2 = dx * dx + dz * dz; if (d2 < 260 * 260) near.push([d2, b]); }
    near.sort((p, q) => p[0] - q[0]);
    audio.engines(near.slice(0, 3).map(([d2, b]) => { const d = Math.sqrt(d2) || 1; return { x: b.x, y: 0.6, z: b.z, v: b.v, jet: b.kind === 'jetski', vr: (Math.sin(b.yaw) * (cp.x - b.x) + Math.cos(b.yaw) * (cp.z - b.z)) / d * b.v }; })); }
  props.update(dt, field, camera.position);
  story.update(dt);
  /* splash foam: spreads and fades */
  for (let i = foamPatches.length - 1; i >= 0; i--) {
    const f = foamPatches[i]; f.t += dt;
    if (f.out) { f.e -= dt / f.out; if (f.e <= 0) foamPatches.splice(i, 1); continue; }
    f.e = Math.min(1, f.e + dt / (f.kind ? 0.05 : 0.3));
    if (f.t >= f.life) foamPatches.splice(i, 1);
  }
  while (foamWait.length && foamPatches.length < SPL_N) foamPatches.push(foamWait.shift());
  ocean.setSplashes(foamPatches);
  if (S.mode === 'ride' && S.ff > 0.5) objs.push({ x: S.mast.x, z: S.mast.z, r: 0.06, s: clamp(S.u / 6, 0.2, 0.8) });
  if (S.mode === 'ride' && S.thr > 0.1 && S.pod.depth < 0.28) objs.push({ x: S.pod.x - Math.sin(S.yaw) * 0.25, z: S.pod.z - Math.cos(S.yaw) * 0.25, r: 0.18, s: S.thr * clamp(1 - S.pod.depth / 0.28, 0, 1) * 1.5 });
  for (const o of objs) if (o.d == null) o.d = (o.x - camera.position.x) ** 2 + (o.z - camera.position.z) ** 2;
  objs.sort((p, q) => p.d - q.d); ocean.setObjects(objs);
  const hAbove = Math.max(0, vis.y - field.height(vis.x, vis.z));
  ocean.setShadow(vis.x, vis.z, hAbove + 0.6, vis.yaw, sky ? sky.sunDir : new THREE.Vector3(0, 1, 0), fallAnim?.active ? 0.4 : 0.85, !!rider && !fallAnim?.active);
  const sd = sky ? sky.sunDir : new THREE.Vector3(0, 1, 0);
  sun.position.set(vis.x + sd.x * 25, vis.y + sd.y * 25, vis.z + sd.z * 25); sun.target.position.set(vis.x, vis.y, vis.z);
  fill.position.set(vis.x - sd.x * 25, vis.y + 12, vis.z - sd.z * 25); fill.target.position.set(vis.x, vis.y, vis.z);
  ocean.uniforms.uBoard.value.set(vis.x, vis.z);
  { const S = flight.s, upY = board.matrixWorld.elements[5], k = (rider || S.mode !== 'ride') ? clamp(S.wet * 1.6, 0, 1) * (S.ff > 0.6 ? 0 : 1) * smooth(0.9, 0.985, upY) : 0;   /* a tipped board has no flat waterline: no ring (round 8) */
    ocean.uniforms.uHull.value.set(vis.x, vis.z, Math.sin(vis.yaw), Math.cos(vis.yaw)); ocean.uniforms.uHullK.value.set(k, clamp(S.u / 2.2, 0, 1)); if (efoil) ocean.uniforms.uHullS.value.set(efoil.dims.boardLength * 0.5 + 0.03, efoil.dims.boardWidth * 0.5 + 0.03); }
  { const ns = ocean.uniforms.uNoShore.value, R = { dolphin: 3.2, shark: 3.6, turtle: 1.8, manta: 3.2 }; let n = 0;
    /* a swimmer just under the surface is not a reef either (the board's own exclusion only covers the board) */
    if (rider && rider.root.parent === scene && flight.s.mode !== 'ride') { const p = rider.root.position; ns[n++].set(p.x, p.z, 2.6); }
    for (const a of life.list) { if (n >= 9) break; if (!a.o.visible) continue; const p = a.o.position; if (Math.hypot(p.x - vis.x, p.z - vis.z) > 220) continue; ns[n++].set(p.x, p.z, R[a.kind] || 3); }
    /* floats, arch pontoons and hulls sit just under the surface: the depth test would call them a reef and ring them white */
    const cx = camera.position.x, cz = camera.position.z;
    for (const o of objs.filter(o => o.ns && (o.x - cx) ** 2 + (o.z - cz) ** 2 < 160 * 160).sort((a, b) => ((a.x - cx) ** 2 + (a.z - cz) ** 2) - ((b.x - cx) ** 2 + (b.z - cz) ** 2))) { if (n >= 16) break; ns[n++].set(o.x, o.z, o.ns); }
    for (; n < 16; n++) ns[n].z = 0; }
  clouds.update(dt, camera);
  ocean.update(field.time, camera);
  course.holo.update(dt, run && !freeRide ? course.next : -1, camera.position);

  audio.listen(camera);
  const ng = run && !freeRide ? course.gates[course.next] : null;
  audio.update(S, { active: mode === 'play' || mode === 'falling' || mode === 'stageclear',  /* menus: only the music and a soft sea, no motor or rush */ under: false, dt, board: vis, gate: ng ? { x: ng.x, y: 1.2, z: ng.z } : null, shark: life.cfg.hunt || life.list.some(x => x.kind === 'shark') ? menace : 0 });
  if (mode === 'play' || mode === 'falling' || mode === 'stageclear') updateHud(dt, menace);

  renderer.info.reset();
  pipe.render(scene, camera, ocean, [traffic.wakes, spray.points, course.holo.group]);

  /* dynamic resolution: hold ~60 fps by trading internal resolution */
  dynMs += dt * 1000; dynN++; dynT += dt;
  if (dynT > 1.5 && !qs.has('scale')) {
    const ms = dynMs / dynN;
    let sc = pipe.scale;
    if (ms > 18.5) sc = Math.max(Q.min, sc * (ms > 26 ? 0.82 : 0.9));
    else if (ms < 13.8) sc = Math.min(Q.max, sc * 1.06);
    if (Math.abs(sc - pipe.scale) > 0.01) { pipe.scale = sc; pipe.setSize(innerWidth, innerHeight); spray.setViewport(innerHeight * sc, camera.fov); }
    dynT = 0; dynN = 0; dynMs = 0;
  }
  frames++; statsT += dt;
  if (statsT > 0.5) { $('#stats').textContent = save.settings.fps || qs.has('stats') || qs.has('auto') ? `${Math.round(frames / statsT)} fps · ${renderer.info.render.triangles.toLocaleString()} tris · ${renderer.info.render.calls} draws · scale ${pipe.scale.toFixed(2)} · ${mode}${errors.length ? ` · ${errors.length} error(s): ${errors[errors.length - 1].where} ${errors[errors.length - 1].msg.slice(0, 80)}` : ''}` : ''; frames = 0; statsT = 0; }
}
const menuWorldNow = () => ['title', 'menu', 'card', 'card-from-grid'].includes(mode);

addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); pipe.setSize(innerWidth, innerHeight); spray.setViewport(innerHeight * pipe.scale, camera.fov); });
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play') togglePause(true); });

/* ---------- boot ---------- */
applySettings();
const bar = $('#loading .bar i');
bar.style.width = '15%';
const riderP = loadRider('/assets/models/rider_a_rig.glb').then(r => {
  rider = r; rider.params = balance.params; efoil.group.add(r.root); fallAnim = new FallAnim(r);
  applySuit();
  const hand = r.bones.RightHand;
  if (hand) {
    const rem = createRemote(); const s = 1 / hand.getWorldScale(new THREE.Vector3()).x;
    rem.scale.setScalar(s); rem.position.set(0, 0.06 * s, 0.02 * s); hand.add(rem);
    rem.traverse(o => { if (o.material?.emissive && o.material.emissive.getHex() !== 0) remoteScreen = o.material; });
  }
  bar.style.width = '70%';
}).catch(e => console.warn('rider failed to load', e));
await Promise.all([riderP, getSky('bay').then(() => { bar.style.width = '85%'; }), life.ready]);
renderer.setAnimationLoop(t => { timer.update(t); frame(Math.min(timer.getDelta(), 0.1)); });
// VibeDock: the meter runs from the paid pass on, menus too. Only a pause is free. The owner is the address that lists the game.
window.VibeDock?.init({ owner: 'GAD5IUU4QR2JX5CIK7GUEQEPIXTQ43PS3RMPD5NSCVICUQ2ZCE6UUV32', isPlaying: () => mode !== 'paused' });
const jump = qs.get('s');
if (jump && PLAY[jump]) {
  sessionId = jump; def = qs.has('free') ? { ...PLAY[jump], kind: 'free', time: 0 } : PLAY[jump]; freeRide = qs.has('free');
  $('#loading').remove(); await startSession();
} else {
  await toTitle(); $('#loading').remove();
}
window.__sw = { get fall() { return fallAnim; }, THREE, traffic, props, story, beginStage, startFall, finishSession, endIntro, clearStage: () => run?.clearStage(), clouds, get rider() { return rider; }, board, get efoil() { return efoil; }, audio, scene, camera, flight, field, ocean, course, life, balance, pipe, get run() { return run; }, get mode() { return mode; }, startSession, openCard, openShop, openSessions, openRecords, openSettings, setQuality, save };
