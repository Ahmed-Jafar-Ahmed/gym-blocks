import type { Load } from '../model';
import { MUSCLES, MUSCLE_IDS, type Muscle } from '../muscles';
import { h, s } from './dom';

// Right half of the body, measured from the center line; the left half is mirrored. Heights run 0 to 250.
type Shape = [Muscle | null, string];
const SHARED: Shape[] = [
  [null, 'M0,5 Q11,5 11,18 Q11,32 0,36 Z'], // head
  [null, 'M33,135 L39,135 Q42,143 38,149 L34,148 Z'], // hand
  ['sidedelts', 'M31.5,47.5 Q40,50 40.5,61 L38.5,70 L34.5,68.5 Q34,57 31.5,47.5 Z'],
  ['forearms', 'M30,99 L39,100 Q42,114 39,132 L33,132 Q28,115 30,99 Z'],
];
const FRONT: Shape[] = [
  ...SHARED,
  [null, 'M0,38 L6,38 L8,43 L19,46 L0,47 Z'], // neck
  ['frontdelts', 'M21.5,47 L29.5,47 Q32,57 32.5,68 Q27.5,64 25,57 Z'],
  ['upperchest', 'M1.5,50 L19,50 Q23,54 24,59.5 Q13,62 1.5,61 Z'],
  ['lowerchest', 'M1.5,63 Q13,64 24.7,61.5 Q25,70 19,75 Q14,78 9,78 Q3,78 1.5,74 Z'],
  ['biceps', 'M27,71 L37,73 Q41,85 38,96 L30,95 Q26,84 27,71 Z'],
  ['abs', 'M1.5,81 L9,81 Q13,81 13,85 L12,112 Q9,124 1.5,129 Z'],
  ['obliques', 'M16,80 L24,73 Q24,89 21,99 L23,111 L15,116 Z'],
  ['quads', 'M14,121 L24,115 Q31,135 28,160 Q26,174 22,180 L11,180 Q4,158 3,134 Z'],
  [null, 'M11,184 L22,184 Q27,203 21,234 L13,234 Q8,208 11,184 Z'], // shin
  [null, 'M13,238 L21,238 L25,246 L12,246 Z'], // foot
];
const BACK: Shape[] = [
  ...SHARED,
  ['reardelts', 'M21.5,47 L29.5,47 Q32,57 32.5,68 Q27.5,64 25,57 Z'],
  ['traps', 'M1.5,38 L6,38 L8,43 L19.5,47 L21,50.5 Q13,54 8.5,63 L1.5,73 Z'],
  ['midback', 'M21.8,52.5 L23,60 Q17,70 5,84 L1.5,88 L1.5,76 L10.3,64.5 Q14.5,56 21.8,52.5 Z'],
  ['triceps', 'M27,71 L37,73 Q41,85 38,96 L30,95 Q26,84 27,71 Z'],
  ['lats', 'M23.5,65 L25,73 Q25,90 19,105 L5,92 Q5,88 10,83 Z'],
  ['lowerback', 'M1.5,92 L4,95 L17,108 L18,116 L1.5,119 Z'],
  ['glutes', 'M1.5,123 L20,119 Q28,127 26,143 Q16,151 1.5,145 Z'],
  ['hamstrings', 'M4,151 Q16,154 27,148 Q29,165 23,182 L11,182 Q5,168 4,151 Z'],
  ['calves', 'M10,187 L23,187 Q28,203 22,222 L13,222 Q7,203 10,187 Z'],
  [null, 'M14,226 L20,226 L23,246 L12,246 Z'], // heel
];

// Tuned to a usual week of 9 to 12 sets per muscle: that already looks deep, and past 15 it glows.
const LEVELS = ['None', '1–4', '5–8', '9–15', '16+'];
const level = (sets: number) => (sets <= 0 ? 0 : sets < 5 ? 1 : sets < 9 ? 2 : sets <= 15 ? 3 : 4);
const round = (n: number) => String(Math.round(n * 10) / 10);

/** Front and back figures colored by sets. Tap a muscle, on the figure or in the list, to see what trained it. */
export function muscleMap(load: Partial<Record<Muscle, Load>>, picked: Muscle | null, onPick: (m: Muscle) => void): HTMLElement {
  const sets = (x: Muscle) => load[x]?.sets ?? 0;
  const ranked = [...MUSCLE_IDS].sort((a, b) => sets(b) - sets(a));
  let now = picked ?? ranked[0];

  const readout = h('div', { class: 'readout', 'aria-live': 'polite' });
  const from = h('p', { class: 'muted from' });
  const pick = (x: Muscle) => {
    now = x;
    onPick(x);
    paint();
  };
  const figure = (shapes: Shape[], label: string) => {
    const half = (flip: boolean) => s('g', flip ? { transform: 'scale(-1 1)' } : {},
      // the same shapes with a thick outline underneath make the silhouette
      s('g', { class: 'skin' }, ...shapes.map(([, d]) => s('path', { d }))),
      ...shapes.filter(([x]) => x).map(([x, d]) => {
        const p = s('path', { d, class: `muscle l${level(sets(x!))}`, 'data-m': x! });
        p.addEventListener('click', () => pick(x!));
        return p;
      }));
    return h('div', {}, s('svg', { viewBox: '-46 0 92 252', 'aria-hidden': 'true' }, half(false), half(true)) as unknown as Node, h('span', {}, label));
  };
  const list = h('div', { class: 'muscles' }, ...ranked.map((x) =>
    h('button', { 'data-m': x, onclick: () => pick(x) }, h('i', { class: `l${level(sets(x))}` }), h('span', {}, MUSCLES[x]), h('b', {}, round(sets(x))))));

  const el = h('div', { class: 'map' },
    readout, from,
    h('div', { class: 'figures' }, figure(FRONT, 'Front'), figure(BACK, 'Back')),
    h('div', { class: 'legend' }, h('span', {}, 'Sets'), ...LEVELS.map((t, i) => h('span', {}, h('i', { class: `l${i}` }), t))),
    list);
  const paint = () => {
    const l = load[now];
    readout.replaceChildren(h('b', {}, MUSCLES[now]), h('span', {}, `${round(sets(now))} ${sets(now) === 1 ? 'set' : 'sets'}`));
    from.textContent = l
      ? l.from.map((f) => `${f.name} ${f.sets}${f.share < 1 ? ` at ${Math.round(f.share * 100)}%` : ''}`).join(', ')
      : 'Not trained in the last 7 days';
    el.querySelectorAll('[data-m]').forEach((e) => {
      const on = e.getAttribute('data-m') === now;
      e.classList.toggle('on', on);
      if (e instanceof HTMLButtonElement) e.setAttribute('aria-pressed', String(on));
    });
  };
  paint();
  return el;
}
