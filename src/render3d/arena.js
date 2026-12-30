/**
 * render3d/arena.js — 3D-зал: паркет и корт, LED-борта, трибуны с креслами и зрителями, фермы, свет, табло.
 * Оси three: x — вдоль корта, y — вверх, z = −(y игры).
 *   createArena3D(T, renderer, base) -> { group, court, load(), view(portrait, side), update(dt, state) }
 */
import { COURT } from '../config.js';

const XB = 9.7, YB = 5.5, BOARD_H = 0.85, GAP = 1.5;
const ROW_D = 0.85, ROW_H = 0.46, LOWER = 9, UPPER = 9, WALK = 2.2, SEAT_W = 0.56;
const LED = 24;                          // м — период рекламы (как LED_CYCLE в render/arena.js)
const CROWD = { people: 12, cols: 12, rows: 6 };   // атлас: столбец — человек, строка — поза*2 + ракурс

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

export function createArena3D(T, renderer, base) {
  const group = new T.Group();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const std = o => new T.MeshStandardMaterial(o);
  const box = (w, h, d, m, x, y, z, parent = group) => { const b = new T.Mesh(new T.BoxGeometry(w, h, d), m); b.position.set(x, y, z); parent.add(b); return b; };

  // ---------------------------------------------------------------- пол
  /** Отражение: общие uniform'ы материалов пола; карту рисует render3d.js. */
  const refl = { map: { value: null }, mat: { value: new T.Matrix4() }, on: { value: 0 } };
  function reflective(m, k) {
    m.onBeforeCompile = s => {
      s.uniforms.rMap = refl.map; s.uniforms.rMat = refl.mat; s.uniforms.rOn = refl.on;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 rMat; varying vec4 vR;').replace('#include <project_vertex>', '#include <project_vertex>\nvR = rMat * modelMatrix * vec4(transformed, 1.0);');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D rMap; uniform float rOn; varying vec4 vR;')
        .replace('#include <opaque_fragment>', `if (rOn > 0.0) {
          vec2 ru = vR.xy / vR.w * 0.5 + 0.5;
          vec3 rc = texture2D(rMap, ru, 1.6).rgb * 0.5 + texture2D(rMap, ru + vec2(0.0, 0.004), 2.6).rgb * 0.5;
          outgoingLight += rc * ${k.toFixed(3)} * rOn * (1.3 - roughnessFactor);
        }
        #include <opaque_fragment>`);
    };
    return m;
  }
  const woodMat = reflective(std({ color: 0xc9a27a, roughness: 0.42, metalness: 0 }), 0.42);
  const wood = new T.Mesh(new T.PlaneGeometry(64, 48), woodMat);
  wood.rotation.x = -Math.PI / 2; wood.receiveShadow = true; group.add(wood);

  const court = new T.Mesh(new T.PlaneGeometry(15.2, 7.7), reflective(std({ map: courtTexture(), color: 0xb9c4bd, roughness: 0.72, metalness: 0 }), 0.09));
  court.rotation.x = -Math.PI / 2; court.position.y = 0.012; court.receiveShadow = true; group.add(court);

  function courtTexture() {
    const W = 2048, H = Math.round(W * 7.7 / 15.2), k = W / 15.2, c = cv(W, H), g = c.getContext('2d'), r = rng(3);
    g.fillStyle = '#0b6b4c'; g.fillRect(0, 0, W, H);
    const X = x => W / 2 + x * k, Y = y => H / 2 + y * k;
    g.fillStyle = '#0f7d59'; g.fillRect(X(-COURT.HALF_LENGTH), Y(-COURT.HALF_WIDTH_DOUBLES), COURT.LENGTH * k, COURT.WIDTH_DOUBLES * k);
    // винил: мелкое тиснение, стыки полос, потёртости
    const id = g.getImageData(0, 0, W, H), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 13; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(id, 0, 0);
    g.strokeStyle = 'rgba(0,30,20,0.28)'; g.lineWidth = 2;
    for (let y = -2.67; y < 3; y += 1.78) { g.beginPath(); g.moveTo(0, Y(y)); g.lineTo(W, Y(y)); g.stroke(); }
    for (let i = 0; i < 130; i++) {
      const s = r() < 0.5 ? -1 : 1, x = X(s * (1.5 + r() * 4.2)), y = Y((r() - 0.5) * 5), a = r() * 6.28, l = 8 + r() * 34;
      g.strokeStyle = `rgba(210,240,225,${0.02 + r() * 0.05})`; g.lineWidth = 1 + r() * 3;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l, y + Math.sin(a) * l, x + Math.cos(a + 0.4) * l * 1.7, y + Math.sin(a + 0.4) * l * 1.7); g.stroke();
    }
    g.fillStyle = '#f3f7f4';
    const lw = COURT.LINE_WIDTH * 1.15, L = COURT.HALF_LENGTH, WD = COURT.HALF_WIDTH_DOUBLES, WS = COURT.HALF_WIDTH_SINGLES, S = COURT.SHORT_SERVICE, D = COURT.DOUBLES_LONG_SERVICE;
    const line = (x0, y0, x1, y1) => g.fillRect(X(Math.min(x0, x1) - lw / 2), Y(Math.min(y0, y1) - lw / 2), (Math.abs(x1 - x0) + lw) * k, (Math.abs(y1 - y0) + lw) * k);
    for (const s of [-1, 1]) { line(-L, s * WD, L, s * WD); line(-L, s * WS, L, s * WS); line(s * L, -WD, s * L, WD); line(s * S, -WD, s * S, WD); line(s * D, -WD, s * D, WD); line(s * S, 0, s * L, 0); }
    g.font = '900 46px "Unbounded", "Arial Black", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(243,247,244,0.85)';
    for (const s of [-1, 1]) { g.save(); g.translate(X(s * 7.18), Y(0)); g.rotate(-s * Math.PI / 2); g.fillText('VOLAN', 0, 0); g.restore(); }
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = aniso; return t;
  }

  // ---------------------------------------------------------------- LED-борта
  const ledMat = new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: true });
  const boards = [], frameMat = std({ color: 0x14161d, roughness: 0.5, metalness: 0.6 });
  let ledSrc = null, ledTex = null;
  {
    let u = 0; const CYC = LED;
    for (const [x, z, ry, len] of [[0, -YB, 0, XB * 2], [XB, 0, -Math.PI / 2, YB * 2], [0, YB, Math.PI, XB * 2], [-XB, 0, Math.PI / 2, YB * 2]]) {
      const g = new T.PlaneGeometry(len - 0.06, BOARD_H), uv = g.attributes.uv;
      // непрерывная лента: берём кусок текстуры длиной len без перехода через край
      const u0 = Math.min(u % CYC, CYC - len) / CYC; for (let i = 0; i < 4; i++) uv.setX(i, u0 + (i % 2 ? len / CYC : 0));
      u += 7;
      const hold = new T.Group(); hold.position.set(x, 0, z); hold.rotation.y = ry; group.add(hold);
      const m = new T.Mesh(g, ledMat); m.position.set(0, BOARD_H / 2 + 0.06, 0.07); hold.add(m); boards.push(m); m.layers.enable(1);
      box(len, BOARD_H + 0.1, 0.12, frameMat, 0, BOARD_H / 2 + 0.05, 0, hold).castShadow = true;
      hold.userData.out = [Math.sign(x), Math.sign(z)];
    }
  }

  // ---------------------------------------------------------------- трибуны
  const concrete = std({ color: 0x7d8290, roughness: 0.9 }), dark = std({ color: 0x1a1d29, roughness: 0.85 }), rail = std({ color: 0xaab2c2, roughness: 0.35, metalness: 0.85 });
  const stairMat = std({ color: 0x6d6f78, roughness: 0.8 });
  const stands = [];
  const seatGeo = T.mergeGeometries([
    new T.BoxGeometry(0.46, 0.07, 0.42).translate(0, 0.42, 0),
    new T.BoxGeometry(0.46, 0.44, 0.06).rotateX(-0.16).translate(0, 0.68, -0.22),
    new T.BoxGeometry(0.06, 0.4, 0.3).translate(0, 0.2, -0.05)]);
  const crowdU = { uTime: { value: 0 }, uHype: { value: 0 }, uJump: { value: 0 }, uCam: { value: new T.Vector3() }, uMap: { value: null }, uWave: { value: -99 }, uAnime: { value: 0 } };
  const crowdMat = new T.MeshBasicMaterial({ transparent: false, alphaTest: 0.5, alphaToCoverage: true, side: T.DoubleSide });
  crowdMat.onBeforeCompile = s => {
    Object.assign(s.uniforms, crowdU);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aP; attribute vec3 aTint; uniform float uTime, uHype, uJump, uWave; uniform vec3 uCam; varying vec2 vC; varying vec3 vT;`)
      .replace('#include <project_vertex>', `
      vec4 ip = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      vec3 fwd = normalize((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
      vec2 tc = normalize(uCam.xz - ip.xz);
      float side = fwd.z * tc.x - fwd.x * tc.y, fr = dot(fwd.xz, tc);
      float view = fr < 0.88 ? 1.0 : 0.0;
      float flip = view > 0.5 ? (side > 0.0 ? 1.0 : -1.0) : aP.w;
      float ph = aP.y * 6.283, cyc = fract(uTime * (0.35 + aP.z * 0.3) + aP.y);
      float wv = smoothstep(2.2, 0.0, abs(ip.x + ip.z * 0.6 - uWave));
      float lvl = uHype * 1.35 - aP.z + wv * 1.5;
      float pose = lvl > 0.55 && cyc < 0.75 ? 2.0 : (lvl > 0.05 && fract(uTime * 3.2 + aP.y) < 0.5 ? 1.0 : 0.0);
      float hop = max(0.0, sin(uTime * 7.0 + ph)) * 0.22 * clamp(uJump * (1.2 - aP.z), 0.0, 1.0) + wv * 0.25;
      vec3 rt = vec3(tc.y, 0.0, -tc.x);
      vec2 q = position.xy; q.x += sin(uTime * 1.3 + ph) * 0.012 * q.y;
      vec3 wp = ip.xyz + rt * q.x * flip * 0.82 + vec3(0.0, q.y + hop, 0.0) + vec3(tc.x, 0.0, tc.y) * 0.12;
      vC = vec2((aP.x + uv.x * 0.98 + 0.01) / ${CROWD.cols}.0, 1.0 - (pose * 2.0 + view + 1.0 - uv.y * 0.99 - 0.005) / ${CROWD.rows}.0);
      vT = aTint;
      vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
      gl_Position = projectionMatrix * mvPosition;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uMap; uniform float uAnime; varying vec2 vC; varying vec3 vT;')
      .replace('#include <map_fragment>', `vec4 cc = texture2D(uMap, vC, -0.6); vec3 cr = cc.rgb * vT;
        if (uAnime > 0.5) { float l = dot(cc.rgb, vec3(0.3, 0.6, 0.1)); vec3 hue = cc.rgb / max(l, 0.04); cr = mix(vec3(1.0), hue, 0.8) * (l < 0.1 ? 0.14 : l < 0.3 ? 0.3 : 0.52) * (0.55 + 0.9 * vT.g); }
        diffuseColor = vec4(cr, cc.a);`);
  };

  function stand(len, nx, nz) {
    // Локально: x вдоль ряда, z+ — к корту, начало у первого ряда.
    const g = new T.Group(); g.userData.out = [nx, nz]; group.add(g); stands.push(g);
    const d0 = (nx ? XB : YB) + GAP; g.position.set(nx * d0, 0, nz * d0); g.rotation.y = Math.atan2(-nx, -nz);
    const r = rng(len * 97 + nx * 7 + nz * 3), seats = [], fans = [];
    const step = (n, z, y0, wide) => { const h = y0; const b = box(wide, h, ROW_D, concrete, 0, h / 2, z, g); b.receiveShadow = true; return b; };
    box(len, 1.0, 0.14, dark, 0, 0.5, 0.1, g);
    for (let t = 0; t < 2; t++) {
      const n = t ? UPPER : LOWER, z0 = t ? LOWER * ROW_D + WALK : 0, y0 = t ? 1.0 + LOWER * ROW_H + 1.5 : 1.0, wide = len + (t ? 12 : 2);
      if (t) { box(wide, 1.9, 0.2, dark, 0, y0 - 0.6, -z0 + 0.1, g); box(wide, 0.05, 0.05, rail, 0, y0 + 1.0, -z0 + 0.08, g); box(wide, y0 - 1.5, WALK, concrete, 0, (y0 - 1.5) / 2, -z0 + WALK / 2, g);
        for (let x = -wide / 2; x <= wide / 2; x += 1.6) box(0.04, 0.95, 0.04, rail, x, y0 + 0.5, -z0 + 0.08, g); }
      else { box(len, 0.05, 0.05, rail, 0, 1.55, 0.1, g); for (let x = -len / 2; x <= len / 2; x += 1.6) box(0.04, 0.6, 0.04, rail, x, 1.27, 0.1, g); }
      for (let i = 0; i < n; i++) {
        const y = y0 + i * ROW_H, z = -(z0 + (i + 0.5) * ROW_D);
        step(i, z, y, wide);
        const N = Math.floor(wide / SEAT_W);
        for (let j = 0; j < N; j++) {
          const x = (j + 0.5 - N / 2) * SEAT_W, ai = ((Math.abs(x) + 1e-3) % 6.7);
          if (ai < 0.9 && Math.abs(x) > 1) continue;                               // проходы-лестницы
          seats.push([x, y, z - 0.12]);
          if (r() < (t ? 0.8 : 0.93)) fans.push([x + (r() - 0.5) * 0.06, y, z - 0.02]);
        }
        for (let a = 0; a * 6.7 + 0.45 < wide / 2; a++) if (a) for (const s of [-1, 1]) box(0.95, ROW_H * 0.5, 0.36, stairMat, s * (a * 6.7 + 0.45), y + ROW_H * 0.25, z - 0.24, g);
      }
    }
    const m4 = new T.Matrix4(), col = new T.Color();
    const sm = new T.InstancedMesh(seatGeo, std({ roughness: 0.55 }), seats.length);
    seats.forEach((p, i) => { sm.setMatrixAt(i, m4.makeTranslation(...p)); sm.setColorAt(i, col.set(r() < 0.5 ? 0x24418f : 0x2b4da3)); });
    g.add(sm);
    const pg = new T.PlaneGeometry(1.6, 2.0).translate(0, 0.86, 0);
    const cm = new T.InstancedMesh(pg, crowdMat, fans.length), aP = new Float32Array(fans.length * 4), aT = new Float32Array(fans.length * 3);
    fans.forEach((p, i) => {
      cm.setMatrixAt(i, m4.makeTranslation(...p));
      aP.set([Math.floor(r() * CROWD.people), r(), r(), r() < 0.5 ? -1 : 1], i * 4);
      const l = (0.62 - 0.3 * Math.min(1, p[1] / 11)) * (0.85 + r() * 0.3), w = r() * 0.2 - 0.1; aT.set([l * (1 + w), l, l * (1.06 - w)], i * 3);
    });
    pg.setAttribute('aP', new T.InstancedBufferAttribute(aP, 4)); pg.setAttribute('aTint', new T.InstancedBufferAttribute(aT, 3));
    cm.frustumCulled = false; g.add(cm);
    // стена и баннеры над трибуной
    const zb = -(LOWER * ROW_D + WALK + UPPER * ROW_D), yb = 1.0 + LOWER * ROW_H + 1.5 + UPPER * ROW_H;
    box(len + 24, 9, 0.4, dark, 0, yb + 3.2, zb - 0.3, g);
    const hues = [0xff3d6e, 0x2fb8ff, 0xffd23f, 0x7a5cff];
    for (let i = 0; i * 5.2 < len; i++) { const b = new T.Mesh(new T.PlaneGeometry(1.7, 3.6), std({ color: hues[i % 4], roughness: 0.8, side: T.DoubleSide })); b.position.set(-len / 2 + 2 + i * 5.2, yb + 3.3, zb); g.add(b); }
    return { top: yb, back: zb };
  }
  stand(XB * 2 + 5, 0, -1); stand(XB * 2 + 5, 0, 1); stand(YB * 2 + 3, 1, 0); stand(YB * 2 + 3, -1, 0);

  // ---------------------------------------------------------------- фермы и прожекторы
  const lamps = [];
  const lampMat = new T.MeshBasicMaterial({ color: new T.Color(3, 3, 2.9) });
  for (const z of [-7, 7]) for (const dz of [-0.35, 0.35]) lamps.push(box(40, 0.09, 0.09, rail, 0, 13.5, z + dz));
  for (const x of [-12, -4, 4, 12]) for (const z of [-7, 7]) { lamps.push(box(1.7, 0.16, 0.9, dark, x, 13.2, z)); const l = new T.Mesh(new T.PlaneGeometry(1.6, 0.8), lampMat); l.rotation.x = Math.PI / 2; l.position.set(x, 13.1, z); group.add(l); lamps.push(l); }

  // ---------------------------------------------------------------- судейская вышка, табло
  const chair = new T.Group(); group.add(chair);
  {
    const m = std({ color: 0xe9edf5, roughness: 0.35, metalness: 0.5 }), seat = std({ color: 0x1d3f8f, roughness: 0.6 });
    for (const x of [-0.32, 0.32]) for (const z of [-0.3, 0.3]) { const l = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, 1.62), m); l.position.set(x * 1.12, 0.8, z * 1.12); l.castShadow = true; chair.add(l); }
    for (const y of [0.35, 0.75, 1.15]) box(0.7, 0.035, 0.12, m, 0, y, 0.33, chair);
    box(0.72, 0.06, 0.66, seat, 0, 1.6, 0, chair).castShadow = true; box(0.66, 0.6, 0.06, seat, 0, 1.95, -0.31, chair).castShadow = true;
  }
  const scoreCv = cv(1024, 320), scoreTex = new T.CanvasTexture(scoreCv); scoreTex.colorSpace = T.SRGBColorSpace;
    for (const [x, z, ry] of [[0, -(YB + GAP + LOWER * ROW_D + WALK) + 0.1, 0], [0, YB + GAP + LOWER * ROW_D + WALK - 0.1, Math.PI], [XB + GAP + LOWER * ROW_D + WALK - 0.1, 0, -Math.PI / 2], [-(XB + GAP + LOWER * ROW_D + WALK) + 0.1, 0, Math.PI / 2]]) {
    const s = new T.Mesh(new T.PlaneGeometry(6.4, 2), new T.MeshBasicMaterial({ map: scoreTex })); s.position.set(x, 6.15, z); s.rotation.y = ry; group.add(s);
    const b = new T.Mesh(new T.BoxGeometry(6.7, 2.3, 0.16), frameMat); b.position.set(0, 0, -0.1); s.add(b);
  }
  let scoreKey = '';
  function paintScore(st) {
    const key = st.names.join('|') + st.score.join(':') + st.colors.join(); if (key === scoreKey) return; scoreKey = key;
    const g = scoreCv.getContext('2d'); g.fillStyle = '#05070f'; g.fillRect(0, 0, 1024, 320); g.textBaseline = 'middle';
    st.names.forEach((n, i) => { const y = 90 + i * 140; g.fillStyle = st.colors[i]; g.fillRect(34, y - 48, 16, 96); g.font = '800 66px "Unbounded", sans-serif'; g.textAlign = 'left'; g.fillStyle = '#e8eeff'; g.fillText(n, 78, y, 650); g.font = '900 104px "Unbounded", sans-serif'; g.textAlign = 'right'; g.fillStyle = '#ffd23f'; g.fillText(String(st.score[i]), 985, y + 4); });
    scoreTex.needsUpdate = true;
  }

  // судья и линейные — люди из атласа зрителей на стульях
  function official(x, y, z, person, face) {
    const g = new T.PlaneGeometry(1.6, 2.0).translate(0, 0.86, 0), m = new T.InstancedMesh(g, crowdMat, 1);
    m.setMatrixAt(0, new T.Matrix4().makeRotationY(face)); m.position.set(x, y, z); m.frustumCulled = false;
    g.setAttribute('aP', new T.InstancedBufferAttribute(new Float32Array([person, 0.3, 9, 1]), 4)); g.setAttribute('aTint', new T.InstancedBufferAttribute(new Float32Array([0.95, 0.95, 0.95]), 3));
    group.add(m); return m;
  }
  const umpire = official(0, 1.19, 0, 8, 0);
  const lineJudges = [];
  for (const [x, z] of [[-8.9, -2.6], [8.9, -2.6], [-8.9, 2.6], [8.9, 2.6]]) {
    const c = new T.Mesh(seatGeo, std({ color: 0x20304f, roughness: 0.6 })), f = Math.atan2(-x, 0); c.position.set(x, 0, z); c.rotation.y = f; c.castShadow = true; group.add(c);
    lineJudges.push(c, official(x, 0, z, x > 0 ? 3 : 8, f));
  }

  // ---------------------------------------------------------------- 3D-аниме: светлый школьный зал, солнце из окон
  const sun = new T.Group(); sun.visible = false; group.add(sun);
  {
    const c = cv(512, 256), g = c.getContext('2d'); g.filter = 'blur(5px)'; g.fillStyle = '#fff';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) g.fillRect(28 + i * 118, 24 + j * 108, 100, 94);
    const t = new T.CanvasTexture(c), m = new T.MeshBasicMaterial({ map: t, color: 0x5a4424, transparent: true, blending: T.AdditiveBlending, depthWrite: false });
    for (const x of [-9.5, -1.5, 6.5]) { const p = new T.PlaneGeometry(5.6, 3.6); const a = p.attributes.position; for (let i = 0; i < 4; i++) a.setX(i, a.getX(i) + a.getY(i) * 0.75); const o = new T.Mesh(p, m); o.rotation.x = -Math.PI / 2; o.position.set(x, 0.017, 1.4); sun.add(o); }
    // лучи: мягкие наклонные полосы света
    const b = cv(64, 256), h = b.getContext('2d'), v = h.createLinearGradient(0, 0, 0, 256); v.addColorStop(0, 'rgba(255,255,255,0.9)'); v.addColorStop(1, 'rgba(255,255,255,0)'); h.fillStyle = v; h.fillRect(0, 0, 64, 256);
    h.globalCompositeOperation = 'destination-in'; const w = h.createLinearGradient(0, 0, 64, 0); w.addColorStop(0, 'rgba(0,0,0,0)'); w.addColorStop(0.5, '#000'); w.addColorStop(1, 'rgba(0,0,0,0)'); h.fillStyle = w; h.fillRect(0, 0, 64, 256);
    const bm = new T.MeshBasicMaterial({ map: new T.CanvasTexture(b), color: 0x4a3d28, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false });
    for (let i = 0; i < 6; i++) { const o = new T.Mesh(new T.PlaneGeometry(2.6 + i % 3, 15), bm); o.position.set(-12 + i * 5, 5.5, -4.5); o.rotation.z = -0.55; sun.add(o); }
  }
  const looks = [[woodMat, 0xffc27a], [court.material, 0xe9fff2], [concrete, 0xcfd6e6], [dark, 0x6f86b4], [stairMat, 0xc2cade], [frameMat, 0x3a4a78]].map(([m, c]) => [m, m.color.getHex(), c]);
  function style(a) { sun.visible = a; crowdU.uAnime.value = a ? 1 : 0; for (const [m, real, an] of looks) m.color.set(a ? an : real); concrete.map = a ? null : concreteMap; concrete.needsUpdate = true; }

  let hype = 0, concreteMap = null;
  return {
    group, court, refl, wood, lamps, style,
    async load() {
      const L = new T.TextureLoader(), tex = (n, srgb) => L.loadAsync(base + n).then(t => { if (srgb) t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = aniso; return t; });
      const [wd, wr, co, cr] = await Promise.all([tex('wood.webp', true), tex('wood_r.webp'), tex('concrete.webp', true), tex('crowd.webp', true)]);
      for (const t of [wd, wr]) t.repeat.set(64 / 2.6, 48 / 2.6);
      woodMat.map = wd; woodMat.roughnessMap = wr; woodMat.roughness = 0.75; woodMat.needsUpdate = true;
      co.repeat.set(9, 1); concrete.map = concreteMap = co; concrete.needsUpdate = true;
      cr.wrapS = cr.wrapT = 1001; crowdU.uMap.value = cr;
    },
    /** Прячем трибуну и табло за спиной камеры, судью ставим на дальнюю сторону. */
    view(portrait, s) {
      const near = portrait ? [s, 0] : [0, -s];
      for (const g of group.children) { const o = g.userData.out; if (o) g.visible = !(o[0] === near[0] && o[1] === near[1]); }
      const far = -near[1] || (portrait ? -1 : 1), uz = far * 3.95;
      chair.position.set(0, 0, uz); chair.rotation.y = far > 0 ? Math.PI : 0;
      umpire.position.set(0, 1.19, uz); umpire.setMatrixAt(0, new T.Matrix4().makeRotationY(chair.rotation.y)); umpire.instanceMatrix.needsUpdate = true;
      for (const j of lineJudges) j.visible = !(portrait && Math.sign(j.position.x) === s);   // не сидят спиной под камерой
    },
    update(dt, st) {
      crowdU.uTime.value += dt; crowdU.uCam.value.copy(st.eye);
      hype += (st.hype - hype) * Math.min(1, dt * 4);
      crowdU.uHype.value = st.reduced ? Math.min(hype, 0.4) : hype; crowdU.uJump.value = st.reduced ? 0 : st.jump;
      crowdU.uWave.value = st.wave == null ? -99 : st.wave;
      const src = st.led;
      if (src && st.ledKey !== ledSrc) { ledSrc = st.ledKey; if (ledTex) ledTex.dispose(); const loop = cv(Math.round(src.width * LED / 26), src.height); loop.getContext('2d').drawImage(src, 0, 0); ledTex = new T.CanvasTexture(loop); ledTex.colorSpace = T.SRGBColorSpace; ledTex.wrapS = T.RepeatWrapping; ledTex.anisotropy = aniso; ledMat.map = ledTex; ledMat.needsUpdate = true; }
      if (ledTex) ledTex.offset.x = st.ledScroll;
      ledMat.color.setScalar(st.ledFlash);
      paintScore(st);
    },
  };
}
