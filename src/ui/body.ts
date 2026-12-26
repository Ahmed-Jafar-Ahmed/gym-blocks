import { exercisesIn, type Loads } from '../model';
import { MUSCLES, MUSCLE_IDS, type Muscle } from '../muscles';
import { h, s } from './dom';

// Right half of the body as points measured from the center line; the left half is mirrored. Heights run 0 to 250.
// A muscle can have several parts. Parts without a muscle are only drawn.
type Part = [Muscle | null, string];
const OUTLINE = '0,3 6,4.5 10,11 10,20 7,28 6,35 11,40 23,43 34,46 39.5,56 40,72 40,86 40.5,97 44.5,109 42.5,124 40,134 43,142 40,152 36,151 34.5,142 35.5,134 33.5,116 31.5,99 29.5,86 27.5,74 26,86 21.5,100 21,110 25,122 29,140 28,158 23,178 24,187 27,201 23,218 18.5,234 20,240 26,246 12,248 11.5,234 10.5,216 8,201 9,186 8,176 5,158 2,140 0,131';
const SHARED: Part[] = [
  ['sidedelts', '32,45.5 37,49.5 39.5,58 38,71 35.5,65 35.5,55'],
  ['forearms', '32.5,100 38.5,97.5 43,108 41.5,123 38.5,132 36,131 34,115'],
];
const FRONT: Part[] = [
  ...SHARED,
  [null, '1,37 5,37 9,42.5 18,45 9,46.5 1,46'],
  ['frontdelts', '22,45.5 29,45 34.5,52 34.5,63 31,68.5 27,59'],
  ['upperchest', '1,49 11,47 21,47 25.5,56.5 14,58 1,57.5'],
  ['lowerchest', '1,59 14,59.5 26,58.5 27.5,66 21,75 9,77 1,73.5'],
  ['biceps', '29,71 33,70 37,76 38,87 35,95.5 31.5,91'],
  ['abs', '1.2,79.5 9,79 9.6,83 9,87.5 1.2,87.5'],
  ['abs', '1.2,89.5 9,89.5 9.6,93 9,98 1.2,98'],
  ['abs', '1.2,100 9,100 9.6,105 8.6,110 1.2,110'],
  ['abs', '1.2,112 8.3,112 7,119 3.5,126 1.2,128'],
  ['obliques', '11.5,79.5 19,77.5 25.5,72 24.5,86 20,99 19.5,109 22,115 13,121 10.5,113 11.5,100'],
  [null, '2.5,133 9.5,125 9,142 6.5,156'],
  ['quads', '21.5,120 26.5,130 28,148 25.5,167 21.5,176 20.5,150'],
  ['quads', '11.5,127 19.5,120 20,145 18.5,169 14.5,172 10.5,150'],
  ['quads', '8.5,153 13,168 14,178 10.5,182 8.5,172'],
  [null, '17,183 20,186 17,190 13,187'],
  [null, '11,190 16.5,192 18,206 15,231 13,231 11.5,212'],
  ['calves', '20,190 25,200 22.5,214 18.5,226 19.5,207'],
];
const BACK: Part[] = [
  ...SHARED,
  ['traps', '1,33 5,34 9,42 22,44.5 19,50 9,61 1,79'],
  ['reardelts', '22,45.5 29,45 34.5,52 34.5,63 31,68.5 27,59'],
  ['midback', '11,61 20.5,51.5 25.5,59 23,66 13,71 2,84 2,79.5'],
  ['lats', '25.5,66.5 27,74 25,88 19.5,103 10,97 3,87.5 13.5,73.5'],
  ['triceps', '29,71 32.8,70 33.4,84 31.8,91 29.8,83'],
  ['triceps', '34.2,69.5 38,75 38.8,87 35.3,94.5 34.4,85'],
  ['lowerback', '1,91 4.5,92 13,101.5 17,115 6,119 1,117'],
  ['glutes', '1,122 12,118.5 23,120.5 28,134 23.5,147 9.5,149.5 1,143'],
  ['hamstrings', '15.5,152 27,148 27.5,163 22.5,181 19,182 17,168'],
  ['hamstrings', '4.5,152 13.8,152.5 15,168 13,182.5 9.5,181 7,166'],
  ['calves', '17.5,187 23,189 26.5,201 23,214 17.8,216'],
  ['calves', '10,188 16,187 16.2,216 11.8,213 9,202'],
  [null, '14,220 18.5,220 17,238 14,238'],
];

type Dot = [number, number];
const dots = (text: string) => text.split(' ').map((p) => p.split(',').map(Number) as Dot);
/** A closed curve that runs smoothly through every point. */
function curve(p: Dot[]): string {
  const n = p.length, t = 0.17;
  const at = (i: number) => p[(i + n) % n];
  const near = (a: Dot, from: Dot, to: Dot) => [0, 1].map((k) => (a[k] + (to[k] - from[k]) * t).toFixed(1)).join();
  return `M${p[0]}${p.map((b, i) => `C${near(b, at(i - 1), at(i + 1))} ${near(at(i + 1), at(i + 2), b)} ${at(i + 1)}`).join('')}Z`;
}
const SKIN = curve([...dots(OUTLINE), ...dots(OUTLINE).slice(1, -1).reverse().map(([x, y]): Dot => [-x, y])]);
let sheens = 0; // each figure's shading needs its own id

/** Sets where the second, third and brightest colors start. */
const SCALES = {
  // Tuned to a usual week of 9 to 12 sets per muscle: that already looks deep, and from 16 it glows.
  week: [5, 9, 16],
  // One workout is usually one to three exercises per muscle, so it gets deep sooner.
  workout: [3, 6, 9],
};
const round = (n: number) => String(Math.round(n * 10) / 10);

const plural = (n: string, w: string) => `${n} ${w}${n === '1' ? '' : 's'}`;

/**
 * Front and back figures colored by sets. Tap a muscle, on the figure or in the list, to see what trained it.
 * For a single workout, the list has only the muscles it trained, with their number of exercises.
 * The color steps grow with `weeks`, so 16 sets glows for a week and is faint for a year.
 */
export function muscleMap(load: Loads, picked: Muscle | null, onPick: (m: Muscle) => void,
  { span = 'week', weeks = 1, none }: { span?: keyof typeof SCALES; weeks?: number; none: string }): HTMLElement {
  // Big steps are rounded to tens, and named by where they start so the key fits on one line.
  const [b, c, d] = SCALES[span].map((n) => (n * weeks < 100 ? Math.round(n * weeks) : Math.round((n * weeks) / 10) * 10));
  const labels = d < 100 ? ['None', `1–${b - 1}`, `${b}–${c - 1}`, `${c}–${d - 1}`, `${d}+`] : ['None', '1+', `${b}+`, `${c}+`, `${d}+`];
  const level = (n: number) => (n <= 0 ? 0 : n < b ? 1 : n < c ? 2 : n < d ? 3 : 4);
  const one = span === 'workout';
  const shade = (x: Muscle) => `l${level(sets(x))}`;
  const amount = (x: Muscle) => {
    const n = plural(round(sets(x)), 'set');
    if (weeks > 1 && load[x]) return `${n}, ${round(sets(x) / weeks)} a week`;
    return one && load[x] ? `${plural(String(exercisesIn(load[x])), 'exercise')}, ${n}` : n;
  };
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
  const figure = (parts: Part[], label: string) => {
    const sheen = `sheen${++sheens}`;
    const half = (flip: boolean) => s('g', flip ? { transform: 'scale(-1 1)' } : {}, ...parts.flatMap(([x, points]) => {
      const d = curve(dots(points));
      const p = s('path', x ? { d, class: `muscle ${shade(x)}`, 'data-m': x } : { d, class: 'plain-part' });
      if (x) p.addEventListener('click', () => pick(x));
      return [p, s('path', { d, class: 'sheen', fill: `url(#${sheen})` })];
    }));
    const stop = (offset: number, color: string, opacity: number) => s('stop', { offset, 'stop-color': color, 'stop-opacity': opacity });
    return h('div', {}, s('svg', { viewBox: '-46 0 92 252', 'aria-hidden': 'true' },
      s('linearGradient', { id: sheen, x1: 0, y1: 0, x2: 1, y2: 1 }, stop(0, '#fff', 0.22), stop(0.5, '#fff', 0), stop(1, '#000', 0.3)),
      s('path', { d: SKIN, class: 'skin' }), half(false), half(true)) as unknown as Node, h('span', {}, label));
  };
  const list = h('div', { class: one ? 'muscles one' : 'muscles' }, ...ranked.filter((x) => !one || load[x]).map((x) =>
    h('button', { 'data-m': x, onclick: () => pick(x) }, h('i', { class: shade(x) }), h('span', {}, MUSCLES[x]), h('b', {}, one ? amount(x) : round(sets(x))))));

  const el = h('div', { class: 'map' },
    readout, from,
    h('div', { class: 'figures' }, figure(FRONT, 'Front'), figure(BACK, 'Back')),
    h('div', { class: 'legend' }, h('span', {}, 'Sets'), ...labels.map((t, i) => h('span', {}, h('i', { class: `l${i}` }), t))),
    list);
  const paint = () => {
    const l = load[now];
    readout.replaceChildren(h('b', {}, MUSCLES[now]), h('span', {}, amount(now)));
    from.textContent = l
      ? [...l.from].sort((a, b) => b.sets - a.sets).map((f) => `${f.name} ${f.sets}${f.share < 1 ? ` at ${Math.round(f.share * 100)}%` : ''}`).join(', ')
      : none;
    el.querySelectorAll('[data-m]').forEach((e) => {
      const on = e.getAttribute('data-m') === now;
      e.classList.toggle('on', on);
      if (e instanceof HTMLButtonElement) e.setAttribute('aria-pressed', String(on));
    });
  };
  paint();
  return el;
}
