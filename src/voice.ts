/**
 * Turns something like "can you have my layout today be bench press, tricep press and shoulder raise"
 * into a list of blocks and workouts. Runs on the phone: it only has to recognise names you already use,
 * plus a list of common exercises so new ones can be told apart.
 */
export interface Named { id: string; name: string }
export interface Choice { kind: 'block' | 'workout' | 'new'; id: string; name: string } // id is empty for new blocks
export interface Pick {
  said: string;
  choice: Choice | null; // null means it needs an answer
  options: Choice[]; // likely answers, best first
  sure: boolean; // false when the words didn't match the name exactly
}
export interface Heard { mode: 'replace' | 'add'; picks: Pick[] }

const COMMON = [
  'Bench press', 'Incline bench press', 'Incline press', 'Decline press', 'Dumbbell press', 'Chest press', 'Chest fly', 'Cable fly', 'Push-up', 'Dip',
  'Overhead press', 'Shoulder press', 'Shoulder raise', 'Lateral raise', 'Front raise', 'Rear delt fly', 'Face pull', 'Shrug', 'Upright row', 'Arnold press',
  'Tricep press', 'Tricep extension', 'Tricep pushdown', 'Pushdown', 'Skull crusher', 'Close grip bench press',
  'Bicep curl', 'Barbell curl', 'Dumbbell curl', 'Hammer curl', 'Preacher curl', 'Cable curl', 'Wrist curl',
  'Pull-up', 'Chin-up', 'Lat pulldown', 'Pulldown', 'Barbell row', 'Dumbbell row', 'Cable row', 'Seated row', 'Deadlift', 'Romanian deadlift', 'Back extension',
  'Squat', 'Front squat', 'Goblet squat', 'Split squat', 'Hack squat', 'Leg press', 'Leg extension', 'Leg curl', 'Lunge', 'Step-up', 'Hip thrust', 'Glute bridge', 'Calf raise',
  'Crunch', 'Sit-up', 'Leg raise', 'Plank', 'Russian twist', 'Cable crunch', 'Farmer carry',
];
const ALIAS: Record<string, string> = { ohp: 'overhead press', rdl: 'romanian deadlift', db: 'dumbbell', bb: 'barbell', tris: 'tricep', bis: 'bicep' };
const FILLER = new Set((
  'hey hi ok okay please um uh so well claude can could would will you i we want need like id lets let us me make made set have get got give put do doing did go going am im gonna ' +
  'today tonight todays s my the a an some to be is as it for with in on into of at by this that then and next after followed first last finally layout workout stack plan routine session day ' +
  'exercise block add also plus include throw append thank thanks just maybe rep pound lb kg kilo x one two three four five six eight ten twelve'
).split(' '));

const stem = (t: string) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t);
export const words = (s: string) =>
  s.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean)
    .flatMap((t) => (ALIAS[t] ?? t).split(' ')).map(stem);

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
const alike = (a: string[], b: string[]) => {
  const x = a.join(''), y = b.join('');
  return 1 - distance(x, y) / Math.max(x.length, y.length, 1);
};
const within = (a: string[], b: string[]) => a.every((t) => b.includes(t));

interface Entry extends Choice { w: string[] }
interface Match { q: number; partial: boolean; hits: Entry[] }

/** How well a run of words names something you have, or a common exercise. */
function match(said: string[], mine: Entry[], common: Entry[]): Match | null {
  if (said.every((t) => FILLER.has(t) || /^\d+$/.test(t))) {
    const exact = mine.filter((e) => e.w.join('') === said.join('')); // e.g. a workout really called "Day one"
    return exact.length ? { q: 1.06, partial: false, hits: [exact[0]] } : null;
  }
  let best: Match | null = null;
  const offer = (q: number, partial: boolean, e: Entry) => {
    if (!best || q > best.q + 0.03) best = { q, partial, hits: [e] };
    else if (partial && best.partial && Math.abs(q - best.q) <= 0.03) best.hits.push(e);
  };
  for (const e of mine) {
    const a = alike(said, e.w);
    if (a < 1 && said.length < e.w.length && within(said, e.w)) offer(0.8 + (0.1 * said.length) / e.w.length, true, e); // "bench" for "Bench press"
    else if (a >= 0.7) offer(a + 0.06, false, e);
  }
  for (const e of common) {
    const a = alike(said, e.w);
    if (a >= 0.8) offer(a, false, e);
  }
  return best;
}

export function understand(text: string, blocks: Named[], workouts: Named[]): Heard {
  const plain = words(text).join(' ');
  const adding = /^(?:(?:hey|ok|okay|please|um|uh|so|claude|can|could|would|will|you|i|want|need|like|id|let|me|to|and|just|also) )*(?:add|also|plus|include|throw|append)\b/.test(plain)
    && !/\badd (?:my |the |today )*(?:layout|workout|stack|plan|routine|session|day)\b.*\b(?:be|is|as)\b/.test(plain); // "add my layout today to be push" sets it
  const entry = (kind: Choice['kind']) => (n: Named): Entry => ({ kind, id: n.id, name: n.name, w: words(n.name) });
  const mine = [...workouts.map(entry('workout')), ...blocks.map(entry('block'))].filter((e) => e.w.length);
  const common = COMMON.map((name) => entry('new')({ id: '', name }));

  const picks: Pick[] = [];
  for (const part of text.split(/[,.;:!?\n]+/)) {
    const t = words(part);
    // best[i] is the best way to read the words from i on
    const best: { v: number; len: number; m: Match | null }[] = Array(t.length + 1).fill({ v: 0, len: 1, m: null });
    for (let i = t.length - 1; i >= 0; i--) {
      best[i] = { v: best[i + 1].v, len: 1, m: null };
      for (let len = 1; len <= 5 && i + len <= t.length; len++) {
        const m = match(t.slice(i, i + len), mine, common);
        if (!m) continue;
        // a shortened name only earns credit for its real words, so "press and" can't beat a full match
        const size = m.partial ? t.slice(i, i + len).filter((x) => !FILLER.has(x)).length : m.hits[0].w.length;
        const v = m.q * Math.min(len, size) - 0.3 * Math.abs(len - size) - 0.05 + best[i + len].v;
        if (v > best[i].v) best[i] = { v, len, m };
      }
    }
    // Read it out, joining leftover words into unknown names
    const runs: { w: string[]; m: Match | null }[] = [];
    let joined = false;
    for (let i = 0; i < t.length; i += best[i].len) {
      const w = t.slice(i, i + best[i].len), m = best[i].m;
      if (!m && (FILLER.has(w[0]) || /^\d+$/.test(w[0]))) { joined = false; continue; }
      const prev = runs[runs.length - 1];
      // "bench" next to words that mean nothing is more likely part of a name we don't know
      if (joined && prev && ((!m && (!prev.m || prev.m.partial)) || (m?.partial && !prev.m))) { prev.w.push(...w); prev.m = null; }
      else runs.push({ w, m });
      joined = true;
    }
    for (const { w, m } of runs) picks.push(toPick(w, m, mine));
  }
  return { mode: adding ? 'add' : 'replace', picks };
}

const bare = ({ kind, id, name }: Entry): Choice => ({ kind, id, name });

function toPick(w: string[], m: Match | null, mine: Entry[]): Pick {
  const said = w.join(' ');
  if (m && m.hits[0].kind !== 'new') {
    const options = m.hits.map(bare);
    return { said, options, choice: options.length === 1 ? options[0] : null, sure: m.hits[0].w.join('') === w.join('') };
  }
  const name = m ? m.hits[0].name : said[0].toUpperCase() + said.slice(1);
  const fresh: Choice = { kind: 'new', id: '', name };
  // "barbell squat" when you have "Squat": ask rather than guess
  const near = mine.filter((e) => e.kind === 'block' && within(e.w, words(name))).map(bare);
  return { said, options: [...near, fresh], choice: near.length ? null : fresh, sure: !!m };
}
