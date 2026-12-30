/**
 * game.js — оркестратор матча (без DOM: работает и в браузере, и в Node).
 *
 * Связывает правила (rules.js), физику (physics.js), игроков (player.js),
 * удары (shots.js) и ИИ (ai.js). Рендер/звук/UI только подписываются
 * на события через game.on(name, fn) и читают состояние — ничего не меняют.
 *
 * Фазы: 'idle' → 'serve' → 'rally' → 'point' → ('gameBreak') → 'serve' … → 'over'.
 *
 * События (payload):
 *   'serveReady' {serverId}           — подающий готов (человек может подавать)
 *   'serve'      {player, type}
 *   'hit'        {player, type, quality, timing, speed, jump, lunge, target}
 *   'whiff'      {player}
 *   'net'        {x, y, z}              — волан ударился в сетку
 *   'cord'       {x, y, z}              — волан задел трос и перевалился, игра идёт
 *   'land'       {x, y, in}
 *   'point'      {winner, reason, score, games, result}
 *   'game'       {winner, games, gameScores}
 *   'sides'      {teamSides}
 *   'matchOver'  {winner, games, gameScores}
 *   'special'    {player, type}         — коронный удар (сразу после 'hit'; только матчи с ИИ)
 *   'energyFull' {player}               — коронный удар заряжен
 *
 * Публичный API (не менять сигнатуры):
 *   createGame(opts) -> Game
 *   game.startMatch(opts)       opts: {mode, difficulty, format, assist, characters, seed, humans}
 *   game.step(dt)               один тик симуляции (dt = PHYSICS.DT)
 *   game.setHumanMove(mx, my)   мировое направление движения человека (|v| ≤ 1)
 *   game.humanShot(type, aimY)  type: 'smart'|'clear'|'smash'|'smashdrop'|'drop'|'net'|'drive'|'lift'; aimY: -1..1 | null
 *       Нажатие буферизуется (HUMAN_HOLD): если волан ещё далеко, удар начнётся сам
 *       в нужный кадр; если так и не долетит — честный промах с событием 'whiff'.
 *   game.retypeHumanShot(type, aimY) — уточнить тип ещё не выполненного удара (свайп после тапа)
 *   game.humanReach             — {t, x, y, z, armed} ближайший контакт человека (для индикатора тайминга) | null
 *   game.cfg.assistStrength     — 'off'|'light'|'strong'|'auto' (auto: новичок — strong, иначе light)
 *   game.forceAI(bool)          ИИ управляет и человеческим слотом (для тестов/демо)
 *   game.on(name, fn) / game.off(name, fn)
 *   game.snapshot()             плоский объект состояния для тестов
 *   game.human                  игрок-человек (или null)
 *
 * Сетевые хуки (онлайн, src/net/*; добавлены, старое поведение не меняют):
 *   startMatch opts.controllers — ['human'|'remote'|'ai', ...] по id игрока (иначе — как раньше: humans);
 *     'remote' — человек на другом устройстве: движение и удары приходят по сети;
 *   startMatch opts.names       — {id: ник} — подписи игроков вместо имён героев;
 *   game.setRemoteInput(id, mx, my, speedMul) — движение удалённого игрока (автобег уже учтён у него);
 *   game.remoteShot(id, type, aimY, at)       — нажатие удалённого игрока; at — время симуляции нажатия
 *     (≤ game.time; разница засчитывается как ожидание в буфере — та же оценка тайминга, что и локально);
 *   game.remoteRetype(id, type, aimY)
 *   game.setController(id, 'ai'|'remote'|'human') — например, друг отключился → ИИ;
 *   game.onPreStep = fn(game, dt) — вызывается в начале каждого тика (после game.time += dt);
 *   game.lastLaunch — {t, id, hits} последний вылет волана (для сети).
 */
import { PHYSICS, PLAYER, FLOW, TIMING, MATCH_FORMATS, DIFFICULTY, COURT, CHARACTER_ORDER, DOUBLES_MOD, ENERGY, SPECIALS } from './config.js';
import { createShuttle, stepShuttle, predictLanding, predictTrajectory } from './physics.js';
import { createMatch, servingInfo, awardRally, judgeLanding, serviceBox, halfWidth } from './rules.js';
import { createPlayer, updatePlayer, placePlayer, cancelSwing, resolveShotType, requestSwing, findContact } from './player.js';
import { planShot } from './shots.js';
import { createBrain, updateBrain, chooseServe, interceptPlan, specialShot } from './ai.js';

/** Базовая вероятность грубой ошибки человека (растёт при плохом тайминге/давлении). */
const HUMAN_BLUNDER = 0.06;
/** Сколько нажатие человека может ждать в буфере сверх TIMING.BUFFER, с. */
const HUMAN_HOLD = 0.36;
/** Сила автобега: [без джойстика, доля подмешивания при зажатом джойстике]. */
const ASSIST_LEVELS = { off: [0, 0], light: [0.75, 0.22], strong: [1, 0.45] };
/** Замах подачи: от решения подать до вылета волана, с (чтобы движение ракетки шло раньше вылета). */
const SERVE_WINDUP = 0.16;
/** Горизонт индикатора тайминга, с. */
const REACH_HORIZON = 0.75;

/** Детерминированный ГПСЧ (mulberry32). */
export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Человек управляет игроком (локально или по сети). */
export const isHumanCtl = p => !!p && (p.controller === 'human' || p.controller === 'remote');
function newCtl() { return { mx: 0, my: 0, sm: 1, pendingShot: null, reach: null, pressure: 1 }; }

const DEFAULTS = {
  mode: 'singles', difficulty: 'amateur', format: 'quick', assist: true, assistStrength: 'auto',
  humans: 1, characters: null, seed: 0,
};

export function createGame(opts = {}) {
  const listeners = new Map();
  const game = {
    cfg: { ...DEFAULTS },
    match: null,
    players: [],
    brains: [],
    shuttle: createShuttle(),
    phase: 'idle',
    phaseTimer: 0,
    time: 0,
    paused: false,
    rally: { lastType: null, lastTarget: null, lastHitter: -1, shots: [] },
    stats: null,
    serveInfo: null,
    human: null,
    aiControlsHuman: false,
    humanInput: { mx: 0, my: 0, active: false },
    _lc: newCtl(),          // управление локального человека (pendingShot/humanReach/humanPressure)
    remote: {},             // id → управление удалённого человека
    onPreStep: null,
    lastLaunch: null,
    get pendingShot() { return game._lc.pendingShot; },
    set pendingShot(v) { game._lc.pendingShot = v; },
    get humanReach() { return game._lc.reach; },
    set humanReach(v) { game._lc.reach = v; },
    get humanPressure() { return game._lc.pressure; },
    set humanPressure(v) { game._lc.pressure = v; },
    lastPoint: null,
    rng: Math.random,

    on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => game.off(name, fn); },
    off(name, fn) { listeners.get(name)?.delete(fn); },
    emit(name, payload) { const s = listeners.get(name); if (s) for (const fn of s) { try { fn(payload, game); } catch (e) { console.error(e); } } },

    startMatch(o = {}) { startMatch(game, o); return game; },
    step(dt = PHYSICS.DT) { step(game, dt); },
    setHumanMove(mx, my, held) {
      const hi = game.humanInput;
      hi.mx = mx; hi.my = my;
      hi.mag = Math.min(1, Math.hypot(mx, my));
      // held — палец на джойстике (даже в мёртвой зоне): игрок управляет сам.
      hi.active = hi.mag > 0.02 || !!held;
    },
    humanShot(type = 'smart', aimY = null) {
      if (type === 'special' && !(game.human && game.specialReady(game.human))) type = 'smart';   // не заряжен — обычный удар, а не промах
      // Повторное нажатие, пока удар ждёт в буфере, не сбрасывает время первого
      // (иначе «долбёжка» давала бы идеальный тайминг), а только уточняет удар.
      const ps = game.pendingShot;
      if (ps && game.time - ps.at < HUMAN_HOLD + TIMING.BUFFER) { ps.type = type; if (aimY != null) ps.aimY = aimY; return; }
      game.pendingShot = { type, aimY, at: game.time };
    },
    retypeHumanShot(type, aimY = null) {
      const ps = game.pendingShot;
      if (ps) { ps.type = type; if (aimY != null) ps.aimY = aimY; return true; }
      const w = game.human && game.human.swing;
      if (w && !w.done) { w.type = type; if (aimY != null) w.aimY = aimY; return true; }
      return false;
    },
    setRemoteInput(id, mx, my, sm = 1) {
      const c = game.remote[id]; if (!c) return;
      c.mx = +mx || 0; c.my = +my || 0; c.sm = Number.isFinite(sm) ? sm : 1;
    },
    remoteShot(id, type = 'smart', aimY = null, at = game.time) {
      const c = game.remote[id]; if (!c) return;
      const ps = c.pendingShot;
      if (ps && at - ps.at < HUMAN_HOLD + TIMING.BUFFER) { ps.type = type; if (aimY != null) ps.aimY = aimY; return; }
      c.pendingShot = { type, aimY, at: Math.min(at, game.time) };
    },
    remoteRetype(id, type, aimY = null) {
      const c = game.remote[id]; if (!c) return false;
      if (c.pendingShot) { c.pendingShot.type = type; if (aimY != null) c.pendingShot.aimY = aimY; return true; }
      const p = game.players[id], w = p && p.swing;
      if (w && !w.done) { w.type = type; if (aimY != null) w.aimY = aimY; return true; }
      return false;
    },
    setController(id, kind) {
      const p = game.players[id]; if (!p || p.controller === kind) return;
      p.controller = kind;
      if (kind === 'remote') game.remote[id] = game.remote[id] || newCtl(); else delete game.remote[id];
      if (kind === 'human') game.human = p; else if (game.human === p) game.human = null;
      const human = isHumanCtl(p);
      game.brains[id] = createBrain(p, { difficulty: human ? 'legend' : game.cfg.difficulty, role: human ? (game.aiControlsHuman ? 'ai' : 'assist') : 'ai' });
      if (game.cfg.mode === 'doubles') { const b = game.brains[id]; b.diff = { ...b.diff, blunder: b.diff.blunder * DOUBLES_MOD.blunder, wrongFoot: b.diff.wrongFoot * DOUBLES_MOD.wrongFoot }; }
      p.speedMul = 1;
    },
    forceAI(on = true) {
      game.aiControlsHuman = !!on;
      for (const b of game.brains) if (isHumanCtl(b.player)) b.role = on ? 'ai' : 'assist';
    },
    /** Коронные удары есть в этом матче (в онлайне — нет). */
    get specials() { return !game.cfg.online && !Array.isArray(game.cfg.controllers); },
    specialReady(p) { return game.specials && p.energy >= 1 && !(game.cfg.training && p !== game.human); },
    snapshot() { return snapshot(game); },
  };
  if (opts && Object.keys(opts).length) startMatch(game, opts);
  return game;
}

function startMatch(game, o) {
  const cfg = game.cfg = { ...DEFAULTS, ...o };
  const fmt = typeof cfg.format === 'string' ? MATCH_FORMATS[cfg.format] : cfg.format;
  cfg.formatObj = fmt || MATCH_FORMATS.quick;
  if (!DIFFICULTY[cfg.difficulty]) cfg.difficulty = 'amateur';
  game.rng = makeRng(cfg.seed || (Date.now() & 0xffffffff));
  game.match = createMatch({ mode: cfg.mode, format: cfg.formatObj, firstServer: cfg.firstServer ?? 0 });
  const perTeam = cfg.mode === 'doubles' ? 2 : 1;
  const chars = cfg.characters || pickCharacters(game, perTeam * 2);
  game.players = [];
  let id = 0;
  for (let team = 0; team < 2; team++) {
    for (let idx = 0; idx < perTeam; idx++) {
      const human = team === 0 && idx === 0 && cfg.humans > 0;
      const ctl = Array.isArray(cfg.controllers) ? (cfg.controllers[id] || 'ai') : human ? 'human' : 'ai';
      const p = createPlayer({ id, team, idx, character: chars[id], controller: ctl });
      if (cfg.names && typeof cfg.names[id] === 'string' && cfg.names[id]) p.name = cfg.names[id];
      game.players.push(p); id++;
    }
  }
  game.human = game.players.find(p => p.controller === 'human') || null;
  game.remote = {};
  for (const p of game.players) if (p.controller === 'remote') game.remote[p.id] = newCtl();
  game._lc = newCtl();
  game.lastLaunch = null;
  game.brains = game.players.map(p => createBrain(p, {
    difficulty: isHumanCtl(p) ? 'legend' : p.team === 0 && !Array.isArray(cfg.controllers) ? partnerDifficulty(cfg.difficulty) : cfg.difficulty,
    role: isHumanCtl(p) ? (game.aiControlsHuman ? 'ai' : 'assist') : 'ai',
  }));
  if (cfg.mode === 'doubles') {
    for (const b of game.brains) b.diff = { ...b.diff, blunder: b.diff.blunder * DOUBLES_MOD.blunder, wrongFoot: b.diff.wrongFoot * DOUBLES_MOD.wrongFoot };
  }
  game.stats = { rallies: [], faults: { out: 0, net: 0, serveFault: 0 }, winners: 0, shots: {}, perfect: 0, hits: 0, whiffs: 0, points: [0, 0] };
  game.time = 0;
  game.lastPoint = null;
  game.humanReach = null;
  game.humanPressure = 1;
  enterServe(game);
}

/** Напарник человека — на ступень сильнее выбранной сложности соперников не бывает слабее «Любителя». */
function partnerDifficulty(d) {
  return d === 'novice' ? 'amateur' : d;
}

function pickCharacters(game, n) {
  const arr = CHARACTER_ORDER.slice();
  // человек — первый в списке, соперники случайно
  const out = [arr.shift()];
  while (out.length < n) out.push(arr.splice(Math.floor(game.rng() * arr.length), 1)[0]);
  return out;
}

function enterServe(game) {
  const m = game.match;
  const s = servingInfo(m);
  game.serveInfo = s;
  game.phase = 'serve';
  clearShots(game);
  game.serveQueued = null;
  game.rally = { lastType: null, lastTarget: null, lastHitter: -1, shots: [], special: null };
  const sh = game.shuttle;
  Object.assign(sh, createShuttle());
  for (const p of game.players) {
    cancelSwing(p);
    p.reachBonus = 0;
    p.side = m.teamSides[p.team];
    p.frozen = true;
    p.input.mx = p.input.my = 0;
  }
  for (const b of game.brains) { b.plan = null; b.seenHits = -1; b.reactLeft = 0; }
  const server = teamPlayer(game, s.serverTeam, s.serverIdx);
  const receiver = teamPlayer(game, s.receiverTeam, s.receiverIdx);
  placePlayer(server, s.serverPos.x, s.serverPos.y);
  placePlayer(receiver, s.receiverPos.x, s.receiverPos.y);
  if (m.mode === 'doubles') {
    const sp = teamPlayer(game, s.serverTeam, 1 - s.serverIdx);
    const rp = teamPlayer(game, s.receiverTeam, 1 - s.receiverIdx);
    placePlayer(sp, s.serverSide * 4.3, -s.serverPos.y * 1.6);
    placePlayer(rp, s.receiverSide * 4.4, -s.receiverPos.y * 1.1);
  }
  server.action = 'serve';
  holdShuttle(game, server);
  const humanServes = isHumanCtl(server) && !game.aiControlsHuman;
  game.phaseTimer = humanServes ? TIMING.SERVE_CLOCK : lerp(FLOW.AI_SERVE_DELAY[0], FLOW.AI_SERVE_DELAY[1], game.rng());
  game.emit('serveReady', { serverId: server.id, human: humanServes && server === game.human });
}

/** Подача с коротким замахом снизу: вылет волана — в момент контакта (swing.contactAt). */
function queueServe(game, p, type, aimY) {
  game.serveQueued = { type, aimY };
  p.swing = {
    type, aimY, t: 0, contactAt: SERVE_WINDUP, contact: null, quality: 0.9, timing: 'perfect',
    kind: 'underhand', jump: false, lunge: false, done: false, serve: true, pressure: 1,
  };
  p.action = 'swing';
}

function holdShuttle(game, p) {
  const sh = game.shuttle;
  sh.state = 'held';
  sh.x = p.x - p.side * 0.35;
  sh.y = p.y + 0.15 * p.side;
  sh.z = PLAYER.SERVE_Z;
  sh.vx = sh.vy = sh.vz = 0;
}

function clearShots(game) {
  game._lc.pendingShot = null;
  for (const k in game.remote) game.remote[k].pendingShot = null;
}

/** Управление человеком-игроком p: локальное или удалённое. */
function ctlOf(game, p) {
  return p.controller === 'remote' ? game.remote[p.id] : game._lc;
}

function teamPlayer(game, team, idx) {
  return game.players.find(p => p.team === team && p.idx === idx);
}

function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function brainOf(game, p) { return game.brains[p.id]; }

/** Подача: цель внутри диагональной зоны приёма. */
function doServe(game, type, aimY) {
  const s = game.serveInfo;
  const server = teamPlayer(game, s.serverTeam, s.serverIdx);
  const box = serviceBox(game.match, s);
  const sh = game.shuttle;
  const r = s.receiverSide;
  const ySign = Math.sign(box.yMin + box.yMax);
  const hw = halfWidth(game.match);
  if (type !== 'serveShort' && type !== 'serveLong') type = type === 'clear' || type === 'lift' ? 'serveLong' : 'serveShort';
  let ty;
  if (aimY != null) ty = ySign * lerp(0.3, hw - 0.35, Math.min(1, Math.abs(aimY)));
  else ty = type === 'serveShort' ? ySign * 0.45 : ySign * hw * 0.45;
  const depth = type === 'serveShort' ? COURT.SHORT_SERVICE + 0.3 : (game.match.mode === 'doubles' ? COURT.DOUBLES_LONG_SERVICE - 0.3 : COURT.HALF_LENGTH - 0.45);
  const target = { x: r * depth, y: ty };
  const brain = brainOf(game, server);
  const isAI = !isHumanCtl(server) || game.aiControlsHuman;
  const aimError = isAI ? brain.diff.aimError * 0.5 : 0.12;
  const plan = planShot({
    type, from: { x: sh.x, y: sh.y, z: sh.z }, side: server.side, target, mode: game.match.mode,
    quality: 0.9, stats: server.stats, aimError, rng: game.rng,
    netClear: type === 'serveShort' ? 0.12 + (isAI ? brain.diff.netClearBonus * 0.5 : 0.05) : undefined,
  });
  if (!plan) return;
  let { vx, vy, vz } = plan.launch;
  if (isAI && game.rng() < brain.diff.blunder * 0.5) {
    const f = game.rng() < 0.5 ? 0.85 : 1.1; vx *= f; vy *= f; vz *= f;
  }
  launch(game, server, vx, vy, vz, plan.type, plan.target);
  sh.isServe = true;
  for (const p of game.players) p.frozen = false;
  server.action = 'recover'; server.actionTimer = 0.25;
  server.lastSwing = { type: plan.type, kind: 'underhand', t: 0, quality: 0.9, timing: 'perfect' };
  game.phase = 'rally';
  game.emit('serve', { player: server, type: plan.type });
  game.emit('hit', { player: server, type: plan.type, quality: 0.9, timing: 'perfect', speed: plan.launch.speed, target: plan.target, serve: true });
}

function launch(game, p, vx, vy, vz, type, target) {
  const sh = game.shuttle;
  sh.vx = vx; sh.vy = vy; sh.vz = vz;
  sh.state = 'flight';
  sh.netHit = false;
  sh.lastHitTeam = p.team;
  sh.lastHitter = p.id;
  sh.hits++;
  sh.isServe = false;
  game.lastLaunch = { t: game.time, id: p.id, hits: sh.hits };
  game.rally.lastType = type;
  game.rally.lastTarget = target;
  game.rally.lastHitter = p.id;
  game.rally.lastHitAt = game.time;
  game.rally.shots.push(type);
  game.stats.shots[type] = (game.stats.shots[type] || 0) + 1;
}

/** Умное направление для человека, если не задано: подальше от соперника. */
function smartAim(game, p) {
  const opp = game.players.filter(q => q.team !== p.team);
  const hw = halfWidth(game.match);
  const oy = opp.reduce((a, q) => a + q.y, 0) / opp.length;
  // Удалённый игрок предсказывает свой удар у себя — выбор без случайности (иначе его волан «перепрыгнет»).
  if (p.controller === 'remote' && Math.abs(oy) < 0.3) return Math.abs(oy) > 0.05 ? -Math.sign(oy) * 0.7 : (game.shuttle.hits & 1 ? -0.7 : 0.7);
  return Math.abs(oy) < 0.3 ? (game.rng() < 0.5 ? -0.7 : 0.7) : -Math.sign(oy) * Math.min(1, 0.55 + Math.abs(oy) / hw * 0.4);
}

function doHit(game, p) {
  const sh = game.shuttle;
  const w = p.swing;
  const side = p.side;
  const dist = Math.hypot(sh.x - p.x, sh.y - p.y);
  const okState = sh.state === 'flight' && sh.lastHitTeam !== p.team && Math.sign(sh.x) === side;
  const okReach = dist <= (PLAYER.REACH + PLAYER.LUNGE_REACH) * 1.15 + 0.15 + p.reachBonus && sh.z >= PLAYER.REACH_LOW * 0.5 && sh.z <= PLAYER.REACH_HIGH + PLAYER.JUMP_REACH + 0.15;
  p.reachBonus = 0;
  if (!okState || !okReach) {
    w.whiff = true;
    game.stats.whiffs++;
    game.emit('whiff', { player: p });
    return;
  }
  const isAI = !isHumanCtl(p) || game.aiControlsHuman;
  const brain = brainOf(game, p);
  const c = { x: sh.x, y: sh.y, z: sh.z };
  const sp = w.type === 'special' && game.specialReady(p) ? specialShot(p, c) : null;
  const type = sp ? sp.type : resolveShotType(w.type === 'special' ? 'smart' : w.type, c, side);
  const aimY = w.aimY ?? smartAim(game, p);
  const diff = brain.diff;
  // Давление: быстрый входящий волан, удар на бегу, низкий контакт — хуже качество.
  const vin = Math.hypot(sh.vx, sh.vy, sh.vz);
  const pv = Math.hypot(p.vx, p.vy);
  let q = w.quality * (w.pressure ?? 1);
  q *= 1 - clamp((vin - 9) / 40, 0, 0.45);
  q *= 1 - clamp((pv - 2.2) / 8, 0, 0.25);
  if (c.z < 0.45) q *= 0.85;
  if (sp) q = 1;
  w.pressureQuality = q;
  const plan = planShot({
    type, from: c, side, aimY, mode: game.match.mode,
    quality: q, stats: p.stats,
    aimError: sp ? 0.08 : isAI ? diff.aimError : 0.2,
    netClear: sp ? sp.netClear : isAI ? netClearFor(type, diff) : undefined,
    target: sp && sp.depth ? { x: -side * sp.depth, y: Math.max(-1, Math.min(1, aimY * 1.3)) * halfWidth(game.match) * 0.84 } : undefined,
    apex: sp ? sp.apex : undefined, boost: sp ? sp.boost : undefined,
    rng: game.rng,
  });
  if (!plan) { w.whiff = true; game.stats.whiffs++; game.emit('whiff', { player: p }); return; }
  let { vx, vy, vz } = plan.launch;
  // Грубая ошибка: недобор (в сетку) или перебор (в аут). Чаще при плохом тайминге.
  const blunderP = (isAI ? diff.blunder : HUMAN_BLUNDER) * (0.4 + 2.5 * (1 - q));
  if (!sp && game.rng() < blunderP) {
    const short = plan.type === 'net' || plan.type === 'drop' || game.rng() < 0.5;
    const f = short ? 0.72 + game.rng() * 0.12 : 1.08 + game.rng() * 0.08;
    vx *= f; vy *= f; vz *= f;
    if (!short) vy += (game.rng() - 0.5) * 3;
  }
  launch(game, p, vx, vy, vz, plan.type, plan.target);
  game.rally.special = sp;
  if (sp) p.energy = 0;
  else addEnergy(game, p, w.timing === 'perfect' ? ENERGY.PERFECT : ENERGY.HIT);
  updateHumanPressure(game);
  game.stats.hits++;
  if (w.timing === 'perfect') { game.stats.perfect++; p.perfects++; }
  w.resolvedType = plan.type;
  game.emit('hit', { player: p, type: plan.type, quality: q, timing: w.timing, speed: plan.launch.speed, jump: w.jump, lunge: w.lunge, target: plan.target, asked: w.type });
  if (sp) game.emit('special', { player: p, type: plan.type });
}

/** Заряд коронного удара; выносливые копят быстрее. */
function addEnergy(game, p, v) {
  if (!game.specials || p.energy >= 1) return;
  const ai = !isHumanCtl(p) || game.aiControlsHuman;
  p.energy = Math.min(1, p.energy + v * (0.4 + 0.75 * p.stats.stamina) * (ai ? ENERGY.AI_MUL : 1));
  if (p.energy >= 1) game.emit('energyFull', { player: p });
}

/**
 * Давление на человека считается так же, как у ИИ: запас времени до лучшей
 * точки перехвата при типичной реакции человека (0.2 с).
 */
function updateHumanPressure(game) {
  let traj = null;
  for (const h of game.players) {
    if (!isHumanCtl(h) || game.shuttle.lastHitTeam === h.team) continue;
    traj = traj || predictTrajectory(game.shuttle, 4, 1);
    const pl = interceptPlan(h, traj, 0.2, game);
    const c = ctlOf(game, h); if (c) c.pressure = Math.max(0.4, Math.min(1, 0.45 + (pl ? pl.maxSlack : 0) * 2.2));
  }
}

function netClearFor(type, diff) {
  const base = { drop: 0.18, net: 0.07, drive: 0.22, smash: 0.18, serveShort: 0.12 }[type];
  return base == null ? undefined : base + diff.netClearBonus;
}

function endRally(game, landing) {
  const sh = game.shuttle;
  const m = game.match;
  const j = judgeLanding(m, landing, sh.lastHitTeam, sh.isServe || sh.hits === 1, sh.netHit, game.serveInfo);
  game.emit('land', { x: landing.x, y: landing.y, in: j.reason === 'in' });
  const len = sh.hits;
  game.stats.rallies.push(len);
  if (j.reason === 'in') game.stats.winners++; else game.stats.faults[j.reason]++;
  game.stats.points[j.winner]++;
  const result = awardRally(m, j.winner);
  game.lastPoint = { winner: j.winner, reason: j.reason, rallyLength: len, x: landing.x, y: landing.y };
  for (const p of game.players) { if (p.swing) cancelSwing(p); if (p.team !== j.winner) addEnergy(game, p, ENERGY.POINT_LOST); }
  game.emit('point', { winner: j.winner, reason: j.reason, score: m.score.slice(), games: m.games.slice(), result, rallyLength: len });
  if (result.gameWon) game.emit('game', { winner: result.gameWinner, games: m.games.slice(), gameScores: m.gameScores.slice() });
  if (result.switchSides) game.emit('sides', { teamSides: m.teamSides.slice() });
  game.phase = 'point';
  game.phaseTimer = FLOW.POINT_PAUSE + (result.gameWon && !result.matchWon ? FLOW.GAME_PAUSE : 0);
  game.pendingResult = result;
}

function step(game, dt) {
  if (game.paused || game.phase === 'idle' || game.phase === 'over') return;
  game.time += dt;
  if (game.onPreStep) { try { game.onPreStep(game, dt); } catch (e) { console.error(e); } }
  const sh = game.shuttle;
  const ctx = { mode: game.cfg.mode, halfWidth: halfWidth(game.match) };

  if (game.phase === 'serve') {
    const s = game.serveInfo;
    const server = teamPlayer(game, s.serverTeam, s.serverIdx);
    const humanServes = isHumanCtl(server) && !game.aiControlsHuman;
    const sc = humanServes ? ctlOf(game, server) : null;
    game.phaseTimer -= dt;
    if (game.serveQueued) {
      clearShots(game);
    } else if (humanServes && sc) {
      if (sc.pendingShot) {
        const t = sc.pendingShot.type;
        // «Удар» — короткая подача, «Клир» (и смэш) — длинная.
        const type = t === 'clear' || t === 'lift' || t === 'smash' || t === 'smashdrop' ? 'serveLong' : 'serveShort';
        queueServe(game, server, type, sc.pendingShot.aimY);
        clearShots(game);
      } else if (game.phaseTimer <= 0) {
        queueServe(game, server, game.cfg.mode === 'doubles' ? 'serveShort' : 'serveLong', null);
      }
      for (const k in game.remote) if (game.remote[k] !== sc) game.remote[k].pendingShot = null;
      if (game._lc !== sc) game._lc.pendingShot = null;
    } else {
      clearShots(game); // нажатия во время чужой подачи не копим
      if (game.phaseTimer <= 0) queueServe(game, server, chooseServe(brainOf(game, server), game), null);
    }
    for (const p of game.players) {
      const ev = updatePlayer(p, dt, ctx);
      if (ev === 'contact' && p === server && game.serveQueued) {
        const q = game.serveQueued; game.serveQueued = null;
        doServe(game, q.type, q.aimY);
        if (game.phase === 'rally') return;
      }
    }
    if (sh.state === 'held') holdShuttle(game, server);
    return;
  }

  if (game.phase === 'point') {
    game.phaseTimer -= dt;
    for (const p of game.players) { p.input.mx *= 0.9; p.input.my *= 0.9; updatePlayer(p, dt, ctx); }
    stepShuttle(sh, dt);
    if (game.phaseTimer <= 0) {
      if (game.match.over) {
        game.phase = 'over';
        game.emit('matchOver', { winner: game.match.winner, games: game.match.games.slice(), gameScores: game.match.gameScores.slice() });
      } else enterServe(game);
    }
    return;
  }

  // --- rally ---
  for (const b of game.brains) {
    const p = b.player;
    if (p.controller === 'remote' && !game.aiControlsHuman) {
      const c = game.remote[p.id];
      p.input.mx = c.mx; p.input.my = c.my; p.speedMul = c.sm;   // автобег уже подмешан на устройстве игрока
      updateHumanShot(game, p, sh, c);
    } else if (p.controller === 'human' && !game.aiControlsHuman) {
      steerHuman(game, b, p, dt);
      updateHumanShot(game, p, sh, game._lc);
    } else {
      updateBrain(b, game, dt);
    }
  }
  for (const p of game.players) {
    const ev = updatePlayer(p, dt, ctx);
    if (ev === 'contact') doHit(game, p);
  }
  const ev = stepShuttle(sh, dt);
  if (ev === 'net' || ev === 'cord') game.emit(ev, { x: sh.x, y: sh.y, z: sh.z });
  if (sh.state === 'ground') endRally(game, { x: sh.x, y: sh.y });
}


/** Движение человека: джойстик + автобег (подмешивается, джойстик главнее). */
function steerHuman(game, b, p, dt) {
  const hi = game.humanInput;
  const lvl = assistLevel(game);
  if (!game.cfg.assist || (lvl[0] === 0 && lvl[1] === 0)) {
    p.input.mx = hi.mx; p.input.my = hi.my; p.speedMul = 1;
    return;
  }
  updateBrain(b, game, dt); // пишет p.input и speedMul автобега
  if (!hi.active) {
    p.input.mx *= lvl[0]; p.input.my *= lvl[0];
    return;
  }
  // Джойстик зажат: ручное управление на полной скорости + мягкая подсказка,
  // тем слабее, чем сильнее отклонён джойстик.
  const w = lvl[1] * (1 - hi.mag) * (1 - hi.mag);
  p.input.mx = hi.mx + (p.input.mx - hi.mx) * w;
  p.input.my = hi.my + (p.input.my - hi.my) * w;
  p.speedMul = 1;
}

function assistLevel(game) {
  let k = game.cfg.assistStrength || 'auto';
  if (k === 'auto') k = game.cfg.difficulty === 'novice' ? 'strong' : 'light';
  return ASSIST_LEVELS[k] || ASSIST_LEVELS.light;
}

/**
 * Удар человека с буфером: нажатие ждёт, пока волан войдёт в досягаемость,
 * и замах стартует в кадр, когда до контакта остаётся WINDUP. Тайминг
 * считается от момента нажатия (раннее нажатие — «рано», но не промах).
 */
function updateHumanShot(game, p, sh, ctl = game._lc) {
  const incoming = sh.state === 'flight' && sh.lastHitTeam !== p.team;
  const ps = ctl.pendingShot;
  if (!p.swing) p.reachBonus = ps && ps.type === 'special' ? SPECIALS[p.character].reach || 0 : 0;
  // Индикатор тайминга (через тик — дёшево).
  if (ctl !== game._lc) { /* индикатор тайминга удалённый игрок считает у себя */ }
  else if (incoming && !p.swing) {
    if (((game.time * 120) | 0) % 2 === 0 || !ctl.reach) {
      const c = findContact(p, sh, REACH_HORIZON);
      ctl.reach = c ? { t: c.t, x: c.x, y: c.y, z: c.z, at: game.time, armed: !!ps } : null;
    } else if (ctl.reach) ctl.reach.armed = !!ps;
  } else ctl.reach = null;
  if (!ps) return;
  const age = game.time - ps.at;
  const busy = p.swing || p.action === 'recover' || p.action === 'whiff';
  // Ещё восстанавливаемся после своего удара — нажатие ждёт в буфере (не теряется).
  if (busy) { if (age > HUMAN_HOLD + TIMING.BUFFER) ctl.pendingShot = null; return; }
  if (!incoming) {
    // Двойное нажатие сразу после своего удара/подачи — молча игнорируем.
    if (sh.lastHitter === p.id && game.time - (game.rally.lastHitAt ?? -9) < 0.45) { ctl.pendingShot = null; return; }
    // Волан не летит к нам — замах в пустоту (сразу, чтобы была обратная связь).
    if (sh.state === 'flight' || age > 0.15) humanWhiff(game, p, ps, ctl);
    return;
  }
  const c = findContact(p, sh, TIMING.BUFFER);
  const expired = age >= HUMAN_HOLD;
  if (c && (c.t <= TIMING.WINDUP + 0.005 || expired)) {
    ctl.pendingShot = null;
    const res = requestSwing(p, sh, ps.type, ps.aimY, { pressure: ctl.pressure ?? 1, human: true, pressAge: age });
    if (res.ok) game.emit('swing', { player: p, type: ps.type, delay: res.delay, timing: res.timing, buffered: age });
    return;
  }
  if (!c && expired) humanWhiff(game, p, ps, ctl);
}

function humanWhiff(game, p, ps, ctl = game._lc) {
  ctl.pendingShot = null;
  p.action = 'whiff';
  p.actionTimer = TIMING.WHIFF_RECOVER;
  p.lastSwing = { type: ps.type, kind: 'overhead', t: 0, whiff: true };
  game.stats.whiffs++;
  game.emit('whiff', { player: p });
}

function snapshot(game) {
  const m = game.match, sh = game.shuttle;
  return {
    phase: game.phase,
    time: +game.time.toFixed(3),
    mode: game.cfg.mode,
    difficulty: game.cfg.difficulty,
    score: m ? m.score.slice() : [0, 0],
    games: m ? m.games.slice() : [0, 0],
    gameScores: m ? m.gameScores.map(g => g.slice()) : [],
    serverTeam: m ? m.serverTeam : 0,
    teamSides: m ? m.teamSides.slice() : [-1, 1],
    over: m ? m.over : false,
    winner: m ? m.winner : null,
    rally: { hits: sh.hits, lastType: game.rally.lastType, shots: game.rally.shots.slice() },
    shuttle: { x: sh.x, y: sh.y, z: sh.z, vx: sh.vx, vy: sh.vy, vz: sh.vz, state: sh.state, lastHitTeam: sh.lastHitTeam },
    players: game.players.map(p => ({ id: p.id, team: p.team, idx: p.idx, name: p.name, controller: p.controller, x: p.x, y: p.y, z: p.z, action: p.action, side: p.side })),
    lastPoint: game.lastPoint,
    stats: game.stats ? JSON.parse(JSON.stringify(game.stats)) : null,
  };
}

export { predictLanding };
