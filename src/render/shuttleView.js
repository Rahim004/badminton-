/**
 * render/shuttleView.js — как волан выглядит в полёте и на полу (только картинка: счёт и траекторию
 * считает physics.js, поэтому онлайн и правила от этого файла не зависят).
 *   createShuttleView().step(sh, shv, dt) -> {...shv, z, x, y, dir:[x,y,z], spin}
 *   dir — куда смотрит головка: после удара волан переворачивается и качается вокруг линии полёта,
 *   о пол отскакивает и ложится на бок; spin — вращение вокруг оси, рад.
 */
import { PHYSICS } from '../config.js';

const REST_Z = 0.05;          // центр лежащего волана над полом, м
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function createShuttleView() {
  let dir = [0, 0, -1], w = [0, 0, 0], spin = 0, last = null, b = null, was = 'held';

  /** Маятник: перья тянут головку к направлению to с частотой om и затуханием z. */
  function swing(to, om, z, dt) {
    const n = Math.max(1, Math.ceil(dt * Math.max(om, 30) / 0.25)), h = dt / n;
    for (let i = 0; i < n; i++) {
      let t = cross(dir, to); const c = dir[0] * to[0] + dir[1] * to[1] + dir[2] * to[2];
      if (c < -0.98) t = unit(cross(dir, Math.abs(dir[2]) < 0.8 ? [0, 0, 1] : [0, 1, 0]));   // точно задом наперёд
      for (let k = 0; k < 3; k++) w[k] += (om * om * t[k] - 2 * z * om * w[k]) * h;
      const d = cross(w, dir); dir = unit([dir[0] + d[0] * h, dir[1] + d[1] * h, dir[2] + d[2] * h]);
    }
  }

  function step(sh, shv, dt) {
    dt = Math.min(dt, 0.1);
    const st = sh.state;
    if (st === 'held') { dir = unit([0.3 * Math.sign(-sh.x || 1), 0, -1]); w = [0, 0, 0]; b = null; }
    else if (st === 'ground') {
      if (was !== 'ground') {
        const v = last || [0, 0, -4], up = Math.min(2.3, Math.abs(v[2]) * 0.3);
        b = { x: 0, y: 0, z: 0, vx: v[0] * 0.3, vy: v[1] * 0.3, vz: up };
        const s = Math.hypot(b.vx, b.vy) + 0.4; for (let k = 0; k < 2; k++) b[k ? 'vy' : 'vx'] *= Math.min(1, 1.8 / s);
        w = [-b.vy * 7, b.vx * 7, 2];                                    // кувыркается вперёд по ходу
      }
      if (b && dt > 0) {
        const f = 1 / (1 + PHYSICS.DRAG * Math.hypot(b.vx, b.vy, b.vz) * dt);
        b.vz = (b.vz - PHYSICS.GRAVITY * dt) * f; b.vx *= f; b.vy *= f;
        b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
        if (b.z <= 0) { b.z = 0; b.vz = b.vz < -0.7 ? -b.vz * 0.35 : 0; const k = Math.exp(-dt * 9); b.vx *= k; b.vy *= k; }
        const flat = unit([dir[0], dir[1] || 1e-3, -0.28]);
        if (b.z < 0.03) swing(flat, 15, 0.45, dt); else swing(dir, 0, 0, dt);
      }
    } else {
      const v = [sh.vx, sh.vy, sh.vz], sp = Math.hypot(v[0], v[1], v[2]);
      if (sp > 0.2) { swing(unit(v), Math.min(60, 7 + 1.5 * sp), 0.3, dt); spin = (spin + Math.min(30, sp * 1.4) * dt) % (Math.PI * 2); }
      last = v; b = null;
    }
    was = st;
    const o = { ...shv, dir, spin };
    if (b) { o.x += b.x; o.y += b.y; o.z = REST_Z + b.z; }
    return o;
  }
  return { step };
}
