/** The whole app state and every rule that changes it. No DOM in here, so it is easy to test. */

import { clampShare, guessWorks, parseWorks, type Muscle, type Works } from './muscles';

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
  works: Works;
}
/** A saved stack. Weight is left out on purpose: it always comes from the block, so it never goes stale. */
export interface Workout {
  id: string;
  name: string;
  parts: { blockId: string; sets: number; reps: number; rest: number; pair?: string }[];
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
  pair?: string; // neighbours sharing this id are a superset
  sets: SetLog[];
}
export interface Today {
  name: string;
  startedAt: number | null;
  items: Item[];
  note: string; // written during the workout, moves to its Session at the end
}
export interface Session {
  id: string;
  name: string;
  startedAt: number;
  endedAt: number;
  note?: string; // see notesFor
  // `rest` and `pair` are missing on workouts from before they were kept.
  // `works` is a copy for when the block gets deleted; while it exists, the block's own tags are used
  items: { blockId: string; name: string; color: number; works?: Works; rest?: number; pair?: string; sets: { weight: number; reps: number }[] }[];
}
export interface Data {
  version: 1;
  blocks: Block[];
  workouts: Workout[];
  today: Today;
  sessions: Session[]; // oldest first
  rest: { endsAt: number; total: number; label: string } | null;
  settings: { unit: 'kg' | 'lb'; sound: boolean; share: number; sort: Sort; resurface: boolean }; // share: default credit for secondary muscles
  resurfaced: { blockId: string; at: number; closed: boolean }[]; // reminders already shown, so they don't repeat
}

export const COLORS = ['#ff7a6b', '#ffa94d', '#ffd43b', '#69db7c', '#3bc9db', '#74a7ff', '#b197fc', '#f783ac'];
export const LIMITS = { sets: [1, 12], reps: [1, 200], weight: [0, 2000], rest: [0, 900] } as const;

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const SORTS = ['used', 'newest', 'az'] as const;
export type Sort = typeof SORTS[number];

export function emptyToday(): Today {
  return { name: '', startedAt: null, items: [], note: '' };
}
export function fresh(): Data {
  return {
    version: 1, blocks: [], workouts: [], today: emptyToday(), sessions: [], rest: null,
    settings: { unit: 'lb', sound: true, share: 1, sort: 'used', resurface: true },
    resurfaced: [],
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

export const MAX_SUPERSET = 5;

/** Groups a list into rows: a superset is a row of two to five, everything else a row of one. */
export function units<T extends { pair?: string }>(list: T[]): T[][] {
  const out: T[][] = [];
  for (const x of list) {
    const row = out[out.length - 1];
    if (row && x.pair && row[0].pair === x.pair && row.length < MAX_SUPERSET) row.push(x);
    else out.push([x]);
  }
  return out;
}
/** Clears the link on anything whose partners are all gone. */
function fixPairs<T extends { pair?: string }>(list: T[]): T[] {
  for (const u of units(list)) if (u.length === 1) delete u[0].pair;
  return list;
}
export function unitOf(d: Data, it: Item): Item[] {
  return units(d.today.items).find((u) => u.includes(it)) ?? [it];
}

/** Positions in the stack count rows, so nothing can land inside a superset by accident. */
function place(d: Data, items: Item[], at = Infinity) {
  const rows = units(d.today.items);
  rows.splice(at, 0, items);
  d.today.items = rows.flat();
}
function take(d: Data, ids: string[]): Item[] {
  const taken = d.today.items.filter((i) => ids.includes(i.id));
  d.today.items = fixPairs(d.today.items.filter((i) => !ids.includes(i.id)));
  return fixPairs(taken);
}

export function insertBlock(d: Data, blockId: string, at?: number): Item | null {
  const b = d.blocks.find((x) => x.id === blockId);
  if (!b) return null;
  const it = makeItem(b);
  place(d, [it], at);
  return it;
}

/** Drops a whole saved workout in. Parts whose block was deleted are skipped. */
/** `without` lists positions in the workout to leave out. */
export function insertWorkout(d: Data, workoutId: string, at?: number, without: number[] = []) {
  const w = d.workouts.find((x) => x.id === workoutId);
  if (!w) return;
  const items = units(w.parts.filter((_, i) => !without.includes(i))).flatMap((u) => {
    const pair = u.length > 1 ? uid() : undefined;
    return u.flatMap((p) => {
      const b = d.blocks.find((x) => x.id === p.blockId);
      return b ? [{ ...makeItem(b, { sets: p.sets, reps: p.reps, rest: p.rest }), ...(pair && { pair }) }] : [];
    });
  });
  if (!d.today.items.length) d.today.name = w.name;
  place(d, fixPairs(items), at);
}

/** Moves a block or a whole superset. `to` counts rows with the moved ones taken out. */
export function moveItems(d: Data, ids: string[], to: number) {
  place(d, take(d, ids), to);
}

/** Adds a block to the end of the target's superset, starting one if needed. Full supersets are left alone. */
export function pairItems(d: Data, id: string, targetId: string) {
  const target = d.today.items.find((i) => i.id === targetId);
  if (!target || id === targetId || unitOf(d, target).filter((i) => i.id !== id).length >= MAX_SUPERSET) return;
  const [it] = take(d, [id]);
  if (!it) return;
  const row = unitOf(d, target);
  it.pair = target.pair ??= uid();
  d.today.items.splice(d.today.items.indexOf(row[row.length - 1]) + 1, 0, it);
}
export function splitPair(d: Data, it: Item) {
  for (const x of unitOf(d, it)) delete x.pair;
}

export function removeItems(d: Data, ids: string[]) {
  take(d, ids);
  if (!d.today.items.length && d.today.startedAt === null) d.today.name = '';
}

/** Puts back what was removed since `before`, keeping sets ticked and blocks added in the meantime. */
export function undoRemove(d: Data, before: Today) {
  const now = d.today;
  if (before.startedAt !== null && now.startedAt !== before.startedAt) return; // that workout is over
  const items = before.items.map((b) => {
    const cur = now.items.find((i) => i.id === b.id);
    return cur ? { ...cur, pair: b.pair } : b;
  });
  d.today = { ...now, name: now.name || before.name, items: [...items, ...now.items.filter((i) => !before.items.some((b) => b.id === i.id))] };
}

/** The next set to do, starting from `from`'s row. Supersets go round all their exercises. */
export function nextSet(d: Data, from?: Item): { item: Item; index: number } | null {
  const rows = units(d.today.items);
  const start = from ? Math.max(0, rows.findIndex((u) => u.includes(from))) : 0;
  for (const u of [...rows.slice(start), ...rows.slice(0, start)]) {
    for (let index = 0; index < Math.max(...u.map((i) => i.sets.length)); index++) {
      const item = u.find((i) => i.sets[index] && !i.sets[index].done);
      if (item) return { item, index };
    }
  }
  return null;
}

/** Seconds to rest after finishing a set. A superset rests only once the whole round is done. */
export function restAfter(d: Data, it: Item, index: number): number {
  const u = unitOf(d, it);
  if (u.some((x) => x.sets[index] && !x.sets[index].done)) return 0;
  return Math.max(...u.map((x) => x.rest));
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

const joinNotes = (a = '', b = '') => [a, b].filter(Boolean).join('\n');

const UNNAMED = 'Workout';

/** Workouts whose notes matter today: the newest one, and the last time you did the workout that's stacked now. */
export function notesFor(d: Data): Session[] {
  const last = d.sessions[d.sessions.length - 1];
  const name = d.today.name.toLowerCase();
  const same = name && name !== UNNAMED.toLowerCase() ? [...d.sessions].reverse().find((s) => s.name.toLowerCase() === name) : undefined;
  return [...new Set([last, same])].filter((s): s is Session => !!s?.note);
}
/** Copies an earlier note onto this workout, so it shows again next time. */
export function keepNote(d: Data, text: string) {
  d.today.note = joinNotes(text, d.today.note);
}
export function setNote(on: Today | Session, text: string) {
  if ('endedAt' in on && !text) delete on.note;
  else on.note = text;
}

/** Saves the completed sets to history and clears the stack. Returns null if nothing was logged. */
export function finish(d: Data, now = Date.now()): Session | null {
  const items = d.today.items
    .map((i) => ({
      blockId: i.blockId, name: i.name, color: i.color, works: structuredClone(worksOf(d, i)),
      rest: i.rest, ...(i.pair && { pair: i.pair }),
      sets: i.sets.filter((s) => s.done).map(({ weight, reps }) => ({ weight, reps })),
    }))
    .filter((i) => i.sets.length);
  const session: Session | null = items.length
    ? { id: uid(), name: d.today.name || UNNAMED, startedAt: d.today.startedAt ?? now, endedAt: now, items: fixPairs(items), ...(d.today.note && { note: d.today.note }) }
    : null;
  if (session) d.sessions.push(session);
  // Nothing was saved, so a note written just now joins the last workout's, or waits if there is none.
  const last = d.sessions[d.sessions.length - 1];
  const left = session ? '' : d.today.note;
  if (left && last) last.note = joinNotes(last.note, left);
  d.today = { ...emptyToday(), note: last ? '' : left };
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

/** How many workouts in the last 30 days had each block in them. */
export const USED_DAYS = 30;
export function timesUsed(d: Data, now = Date.now()): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of d.sessions) {
    if (s.endedAt <= now - USED_DAYS * 864e5) continue;
    for (const id of new Set(s.items.map((i) => i.blockId))) out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

/** Blocks in the chosen order. Equally used ones go alphabetically. `d.blocks` itself is oldest first. */
export function sortedBlocks(d: Data, now = Date.now()): Block[] {
  if (d.settings.sort === 'newest') return [...d.blocks].reverse();
  const used = d.settings.sort === 'used' ? timesUsed(d, now) : new Map<string, number>();
  return [...d.blocks].sort((a, b) => (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0)
    || a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

const DAY = 864e5;
/** Resurfacing: an exercise done in 4 of 6 weeks, then left out for 3 weeks or more while you kept training. */
const HABIT = { weeks: 4, of: 6, gone: 21 * DAY, workoutsSince: 3 };
/** One reminder a week at most, and the same exercise not again for two months. */
const REMIND = { every: 7 * DAY, same: 60 * DAY };

export interface Dropped { block: Block; last: number; times: number }
export function dropped(d: Data, now = Date.now()): Dropped[] {
  return d.blocks.flatMap((block) => {
    const days = d.sessions.filter((s) => s.items.some((i) => i.blockId === block.id)).map((s) => s.endedAt);
    if (days.length < HABIT.weeks) return [];
    const last = Math.max(...days);
    if (now - last < HABIT.gone || d.today.items.some((i) => i.blockId === block.id)) return [];
    // Time off from the gym isn't dropping an exercise.
    if (d.sessions.filter((s) => s.endedAt > last).length < HABIT.workoutsSince) return [];
    const habit = days.some((end) => {
      const weeks = days.map((t) => Math.floor((end - t) / (7 * DAY))).filter((w) => w >= 0 && w < HABIT.of);
      return new Set(weeks).size >= HABIT.weeks;
    });
    return habit ? [{ block, last, times: days.length }] : [];
  }).sort((a, b) => b.times - a.times);
}

/** The reminder to show right now, if any. Once picked it stays for that day, then rests. */
export function resurface(d: Data, now = Date.now()): Dropped | null {
  if (!d.settings.resurface || d.today.startedAt !== null) return null;
  const found = dropped(d, now);
  const day = new Date(now).toDateString();
  const todays = d.resurfaced.find((r) => new Date(r.at).toDateString() === day);
  if (todays) return todays.closed ? null : found.find((f) => f.block.id === todays.blockId) ?? null;
  if (d.resurfaced.some((r) => now - r.at < REMIND.every)) return null;
  const pick = found.find((f) => !d.resurfaced.some((r) => r.blockId === f.block.id && now - r.at < REMIND.same));
  if (!pick) return null;
  d.resurfaced = [...d.resurfaced.filter((r) => now - r.at < REMIND.same), { blockId: pick.block.id, at: now, closed: false }];
  return pick;
}
export function closeReminder(d: Data) {
  for (const r of d.resurfaced) r.closed = true;
}

export function deleteBlock(d: Data, id: string) {
  d.blocks = d.blocks.filter((b) => b.id !== id);
  for (const w of d.workouts) w.parts = fixPairs(w.parts.filter((p) => p.blockId !== id));
  d.workouts = d.workouts.filter((w) => w.parts.length);
}

function putWorkout(d: Data, name: string, parts: Workout['parts']) {
  fixPairs(parts);
  const old = d.workouts.find((w) => w.name.toLowerCase() === name.toLowerCase());
  if (old) Object.assign(old, { name, parts });
  else d.workouts.push({ id: uid(), name, parts });
}
/** Saves today's stack under a name. Reusing a name replaces that workout. */
export function saveWorkout(d: Data, name: string) {
  const parts = d.today.items
    .filter((i) => d.blocks.some((b) => b.id === i.blockId))
    .map((i) => ({ blockId: i.blockId, sets: i.sets.length, reps: i.sets[0].reps, rest: i.rest, ...(i.pair && { pair: i.pair }) }));
  if (!parts.length) return;
  putWorkout(d, name, parts);
  d.today.name = name;
}

/** The block behind each exercise of a past workout. A deleted one is rebuilt from what was logged, and only saved by saveSession. */
export function sessionBlocks(d: Data, s: Session): { item: Session['items'][number]; block: Block; gone: boolean }[] {
  return s.items.map((item) => {
    const now = d.blocks.find((b) => b.id === item.blockId) ?? d.blocks.find((b) => b.name.toLowerCase() === item.name.toLowerCase());
    if (now) return { item, block: now, gone: false };
    return { item, gone: true, block: {
      id: item.blockId, name: item.name, color: item.color, works: structuredClone(item.works ?? guessWorks(item.name)),
      sets: clamp(item.sets.length, 'sets'), reps: item.sets[0].reps, weight: item.sets[0].weight, rest: item.rest ?? 90,
    } };
  });
}
/** Makes a past workout one you can drop in again, bringing back any of its blocks that were deleted. */
export function saveSession(d: Data, s: Session, name: string) {
  const all = sessionBlocks(d, s);
  for (const x of all) if (x.gone && !d.blocks.some((b) => b.id === x.block.id)) saveBlock(d, x.block);
  putWorkout(d, name, all.map(({ item, block }) => ({
    blockId: block.id, sets: clamp(item.sets.length, 'sets'), reps: item.sets[0].reps, rest: item.rest ?? block.rest, ...(item.pair && { pair: item.pair }),
  })));
  if (s.name === UNNAMED) s.name = name; // so its note comes back with the saved workout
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

/** Heaviest weight in past workouts, or null if this exercise was never logged. */
export function bestWeight(d: Data, blockId: string): number | null {
  const all = series(d, blockId).map((p) => p.weight);
  return all.length ? Math.max(...all) : null;
}

/** Exercises in today's stack with a finished set heavier than every past workout. First-timers don't count. */
export function records(d: Data): { blockId: string; name: string; weight: number; before: number }[] {
  return [...new Set(d.today.items.map((i) => i.blockId))].flatMap((blockId) => {
    const before = bestWeight(d, blockId);
    const items = d.today.items.filter((i) => i.blockId === blockId);
    const weight = Math.max(-1, ...items.flatMap((i) => i.sets.filter((x) => x.done).map((x) => x.weight)));
    return before !== null && weight > before ? [{ blockId, name: items[0].name, weight, before }] : [];
  });
}

/** Blocks lifted heavier in this session than their saved weight. */
export function upgrades(d: Data, s: Session): { block: Block; weight: number }[] {
  return d.blocks.flatMap((block) => {
    const sets = s.items.filter((i) => i.blockId === block.id).flatMap((i) => i.sets);
    const weight = sets.length ? heaviest(sets).weight : 0;
    return weight > block.weight ? [{ block, weight }] : [];
  });
}

/** The block's current tags, so fixing a tag also fixes past workouts. */
function worksOf(d: Data, i: { blockId: string; name: string; works?: Works }): Works {
  return d.blocks.find((b) => b.id === i.blockId)?.works ?? i.works ?? guessWorks(i.name);
}

export interface Load { sets: number; from: { name: string; sets: number; share: number }[] }

export type Loads = Partial<Record<Muscle, Load>>;

function loadOf(d: Data, done: { item: { blockId: string; name: string; works?: Works }; sets: number }[]): Loads {
  const out: Loads = {};
  for (const { item: i, sets } of done) {
    if (!sets) continue;
    const w = worksOf(d, i);
    const name = d.blocks.find((b) => b.id === i.blockId)?.name ?? i.name;
    for (const { muscle, share } of [...(w.main ? [{ muscle: w.main, share: 1 }] : []), ...w.also.map((a) => ({ muscle: a.muscle, share: a.share ?? d.settings.share }))]) {
      const load = (out[muscle] ??= { sets: 0, from: [] });
      load.sets += sets * share;
      const same = load.from.find((f) => f.name === name && f.share === share);
      if (same) same.sets += sets;
      else load.from.push({ name, sets, share });
    }
  }
  return out;
}
const logged = (s: Session) => s.items.map((item) => ({ item, sets: item.sets.length }));

const inLast = (days: number, s: Session, now: number) => s.endedAt > now - days * DAY;

/** Sets per muscle over the last `days` days (Infinity for all time), including sets ticked off in the current workout. */
export function muscleLoad(d: Data, now = Date.now(), days = 7): Loads {
  return loadOf(d, [
    ...d.sessions.filter((s) => inLast(days, s, now)).flatMap(logged),
    ...d.today.items.map((item) => ({ item, sets: item.sets.filter((x) => x.done).length })),
  ]);
}
/** How many weeks a period has. All time runs from your first workout, and is never under one. */
export function weeksIn(d: Data, days: number, now = Date.now()): number {
  if (days !== Infinity) return days / 7;
  return Math.max(1, d.sessions.length ? (now - d.sessions[0].startedAt) / DAY / 7 : 0);
}
/** Sets per muscle in one finished workout. */
export function sessionLoad(d: Data, s: Session): Loads {
  return loadOf(d, logged(s));
}
/** How many different exercises trained a muscle. */
export const exercisesIn = (l: Load) => new Set(l.from.map((f) => f.name)).size;

export function weekStart(t: number): number {
  const x = new Date(t);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // Monday
  return x.getTime();
}

/** Every day of the last `weeks` weeks, Monday first, with the workouts finished on it. Null marks days still to come. */
export function attendance(d: Data, weeks: number, now = Date.now()): { at: number; workouts: string[] | null }[] {
  const byDay = new Map<string, string[]>();
  for (const s of d.sessions) {
    const key = new Date(s.startedAt).toDateString();
    byDay.set(key, [...(byDay.get(key) ?? []), s.name]);
  }
  const start = new Date(weekStart(now));
  start.setDate(start.getDate() - (weeks - 1) * 7);
  return Array.from({ length: weeks * 7 }, (_, i) => {
    const x = new Date(start);
    x.setDate(x.getDate() + i); // by calendar day, so clock changes don't shift it
    return { at: x.getTime(), workouts: x.getTime() > now ? null : byDay.get(x.toDateString()) ?? [] };
  });
}

export function stats(d: Data, now = Date.now()) {
  const weeks = new Set(d.sessions.map((s) => weekStart(s.startedAt)));
  const w = new Date(weekStart(now));
  if (!weeks.has(w.getTime())) w.setDate(w.getDate() - 7); // the current week isn't over, so it can't break the streak
  let streak = 0;
  while (weeks.has(w.getTime())) {
    streak++;
    w.setDate(w.getDate() - 7);
  }
  return { last7: d.sessions.filter((s) => inLast(7, s, now)).length, total: d.sessions.length, streak };
}

/* ---------- loading and importing ---------- */

const arr = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const str = (v: unknown, or = '') => (typeof v === 'string' ? v.slice(0, 60) : or);
/** Notes are free text, so unlike names they are never shortened. */
const noteText = (v: unknown) => (typeof v === 'string' ? v : '');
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
      works: parseWorks(b.works) ?? guessWorks(str(b.name)), // blocks from before muscle tags get a guess
      sets: clamp(b.sets, 'sets'), reps: clamp(b.reps, 'reps'), weight: clamp(b.weight, 'weight'), rest: clamp(b.rest, 'rest'),
    })),
    workouts: arr(r.workouts).map((w) => ({
      id: str(w.id) || uid(), name: str(w.name, 'Workout'),
      parts: fixPairs(arr(w.parts).map((p) => ({
        blockId: str(p.blockId), sets: clamp(p.sets, 'sets'), reps: clamp(p.reps, 'reps'), rest: clamp(p.rest, 'rest'),
        ...(str(p.pair) && { pair: str(p.pair) }),
      }))),
    })),
    today: {
      name: str(t.name),
      startedAt: typeof t.startedAt === 'number' ? t.startedAt : null,
      note: noteText(t.note),
      items: fixPairs(arr(t.items).map((i) => ({
        id: str(i.id) || uid(), blockId: str(i.blockId), name: str(i.name, 'Exercise'), color: color(i.color),
        rest: clamp(i.rest, 'rest'), ...(str(i.pair) && { pair: str(i.pair) }),
        sets: arr(i.sets).map((s) => ({ ...set(s), done: s.done === true })),
      })).filter((i) => i.sets.length)),
    },
    sessions: arr(r.sessions).map((s) => ({
      id: str(s.id) || uid(), name: str(s.name, 'Workout'), startedAt: num(s.startedAt, 0), endedAt: num(s.endedAt, 0),
      ...(noteText(s.note) && { note: noteText(s.note) }),
      items: fixPairs(arr(s.items).map((i) => ({
        blockId: str(i.blockId), name: str(i.name, 'Exercise'), color: color(i.color),
        ...(parseWorks(i.works) && { works: parseWorks(i.works)! }),
        ...(typeof i.rest === 'number' && { rest: clamp(i.rest, 'rest') }), ...(str(i.pair) && { pair: str(i.pair) }), sets: arr(i.sets).map(set),
      })).filter((i) => i.sets.length)),
    })).sort((a, b) => a.startedAt - b.startedAt),
    rest: r.rest && typeof r.rest.endsAt === 'number'
      ? { endsAt: r.rest.endsAt, total: Math.max(1, num(r.rest.total, 60)), label: str(r.rest.label) } : null,
    settings: { unit: r.settings?.unit === 'kg' ? 'kg' : 'lb', sound: r.settings?.sound !== false, share: clampShare(r.settings?.share), sort: SORTS.includes(r.settings?.sort) ? r.settings.sort : 'used', resurface: r.settings?.resurface !== false },
    resurfaced: arr(r.resurfaced).map((x) => ({ blockId: str(x.blockId), at: num(x.at, 0), closed: x.closed === true })),
  };
}
