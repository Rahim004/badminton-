/**
 * render3d/index.js — реалистичная 3D-картинка матча под 2D-слоем (HUD, эффекты, управление).
 * Камера точно совпадает с project() из render.js, поэтому след волана, надписи и управление не сдвигаются.
 *   createRender3D(R, chars) -> Promise<{canvas, floor, ready, resize(), render(game, shuttle, dt)}>
 * Бросает исключение, если WebGL2 нет или файлы не загрузились, — тогда остаётся рисованная графика.
 */
import * as T from './three.min.js';
import { COURT } from '../config.js';
import { LOOKS } from '../render/characters/looks.js';
import { createArena3D } from './arena.js';
import { createHeroes } from './heroes.js';
import { createAnime } from './anime.js';

const BASE = new URL('../../assets/3d/', import.meta.url).href;
const NEAR = 1, FAR = 90;

export async function createRender3D(R, chars) {
  const canvas = document.createElement('canvas'); canvas.id = 'game3d'; canvas.setAttribute('aria-hidden', 'true');
  const gl = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap;
  gl.toneMapping = T.ACESFilmicToneMapping; gl.toneMappingExposure = 1;
  const scene = new T.Scene(); scene.background = new T.Color(0x0a0d18); scene.fog = new T.Fog(0x0a0d18, 17, 44);
  const pm = new T.PMREMGenerator(gl); scene.environment = pm.fromScene(new T.RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.32; pm.dispose();
  const hemi = new T.HemisphereLight(0xdfe8ff, 0x3c5a4a, 0.45); scene.add(hemi);
  const key = new T.DirectionalLight(0xfff4e2, 3.1), rim = new T.DirectionalLight(0xbfd4ff, 1.5);
  key.castShadow = true; Object.assign(key.shadow.camera, { left: -11, right: 11, top: 9, bottom: -9, near: 4, far: 34 }); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.025; key.shadow.radius = 3;
  scene.add(key, key.target, rim);
  const arena = createArena3D(T, gl, BASE); scene.add(arena.group);
  const res = { value: new T.Vector2() }, anime = createAnime(T, res), heroes = createHeroes(T, BASE, anime), live = new Map();
  let style = '3d';
  /** '3d' — реализм, 'toon' — 3D-аниме: свой свет, цвета зала и герои. */
  function setStyle(s) {
    if (s === style) return; style = s; const a = s === 'toon';
    gl.toneMapping = a ? T.NoToneMapping : T.ACESFilmicToneMapping;
    scene.background.set(a ? 0x9fc4e8 : 0x0a0d18); scene.fog.color.set(a ? 0xa9c8ea : 0x0a0d18); scene.fog.near = a ? 20 : 17; scene.fog.far = a ? 70 : 44;
    scene.environmentIntensity = a ? 0.3 : 0.32; hemi.color.set(a ? 0xd9e2ff : 0xdfe8ff); hemi.groundColor.set(a ? 0xc9a79a : 0x3c5a4a); hemi.intensity = a ? 1.25 : 0.45;
    key.color.set(a ? 0xffecd2 : 0xfff4e2); key.intensity = a ? 2.15 : 3.1; rim.intensity = a ? 0 : 1.5;
    arena.style(a); if (rt) arena.refl.on.value = shine(); for (const [, h] of live) { scene.remove(h.root); h.dispose(); } live.clear(); gen++;
  }
  let gen = 0;

  // ---- разметка на полу (зона подачи, метки): 2D-холст, наложенный на пол под игроками
  const floor = document.createElement('canvas'), floorTex = new T.CanvasTexture(floor); floorTex.colorSpace = T.SRGBColorSpace; floorTex.generateMipmaps = false; floorTex.minFilter = T.LinearFilter;
  const fmap = { value: floorTex };
  const fm = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false });
  fm.onBeforeCompile = s => { s.uniforms.uRes = res; s.uniforms.uF = fmap; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uRes; uniform sampler2D uF;').replace('#include <map_fragment>', 'diffuseColor = texture2D(uF, gl_FragCoord.xy / uRes);'); };
  const fmesh = new T.Mesh(new T.PlaneGeometry(22, 16), fm); fmesh.rotation.x = -Math.PI / 2; fmesh.position.y = 0.02; scene.add(fmesh);

  // ---- сетка
  const net = new T.Group(); scene.add(net);
  const NW = COURT.NET_POST_Y, NH = COURT.NET_HEIGHT, NB = NH - 0.76;
  const nc = document.createElement('canvas'); nc.width = nc.height = 64; { const g = nc.getContext('2d'); g.fillStyle = 'rgba(30,26,34,0.10)'; g.fillRect(0, 0, 64, 64); g.strokeStyle = 'rgba(38,30,34,0.95)'; g.lineWidth = 7; g.strokeRect(0, 0, 64, 64); }
  const nt = new T.CanvasTexture(nc); nt.wrapS = nt.wrapT = T.RepeatWrapping; nt.repeat.set(NW * 2 / 0.045, (NH - NB) / 0.045); nt.anisotropy = 8; nt.colorSpace = T.SRGBColorSpace;
  const mesh = new T.Mesh(new T.PlaneGeometry(NW * 2, NH - NB, 40, 8), new T.MeshStandardMaterial({ map: nt, transparent: true, side: T.DoubleSide, roughness: 0.9, depthWrite: false }));
  const tape = new T.Mesh(new T.PlaneGeometry(NW * 2, 0.075, 40, 1), new T.MeshStandardMaterial({ color: 0xffffff, side: T.DoubleSide, roughness: 0.8 }));
  for (const m of [mesh, tape]) { m.rotation.y = Math.PI / 2; m.castShadow = m === tape; net.add(m); }
  mesh.position.y = (NH + NB) / 2; tape.position.y = NH - 0.0375;
  const postM = new T.MeshStandardMaterial({ color: 0x1d58b8, roughness: 0.35, metalness: 0.4 });
  for (const s of [-1, 1]) { const p = new T.Mesh(new T.CylinderGeometry(0.03, 0.034, NH, 16), postM); p.position.set(0, NH / 2, s * (NW + 0.03)); const b = new T.Mesh(new T.BoxGeometry(0.55, 0.09, 0.34), postM); b.position.set(0, 0.045, s * (NW + 0.17)); for (const o of [p, b]) { o.castShadow = o.receiveShadow = true; net.add(o); } }
  let wob = false;
  function wobble(fx) {
    if (!fx.netHit && !wob) return; wob = !!fx.netHit;
    for (const m of [mesh, tape]) { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, fx.netOffset(p.getX(i), p.getY(i) + m.position.y)); p.needsUpdate = true; }
  }

  // ---- волан
  const shuttle = new T.Group(); scene.add(shuttle);
  {
    const cork = new T.Mesh(new T.SphereGeometry(0.0135, 16, 12), new T.MeshStandardMaterial({ color: 0xf3e6cf, roughness: 0.7 })), band = new T.Mesh(new T.CylinderGeometry(0.0138, 0.0138, 0.006, 16), new T.MeshStandardMaterial({ color: 0x2b8a4b, roughness: 0.6 })); band.position.y = -0.006;
    const c = document.createElement('canvas'); c.width = 512; c.height = 128; const g = c.getContext('2d');
    for (let i = 0; i < 16; i++) { const x = (i + 0.5) * 32; g.fillStyle = i % 2 ? '#ffffff' : '#eef1f6'; g.beginPath(); g.moveTo(x - 1.5, 128); g.lineTo(x - 2, 74); g.quadraticCurveTo(x - 17, 50, x - 14, 8); g.quadraticCurveTo(x, -6, x + 14, 8); g.quadraticCurveTo(x + 17, 50, x + 2, 74); g.lineTo(x + 1.5, 128); g.fill(); g.fillStyle = 'rgba(150,160,185,0.8)'; g.fillRect(x - 1, 6, 2, 122); }
    g.fillStyle = 'rgba(240,240,240,0.9)'; g.fillRect(0, 88, 512, 3); g.fillRect(0, 102, 512, 3);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace;
    const sk = new T.Mesh(new T.CylinderGeometry(0.034, 0.0125, 0.064, 32, 1, true), new T.MeshStandardMaterial({ map: t, alphaTest: 0.4, side: T.DoubleSide, roughness: 0.8, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.25 }));
    sk.position.y = -0.041; sk.rotation.x = Math.PI; sk.geometry.rotateX(Math.PI); sk.rotation.x = 0; sk.scale.y = -1;
    shuttle.add(cork, band, sk); for (const m of shuttle.children) m.castShadow = true;
    shuttle.scale.setScalar(1.75);         // крупнее настоящего: иначе с трибунной камеры не видно
  }

  // ---- камера
  const cam = new T.PerspectiveCamera(), mir = new T.PerspectiveCamera(); cam.matrixAutoUpdate = mir.matrixAutoUpdate = false;
  const mat = new T.Matrix4(), X = new T.Vector3(), Y = new T.Vector3(), Z = new T.Vector3(), E = new T.Vector3(), UPV = new T.Vector3(0, 1, 0);
  const g3 = (a, o) => o.set(a[0], a[2], -a[1]);
  function place(c, flip) {
    const C = R.camera, V = R.view, w = R.w, h = R.h, fk = C.F * V.k, s = flip ? -1 : 1;
    g3(C.r, X); g3(C.u, Y); g3(C.f, Z).negate(); g3(C.eye, E);
    if (flip) { X.y *= -1; Z.y *= -1; E.y *= -1; Y.x *= -1; Y.z *= -1; }
    c.matrixWorld.makeBasis(X, Y, Z).setPosition(E); c.matrixWorldInverse.copy(c.matrixWorld).invert(); c.matrix.copy(c.matrixWorld);
    const px = 2 * (C.ox * V.k + V.tx) / w - 1, py = 1 - 2 * (C.oy * V.k + V.ty) / h;
    c.projectionMatrix.set(2 * fk / w, 0, -px, 0, 0, 2 * fk / h, -py * s, 0, 0, 0, -(FAR + NEAR) / (FAR - NEAR), -2 * FAR * NEAR / (FAR - NEAR), 0, 0, -1, 0);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert(); c.near = NEAR; c.far = FAR;
  }

  // ---- качество: 2 — всё, 1 — без отражений, 0 — слабые телефоны
  let q = matchMedia('(pointer: coarse)').matches ? 1 : 2, slow = 0, rt = null, ema = 16, warm = 0;
  function resize() {
    const pr = Math.min(R.dpr, [1, 1.5, 2][q]) * (q === 0 ? 0.8 : 1);
    gl.setPixelRatio(pr); gl.setSize(R.w, R.h, false); canvas.style.width = R.w + 'px'; canvas.style.height = R.h + 'px'; gl.getDrawingBufferSize(res.value); anime.uPx.value = Math.max(0.8, res.value.y / 720 * (R.h > R.w ? 0.75 : 1.05));
    const fk = q ? Math.min(1, 1400 / Math.max(R.w, R.h)) : 0.6; floor.width = Math.round(R.w * fk); floor.height = Math.round(R.h * fk); floorTex.dispose();
    const sm = q ? 2048 : 1024; if (key.shadow.mapSize.x !== sm) { key.shadow.mapSize.set(sm, sm); if (key.shadow.map) { key.shadow.map.dispose(); key.shadow.map = null; } }
    if (rt) { rt.dispose(); rt = null; }
    if (q === 2) { rt = new T.WebGLRenderTarget(Math.round(R.w / 2), Math.round(R.h / 2), { type: T.HalfFloatType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter }); arena.refl.map.value = rt.texture; }
    arena.refl.on.value = rt ? shine() : 0; side = null;
  }
  let side = null;
  const shine = () => style === 'toon' ? 0.3 : 1;                 // в светлом зале отражения слабее

  /** Герои матча: загрузка по мере надобности. */
  const pending = new Set();
  function sync(game) {
    const want = new Set(game.players);
    for (const [p, h] of live) if (!want.has(p) || h.id !== p.character) { scene.remove(h.root); h.dispose(); live.delete(p); }
    for (const p of game.players) {
      if (live.has(p) || pending.has(p)) continue;
      const id = LOOKS[p.character] ? p.character : 'timur', g0 = gen; pending.add(p);
      heroes.create(id, LOOKS[id].number, style === 'toon' ? LOOKS[id] : null).then(h => { h.id = p.character; if (g0 === gen && R.game && R.game.players.includes(p)) { live.set(p, h); scene.add(h.root); } else h.dispose(); }).catch(e => { api.failed = e; }).finally(() => pending.delete(p));
    }
  }

  const api = {
    canvas, floor, gl, LOOKS, scene, live, heroes, T, arena, failed: null,
    get quality() { return q; }, set quality(n) { q = n; resize(); },
    /** true, когда все игроки матча уже в 3D. */
    ready: game => game.players.every(p => live.has(p) && live.get(p).id === p.character),
    sync, resize, setStyle, get style() { return style; }, anime,
    render(game, sh, dt) {
      const C = R.camera, A = R.arena, k = C.orientation + C.humanSide;
      if (k !== side) { side = k; const s = C.humanSide, por = C.orientation === 'portrait'; arena.view(por, s); key.position.set(por ? s * 9 : -5 * s, 15, por ? 5 : -s * 9); rim.position.set(por ? -s * 12 : 6 * s, 9, por ? -6 : s * 12); }
      place(cam, false);
      for (const p of game.players) { const h = live.get(p), st = chars._state(p); if (!h || !st || !st.sk) continue; h.tint(p.color, p.accent || '#333333'); h.pose(st.sk); if (h.head) { h.head.face(st.mood, st.blink > 0.4); h.head.lag(st.sk.lag); } }
      wobble(R.fx);
      shuttle.position.set(sh.x, sh.z, -sh.y);
      const sp = Math.hypot(sh.vx || 0, sh.vy || 0, sh.vz || 0); if (sh.state === 'flight' && sp > 0.5) { Z.set(sh.vx, sh.vz, -sh.vy).normalize(); shuttle.quaternion.setFromUnitVectors(UPV, Z); } else if (sh.state !== 'flight') shuttle.quaternion.setFromUnitVectors(UPV, Z.set(0.3, -1, 0).normalize());
      const led = A.led, ev = led.mode === 'event', teams = [0, 1].map(t => game.players.filter(p => p.team === t));
      const hum = game.human ? game.human.team : 0, ord = [hum, 1 - hum];
      arena.update(dt, {
        eye: E.set(C.eye[0], C.eye[2], -C.eye[1]), hype: A.hype, jump: A.jumpT > 0 ? 1 : 0, wave: A.wave ? -26 + A.waveT * 11 : null, reduced: R.fx.reduced,
        led: ev ? A.ledEvTex : A.ledTex, ledKey: ev ? A.ledEvKey : 'ads', ledScroll: led.scroll / 24 % 1, ledFlash: ev && !R.fx.reduced ? 1 + 0.35 * Math.sin(led.t * 9) : 1.05,
        names: ord.map(t => R.fx.teamName ? R.fx.teamName(t) : ''), score: ord.map(t => game.match ? game.match.score[t] : 0), colors: ord.map(t => (teams[t][0] && teams[t][0].color) || '#fff'),
      });
      floorTex.needsUpdate = true;
      if (rt) {
        place(mir, true); mat.multiplyMatrices(mir.projectionMatrix, mir.matrixWorldInverse); arena.refl.mat.value.copy(mat);
        const hide = [arena.wood, arena.court, fmesh, ...arena.lamps]; hide.forEach(m => { m.visible = false; }); arena.refl.on.value = 0;
        gl.setRenderTarget(rt); gl.render(scene, mir); gl.setRenderTarget(null);
        hide.forEach(m => { m.visible = true; }); arena.refl.on.value = shine(); gl.shadowMap.autoUpdate = false;
      }
      gl.render(scene, cam); gl.shadowMap.autoUpdate = true;
      // не тянет — упрощаем (первые 2 с не считаем: компиляция шейдеров)
      if ((warm += dt) > 2 && dt < 0.25) { ema += (dt * 1000 - ema) * 0.03; slow = ema > 24 ? slow + dt : 0; if (slow > 1.5 && q > 0) { q--; slow = 0; ema = 16; warm = 0; resize(); } }
    },
  };
  await Promise.all([arena.load(), ...(R.game ? R.game.players.map(p => heroes.load(LOOKS[p.character] ? p.character : 'timur')) : [])]);
  resize();
  return api;
}
