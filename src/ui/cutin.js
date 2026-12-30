/**
 * ui/cutin.js — аниме-врезка коронного удара: портрет героя и название приёма.
 * createCutin(game) -> HTMLElement
 */
import { h } from './dom.js';
import { heroById } from './heroes.js';
import { portrait } from './portrait.js';

export function createCutin(game) {
  const el = h('div', { class: 'cutin', 'aria-hidden': 'true' });
  let timer = 0;
  game.on('special', ({ player: p }) => {
    const hero = heroById(p.character);
    const mine = p.team === (game.human ? game.human.team : 0);
    el.textContent = '';
    el.style.setProperty('--kit', p.color);
    el.append(h('div', { class: 'cutin-band' + (mine ? '' : ' foe') },
      portrait(p.character, { size: 128, mood: 'shout', color: p.color, accent: p.accent, flip: !mine }),
      h('span', {}, h('small', {}, hero.name), h('b', {}, hero.signature))));
    clearTimeout(timer);
    timer = setTimeout(() => { el.textContent = ''; }, 1150);
  });
  return el;
}
