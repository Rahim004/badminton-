/**
 * cup.js — «Кубок Волана»: лестница из пяти соперников (данные и прогресс, без DOM).
 *   STAGES                      — [{difficulty, points}]
 *   cupOpponent(i, myHero)      — id героя-соперника на этапе i (сам с собой игрок не встречается)
 *   loadCup() -> {stars:[0..3]} — лучший результат по этапам
 *   cupStage(cup) -> 0..5       — первый непройденный этап (5 — кубок взят)
 *   cupWon() -> bool
 *   starsFor({won, my, opp, points, perfect}) -> 0..3
 *   recordCup(i, stars) -> {cup, firstWin} — firstWin: кубок взят именно этим матчем
 */
import { loadJSON, saveJSON } from './storage.js';

const KEY = 'volan.cup';
const LADDER = ['niko', 'leo', 'kai', 'aya', 'mira', 'timur'];
export const PERFECT_GOAL = 5;
export const STAGES = [
  { difficulty: 'novice', points: 7 },
  { difficulty: 'amateur', points: 7 },
  { difficulty: 'amateur', points: 11 },
  { difficulty: 'pro', points: 11 },
  { difficulty: 'legend', points: 11 },
];

export function cupOpponent(i, myHero) { return LADDER.filter(id => id !== myHero)[i]; }

export function loadCup() {
  const raw = loadJSON(KEY, null);
  const stars = raw && Array.isArray(raw.stars) ? raw.stars : [];
  return { stars: STAGES.map((_, i) => Math.max(0, Math.min(3, Math.floor(+stars[i]) || 0))) };
}
export function cupStage(cup = loadCup()) { const i = cup.stars.indexOf(0); return i < 0 ? STAGES.length : i; }
export function cupWon() { return cupStage() === STAGES.length; }

/** ★ победа, ★ соперник набрал не больше половины очков, ★ PERFECT_GOAL идеальных ударов. */
export function starsFor({ won, opp, points, perfect }) {
  return won ? 1 + (opp <= points / 2 ? 1 : 0) + (perfect >= PERFECT_GOAL ? 1 : 0) : 0;
}

export function recordCup(i, stars) {
  const cup = loadCup(), before = cupStage(cup);
  cup.stars[i] = Math.max(cup.stars[i], stars);
  saveJSON(KEY, cup);
  return { cup, firstWin: before < STAGES.length && cupStage(cup) === STAGES.length };
}
