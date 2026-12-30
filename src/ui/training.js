/**
 * ui/training.js — интерактивная тренировка: обычный матч с «Новичком» и цепочка заданий.
 * Задания засчитываются по событиям игры. createTraining({onDone}) -> {el, attach(game), trained()}
 */
import { loadControls } from '../controlsSettings.js';
import { loadJSON, saveJSON } from '../storage.js';
import { h } from './dom.js';

const KEY = 'volan.trained';
const is = (...t) => e => t.includes(e.type);
/** key/touch/swipe — тексты под способ управления; ok(e) — засчитать удар человека. */
const STEPS = [
  { title: 'Подача', n: 1, on: 'serve', ok: () => true, key: 'Нажмите пробел — короткая подача, J — длинная.', touch: 'Нажмите «Удар» — короткая подача, «Клир» — длинная.', swipe: 'Тап справа — короткая подача, свайп вверх — длинная.' },
  { title: 'Розыгрыш', n: 3, ok: () => true, key: 'Бегите к кружку на полу (WASD) и бейте пробелом.', touch: 'Бегите джойстиком к кружку на полу и жмите «Удар».', swipe: 'Бегите джойстиком к кружку на полу и бейте тапом.' },
  { title: 'Тайминг', n: 2, ok: e => e.timing === 'perfect', key: 'Бейте в миг, когда внешнее кольцо сойдётся с внутренним.', touch: 'Бейте в миг, когда внешнее кольцо сойдётся с внутренним.', swipe: 'Бейте в миг, когда внешнее кольцо сойдётся с внутренним.' },
  { title: 'Клир', n: 1, ok: is('clear', 'lift'), key: 'J отправляет волан высоко к задней линии — успеете вернуться в центр.', touch: '«Клир» отправляет волан высоко к задней линии.', swipe: 'Длинный свайп вверх отправляет волан к задней линии.' },
  { title: 'Атака', n: 1, ok: is('smash', 'drop'), key: 'K: по высокому волану — смэш, по низкому — укороченный.', touch: '«Смэш/Дроп»: по высокому волану — смэш, по низкому — укороченный.', swipe: 'Свайп вниз: по высокому волану — смэш, по низкому — укороченный.' },
  { title: 'Коронный удар', n: 1, on: 'special', ok: () => true, charge: true, key: 'Шкала полна! E — коронный удар вашего героя.', touch: 'Шкала полна! Жмите золотую кнопку «Коронный».', swipe: 'Шкала полна! Жмите золотую кнопку «Коронный».' },
];

export function createTraining({ onDone }) {
  const title = h('b'), text = h('span'), dots = h('i', { class: 'tr-dots' });
  const el = h('div', { class: 'training hidden', role: 'status', 'aria-live': 'polite' }, title, text, dots);
  let step = 0, got = 0, game = null, matchRef = null;

  function paint() {
    const s = STEPS[step];
    const mode = !matchMedia('(pointer: coarse)').matches ? 'key' : loadControls().touchMode === 'swipes' ? 'swipe' : 'touch';
    title.textContent = `${step + 1}/${STEPS.length}`;
    title.append(' ', h('span', {}, s.title));
    text.textContent = s[mode];
    dots.textContent = '●'.repeat(got) + '○'.repeat(s.n - got);
  }
  function hit(name, e) {
    const s = STEPS[step];
    if (!game.cfg.training || !s || e.player !== game.human || name !== (s.on || 'hit') || (name === 'hit' && e.serve) || !s.ok(e)) return;
    if (++got < s.n) { paint(); return; }
    step++; got = 0;
    if (step < STEPS.length) { if (STEPS[step].charge) game.human.energy = 1; paint(); return; }
    saveJSON(KEY, true);
    const ended = game.match;
    setTimeout(() => { if (game.match === ended && game.cfg.training) onDone(); }, 1500);
  }
  return {
    el,
    trained: () => loadJSON(KEY, false) === true,
    /** Показывать панель только поверх идущей тренировки. */
    show(on) { el.classList.toggle('hidden', !(on && game && game.cfg.training && step < STEPS.length)); },
    attach(g) {
      game = g;
      g.on('serveReady', () => { if (g.cfg.training && g.match !== matchRef) { matchRef = g.match; step = got = 0; paint(); el.classList.remove('hidden'); } });
      for (const n of ['serve', 'hit', 'special']) g.on(n, e => hit(n, e));
    },
  };
}
