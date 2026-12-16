/** The whole app state and every rule that changes it. No DOM in here, so it is easy to test. */

export interface Targets {
  sets: number;
  reps: number;
  weight: number; // 0 = bodyweight
  rest: number; // seconds, 0 = no rest timer
}
export interface Block extends Targets {
  id: string;
  name: string;
  color: number; // index into COLORS
}
/** A saved stack. Weight is left out on purpose: it always comes from the block, so it never goes stale. */
export interface Workout {
  id: string;
  name: string;
  parts: { blockId: string; sets: number; reps: number; rest: number }[];
}
export interface SetLog {
  weight: number;
  reps: number;
  done: boolean;
}
export interface Item {
  id: string;
  blockId: string;
  name: string;
  color: number;
  rest: number;
  sets: SetLog[];
}
export interface Today {
  name: string;
  startedAt: number | null;
  items: Item[];
}
export interface Session {
  id: string;
  name: string;
  startedAt: number;
  endedAt: number;
  items: { blockId: string; name: string; color: number; sets: { weight: number; reps: number }[] }[];
}
export interface Data {
  version: 1;
  blocks: Block[];
  workouts: Workout[];
  today: Today;
  sessions: Session[]; // oldest first
  rest: { endsAt: number; total: number; label: string } | null;
  settings: { unit: 'kg' | 'lb'; sound: boolean };
}

export const COLORS = ['#ff7a6b', '#ffa94d', '#ffd43b', '#69db7c', '#3bc9db', '#74a7ff', '#b197fc', '#f783ac'];
export const LIMITS = { sets: [1, 12], reps: [1, 200], weight: [0, 2000], rest: [0, 900] } as const;

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function emptyToday(): Today {
  return { name: '', startedAt: null, items: [] };
}
export function fresh(): Data {
  return {
    version: 1, blocks: [], workouts: [], today: emptyToday(), sessions: [], rest: null,
    settings: { unit: 'lb', sound: true },
  };
}

export function clamp(n: unknown, key: keyof typeof LIMITS): number {
  const [lo, hi] = LIMITS[key];
  const v = typeof n === 'number' && Number.isFinite(n) ? n : lo;
  const r = key === 'weight' ? Math.round(v * 100) / 100 : Math.round(v);
  return Math.min(hi, Math.max(lo, r));
}

/* ---------- today's stack ---------- */

export function makeItem(b: Block, t: Partial<Targets> = {}): Item {
  const { sets, reps, weight, rest } = { ...b, ...t };
  return {
    id: uid(), blockId: b.id, name: b.name, color: b.color, rest,
    sets: Array.from({ length: sets }, () => ({ weight, reps, done: false })),
  };
}

export function insertBlock(d: Data, blockId: string, at = d.today.items.length) {
  const b = d.blocks.find((x) => x.id === blockId);
  if (b) d.today.items.splice(at, 0, makeItem(b));
}

/** Drops a whole saved workout in. Parts whose block was deleted are skipped. */
export function insertWorkout(d: Data, workoutId: string, at = d.today.items.length) {
  const w = d.workouts.find((x) => x.id === workoutId);
  if (!w) return;
  const items = w.parts.flatMap((p) => {
    const b = d.blocks.find((x) => x.id === p.blockId);
    return b ? [makeItem(b, { sets: p.sets, reps: p.reps, rest: p.rest })] : [];
  });
  if (!d.today.items.length) d.today.name = w.name;
  d.today.items.splice(at, 0, ...items);
}

/** `to` is the position among the other items, i.e. counted with the moved one taken out. */
export function moveItem(d: Data, itemId: string, to: number) {
  const list = d.today.items;
  const from = list.findIndex((i) => i.id === itemId);
  if (from < 0) return;
  const [it] = list.splice(from, 1);
  list.splice(to, 0, it);
}

export function removeItem(d: Data, itemId: string) {
  d.today.items = d.today.items.filter((i) => i.id !== itemId);
  if (!d.today.items.length && d.today.startedAt === null) d.today.name = '';
}

/** Changing a set's weight or reps carries forward to the later sets you haven't done yet. */
export function editSet(it: Item, index: number, patch: { weight?: number; reps?: number }) {
  it.sets.forEach((s, i) => {
    if (i === index || (i > index && !s.done)) Object.assign(s, patch);
  });
}

export function resizeSets(it: Item, n: number) {
  n = clamp(n, 'sets');
  while (it.sets.length > n) it.sets.pop();
  while (it.sets.length < n) {
    const last = it.sets[it.sets.length - 1];
    it.sets.push({ weight: last.weight, reps: last.reps, done: false });
  }
}

export function counts(t: Today) {
  const all = t.items.flatMap((i) => i.sets);
  return { done: all.filter((s) => s.done).length, total: all.length };
}

/** Saves the completed sets to history and clears the stack. Returns null if nothing was logged. */
export function finish(d: Data, now = Date.now()): Session | null {
  const items = d.today.items
    .map((i) => ({
      blockId: i.blockId, name: i.name, color: i.color,
      sets: i.sets.filter((s) => s.done).map(({ weight, reps }) => ({ weight, reps })),
    }))
    .filter((i) => i.sets.length);
  const session: Session | null = items.length
    ? { id: uid(), name: d.today.name || 'Workout', startedAt: d.today.startedAt ?? now, endedAt: now, items }
    : null;
  if (session) d.sessions.push(session);
  d.today = emptyToday();
  d.rest = null;
  return session;
}

/* ---------- blocks and workouts ---------- */

export function saveBlock(d: Data, b: Block) {
  const i = d.blocks.findIndex((x) => x.id === b.id);
  if (i < 0) d.blocks.push(b);
  else d.blocks[i] = b;
  for (const it of d.today.items) if (it.blockId === b.id) Object.assign(it, { name: b.name, color: b.color });
}

export function deleteBlock(d: Data, id: string) {
  d.blocks = d.blocks.filter((b) => b.id !== id);
  for (const w of d.workouts) w.parts = w.parts.filter((p) => p.blockId !== id);
  d.workouts = d.workouts.filter((w) => w.parts.length);
}

/** Saves today's stack under a name. Reusing a name replaces that workout. */
export function saveWorkout(d: Data, name: string) {
  const parts = d.today.items
    .filter((i) => d.blocks.some((b) => b.id === i.blockId))
    .map((i) => ({ blockId: i.blockId, sets: i.sets.length, reps: i.sets[0].reps, rest: i.rest }));
  if (!parts.length) return;
  const old = d.workouts.find((w) => w.name.toLowerCase() === name.toLowerCase());
  if (old) Object.assign(old, { name, parts });
  else d.workouts.push({ id: uid(), name, parts });
  d.today.name = name;
}

/* ---------- progress ---------- */

const heaviest = (sets: { weight: number; reps: number }[]) =>
  sets.reduce((a, s) => (s.weight > a.weight || (s.weight === a.weight && s.reps > a.reps) ? s : a));

export interface Point { at: number; weight: number; reps: number; sets: { weight: number; reps: number }[] }

/** One point per session: its heaviest set. */
export function series(d: Data, blockId: string): Point[] {
  return d.sessions.flatMap((s) => {
    const sets = s.items.filter((i) => i.blockId === blockId).flatMap((i) => i.sets);
    return sets.length ? [{ at: s.startedAt, ...heaviest(sets), sets }] : [];
  });
}

export function lastTime(d: Data, blockId: string): Point | null {
  return series(d, blockId).pop() ?? null;
}

/** Blocks lifted heavier in this session than their saved weight. */
export function upgrades(d: Data, s: Session): { block: Block; weight: number }[] {
  return d.blocks.flatMap((block) => {
    const sets = s.items.filter((i) => i.blockId === block.id).flatMap((i) => i.sets);
    const weight = sets.length ? heaviest(sets).weight : 0;
    return weight > block.weight ? [{ block, weight }] : [];
  });
}

export function weekStart(t: number): number {
  const x = new Date(t);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // Monday
  return x.getTime();
}

export function stats(d: Data, now = Date.now()) {
  const weeks = new Set(d.sessions.map((s) => weekStart(s.startedAt)));
  const w = new Date(weekStart(now));
  const thisWeek = d.sessions.filter((s) => weekStart(s.startedAt) === w.getTime()).length;
  if (!thisWeek) w.setDate(w.getDate() - 7); // the current week isn't over, so it can't break the streak
  let streak = 0;
  while (weeks.has(w.getTime())) {
    streak++;
    w.setDate(w.getDate() - 7);
  }
  return { thisWeek, total: d.sessions.length, streak };
}

/* ---------- loading and importing ---------- */

const arr = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const str = (v: unknown, or = '') => (typeof v === 'string' ? v.slice(0, 60) : or);
const num = (v: unknown, or: number) => (typeof v === 'number' && Number.isFinite(v) ? v : or);
const color = (v: unknown) => Math.abs(Math.trunc(num(v, 0))) % COLORS.length;

/** Turns anything parsed from JSON into valid data, or throws if it isn't a Gym Blocks save. */
export function parse(raw: unknown): Data {
  const r = raw as any;
  if (!r || typeof r !== 'object' || r.version !== 1 || !Array.isArray(r.blocks) || !Array.isArray(r.sessions)) {
    throw new Error('Not a Gym Blocks backup');
  }
  const set = (s: any) => ({ weight: clamp(s.weight, 'weight'), reps: clamp(s.reps, 'reps') });
  const t = r.today ?? {};
  return {
    version: 1,
    blocks: arr(r.blocks).map((b) => ({
      id: str(b.id) || uid(), name: str(b.name, 'Exercise'), color: color(b.color),
      sets: clamp(b.sets, 'sets'), reps: clamp(b.reps, 'reps'), weight: clamp(b.weight, 'weight'), rest: clamp(b.rest, 'rest'),
    })),
    workouts: arr(r.workouts).map((w) => ({
      id: str(w.id) || uid(), name: str(w.name, 'Workout'),
      parts: arr(w.parts).map((p) => ({
        blockId: str(p.blockId), sets: clamp(p.sets, 'sets'), reps: clamp(p.reps, 'reps'), rest: clamp(p.rest, 'rest'),
      })),
    })),
    today: {
      name: str(t.name),
      startedAt: typeof t.startedAt === 'number' ? t.startedAt : null,
      items: arr(t.items).map((i) => ({
        id: str(i.id) || uid(), blockId: str(i.blockId), name: str(i.name, 'Exercise'), color: color(i.color),
        rest: clamp(i.rest, 'rest'), sets: arr(i.sets).map((s) => ({ ...set(s), done: s.done === true })),
      })).filter((i) => i.sets.length),
    },
    sessions: arr(r.sessions).map((s) => ({
      id: str(s.id) || uid(), name: str(s.name, 'Workout'), startedAt: num(s.startedAt, 0), endedAt: num(s.endedAt, 0),
      items: arr(s.items).map((i) => ({
        blockId: str(i.blockId), name: str(i.name, 'Exercise'), color: color(i.color), sets: arr(i.sets).map(set),
      })).filter((i) => i.sets.length),
    })).sort((a, b) => a.startedAt - b.startedAt),
    rest: r.rest && typeof r.rest.endsAt === 'number'
      ? { endsAt: r.rest.endsAt, total: Math.max(1, num(r.rest.total, 60)), label: str(r.rest.label) } : null,
    settings: { unit: r.settings?.unit === 'kg' ? 'kg' : 'lb', sound: r.settings?.sound !== false },
  };
}
