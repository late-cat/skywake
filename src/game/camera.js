// Chase and close cameras: spring-smoothed position from the interpolated board, a heading that eases through
// turns, a little roll into carves, gentle speed shake, and never under the water (except the fall dip).
import * as THREE from 'three';

const v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
export class ChaseCamera {
  constructor(camera) {
    this.cam = camera; this.mode = 'chase'; this.shake = true; this.wide = 0; this.baseFov = 55;
    this.pos = new THREE.Vector3(0, 2, -5); this.vel = new THREE.Vector3(); this.look = new THREE.Vector3(); this.yaw = 0; this.roll = 0; this.t = 0; this.trauma = 0;
    this.first = true;
  }
  snap() { this.first = true; }
  addTrauma(x) { this.trauma = Math.min(1, this.trauma + x); }
  update(dt, board, s, field) {
    this.t += dt;
    if (this.first) this.yaw = board.yaw;
    let dy = board.yaw - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yaw += dy * (1 - Math.exp(-dt * 2.6));
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const close = this.mode === 'close';
    const dist = close ? 2.3 : 4.2 + this.wide * 2.6, height = close ? 1.85 : 1.6 + this.wide * 1.1, offs = close ? 0.55 : 0.35;
    const want = v.set(board.x - fx * dist + fz * offs, board.y + height, board.z - fz * dist - fx * offs);
    want.y = Math.max(want.y, field.height(want.x, want.z) + 0.45);
    if (this.first) { this.pos.copy(want); this.vel.set(0, 0, 0); this.first = false; }
    /* critically damped spring (no frame-rate dependent lerp) */
    const w = close ? 7 : 4.2;
    this.vel.addScaledVector(want.sub(this.pos), w * w * dt).multiplyScalar(Math.exp(-2 * w * dt));
    this.pos.addScaledVector(this.vel, dt);
    this.cam.position.copy(this.pos);
    const ahead = close ? 6 : 2.6 + this.wide * 2;
    this.look.set(board.x + fx * ahead, board.y + (close ? 0.8 : 0.45), board.z + fz * ahead);
    this.cam.up.copy(up);
    this.cam.lookAt(this.look);
    this.roll += ((s.mode === 'ride' ? -(board.roll || 0) * 0.28 : 0) - this.roll) * (1 - Math.exp(-dt * 3));
    this.cam.rotateZ(this.roll);
    /* speed shake + trauma (touchdowns, falls) */
    const sp = Math.max(0, (s.u - 4) / 6);
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    if (this.shake) {
      const a = sp * 0.0025 + this.trauma * this.trauma * 0.03, t = this.t;
      this.cam.rotateX(Math.sin(t * 13.1) * a + Math.sin(t * 7.7) * a * 0.6);
      this.cam.rotateY(Math.sin(t * 11.3 + 1) * a * 0.7);
    }
    const fov = this.baseFov + sp * 4 + this.wide * 6;
    if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov += (fov - this.cam.fov) * (1 - Math.exp(-dt * 2)); this.cam.updateProjectionMatrix(); }
  }
}
