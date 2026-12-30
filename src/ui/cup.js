/**
 * ui/cup.js — экран «Кубок Волана». buildCupScreen(nav, {myHero, play(i)}) -> {el, open}
 */
import { DIFFICULTY } from '../config.js';
import { STAGES, PERFECT_GOAL, cupOpponent, cupStage, loadCup } from '../cup.js';
import { h, icon } from './dom.js';
import { heroById } from './heroes.js';
import { portrait } from './portrait.js';
import { topBar } from './profileScreens.js';

const QUOTES = {
  niko: 'План? Какой план? Просто бей!',
  leo: 'Я подожду. Ты ошибёшься первым.',
  kai: 'Сетка — моя. Даже не подходи.',
  aya: 'Смотри на ракетку. Нет, на другую.',
  mira: 'Держи ракетку крепче, сейчас будет громко.',
  timur: 'У меня нет слабых мест. Проверим твои.',
};

export function starRow(n) {
  return h('span', { class: 'stars', role: 'img', 'aria-label': `Звёзды: ${n} из 3` }, ...[1, 2, 3].map(i => h('i', { class: i <= n ? 'on' : '' }, '★')));
}

export function buildCupScreen(nav, { myHero, play }) {
  const body = h('div', { class: 'cup-body' });
  const el = h('div', { class: 'screen hidden', id: 'cup' }, h('div', { class: 'sheet' }, topBar('Кубок Волана', () => nav.go('menu')), body));
  function open() {
    const cup = loadCup(), cur = cupStage(cup);
    body.textContent = '';
    body.append(h('p', { class: 'note' }, cur === STAGES.length ? 'Кубок ваш! Соберите все звёзды — или защитите титул.' : 'Пять соперников, каждый со своим характером и коронным ударом. Победа открывает следующего.'));
    STAGES.forEach((st, i) => {
      const hero = heroById(cupOpponent(i, myHero()));
      const locked = i > cur;
      const row = h('button', { class: 'cup-row' + (i === cur ? ' cur' : ''), type: 'button', 'data-stage': String(i), disabled: locked, style: `--kit:${hero.color}`, onclick: () => play(i) },
        h('span', { class: 'cup-bust' }, portrait(hero.id, { size: 64 })),
        h('span', { class: 'cup-info' }, h('b', {}, hero.name),
          h('span', { class: 'cup-meta' }, h('span', {}, hero.role), h('span', {}, DIFFICULTY[st.difficulty].label), h('span', {}, `до ${st.points}`)),
          i === cur ? h('em', {}, QUOTES[hero.id]) : null),
        locked ? h('span', { class: 'cup-lock' }, 'Закрыто') : i === cur ? icon('play') : starRow(cup.stars[i]));
      body.append(row);
    });
    body.append(h('p', { class: 'note' }, `Звёзды: победа, соперник набрал не больше половины очков, ${PERFECT_GOAL} идеальных ударов.`));
  }
  return { el, open };
}
