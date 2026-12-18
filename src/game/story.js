// Coach Mara's lines (a dialogue box with her portrait and a typewriter) and the level intro: letterbox bars and
// a few camera shots across the level, skippable with a click, Enter, Space or Esc.
import * as THREE from 'three';

export class Story {
  constructor() {
    this.box = document.getElementById('dlg'); this.txt = this.box.querySelector('.tx'); this.lbox = document.getElementById('lbox');
    this.queue = []; this.cur = null; this.shown = 0; this.hold = 0; this.onDone = null;
  }
  /* lines: strings; opts.wait: lines wait for a click (intro / outro), else each fades out after reading time */
  say(lines, { wait = false, onDone = null } = {}) {
    if (!Array.isArray(lines)) lines = [lines];
    this.queue = lines.slice(); this.wait = wait; this.onDone = onDone; this.next();
  }
  next() {
    const t = this.queue.shift();
    if (t == null) { this.cur = null; this.box.classList.remove('on'); const f = this.onDone; this.onDone = null; f?.(); return; }
    this.cur = t; this.shown = 0; this.hold = 0; this.el = 0; this.txt.textContent = ''; this.box.classList.add('on'); this.box.classList.toggle('wait', this.wait);
    /* her recorded voice (round 8): the typewriter keeps pace with it and the line stays up until she has finished */
    this.dur = this.voice ? this.voice(t) : 0;
  }
  /* a click or key: finish the line, or go to the next */
  advance() { if (!this.cur) return false; if (this.shown < this.cur.length) { this.shown = this.cur.length; this.txt.textContent = this.cur; } else this.next(); return true; }
  hide() { this.queue = []; this.cur = null; this.onDone = null; this.box.classList.remove('on'); this.stopVoice?.(); }
  get busy() { return !!this.cur; }
  update(dt) {
    if (!this.cur) return;
    this.el += dt;
    const rate = this.dur ? Math.max(20, this.cur.length / (this.dur * 0.88)) : 52;
    if (this.shown < this.cur.length) { this.shown = Math.min(this.cur.length, this.shown + dt * rate); this.txt.textContent = this.cur.slice(0, Math.floor(this.shown)); return; }
    this.hold += dt;
    if (!this.wait && (this.dur ? this.el > this.dur + 0.7 : this.hold > 1.6 + this.cur.length * 0.035)) this.next();
  }
  letterbox(on) { this.lbox.classList.toggle('on', on); }
}

/* intro shots: { from, to, look, t }; eased dolly between from and to, looking at look. Returns true when done. */
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _l = new THREE.Vector3();
export function cineCam(shots, t, camera, field) {
  let acc = 0;
  for (const s of shots) {
    if (t < acc + s.t) {
      const k = (t - acc) / s.t, e = k * k * (3 - 2 * k);
      _a.fromArray(s.from); _b.fromArray(s.to); _a.lerp(_b, e);
      if (field) _a.y = Math.max(_a.y, field.height(_a.x, _a.z) + 0.8);
      _l.fromArray(s.look);
      camera.position.copy(_a); camera.up.set(0, 1, 0); camera.lookAt(_l);
      if (camera.fov !== 50) { camera.fov = 50; camera.updateProjectionMatrix(); }
      return false;
    }
    acc += s.t;
  }
  return true;
}
export const cineLength = shots => shots.reduce((a, s) => a + s.t, 0);
