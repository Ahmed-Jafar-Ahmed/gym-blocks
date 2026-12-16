import type { Point } from '../model';
import { h, s } from './dom';

const date = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Round gridline values that cover lo..hi. */
function ticks(lo: number, hi: number): number[] {
  const span = Math.max(hi - lo, 1);
  const raw = span / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= raw)!);
  const out = [];
  let v = Math.floor(lo / step) * step;
  for (; v < hi; v += step) out.push(v);
  out.push(v);
  if (out.length === 1) out.push(v + step);
  return out;
}

/** Heaviest set per session over time (reps for bodyweight exercises). Touch or hover to read a point. */
export function progressChart(points: Point[], unit: string): HTMLElement {
  const body = points.every((p) => p.weight === 0);
  const val = (p: Point) => (body ? p.reps : p.weight);
  const W = 340, H = 180, L = 38, R = 12, T = 12, B = 24;
  const ys = ticks(Math.min(...points.map(val)), Math.max(...points.map(val)));
  const t0 = points[0].at, t1 = points[points.length - 1].at;
  const X = (p: Point) => (t1 === t0 ? (L + W - R) / 2 : L + ((p.at - t0) / (t1 - t0)) * (W - L - R));
  const Y = (v: number) => H - B - ((v - ys[0]) / (ys[ys.length - 1] - ys[0])) * (H - T - B);

  const readout = h('div', { class: 'readout', 'aria-live': 'polite' });
  const cross = s('line', { class: 'cross', y1: T, y2: H - B });
  const dots = points.map((p) => s('circle', { class: 'dot', cx: X(p), cy: Y(val(p)), r: points.length > 30 ? 2.5 : 4 }));
  const pick = (i: number) => {
    const p = points[i];
    dots.forEach((d, k) => d.classList.toggle('on', k === i));
    cross.setAttribute('x1', String(X(p)));
    cross.setAttribute('x2', String(X(p)));
    readout.replaceChildren(h('b', {}, body ? `${p.reps} reps` : `${p.weight} ${unit} × ${p.reps}`), h('span', {}, date(p.at)));
  };
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': `${body ? 'Most reps' : 'Heaviest set'} per workout, ${points.length} workouts` },
    ...ys.flatMap((v) => [
      s('line', { class: 'grid', x1: L, x2: W - R, y1: Y(v), y2: Y(v) }),
      s('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end' }, String(Math.round(v * 100) / 100)),
    ]),
    cross,
    s('polyline', { class: 'line', points: points.map((p) => `${X(p)},${Y(val(p))}`).join(' ') }),
    ...dots,
    ...(date(t0) === date(t1)
      ? [s('text', { x: X(points[0]), y: H - 6, 'text-anchor': 'middle' }, date(t0))]
      : [s('text', { x: L, y: H - 6 }, date(t0)), s('text', { x: W - R, y: H - 6, 'text-anchor': 'end' }, date(t1))]));
  const near = (e: Event) => {
    const r = svg.getBoundingClientRect();
    const x = (((e as PointerEvent).clientX - r.left) / r.width) * W;
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(X(p) - x) < Math.abs(X(points[best]) - x)) best = i; });
    pick(best);
  };
  svg.addEventListener('pointerdown', near);
  svg.addEventListener('pointermove', near);
  pick(points.length - 1);
  return h('figure', {}, h('figcaption', {}, body ? 'Most reps in a set, per workout' : `Heaviest set per workout (${unit})`), readout, svg);
}
