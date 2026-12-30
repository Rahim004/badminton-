/**
 * render3d/heroes.js — реалистичные герои: GLB с кожей на скелете, поза берётся из процедурного
 * скелета render/character.js (sk) и переносится на кости с настоящими длинами модели.
 *   createHeroes(T, base) -> { load(id) -> Promise, create(id, number) -> hero }
 *   hero.pose(sk); hero.tint(color, accent); hero.root — добавить в сцену
 */
import { LOOKS } from '../render/characters/looks.js';

const SCALE = 1.1;                       // как K в character.js: игроки чуть крупнее натуральных
const D = { thigh: 0.47, shin: 0.46, ankle: 0.07, racketHead: 0.47, racketA: 0.13, racketB: 0.1, butt: 0.08 };
const FINGERS = ['Index', 'Middle', 'Ring', 'Little'], JOINTS = ['Proximal', 'Intermediate', 'Distal'];

const HEAD = 0.127;                      // м — радиус черепа аниме-головы

export function createHeroes(T, base, anime) {
  const V3 = T.Vector3, Q = T.Quaternion;
  const v = (a, o = new V3()) => o.set(a[0], a[2], -a[1]);       // игра (x, y, z↑) → three (x, y↑, z)
  const UP = new V3(0, 1, 0), FRONT = new V3(0, 0, 1), BACK = new V3(0, 0, -1);
  const files = new Map(), loader = new T.GLTFLoader().setMeshoptDecoder(T.MeshoptDecoder), tl = new T.TextureLoader();
  const m4 = new T.Matrix4(), a1 = new V3(), a2 = new V3(), a3 = new V3();

  /** Поворот с осями: Y вдоль d, Z — составляющая p, перпендикулярная d. */
  function basis(d, p, out = new Q()) {
    a1.copy(d).normalize(); a3.copy(p).addScaledVector(a1, -p.dot(a1));
    if (a3.lengthSq() < 1e-6) { a3.set(a1.y, a1.z, a1.x); a3.addScaledVector(a1, -a3.dot(a1)); }
    a3.normalize(); a2.crossVectors(a1, a3);
    return out.setFromRotationMatrix(m4.makeBasis(a2, a1, a3));
  }

  async function tex(n, srgb) {
    const t = await tl.loadAsync(base + n); t.flipY = false; t.anisotropy = 4;
    if (srgb) t.colorSpace = T.SRGBColorSpace; return t;
  }
  function load(id) {
    if (!files.has(id)) files.set(id, Promise.all([loader.loadAsync(`${base}${id}.glb`), tex(id + '_body.webp', true), tex(id + '_body_n.webp'), tex(id + '_body_m.webp'), tex(id + '_gear.webp', true), tex(id + '_gear_m.webp')])
      .catch(e => { files.delete(id); throw e; }));
    return files.get(id);
  }

  /** Маска: B — футболка (основной цвет), R — шорты (второй цвет), G — шероховатость. */
  function tintable(m, u) {
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aHip; varying float vHip;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHip = aHip;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 tA; uniform vec3 tB; float kitK; varying float vHip;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 tm = texture2D(roughnessMap, vRoughnessMapUv).rgb;
          kitK = smoothstep(0.25, 0.75, tm.r + tm.b);
          vec3 hc = diffuseColor.rgb; float hm = max(hc.r, max(hc.g, hc.b)), pale = 1.0 - smoothstep(0.12, 0.3, (hm - min(hc.r, min(hc.g, hc.b))) / max(hm, 0.02));
          diffuseColor.rgb = mix(hc, hm * tB, step(0.5, vHip) * pale * (1.0 - kitK));
          diffuseColor.rgb = mix(diffuseColor.rgb, min(vec3(1.0), diffuseColor.rgb * 1.22) * mix(tB, tA, tm.b / max(0.01, tm.r + tm.b)), kitK);`)
        // кожа: мягкий тёплый край вместо пластика
        .replace('#include <opaque_fragment>', `float fr = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
          outgoingLight += mix(vec3(0.16, 0.055, 0.03), diffuseColor.rgb * 0.22, kitK) * fr;
          #include <opaque_fragment>`);
    };
    return m;
  }

  function racket(accent) {
    const g = new T.Group(), K = SCALE, A = D.racketA * K, B = D.racketB * K, H = D.racketHead * K;
    const frameM = new T.MeshStandardMaterial({ color: accent, roughness: 0.3, metalness: 0.35 }), shaftM = new T.MeshStandardMaterial({ color: 0x20232c, roughness: 0.35, metalness: 0.5 });
    const ring = new T.Mesh(new T.TorusGeometry(1, 0.045, 8, 40), frameM); ring.scale.set(B, A, 0.11); ring.position.y = H; g.add(ring);
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    x.strokeStyle = '#fff'; x.lineWidth = 1.6; for (let i = 0; i <= 22; i++) { const q = i / 22 * 256; x.beginPath(); x.moveTo(q, 0); x.lineTo(q, 256); x.moveTo(0, q); x.lineTo(256, q); x.stroke(); }
    const st = new T.CanvasTexture(c); st.anisotropy = 4;
    const str = new T.Mesh(new T.CircleGeometry(1, 36), new T.MeshBasicMaterial({ map: st, alphaMap: st, transparent: true, side: T.DoubleSide, depthWrite: false, opacity: 0.85 }));
    str.scale.set(B * 0.98, A * 0.98, 1); str.position.y = H; g.add(str);
    const cyl = (r0, r1, y0, y1, m) => { const o = new T.Mesh(new T.CylinderGeometry(r1, r0, y1 - y0, 10), m); o.position.y = (y0 + y1) / 2; g.add(o); return o; };
    cyl(0.0052, 0.0045, 0.09, H - A, shaftM); cyl(0.0165, 0.0145, -D.butt * K, 0.1, new T.MeshStandardMaterial({ color: 0xf0f0ec, roughness: 0.9 })); cyl(0.019, 0.017, -D.butt * K - 0.008, -D.butt * K + 0.012, shaftM);
    g.traverse(o => { if (o.isMesh && o !== str) o.castShadow = true; });
    g.userData.frame = frameM; return g;
  }

  /** Геометрия тела без реалистичной головы: её заменяет аниме-голова. */
  const bald = new Map();
  function noHead(o) {
    if (bald.has(o.geometry)) return bald.get(o.geometry);
    const g = o.geometry.clone(), si = g.attributes.skinIndex, sw = g.attributes.skinWeight, ix = g.index.array, keep = [];
    const isHead = o.skeleton.bones.map(b => { for (let p = b; p && p.isBone; p = p.parent) if (p.name === 'Head') return true; return false; });
    const w = i => { let s = 0; for (let k = 0; k < 4; k++) if (isHead[si.getComponent(i, k)]) s += sw.getComponent(i, k); return s; };
    for (let i = 0; i < ix.length; i += 3) if (Math.max(w(ix[i]), w(ix[i + 1]), w(ix[i + 2])) < 0.4) keep.push(ix[i], ix[i + 1], ix[i + 2]);
    g.setIndex(keep); bald.set(o.geometry, g); return g;
  }

  /** look — внешность из looks.js: тогда герой в стиле 3D-аниме. */
  async function create(id, number, look) {
    const [glb, bt, bn, bm, gt, gm] = await load(id);
    const root = new T.Group(), model = T.cloneSkinned(glb.scene); model.scale.setScalar(SCALE); root.add(model);
    const u = { tA: { value: new T.Color(1, 1, 1) }, tB: { value: new T.Color(1, 1, 1) } };
    const bodyM = look ? anime.body(bt, bm, u, look.skin) : tintable(new T.MeshStandardMaterial({ map: bt, normalMap: bn, roughnessMap: bm, side: T.DoubleSide }), u);
    const gearM = look ? anime.body(gt, gm, u, null) : tintable(new T.MeshStandardMaterial({ map: gt, roughnessMap: gm, side: T.DoubleSide }), u);
    const hairM = new T.MeshStandardMaterial({ map: gt, roughness: 0.62, side: T.DoubleSide, alphaTest: 0.28, alphaToCoverage: true });
    const nc = document.createElement('canvas'); nc.width = 512; nc.height = 256;
    const nt = new T.CanvasTexture(nc); nt.colorSpace = T.SRGBColorSpace; nt.flipY = false; nt.anisotropy = 4;
    const numM = new T.MeshStandardMaterial({ map: nt, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, side: T.DoubleSide, depthWrite: false });
    const bones = {}, meshes = {};
    model.traverse(o => {
      if (o.isBone) bones[o.name] = o;
      if (o.isMesh) { const n = o.name; meshes[n] = o; o.material = n === 'body' ? bodyM : n === 'gear' ? gearM : n === 'hair' ? hairM : numM; o.castShadow = n !== 'num'; o.receiveShadow = true; o.frustumCulled = false; }
    });
    // под юбкой — шорты с белой каймой: в движении она проступает, поэтому красим её в цвет юбки (aHip)
    model.updateMatrixWorld(true);
    if (LOOKS[id].bottom === 'skirt') for (const n of ['body', 'gear']) if (meshes[n] && !meshes[n].geometry.attributes.aHip) {
      const o = meshes[n], p = o.geometry.attributes.position, a = new Float32Array(p.count), q = new V3();
      for (let i = 0; i < p.count; i++) { o.applyBoneTransform(i, q.fromBufferAttribute(p, i)); o.localToWorld(q).divideScalar(SCALE); a[i] = q.y > 0.5 && q.y < 1.02 && Math.abs(q.x) < 0.32 ? 1 : 0; }
      o.geometry.setAttribute('aHip', new T.Float32BufferAttribute(a, 1));
    }
    const lines = [];
    if (look) {
      meshes.hair.visible = false; meshes.body.geometry = noHead(meshes.body);
      if (meshes.gear) meshes.gear.geometry = noHead(meshes.gear);
      for (const n of ['body', 'gear']) if (meshes[n]) lines.push(anime.outline(meshes[n]));
    }
    const rk = racket(0xffffff); root.add(rk);

    // ---- поза покоя: мировые повороты, направления и сгиб каждой кости (в метрах модели)
    model.updateMatrixWorld(true);
    const inv = new T.Matrix4().copy(model.matrixWorld).invert(), rest = {}, P = {};
    for (const n in bones) { const m = new T.Matrix4().multiplyMatrices(inv, bones[n].matrixWorld); rest[n] = new Q().setFromRotationMatrix(m); P[n] = new V3().setFromMatrixPosition(m); }
    const dir = (a, b) => P[b].clone().sub(P[a]).normalize(), len = (a, b) => P[a].distanceTo(P[b]);
    const L = { up: len('LeftUpperArm', 'LeftLowerArm'), lo: len('LeftLowerArm', 'LeftHand'), th: len('LeftUpperLeg', 'LeftLowerLeg'), sh: len('LeftLowerLeg', 'LeftFoot') };
    const ankleH = P.LeftFoot.y, legK = (L.th + L.sh) / (D.thigh + D.shin);
    let ah = null;
    if (look) {
      ah = anime.head(look); const r = HEAD / SCALE, g = ah.root, iq = rest.Head.clone().invert(), top = new V3(0, r * 0.52, r * 0.2);
      g.scale.setScalar(r); g.quaternion.copy(iq); g.position.copy(top.applyQuaternion(iq)); bones.Head.add(g); ah.face('calm', false);
    }
    const RB = {};                         // обратный базис покоя: поворот = basis(цель) * RB * rest
    const setR = (n, d, p) => { RB[n] = basis(d, p).invert(); };
    for (const n of ['Hips', 'Spine', 'Chest', 'UpperChest', 'Neck', 'Head']) if (bones[n]) setR(n, UP, FRONT);
    const hands = {};
    for (const S of ['Left', 'Right']) {
      setR(S + 'UpperArm', dir(S + 'UpperArm', S + 'LowerArm'), BACK); setR(S + 'LowerArm', dir(S + 'LowerArm', S + 'Hand'), BACK);
      setR(S + 'UpperLeg', dir(S + 'UpperLeg', S + 'LowerLeg'), FRONT); setR(S + 'LowerLeg', dir(S + 'LowerLeg', S + 'Foot'), FRONT);
      const f = dir(S + 'Foot', S + 'Toes'); f.y = 0; setR(S + 'Foot', f.normalize(), UP);
      const mid = P[S + 'MiddleProximal'], fing = mid.clone().sub(P[S + 'Hand']).normalize();
      const wide = P[S + 'IndexProximal'].clone().sub(P[S + 'LittleProximal']).normalize();       // к большому пальцу
      const palm = new V3().crossVectors(fing, wide).multiplyScalar(S === 'Left' ? -1 : 1).normalize();
      if (palm.y > 0) palm.negate();                                                               // в A-позе ладони смотрят вниз/внутрь
      const grip = wide.clone().multiplyScalar(0.8).addScaledVector(fing, 0.6).normalize();        // ось рукояти в кулаке
      hands[S] = { fing, palm, off: mid.clone().sub(P[S + 'Hand']).multiplyScalar(0.82).addScaledVector(palm, 0.028), rb: basis(grip, palm).invert(), fb: basis(fing, palm).invert(), curl: new V3().crossVectors(fing, palm).normalize() };
    }

    const W = {}, tq = new Q(), tq2 = new Q(), pos = new V3(), pq = new Q();
    const parentQ = n => { let p = bones[n].parent; while (p && !W[p.name]) p = p.parent; return p && W[p.name] ? p : null; };
    /** Ставит мировой поворот кости; неподвижные промежуточные кости учитываются через покой. */
    function setW(n, q) {
      W[n] = (W[n] || new Q()).copy(q); const b = bones[n], p = b.parent;
      if (p && p.isBone) { if (!W[p.name]) { const a = parentQ(p.name); W[p.name] = a ? W[a.name].clone().multiply(rest[a.name].clone().invert().multiply(rest[p.name])) : rest[p.name].clone(); } b.quaternion.copy(pq.copy(W[p.name]).invert().multiply(q)); }
      else b.quaternion.copy(q);
    }
    const aim = (n, d, p) => setW(n, basis(d, p, tq).multiply(RB[n]).multiply(rest[n]));
    const at = n => { bones[n].updateWorldMatrix(true, false); return pos.setFromMatrixPosition(bones[n].matrixWorld); };

    function limb(S, up, lo, end, target, joint, l1, l2, fallback) {
      const A = at(S + up).clone(), t = target.clone().sub(A), max = (l1 + l2) * SCALE * 0.998; let d = t.length();
      if (d > max) { t.multiplyScalar(max / d); d = max; } d = Math.max(d, 0.12);
      const dn = t.clone().normalize(), a = l1 * SCALE, b = l2 * SCALE;
      const pole = joint.clone().sub(A); pole.addScaledVector(dn, -pole.dot(dn));
      const w = Math.min(1, pole.length() / 0.06); pole.normalize().multiplyScalar(w).addScaledVector(fallback, 1 - w); pole.addScaledVector(dn, -pole.dot(dn)).normalize();
      const x = (a * a - b * b + d * d) / (2 * d), y = Math.sqrt(Math.max(0, a * a - x * x));
      const J = A.clone().addScaledVector(dn, x).addScaledVector(pole, y), E = A.clone().addScaledVector(dn, d);
      const d1 = J.clone().sub(A).normalize(), d2 = E.clone().sub(J).normalize();
      aim(S + up, d1, pole); aim(S + lo, d2, pole);
      return d2;
    }

    let gripQ = new Q();
    function pose(k) {
      const fU = v(k.FU), fL = v(k.FLo), sp = v(k.spineDir), ch = v(k.chestDir), hd = v(k.headDir), fH = v(k.FH);
      for (const n in W) delete W[n];
      // таз: высота по длине ног модели
      const pel = v(k.pelvis), g0 = k.bz; pel.y = g0 + (pel.y - g0) * Math.min(1.02, legK) + (ankleH - D.ankle) * SCALE;
      const rootB = bones.Hips; const hipsOff = P.Hips.y - (P.LeftUpperLeg.y + P.RightUpperLeg.y) / 2;
      root.position.set(0, 0, 0);
      aim('Hips', UP.clone().multiplyScalar(0.5).add(sp), fL);
      pel.y += hipsOff * SCALE;
      rootB.position.copy(rootB.parent.worldToLocal(pel.clone()));
      aim('Spine', sp, fL.clone().lerp(fU, 0.4)); aim('Chest', sp.clone().lerp(ch, 0.6), fL.clone().lerp(fU, 0.75)); if (bones.UpperChest) aim('UpperChest', ch, fU);
      aim('Neck', ch.clone().lerp(hd, 0.5), fU.clone().lerp(fH, 0.5)); aim('Head', hd, fH);
      const chestB = bones.UpperChest ? 'UpperChest' : 'Chest';
      for (const S of ['Left', 'Right']) {
        const R = S === 'Right', hand = v(R ? k.handR : k.handL), elbow = v(R ? k.elbowR : k.elbowL), hh = hands[S];
        // ключица приподнимается за поднятой рукой
        const sho = v(R ? k.shR : k.shL), ad = elbow.clone().sub(sho).normalize(), lift = Math.max(0, ad.dot(ch) + 0.25) * 0.42;
        tq2.copy(W[chestB]).multiply(rest[chestB].clone().invert()).multiply(rest[S + 'Shoulder']);
        setW(S + 'Shoulder', new Q().setFromAxisAngle(fU, (R ? -1 : 1) * lift).multiply(tq2));
        // ориентация кисти: предплечье задаёт основу, правая держит рукоять
        const fdir = hand.clone().sub(elbow).normalize(), out = v(k.RU).multiplyScalar(R ? 1 : -1), pf = out.clone().multiplyScalar(-1).addScaledVector(UP, -0.35);
        let hq = basis(fdir, pf).multiply(hh.fb);
        if (R) {
          const rd = v(k.rdW), fc = v(k.face), q1 = basis(rd, fc).multiply(hh.rb), q2 = basis(rd, fc.clone().negate()).multiply(hh.rb);
          const q = Math.abs(q1.dot(hq)) >= Math.abs(q2.dot(hq)) ? q1 : q2, ang = 2 * Math.acos(Math.min(1, Math.abs(q.dot(hq))));
          hq = ang > 1.35 ? hq.slerp(q, 1.35 / ang) : q;                                           // запястье не выворачиваем
        }
        const target = hand.clone().sub(hh.off.clone().multiplyScalar(SCALE).applyQuaternion(hq));
        const back = fU.clone().negate().addScaledVector(UP, -0.4).addScaledVector(out, 0.5).normalize();
        limb(S, 'UpperArm', 'LowerArm', 'Hand', R ? target : hand, elbow, L.up, L.lo, back);
        // половина скрутки кисти уходит в предплечье
        const lw = W[S + 'LowerArm'].clone(), fd = dir(S + 'LowerArm', S + 'Hand').applyQuaternion(tq.copy(lw).multiply(tq2.copy(rest[S + 'LowerArm']).invert()));
        const hw = hq.clone().multiply(rest[S + 'Hand']), follow = lw.clone().multiply(rest[S + 'LowerArm'].clone().invert()).multiply(rest[S + 'Hand']);
        const rel = hw.clone().multiply(follow.clone().invert()); if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
        const tw = 2 * Math.atan2(rel.x * fd.x + rel.y * fd.y + rel.z * fd.z, rel.w);
        setW(S + 'LowerArm', new Q().setFromAxisAngle(fd, tw * 0.5).multiply(lw));
        setW(S + 'Hand', hw);
        if (R) gripQ.copy(hq);
        // пальцы
        for (const f of FINGERS) JOINTS.forEach((j, i) => {
          const n = S + f + j; if (!bones[n]) return;
          const c = R ? [1.05, 1.35, 0.8] : [0.28, 0.42, 0.25]; let s = 0; for (let q = 0; q <= i; q++) s += c[q];
          tq.setFromAxisAngle(hh.curl, s); setW(n, hq.clone().multiply(tq).multiply(rest[n]));
        });
        JOINTS.forEach((j, i) => { const n = S + 'Thumb' + j; if (bones[n]) { tq.setFromAxisAngle(hh.fing, (R ? 1 : 0) * (S === 'Right' ? 1 : -1) * 0.25 * (i + 1)); setW(n, hq.clone().multiply(tq).multiply(rest[n])); } });
      }
      for (const S of ['Left', 'Right']) {
        const R = S === 'Right', an = v(R ? k.ankR : k.ankL), toe = v(R ? k.toeR : k.toeL), heel = v(R ? k.heelR : k.heelL); an.y += (ankleH - D.ankle) * SCALE;
        limb(S, 'UpperLeg', 'LowerLeg', 'Foot', an, v(R ? k.kneeR : k.kneeL), L.th, L.sh, fL);
        const fd = toe.clone().sub(heel), pt = R ? k.pitchR : k.pitchL; fd.y = 0; fd.normalize().multiplyScalar(Math.cos(pt)); fd.y = -Math.sin(pt); aim(S + 'Foot', fd, UP);
      }
      model.updateMatrixWorld(true);
      // ракетка — в кулаке, но смотрит туда же, куда игровая
      const hb = at('RightHand').clone().add(hands.Right.off.clone().multiplyScalar(SCALE).applyQuaternion(gripQ));
      rk.position.copy(hb); basis(v(k.rHead).sub(hb), v(k.face), rk.quaternion);
    }

    let key = '';
    function tint(color, accent) {
      const kk = color + accent; if (kk === key) return; key = kk;
      u.tA.value.set(color); u.tB.value.set(accent); rk.userData.frame.color.set(color);
      const g = nc.getContext('2d'); g.clearRect(0, 0, 512, 256); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      const txt = String(number); for (const x of [128, 384]) { g.font = `900 ${txt.length > 1 ? 150 : 190}px "Unbounded", "Arial Black", sans-serif`; g.lineWidth = 20; g.strokeStyle = accent; g.strokeText(txt, x, 136, 220); g.fillStyle = '#fff'; g.fillText(txt, x, 136, 220); }
      nt.needsUpdate = true;
    }
    return { root, pose, tint, meshes, bones, id, head: ah, dispose() {   // геометрия и текстуры героя общие (files), чистим только своё
      for (const m of [bodyM, gearM, hairM, numM]) m.dispose(); nt.dispose(); if (ah) ah.dispose(); for (const l of lines) l.material.dispose();
      model.traverse(o => { if (o.isSkinnedMesh) o.skeleton.dispose(); });
      rk.traverse(o => { if (o.isMesh) { o.geometry.dispose(); if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
    } };
  }
  return { load, create };
}
