import { describe, expect, it } from 'vitest';
import * as m from '../src/model';
import { guessWorks } from '../src/muscles';

const block = (id: string, over: Partial<m.Block> = {}): m.Block =>
  ({ id, name: id, color: 0, sets: 3, reps: 8, weight: 100, rest: 90, works: { main: null, also: [] }, ...over });
function setup() {
  const d = m.fresh();
  ['a', 'b', 'c'].forEach((id) => m.saveBlock(d, block(id)));
  return d;
}
const order = (d: m.Data) => d.today.items.map((i) => i.blockId).join('');

describe('stacking', () => {
  it('inserts, reorders and removes', () => {
    const d = setup();
    m.insertBlock(d, 'a');
    m.insertBlock(d, 'b');
    m.insertBlock(d, 'c', 1);
    expect(order(d)).toBe('acb');
    m.moveItems(d, [d.today.items[0].id], 2);
    expect(order(d)).toBe('cba');
    m.moveItems(d, [d.today.items[2].id], 0);
    expect(order(d)).toBe('acb');
    m.removeItems(d, [d.today.items[1].id]);
    expect(order(d)).toBe('ab');
  });

  it('saves a stack and drops it back in with current block weights', () => {
    const d = setup();
    m.insertBlock(d, 'a');
    m.insertBlock(d, 'b');
    m.resizeSets(d.today.items[0], 5);
    m.saveWorkout(d, 'Push');
    m.saveWorkout(d, 'push');
    expect(d.workouts).toHaveLength(1);
    d.today = m.emptyToday();
    m.saveBlock(d, block('a', { weight: 110 }));
    m.insertBlock(d, 'c');
    m.insertWorkout(d, d.workouts[0].id, 0);
    expect(order(d)).toBe('abc');
    expect(d.today.items[0].sets).toHaveLength(5);
    expect(d.today.items[0].sets[0].weight).toBe(110);
  });

  it('deleting a block cleans up workouts but keeps history', () => {
    const d = setup();
    m.insertBlock(d, 'a');
    m.saveWorkout(d, 'Only a');
    d.today.items[0].sets[0].done = true;
    m.finish(d);
    m.deleteBlock(d, 'a');
    expect(d.workouts).toHaveLength(0);
    expect(m.series(d, 'a')).toHaveLength(1);
  });
});

describe('logging', () => {
  it('carries an edit forward to undone sets only', () => {
    const d = setup();
    m.insertBlock(d, 'a');
    const it = d.today.items[0];
    it.sets[0].done = true;
    it.sets[2].done = true;
    m.editSet(it, 1, { weight: 105 });
    expect(it.sets.map((s) => s.weight)).toEqual([100, 105, 100]);
  });

  it('keeps only completed sets and reports heavier weights', () => {
    const d = setup();
    m.insertBlock(d, 'a');
    m.insertBlock(d, 'b');
    Object.assign(d.today.items[0].sets[0], { done: true, weight: 120 });
    const s = m.finish(d)!;
    expect(s.items).toHaveLength(1);
    expect(s.items[0].sets).toEqual([{ weight: 120, reps: 8 }]);
    expect(m.upgrades(d, s).map((u) => [u.block.id, u.weight])).toEqual([['a', 120]]);
    expect(d.today.items).toHaveLength(0);
  });

  it('saves nothing when no set was done', () => {
    const d = setup();
    m.insertBlock(d, 'a');
    expect(m.finish(d)).toBeNull();
    expect(d.sessions).toHaveLength(0);
  });
});

describe('supersets', () => {
  const rows = (d: m.Data) => m.units(d.today.items).map((u) => u.map((i) => i.blockId).join('+')).join(' ');
  function paired() {
    const d = setup();
    ['a', 'b', 'c'].forEach((id) => m.insertBlock(d, id));
    m.pairItems(d, d.today.items[2].id, d.today.items[0].id);
    return d;
  }
  const A = 0;

  it('pairs, moves as one, and splits when a half is pulled out', () => {
    const d = paired();
    expect(rows(d)).toBe('a+c b');
    m.moveItems(d, d.today.items.slice(0, 2).map((i) => i.id), 1);
    expect(rows(d)).toBe('b a+c');
    m.insertBlock(d, 'b', 2);
    expect(rows(d)).toBe('b a+c b');
    m.moveItems(d, [d.today.items[1].id], 0);
    expect(rows(d)).toBe('a b c b');
    expect(d.today.items.some((i) => i.pair)).toBe(false);
  });

  it('un-pairs on removal', () => {
    const d = paired();
    m.removeItems(d, [d.today.items[A].id]);
    expect(rows(d)).toBe('c b');
    expect(d.today.items[0].pair).toBeUndefined();
  });

  it('holds up to five, and loses one without falling apart', () => {
    const d = m.fresh();
    [...'abcdef'].forEach((id) => { m.saveBlock(d, block(id)); m.insertBlock(d, id); });
    const id = (b: string) => d.today.items.find((i) => i.blockId === b)!.id;
    for (const b of 'bcde') m.pairItems(d, id(b), id('a'));
    expect(rows(d)).toBe('a+b+c+d+e f');
    m.pairItems(d, id('f'), id('c'));
    expect(rows(d)).toBe('a+b+c+d+e f'); // full
    m.pairItems(d, id('b'), id('a'));
    expect(rows(d)).toBe('a+c+d+e+b f'); // rejoining its own superset
    expect(m.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
    m.moveItems(d, [id('d')], 1);
    expect(rows(d)).toBe('a+c+e+b d f');
    m.pairItems(d, id('a'), id('f'));
    expect(rows(d)).toBe('c+e+b d f+a');
  });

  it('rests once per round however many there are', () => {
    const d = setup();
    [...'abc'].forEach((x) => m.insertBlock(d, x));
    const [x, y, z] = d.today.items;
    m.pairItems(d, y.id, x.id);
    m.pairItems(d, z.id, x.id);
    const rests = [x, y, z].map((it) => { it.sets[0].done = true; return m.restAfter(d, it, 0); });
    expect(rests).toEqual([0, 0, 90]);
    expect(m.nextSet(d)).toEqual({ item: x, index: 1 });
  });

  it('alternates exercises and rests only after both, for the longer rest', () => {
    const d = paired();
    const [x, y] = d.today.items;
    y.rest = 120;
    m.resizeSets(y, 2);
    const steps: string[] = [];
    for (let n = m.nextSet(d); n && n.item !== d.today.items[2]; n = m.nextSet(d, n.item)) {
      n.item.sets[n.index].done = true;
      steps.push(`${n.item.blockId}${n.index + 1}:${m.restAfter(d, n.item, n.index)}`);
    }
    expect(steps).toEqual(['a1:0', 'c1:120', 'a2:0', 'c2:120', 'a3:120']);
    expect(x.sets.every((s) => s.done)).toBe(true);
  });

  it('survives saving as a workout, a backup, and deleting one block', () => {
    const d = paired();
    m.saveWorkout(d, 'W');
    expect(m.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
    d.today = m.emptyToday();
    m.insertWorkout(d, d.workouts[0].id);
    m.insertWorkout(d, d.workouts[0].id);
    expect(rows(d)).toBe('a+c b a+c b');
    m.deleteBlock(d, 'c');
    expect(d.workouts[0].parts.some((p) => p.pair)).toBe(false);
  });
});

describe('records', () => {
  it('needs history and a strictly heavier finished set', () => {
    const d = setup();
    const lift = (weight: number, reps = 8) => {
      d.today.items = [];
      m.insertBlock(d, 'a');
      Object.assign(d.today.items[0].sets[0], { weight, reps, done: true });
      return m.records(d).map((r) => [r.before, r.weight]);
    };
    expect(lift(100)).toEqual([]); // first time ever
    m.finish(d);
    expect(lift(100, 20)).toEqual([]); // more reps, same weight
    expect(lift(105)).toEqual([[100, 105]]);
    d.today.items[0].sets[0].done = false;
    expect(m.records(d)).toEqual([]);
  });
});

describe('progress', () => {
  it('counts week streaks without breaking on an unfinished week', () => {
    const d = m.fresh();
    const now = new Date(2026, 11, 16, 12).getTime(); // a Wednesday
    const at = (days: number) => {
      const t = now - days * 864e5;
      d.sessions.push({ id: m.uid(), name: '', startedAt: t, endedAt: t, items: [] });
    };
    at(7); at(14); at(28);
    expect(m.stats(d, now)).toEqual({ last7: 0, total: 3, streak: 2 });
    at(1);
    expect(m.stats(d, now)).toEqual({ last7: 1, total: 4, streak: 3 });
  });

  it('counts workouts from the last 7 days, even across a Monday', () => {
    const d = m.fresh();
    const monday = new Date(2026, 11, 14, 12).getTime();
    for (const days of [0, 2, 6.9, 7.1]) d.sessions.push({ id: m.uid(), name: '', startedAt: monday - days * 864e5, endedAt: monday - days * 864e5, items: [] });
    expect(m.stats(d, monday).last7).toBe(3);
  });
});

describe('backup', () => {
  it('round-trips', () => {
    const d = setup();
    m.insertBlock(d, 'a');
    m.saveWorkout(d, 'W');
    d.today.items[0].sets[0].done = true;
    m.finish(d);
    m.insertBlock(d, 'b');
    expect(m.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });
  it('rejects other files and repairs bad values', () => {
    expect(() => m.parse({ hello: 1 })).toThrow();
    expect(() => m.parse(null)).toThrow();
    const d = m.parse({ version: 1, blocks: [{ name: 'X', sets: 9999, weight: 'heavy', color: 99 }], sessions: [] });
    expect(d.blocks[0]).toMatchObject({ name: 'X', sets: 12, weight: 0, reps: 1, color: 3 });
  });
});

describe('muscle map', () => {
  const now = Date.now();
  const works = (share: number) => ({ main: 'lowerchest' as const, also: [{ muscle: 'triceps' as const, share }] });
  function trained() {
    const d = m.fresh();
    m.saveBlock(d, block('a', { works: works(0.5) }));
    const log = (days: number, n: number) => d.sessions.push({
      id: m.uid(), name: '', startedAt: now - days * 864e5, endedAt: now - days * 864e5,
      items: [{ blockId: 'a', name: 'a', color: 0, works: works(0.5), sets: Array.from({ length: n }, () => ({ weight: 1, reps: 1 })) }],
    });
    log(8, 10);
    log(6.9, 3);
    log(1, 2);
    return d;
  }

  it('counts seven days: main in full, secondary by its share', () => {
    const load = m.muscleLoad(trained(), now);
    expect(load.lowerchest?.sets).toBe(5);
    expect(load.triceps?.sets).toBe(2.5);
    expect(load.triceps?.from).toEqual([{ name: 'a', sets: 5, share: 0.5 }]);
    expect(load.quads).toBeUndefined();
  });

  it('uses the default from settings for sliders that were never moved', () => {
    const d = trained();
    d.blocks[0].works.also = [{ muscle: 'triceps', share: null }, { muscle: 'frontdelts', share: 0.5 }];
    expect(m.muscleLoad(d, now).triceps?.sets).toBe(5);
    d.settings.share = 0.8;
    const load = m.muscleLoad(d, now);
    expect([load.lowerchest?.sets, load.triceps?.sets, load.frontdelts?.sets]).toEqual([5, 4, 2.5]);
    const saved = m.parse(JSON.parse(JSON.stringify(d)));
    expect(saved).toEqual(d);
    expect(m.parse({ ...saved, settings: { unit: 'lb' } }).settings.share).toBe(1); // saves from before this setting
  });

  it('covers longer periods, and measures all time from the first workout', () => {
    const d = m.fresh();
    d.blocks.push(block('a', { works: { main: 'lowerchest', also: [] } }));
    for (const days of [100, 20, 10, 3]) d.sessions.push({ id: m.uid(), name: '', startedAt: now - days * 864e5, endedAt: now - days * 864e5, items: [{ blockId: 'a', name: 'a', color: 0, sets: [{ weight: 1, reps: 1 }] }] });
    const sets = (days?: number) => m.muscleLoad(d, now, days).lowerchest?.sets;
    expect([sets(), sets(14), sets(28), sets(Infinity)]).toEqual([1, 2, 3, 4]);
    expect([7, 14, 28].map((n) => m.weeksIn(d, n, now))).toEqual([1, 2, 4]);
    expect(m.weeksIn(d, Infinity, now)).toBeCloseTo(100 / 7);
    d.sessions.splice(0, 3); // started three days ago
    expect(m.weeksIn(d, 28, now)).toBe(4);
    expect(m.weeksIn(d, Infinity, now)).toBe(1);
    expect(m.weeksIn(m.fresh(), Infinity, now)).toBe(1);
  });

  it('counts sets and exercises for a single workout', () => {
    const d = trained();
    d.today = m.emptyToday();
    m.saveBlock(d, block('b', { works: { main: 'triceps', also: [] } }));
    for (const id of ['a', 'a', 'b']) m.insertBlock(d, id)!.sets.forEach((x) => { x.done = true; });
    const n = d.today.items[0].sets.length;
    const load = m.sessionLoad(d, m.finish(d, now)!); // the earlier workouts don't count
    expect(load.lowerchest?.sets).toBe(2 * n);
    expect(m.exercisesIn(load.lowerchest!)).toBe(1); // the same exercise stacked twice
    expect(load.triceps?.sets).toBe(2 * n * 0.5 + n);
    expect(m.exercisesIn(load.triceps!)).toBe(2);
    expect(load.quads).toBeUndefined();
  });

  it('includes ticked sets from the workout in progress', () => {
    const d = trained();
    m.insertBlock(d, 'a');
    d.today.items[0].sets[0].done = true;
    expect(m.muscleLoad(d, now).lowerchest?.sets).toBe(6);
  });

  it('applies retagging to past workouts, and remembers tags of deleted blocks', () => {
    const d = trained();
    m.saveBlock(d, block('a', { works: works(1) }));
    expect(m.muscleLoad(d, now).triceps?.sets).toBe(5);
    m.deleteBlock(d, 'a');
    expect(m.muscleLoad(d, now).triceps?.sets).toBe(2.5);
  });

  it('guesses tags for blocks saved before tags existed, and cleans bad ones', () => {
    const old = { id: 'x', name: 'Bench press', sets: 3, reps: 8, weight: 100, rest: 90, color: 0 };
    const d = m.parse({ version: 1, sessions: [], blocks: [
      old,
      { ...old, works: { main: null, also: [] } },
      { ...old, works: { main: 'lowerchest', also: [{ muscle: 'lowerchest', share: 1 }, { muscle: 'wings' }, { muscle: 'abs', share: 7 }] } },
    ] });
    expect(d.blocks[0].works).toEqual(guessWorks('Bench press'));
    expect(m.parse({ version: 1, sessions: [], blocks: [{ ...old, works: { main: 'chest', also: [] } }] }).blocks[0].works.main).toBe('lowerchest'); // a group that was split up
    expect(d.blocks[1].works.main).toBeNull(); // cleared on purpose, so no guess
    expect(d.blocks[2].works.also).toEqual([{ muscle: 'abs', share: 1 }]);
  });

  it.each([
    ['Bench press', 'lowerchest'], ['Incline press', 'upperchest'], ['Incline dumbbell fly', 'upperchest'], ['Tricep press', 'triceps'],
    ['Shoulder press', 'frontdelts'], ['Front raise', 'frontdelts'], ['Lateral raise', 'sidedelts'], ['Shoulder raise', 'sidedelts'],
    ['Rear delt fly', 'reardelts'], ['Face pull', 'reardelts'], ['Upright row', 'sidedelts'],
    ['Shrug', 'traps'], ['Barbell row', 'midback'], ['Lat pulldown', 'lats'], ['Pull-up', 'lats'], ['Back extension', 'lowerback'],
    ['Leg press', 'quads'], ['Leg curl', 'hamstrings'], ['Hammer curl', 'biceps'], ['Hanging leg raise', 'abs'], ['Russian twist', 'obliques'], ['Mystery', null],
  ])('guesses %s', (name, main) => expect(guessWorks(name).main).toBe(main));

  it('leaves chosen exercises out of a saved workout', () => {
    const d = m.parse({ version: 1, sessions: [], blocks: ['A', 'B', 'C'].map((name) => ({ id: name, name })), workouts: [{ id: 'w', name: 'W', parts: ['A', 'B', 'C'].map((blockId) => ({ blockId, sets: 3, reps: 8, rest: 60, ...(blockId !== 'C' && { pair: 'q' }) })) }] });
    m.insertWorkout(d, 'w', undefined, [1]);
    expect(d.today.items.map((i) => [i.blockId, i.pair])).toEqual([['A', undefined], ['C', undefined]]);
    expect(d.workouts[0].parts).toHaveLength(3); // the saved one is untouched
  });

  it('puts a removed block back without losing what happened since', () => {
    const d = m.parse({ version: 1, sessions: [], blocks: ['A', 'B', 'C'].map((name) => ({ id: name, name })) });
    const [a, b] = ['A', 'B'].map((id) => m.insertBlock(d, id)!);
    m.pairItems(d, b.id, a.id);
    d.today.startedAt = 1;
    const before = structuredClone(d.today);
    m.removeItems(d, [a.id]);
    d.today.items[0].sets[0].done = true;
    m.insertBlock(d, 'C');
    m.undoRemove(d, before);
    expect(d.today.items.map((i) => i.blockId)).toEqual(['A', 'B', 'C']);
    expect(d.today.items[1].sets[0].done).toBe(true);
    expect(m.units(d.today.items).map((u) => u.length)).toEqual([2, 1]);
    d.today = m.emptyToday();
    m.undoRemove(d, before);
    expect(d.today.items).toEqual([]); // the workout was finished in the meantime
  });
});

describe('sorting blocks', () => {
  const now = 100 * 864e5;
  const ses = (daysAgo: number, ...ids: string[]) => ({ id: `${daysAgo}`, name: '', startedAt: now - daysAgo * 864e5 - 1, endedAt: now - daysAgo * 864e5,
    items: ids.map((blockId) => ({ blockId, name: blockId, color: 0, sets: [{ weight: 1, reps: 1 }, { weight: 1, reps: 1 }] })) });
  const d = () => m.parse({ version: 1, blocks: ['squat', 'Bench', 'Row', 'Curl'].map((name) => ({ id: name, name })),
    sessions: [ses(60, 'Curl'), ses(50, 'Curl'), ses(40, 'Curl'), ses(9, 'Row', 'Row'), ses(5, 'squat'), ses(2, 'squat', 'Bench')] });
  const order = (sort: m.Sort) => { const x = d(); x.settings.sort = sort; return m.sortedBlocks(x, now).map((b) => b.name); };

  it('counts workouts in the last 30 days, not sets', () => {
    expect(Object.fromEntries(m.timesUsed(d(), now))).toEqual({ Row: 1, squat: 2, Bench: 1 });
    expect(order('used')).toEqual(['squat', 'Bench', 'Row', 'Curl']);
  });
  it('sorts by newest and by name', () => {
    expect(order('newest')).toEqual(['Curl', 'Row', 'Bench', 'squat']);
    expect(order('az')).toEqual(['Bench', 'Curl', 'Row', 'squat']);
  });
  it('remembers the choice and ignores unknown ones', () => {
    const x = d();
    expect(x.settings.sort).toBe('used');
    x.settings.sort = 'az';
    expect(m.parse(JSON.parse(JSON.stringify(x))).settings.sort).toBe('az');
    expect(m.parse({ ...x, settings: { sort: 'huh' } }).settings.sort).toBe('used');
  });
});

describe('resurfacing old exercises', () => {
  const D = 864e5, t0 = new Date(2026, 0, 5, 18).getTime();
  /** Trains twice a week; `plan(week)` says what was done. */
  const history = (weeks: number, plan: (week: number) => string[]) => m.parse({
    version: 1, blocks: ['Bench', 'Incline', 'Dips'].map((name) => ({ id: name, name })),
    sessions: Array.from({ length: weeks * 2 }, (_, i) => ({ id: `${i}`, name: '', startedAt: t0 + i * 3.5 * D, endedAt: t0 + i * 3.5 * D,
      items: plan(i >> 1).map((blockId) => ({ blockId, name: blockId, color: 0, sets: [{ weight: 1, reps: 1 }] })) })),
  });
  const names = (d: m.Data, now: number) => m.dropped(d, now).map((x) => x.block.name);
  const end = (weeks: number) => t0 + weeks * 7 * D;

  it('finds what was regular for weeks and then dropped', () => {
    const d = history(12, (w) => (w < 6 ? ['Bench', 'Incline'] : ['Bench']));
    expect(names(d, end(12))).toEqual(['Incline']);
    expect(names(history(8, (w) => (w < 6 ? ['Bench', 'Incline'] : ['Bench'])), end(8))).toEqual([]); // only two weeks ago
  });
  it('ignores things only tried a few times, and time off from the gym', () => {
    expect(names(history(12, (w) => (w < 3 ? ['Bench', 'Dips'] : ['Bench'])), end(12))).toEqual([]);
    expect(names(history(6, () => ['Bench', 'Incline']), end(14))).toEqual([]);
  });
  it('never repeats day after day', () => {
    const d = history(16, (w) => (w < 6 ? ['Bench', 'Incline', 'Dips'] : ['Bench']));
    const seen: [number, string][] = [];
    for (let day = 0; day < 90; day++) {
      const r = m.resurface(d, end(16) + day * D);
      if (r) seen.push([day, r.block.name]);
    }
    expect(seen).toEqual([[0, 'Incline'], [7, 'Dips'], [60, 'Incline'], [67, 'Dips']]);
  });
  it('stays for the day until closed, and can be turned off', () => {
    const d = history(12, (w) => (w < 6 ? ['Bench', 'Incline'] : ['Bench']));
    const now = end(12);
    expect(m.resurface(d, now)?.block.name).toBe('Incline');
    const saved = m.parse(JSON.parse(JSON.stringify(d)));
    expect(m.resurface(saved, now + 60000)?.block.name).toBe('Incline');
    m.closeReminder(saved);
    expect(m.resurface(saved, now + 120000)).toBeNull();
    d.settings.resurface = false;
    expect(m.resurface(d, now)).toBeNull();
  });
});

describe('days trained', () => {
  it('marks each calendar day, Monday first, and leaves days to come blank', () => {
    const now = new Date(2026, 11, 16, 12).getTime(); // a Wednesday
    const at = (mo: number, day: number, hour: number) => new Date(2026, mo, day, hour).getTime();
    const ses = (name: string, t: number) => ({ id: name, name, startedAt: t, endedAt: t + 36e5, items: [] });
    const d = m.parse({ version: 1, blocks: [], sessions: [ses('Late', at(11, 14, 23)), ses('A', at(11, 16, 7)), ses('B', at(11, 16, 11)), ses('Autumn', at(9, 26, 18)), ses('Old', at(0, 1, 9))] });
    const days = m.attendance(d, 16, now);
    expect(days).toHaveLength(112);
    expect(new Set(days.map((x) => new Date(x.at).getHours()))).toEqual(new Set([0])); // clock changes don't shift it
    expect(days.slice(-7).map((x) => x.workouts)).toEqual([['Late'], [], ['A', 'B'], null, null, null, null]);
    expect(days.filter((x) => x.workouts?.length).map((x) => new Date(x.at).getDate())).toEqual([26, 14, 16]);
  });
});

describe('notes and saving past workouts', () => {
  const train = (d: m.Data, done = true) => {
    m.insertBlock(d, 'a');
    d.today.startedAt = Date.now();
    d.today.items[0].sets[0].done = done;
  };

  const lastNote = (d: m.Data) => d.sessions[d.sessions.length - 1]?.note ?? '';

  it('keeps a note with its workout and shows only the newest', () => {
    const d = setup();
    train(d);
    d.today.note = 'try incline';
    m.finish(d);
    expect(lastNote(d)).toBe('try incline');
    expect(d.today.note).toBe('');
    expect(m.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
    train(d);
    m.finish(d);
    expect(lastNote(d)).toBe('');
    expect(d.sessions[0].note).toBe('try incline');
  });

  it('can carry a note forward, and never loses one when no sets were done', () => {
    const d = setup();
    train(d, false);
    d.today.note = 'first';
    m.finish(d);
    expect(d.today.note).toBe('first');
    train(d);
    m.finish(d);
    train(d, false);
    d.today.note = 'second';
    m.finish(d);
    expect(lastNote(d)).toBe('first\nsecond');
    train(d);
    m.keepNote(d, lastNote(d));
    m.finish(d);
    expect(lastNote(d)).toBe('first\nsecond');
    m.setNote(d.sessions[1], '');
    expect(d.sessions[1]).not.toHaveProperty('note');
  });

  it('keeps long notes whole when loading a save or backup', () => {
    const d = m.fresh();
    const long = 'Felt strong today, go up five pounds next time.\n'.repeat(20);
    d.today.note = long;
    d.sessions.push({ id: 's', name: 'Push', startedAt: 1, endedAt: 2, note: long, items: [] });
    const back = m.parse(JSON.parse(JSON.stringify(d)));
    expect(back.today.note).toBe(long);
    expect(back.sessions[0].note).toBe(long);
    expect(m.parse({ ...d, today: { note: 5 } }).today.note).toBe('');
  });

  it('brings a note back for the same workout, next to the one from the last workout', () => {
    const d = setup();
    const go = (name: string, note: string) => { train(d); d.today.name = name; d.today.note = note; m.finish(d); };
    const shown = (name: string) => { d.today.name = name; return m.notesFor(d).map((s) => s.note); };
    go('Push 1', 'incline');
    expect(shown('push 1')).toEqual(['incline']); // once, not twice
    go('Pull', 'straps');
    expect(shown('')).toEqual(['straps']);
    expect(shown('Push 1')).toEqual(['straps', 'incline']);
    go('Push 1', '');
    go('Pull', '');
    expect(shown('Push 1')).toEqual([]);
    go('', 'loose');
    m.saveSession(d, d.sessions[d.sessions.length - 1], 'Arms');
    go('Pull', '');
    expect(shown('Arms')).toEqual(['loose']);
  });

  it('saves a past workout with its supersets, rests and deleted blocks', () => {
    const d = setup();
    for (const id of ['a', 'b', 'c']) m.insertBlock(d, id);
    m.pairItems(d, d.today.items[1].id, d.today.items[0].id);
    d.today.items[2].rest = 45;
    d.today.startedAt = 1;
    for (const i of d.today.items) i.sets[0].done = i.sets[1].done = true;
    const s = m.finish(d)!;
    expect(m.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
    m.deleteBlock(d, 'c');
    m.saveSession(d, s, 'Again');
    expect(d.blocks.some((b) => b.id === 'c')).toBe(true);
    const [a, b, c] = d.workouts[0].parts;
    expect(a.pair).toBeTruthy();
    expect(b.pair).toBe(a.pair);
    expect(c).toEqual({ blockId: 'c', sets: 2, reps: 8, rest: 45 });
    expect(d.today.items).toEqual([]);
  });

  it('saves workouts from before rests were kept', () => {
    const d = setup();
    const old = m.parse({ version: 1, blocks: d.blocks, sessions: [{ id: 's', name: 'Old', startedAt: 1, endedAt: 2, items: [{ blockId: 'a', name: 'a', color: 0, sets: [{ weight: 5, reps: 6 }] }] }] });
    m.saveSession(old, old.sessions[0], 'Old');
    expect(old.workouts[0].parts).toEqual([{ blockId: 'a', sets: 1, reps: 6, rest: 90 }]);
  });
});
