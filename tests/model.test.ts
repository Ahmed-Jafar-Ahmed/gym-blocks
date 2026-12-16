import { describe, expect, it } from 'vitest';
import * as m from '../src/model';

const block = (id: string, over: Partial<m.Block> = {}): m.Block =>
  ({ id, name: id, color: 0, sets: 3, reps: 8, weight: 100, rest: 90, ...over });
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
    m.moveItem(d, d.today.items[0].id, 2);
    expect(order(d)).toBe('cba');
    m.moveItem(d, d.today.items[2].id, 0);
    expect(order(d)).toBe('acb');
    m.removeItem(d, d.today.items[1].id);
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

describe('progress', () => {
  it('counts week streaks without breaking on an unfinished week', () => {
    const d = m.fresh();
    const now = new Date(2026, 11, 16, 12).getTime(); // a Wednesday
    const at = (days: number) => {
      const t = now - days * 864e5;
      d.sessions.push({ id: m.uid(), name: '', startedAt: t, endedAt: t, items: [] });
    };
    at(7); at(14); at(28);
    expect(m.stats(d, now)).toEqual({ thisWeek: 0, total: 3, streak: 2 });
    at(1);
    expect(m.stats(d, now)).toEqual({ thisWeek: 1, total: 4, streak: 3 });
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
