import { W, H, D } from './constants.js';
// Orbit camera. Angles in radians, all vectors are plain [x,y,z] arrays, matrices column-major Float32Array(16).
export class Camera {
  constructor() { this.home(); this.fov = 50 * Math.PI / 180; this.aspect = 1; this.shake = 0; this.near = 1; this.far = 900; this.update(0); }
  home() { this.target = [W / 2, 20, D / 2]; this.yaw = .7; this.pitch = .5; this.dist = 190; this.goal = null; this.s = { target: [...this.target], yaw: .7, pitch: .5, dist: 230 }; }
  orbit(dx, dy) { this.yaw -= dx * .006; this.pitch = Math.max(-.35, Math.min(1.5, this.pitch + dy * .005)); }
  zoom(f) { this.dist = Math.max(14, Math.min(380, this.dist * f)); }
  pan(dx, dy) {
    const k = this.dist * .0016, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    this.move(-dx * k * c - dy * k * s, 0, dx * k * s - dy * k * c);
  }
  move(x, y, z) { const t = this.target; t[0] = Math.max(-20, Math.min(W + 20, t[0] + x)); t[1] = Math.max(0, Math.min(H, t[1] + y)); t[2] = Math.max(-20, Math.min(D + 20, t[2] + z)); }
  // forward/right in the ground plane, for keyboard flight
  walk(f, r, u) { const c = Math.cos(this.yaw), s = Math.sin(this.yaw); this.move(-s * f + c * r, u, -c * f - s * r); }
  update(dt) {
    const s = this.s, k = 1 - Math.exp(-dt * 14);
    for (let i = 0; i < 3; i++) s.target[i] += (this.target[i] - s.target[i]) * k;
    s.yaw += (this.yaw - s.yaw) * k; s.pitch += (this.pitch - s.pitch) * k; s.dist += (this.dist - s.dist) * k;
    this.shake *= Math.exp(-dt * 3.2);
    const j = () => (Math.random() - .5) * this.shake, cp = Math.cos(s.pitch);
    const dir = [Math.sin(s.yaw) * cp, Math.sin(s.pitch), Math.cos(s.yaw) * cp];
    this.pos = [s.target[0] + dir[0] * s.dist + j(), s.target[1] + dir[1] * s.dist + j(), s.target[2] + dir[2] * s.dist + j()];
    this.fwd = dir.map(v => -v);
    const rl = Math.hypot(this.fwd[0], this.fwd[2]) || 1;
    this.right = [-this.fwd[2] / rl, 0, this.fwd[0] / rl];
    const f = this.fwd, r = this.right;
    this.up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const u = this.up, p = this.pos, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    this.view = new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, p), -dot(u, p), dot(f, p), 1]);
    const t = 1 / Math.tan(this.fov / 2), n = this.near, F = this.far;
    this.proj = new Float32Array([t / this.aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (F + n) / (n - F), -1, 0, 0, 2 * F * n / (n - F), 0]);
  }
  // ndc x,y in -1..1 -> normalised world ray direction (origin is this.pos)
  ray(nx, ny) {
    const t = Math.tan(this.fov / 2), a = nx * t * this.aspect, b = ny * t, d = [0, 1, 2].map(i => this.fwd[i] + this.right[i] * a + this.up[i] * b), l = Math.hypot(...d);
    return d.map(v => v / l);
  }
}
