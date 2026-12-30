/**
 * render3d/anime.js — 3D-аниме: голова с нарисованным лицом, объёмные пряди, ступенчатые тени, контур.
 * Внешность — из render/characters/looks.js (x — вправо, y — вверх, z — вперёд, единица — радиус черепа).
 *   createAnime(T, uRes) -> { toon(opts), body(map, mask, uniforms, skin), outline(mesh, px), head(look) }
 *   head(look) -> { root, face(mood, blink), lag([x,y,z]), dispose() } — root в единицах look, лицом к +z
 */
const INK = '#2a1d2b';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function createAnime(T, uRes) {
  const V3 = T.Vector3;
  // тень — свет: узкий мягкий переход, как в покадровой раскраске
  const mkRamp = (dark, at) => { const a = new Uint8Array(64); for (let i = 0; i < 64; i++) a[i] = 255 * (dark + (1 - dark) * clamp((i / 63 - at) / 0.05, 0, 1)); const t = new T.DataTexture(a, 64, 1, T.RedFormat); t.minFilter = t.magFilter = T.LinearFilter; t.needsUpdate = true; return t; };
  const grad = mkRamp(0.3, 0.54), gradFace = mkRamp(0.62, 0.36);          // лицо в тени почти не темнеет
  const RIM = `float fr = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
    outgoingLight += diffuseColor.rgb * smoothstep(0.62, 0.72, fr) * clamp(normal.y * 0.5 + 0.35, 0.0, 1.0) * 0.4;
    #include <opaque_fragment>`;

  const toon = o => { const m = new T.MeshToonMaterial({ gradientMap: grad, ...o }); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', RIM); }; return m; };

  /** Тело и экипировка: кожа одного тона, форма — чистый цвет команды с намёком на складки. */
  function body(map, mask, u, skin) {
    const m = new T.MeshToonMaterial({ map, gradientMap: grad, side: T.DoubleSide });
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, u, { uMask: { value: mask }, uSkin: { value: new T.Color(skin) } });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aHip; varying float vHip;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHip = aHip;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 tA; uniform vec3 tB; uniform vec3 uSkin; uniform sampler2D uMask; varying float vHip;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 tm = texture2D(uMask, vMapUv).rgb, tc = diffuseColor.rgb;
          float kit = smoothstep(0.25, 0.75, tm.r + tm.b), hi = max(tc.r, max(tc.g, tc.b)), lo = min(tc.r, min(tc.g, tc.b));
          float sk = smoothstep(0.12, 0.3, (hi - lo) / max(hi, 0.02)) * step(tc.b, tc.r);
          vec3 cloth = mix(vec3(1.0), min(vec3(1.0), tc * 1.25), 0.35) * mix(tB, tA, tm.b / max(0.01, tm.r + tm.b));
          diffuseColor.rgb = mix(mix(tc, uSkin * mix(0.93, 1.05, smoothstep(0.05, 0.6, hi)), sk * SKIN), cloth, kit);
          diffuseColor.rgb = mix(diffuseColor.rgb, tB, step(0.5, vHip) * (1.0 - sk) * (1.0 - kit));`)
        .replace(/SKIN/g, skin ? '1.0' : '0.0').replace('#include <opaque_fragment>', RIM);
    };
    m.customProgramCacheKey = () => 'abody' + !!skin; return m;
  }

  /** Контур: вывернутая оболочка, толщина в пикселях экрана. */
  const uPx = { value: 1.2 };
  function outline(mesh, color = INK, k = 1) {
    const m = new T.MeshBasicMaterial({ color, side: T.BackSide });
    m.onBeforeCompile = s => {
      s.uniforms.uRes = uRes; s.uniforms.uPx = uPx;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec2 uRes; uniform float uPx;')
        .replace('#include <begin_vertex>', `#ifndef USE_SKINNING
            vec3 objectNormal = normal;
          #endif
          #include <begin_vertex>`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 cn = projectionMatrix * modelViewMatrix * vec4(objectNormal, 0.0);
          gl_Position.xy += normalize(cn.xy + 1e-6) * uPx * ${k.toFixed(2)} * 2.0 / uRes * gl_Position.w; gl_Position.z += 0.00004 * gl_Position.w;`);
    };
    m.customProgramCacheKey = () => 'aline' + k;
    let o;
    if (mesh.isSkinnedMesh) { o = new T.SkinnedMesh(mesh.geometry, m); o.bind(mesh.skeleton, mesh.bindMatrix); } else o = new T.Mesh(mesh.geometry, m);
    o.position.copy(mesh.position); o.quaternion.copy(mesh.quaternion); o.scale.copy(mesh.scale); o.frustumCulled = false; mesh.parent.add(o); return o;
  }

  // ------------------------------------------------------------------ лицо
  const CH = { m: 1.27, f: 1.2 };
  /** Череп: шар, сужающийся к подбородку; лоб и щёки округлые, лицо чуть плоское. */
  function skull(p, f) {
    const t = Math.max(0, -p.y), front = clamp(p.z * 0.6 + 0.5, 0, 1), o = p.clone();
    o.x *= 0.93 * (1 - (f ? 0.5 : 0.44) * Math.pow(t, 1.9));
    o.y *= 1 + ((f ? CH.f : CH.m) - 1) * t * t * front - 0.1 * t * (1 - front);
    o.z = p.z > 0 ? p.z * (0.93 - 0.02 * t) + 0.12 * t * t : p.z * (1 - 0.42 * t) + 0.12 * t * t;
    return o;
  }

  const BROW = { calm: [0, 0.01], focus: [-0.035, 0.03], shout: [-0.08, 0.06], happy: [0.035, 0.035], sad: [0.06, -0.05], effort: [-0.06, 0.035] };
  /** Лицо рисуется на холсте; проекция спереди: x −1.1..1.1, y −1.4..0.8. */
  function paintFace(look, mood, blink) {
    const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), k = S / 2.2, f = look.build === 'f';
    g.fillStyle = look.skin; g.fillRect(0, 0, S, S);
    g.setTransform(k, 0, 0, -k, S / 2, 0.8 * k); g.lineCap = g.lineJoin = 'round';
    const path = (w, col, fn) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); fn(); g.stroke(); };
    // румянец и тень под чёлкой
    for (const s of [-1, 1]) { const r = g.createRadialGradient(s * 0.5, -0.5, 0, s * 0.5, -0.5, 0.24); r.addColorStop(0, `rgba(240,90,90,${f ? 0.3 : 0.18})`); r.addColorStop(1, 'rgba(240,90,90,0)'); g.fillStyle = r; g.fillRect(s * 0.5 - 0.25, -0.75, 0.5, 0.5); }
    const EW = f ? 0.215 : 0.2, EH = (f ? 0.235 : 0.19) * ({ shout: 0.92, sad: 0.75, focus: 0.86, effort: 0.8 }[mood] || 1), EY = -0.22, EX = 0.4;
    for (const s of [-1, 1]) {
      g.save(); g.translate(s * EX, EY); g.scale(s, 1);             // в осях глаза: +x — к виску
      const lash = w => { g.moveTo(-EW, EH * 0.05); g.bezierCurveTo(-EW * 0.75, EH * 0.95, EW * 0.45, EH * 1.2, EW * 1.02, EH * 0.22 + w); };
      if (blink || mood === 'happy') {
        path(0.04, INK, () => { const d = mood === 'happy' ? 1 : -0.6; g.moveTo(-EW, -0.04 * d); g.quadraticCurveTo(0, 0.16 * d, EW * 1.05, -0.03 * d); });
        if (f) path(0.022, INK, () => { g.moveTo(EW, -0.02); g.lineTo(EW * 1.3, 0.03); });
      } else {
        g.save(); g.beginPath(); lash(0); g.bezierCurveTo(EW * 1.0, -EH * 0.7, EW * 0.4, -EH, 0, -EH); g.bezierCurveTo(-EW * 0.6, -EH, -EW, -EH * 0.6, -EW, EH * 0.05); g.closePath();
        g.fillStyle = '#fffdfb'; g.fill(); g.clip();
        // радужка: тёмный верх, светлый низ
        const ix = -0.012, iw = EW * 0.66, ih = EH * 1.02, gr = g.createLinearGradient(0, ih, 0, -ih);
        gr.addColorStop(0, '#22182c'); gr.addColorStop(0.38, look.eyes); gr.addColorStop(1, '#ffffff');
        g.fillStyle = INK; g.beginPath(); g.ellipse(ix, 0, iw * 1.07, ih * 1.05, 0, 0, 7); g.fill();
        g.fillStyle = look.eyes; g.beginPath(); g.ellipse(ix, 0, iw, ih, 0, 0, 7); g.fill();
        g.globalAlpha = 0.85; g.fillStyle = gr; g.fill(); g.globalAlpha = 1;
        g.fillStyle = 'rgba(30,18,38,0.92)'; g.beginPath(); g.ellipse(ix, EH * 0.06, iw * 0.4, ih * 0.44, 0, 0, 7); g.fill();
        g.fillStyle = 'rgba(70,50,90,0.32)'; g.fillRect(-1, EH * 0.42, 2, 1);                     // тень века
        g.fillStyle = '#fff'; g.beginPath(); g.ellipse(-s * iw * 0.38 + ix, EH * 0.36, iw * 0.32, ih * 0.24, 0, 0, 7); g.fill();
        g.beginPath(); g.ellipse(s * iw * 0.4 + ix, -EH * 0.45, iw * 0.17, ih * 0.12, 0, 0, 7); g.fill();
        g.restore();
        path(f ? 0.06 : 0.05, INK, () => lash(0));
        path(0.03, INK, () => { g.moveTo(EW * 0.86, EH * 0.42); g.lineTo(EW * (f ? 1.28 : 1.14), EH * (f ? 0.5 : 0.24)); });
        if (f) path(0.02, INK, () => { g.moveTo(EW * 0.72, EH * 0.68); g.lineTo(EW * 1.16, EH * 0.86); });
        path(0.014, 'rgba(110,60,60,0.75)', () => { g.moveTo(-EW * 0.35, -EH * 1.02); g.quadraticCurveTo(EW * 0.3, -EH * 1.1, EW * 0.82, -EH * 0.62); });
        path(0.013, 'rgba(120,70,60,0.6)', () => { g.moveTo(-EW * 0.6, EH * 1.02); g.quadraticCurveTo(EW * 0.2, EH * 1.5, EW * 0.95, EH * 0.75); });
      }
      const B = BROW[mood] || BROW.calm, by = 0.32;
      path(f ? 0.032 : 0.046, look.hair.shadow, () => { g.moveTo(-EW * 0.9, by + B[0]); g.quadraticCurveTo(EW * 0.2, by + 0.07 + (B[0] + B[1]) / 2, EW * 1.15, by + B[1]); });
      g.restore();
    }
    // нос — короткая тень, рот
    path(0.02, 'rgba(150,80,65,0.75)', () => { g.moveTo(0.02, -0.52); g.lineTo(0.045, -0.6); g.lineTo(0, -0.62); });
    const my = -0.82, open = { shout: [0.15, 0.17], happy: [0.17, 0.14], effort: [0.13, 0.06] }[mood];
    if (open) {
      const [w, h] = open, lip = new Path2D(); lip.moveTo(-w, my + 0.04); lip.quadraticCurveTo(0, my + (mood === 'happy' ? 0.02 : 0.1), w, my + 0.04); lip.bezierCurveTo(w * 0.9, my - h * 1.2, -w * 0.9, my - h * 1.2, -w, my + 0.04); lip.closePath();
      g.fillStyle = '#8c2738'; g.fill(lip); g.save(); g.clip(lip); g.fillStyle = '#fff'; g.fillRect(-w, my + 0.005, w * 2, 0.06); g.fillStyle = '#ee7f86'; g.beginPath(); g.ellipse(0, my - h, w * 0.7, h * 0.5, 0, 0, 7); g.fill(); g.restore();
      g.strokeStyle = INK; g.lineWidth = 0.018; g.stroke(lip);
    } else path(0.022, '#7a3338', () => { const d = mood === 'sad' ? 0.035 : -0.03; g.moveTo(-0.1, my); g.quadraticCurveTo(0, my + d, 0.1, my); });
    if (look.beard) { g.globalAlpha = 0.5; path(0.05, look.hair.shadow, () => { g.moveTo(-0.07, -1.06); g.lineTo(0.07, -1.06); }); g.globalAlpha = 1; }
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
  }

  // ------------------------------------------------------------------ волосы
  const hairLat = (cap, phi) => { const c = Math.cos(phi); return cap.s + ((c >= 0 ? cap.f : cap.b) - cap.s) * c * c; };
  const sph = (lat, phi) => new V3(Math.cos(lat) * Math.sin(phi), Math.sin(lat), Math.cos(lat) * Math.cos(phi));

  function build(quads) {                   // {p: V3[], i: []} -> геометрия
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(quads.p.flatMap(v => [v.x, v.y, v.z]), 3)); g.setIndex(quads.i); g.computeVertexNormals(); return g;
  }
  /** Прядь вдоль кривой: сечение — сплюснутый ромб, ширина сходит к острому кончику. */
  function lock(out, pts, w, thick, blunt) {
    const n = pts.length, base = out.p.length, M = 6;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), d = pts[Math.min(n - 1, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
      const up = pts[i].clone().normalize(); up.addScaledVector(d, -up.dot(d)); if (up.lengthSq() < 0.02) up.set(0, 0, -1).addScaledVector(d, d.z); up.normalize();
      const sd = new V3().crossVectors(d, up), k = blunt ? 1 - 0.12 * t : Math.max(0.015, Math.pow(1 - t, 0.75) * (0.75 + 0.5 * Math.min(1, t * 3)));
      for (let j = 0; j < M; j++) { const a = j / M * Math.PI * 2; out.p.push(pts[i].clone().addScaledVector(sd, Math.cos(a) * w * k).addScaledVector(up, Math.sin(a) * thick * (blunt ? 1 : k))); }
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < M; j++) { const a = base + i * M + j, b = base + i * M + (j + 1) % M; out.i.push(a, b, a + M, b, b + M, a + M); }
    for (const [r, s] of [[0, 1], [n - 1, 0]]) for (let j = 1; j < M - 1; j++) { const a = base + r * M; s ? out.i.push(a, a + j + 1, a + j) : out.i.push(a, a + j, a + j + 1); }
  }
  const curve = (a, c, b, n = 7) => Array.from({ length: n }, (_, i) => { const t = i / (n - 1), u = 1 - t; return new V3().addScaledVector(a, u * u).addScaledVector(c, 2 * u * t).addScaledVector(b, t * t); });

  function hairMat(h) {
    const m = new T.MeshToonMaterial({ color: h.base, gradientMap: grad, side: T.DoubleSide });
    const u = { hS: { value: new T.Color(h.shine) }, hD: { value: new T.Color(h.shadow) } };
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vL;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vL; uniform vec3 hS; uniform vec3 hD;')
        .replace('#include <map_fragment>', `float az = atan(vL.x, vL.z), zz = abs(fract(az * 3.2) - 0.5) * 0.16 + abs(fract(az * 8.0) - 0.5) * 0.05;
          float ln = length(vL), hy = vL.y / max(ln, 0.001);
          diffuseColor.rgb = mix(hD, diffuseColor.rgb, 0.55 + 0.45 * smoothstep(-0.9, 0.35, hy));
          float ring = smoothstep(0.012, 0.0, abs(hy - 0.66 - zz) - 0.045) * smoothstep(0.0, 0.25, sin(az * 11.0) + 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, hS, ring * 0.62);`)
        .replace('#include <opaque_fragment>', RIM);
    };
    m.customProgramCacheKey = () => 'ahair'; return m;
  }

  const faces = new Map();                 // лица общие для всех матчей: их немного (герой × эмоция), освобождать не нужно
  function head(look) {
    const f = look.build === 'f', root = new T.Group(), own = [], mats = [];
    // x зеркалим: правая сторона героя в three — это −x
    const add = (geo, mat, line = true, parent = root) => {
      const p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, -p.getX(i));
      const ix = geo.index.array; for (let i = 0; i < ix.length; i += 3) { const q = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = q; }
      geo.computeVertexNormals(); own.push(geo); if (!mats.includes(mat)) mats.push(mat);
      const m = new T.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = false; m.frustumCulled = false; parent.add(m);
      if (line) mats.push(outline(m).material); return m;
    };
    // ---- череп и лицо
    const sg = new T.SphereGeometry(1, 48, 36), p = sg.attributes.position, uv = sg.attributes.uv, q = new V3();
    for (let i = 0; i < p.count; i++) {
      q.fromBufferAttribute(p, i); const o = skull(q, f), back = q.z < -0.05;
      const nose = Math.exp(-((o.x * o.x) / 0.006 + (o.y + 0.56) * (o.y + 0.56) / 0.012)) * (q.z > 0 ? 1 : 0); o.z += nose * 0.09;
      p.setXYZ(i, o.x, o.y, o.z);
      const ux = back ? Math.sign(o.x || 1) * 1.08 : o.x; uv.setXY(i, 0.5 - ux / 2.2, 1 - (0.8 - o.y) / 2.2);     // −: x зеркалится в add
    }
    const faceM = toon({ color: 0xffffff, gradientMap: gradFace }); add(sg, faceM);
    { const e = new T.SphereGeometry(0.17, 12, 10); e.scale(0.45, 1, 0.75); for (const s of [-1, 1]) { const g = e.clone(); g.rotateY(s * 0.35); g.translate(s * 0.93, -0.28, -0.08); add(g, earM()); } e.dispose(); }
    function earM() { return earM.m || (earM.m = toon({ color: look.skin, gradientMap: gradFace })); }

    { const g = new T.CylinderGeometry(f ? 0.34 : 0.4, f ? 0.38 : 0.46, 1.1, 20, 1, true); g.rotateX(0.16); g.translate(0, -1.15, -0.3); add(g, toon({ color: look.skin })); }
    // ---- волосы
    const hm = hairMat(look.hair), out = { p: [], i: [] }, sk = (v, r) => skull(v, f).multiplyScalar(r);
    for (const cap of look.caps) {
      const N = 40, K = 9, c = { p: [], i: [] }, r1 = cap.buzz ? 1.025 : 1.075;
      for (let i = 0; i <= K; i++) for (let j = 0; j < N; j++) { const phi = j / N * Math.PI * 2, l0 = hairLat(cap, phi), t = i / K; c.p.push(sk(sph(l0 + (Math.PI / 2 - l0) * t, phi), i ? r1 : 0.97)); }
      for (let i = 0; i < K; i++) for (let j = 0; j < N; j++) { const a = i * N + j, b = i * N + (j + 1) % N; c.i.push(a, b, a + N, b, b + N, a + N); }
      add(build(c), cap.buzz ? toon({ color: new T.Color(look.skin).lerp(new T.Color(look.hair.shadow), 0.55) }) : hm);
    }
    const main = look.caps[look.caps.length - 1], buzz = look.caps[0].buzz, straight = look.fringe && look.fringe.blunt;
    // слои прядей от макушки к линии роста
    if (!buzz) for (const [n, lift, over, off] of straight ? [[22, 1.1, 0.06, 0]] : [[13, 1.1, 0.2, 0], [11, 1.15, 0.02, 0.3]]) for (let j = 0; j < n; j++) {
      const phi = (j + off) / n * Math.PI * 2, fr = Math.cos(phi), l0 = hairLat(main, phi), jit = Math.sin(j * 12.9 + off * 7) * 0.5 + 0.5;
      if (fr > 0.55 && !straight) continue;                          // лоб закрывает чёлка
      const end = l0 - over * (0.6 + jit * 0.8), st = 1.35, pts = [];
      for (let i = 0; i < 8; i++) { const t = i / 7, lat = st + (end - st) * t, tw = straight ? 0 : Math.sin(t * 2.2) * 0.16 * (jit - 0.3); pts.push(sk(sph(lat, phi + tw), lift + (straight ? 0 : 0.07 * t * jit))); }
      lock(out, pts, (straight ? 0.2 : 0.3), 0.075, straight);
    }
    const F = look.fringe;
    if (F) {
      const n = F.blunt ? 9 : F.n + 3;
      for (let i = 0; i < n; i++) {
        const u = n === 1 ? 0 : -1 + 2 * i / (n - 1), phi = u * (F.blunt ? 0.95 : F.spread * 1.15), jit = Math.sin(i * 7.7 + F.sweep * 9) * 0.5 + 0.5;
        const l0 = hairLat(main, phi), a = sk(sph(l0 + 0.62, phi * 0.55 - F.sweep * 0.35), 1.09), c = sk(sph(l0 + 0.12, phi), 1.2);
        const len = F.blunt ? 0.4 : F.len * (0.62 + 0.45 * jit), e = sk(sph(Math.max(l0 - len, Math.abs(u) > 0.7 ? -0.2 : 0.06 + 0.1 * jit), phi * 1.04 + F.sweep * 0.42), F.blunt ? 1.1 : 1.13);
        lock(out, curve(a, c, e, 8), F.blunt ? 0.17 : F.w * 0.95, 0.055, F.blunt);
      }
    }
    for (const L of look.locks || []) {
      const r = new V3(...L.r).normalize(), d = new V3(...L.d).normalize(), a = sk(r, 1.0), e = a.clone().addScaledVector(d, L.l), sd = new V3().crossVectors(d, r); if (sd.lengthSq() < 0.03) sd.set(1, 0, 0); sd.normalize();
      const c = a.clone().add(e).multiplyScalar(0.5).addScaledVector(sd, (L.b || 0) * L.l * 1.5).addScaledVector(r, 0.14 * L.l);
      if (d.y > 0.3) {                                                   // вихор — пучок из прядей разной длины, а не один шип
        for (const [q, k, w] of [[0, 0.86, 0.9], [-0.55, 0.66, 0.8], [0.55, 0.7, 0.8], [-1, 0.45, 0.7], [1, 0.48, 0.7]]) {
          const a2 = a.clone().multiplyScalar(0.9).addScaledVector(sd, q * L.w), d2 = d.clone().addScaledVector(sd, q * 0.45).addScaledVector(r, -0.1).normalize(), e2 = a2.clone().addScaledVector(d2, L.l * k + 0.1);
          lock(out, curve(a2, a2.clone().add(e2).multiplyScalar(0.5).addScaledVector(r, 0.12 * L.l), e2), L.w * w, L.w * 0.5, false);
        }
        continue;
      }
      lock(out, curve(a, c, e), L.w, L.blunt ? 0.1 : L.w * 0.5, L.blunt);
    }
    if (out.p.length) add(build(out), hm);
    // ---- хвост, повязка, заколка
    const swing = []; let sway = new V3();
    const hang = (at, fn) => { const g = new T.Group(); g.position.set(-at[0], at[1], at[2]); root.add(g); fn(g); swing.push(g); };
    if (look.tail) hang([0, 0.72, -0.86], g => {
      const o = { p: [], i: [] }; for (const [x, w, l] of [[0, 0.3, 1.45], [-0.13, 0.2, 1.2], [0.14, 0.2, 1.05]]) lock(o, curve(new V3(x * 0.4, 0.02, 0), new V3(x * 1.4, 0.3, -0.75), new V3(x * 1.6, -l, -0.62), 9), w, w * 0.8);
      add(build(o), hm, true, g); const t = new T.TorusGeometry(0.17, 0.07, 8, 16); t.translate(0, 0.05, -0.08); add(t, toon({ color: look.tail.tie }), true, g);
    });
    if (look.band) {
      const N = 40, o = { p: [], i: [] }, bl = phi => 0.4 - 0.22 * (0.5 - 0.5 * Math.cos(phi));
      for (const dl of [-0.09, 0.09]) for (let j = 0; j < N; j++) { const phi = j / N * Math.PI * 2; o.p.push(sk(sph(bl(phi) + dl, phi), 1.155)); }
      for (let j = 0; j < N; j++) { const b = (j + 1) % N; o.i.push(j, b, j + N, b, b + N, j + N); }
      const bm = toon({ color: look.band.color, side: T.DoubleSide }); add(build(o), bm);
      hang([0, 0.18, -1.1], g => { const r = { p: [], i: [] }; for (const x of [-0.12, 0.12]) lock(r, curve(new V3(0, 0, 0), new V3(x * 2, 0, -0.35), new V3(x * 3, -0.75, -0.42), 7), 0.1, 0.025, true); add(build(r), bm, true, g); });
    }
    if (look.clip) { const g = new T.SphereGeometry(0.1, 5, 4); g.scale(1.2, 1.2, 0.5); g.translate(0, 0, 0); const at = sk(new V3(...look.clip.pos).normalize(), 1.2); g.translate(at.x, at.y, at.z); add(g, toon({ color: look.clip.color })); }

    const key = (m, b) => m + (b ? '|b' : '');
    let cur = '';
    return {
      root,
      face(mood, blink) {
        const k = key(mood, blink); if (k === cur) return; cur = k;
        if (!faces.has(look)) faces.set(look, new Map());
        const texs = faces.get(look); if (!texs.has(k)) texs.set(k, paintFace(look, mood, blink));
        const had = !!faceM.map; faceM.map = texs.get(k); if (!had) faceM.needsUpdate = true;
      },
      lag(l) { sway.lerp(new V3(-l[0], l[1], l[2]), 0.25); for (const g of swing) g.rotation.set(clamp(-sway.z * 0.7 + sway.y * 0.5, -0.9, 0.7), 0, clamp(sway.x * 0.9, -0.8, 0.8)); },
      dispose() { own.forEach(g => g.dispose()); mats.forEach(m => m.dispose()); },
    };
  }
  return { toon, body, outline, head, uPx, uRes };
}
