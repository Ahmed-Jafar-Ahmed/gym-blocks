import { describe, expect, it } from 'vitest';
import { understand } from '../src/voice';

const named = (...l: string[]) => l.map((name) => ({ id: name, name }));
const blocks = named('Bench press', 'Tricep press', 'Shoulder raise', 'Squat', 'Barbell row', 'Pull-up', 'Incline press');
const workouts = named('Push', 'Pull day', 'Leg day');
const read = (t: string, b = blocks, w = workouts) => {
  const r = understand(t, b, w);
  return `${r.mode}: ${r.picks.map((p) => (p.choice ? `${p.choice.kind === 'new' ? '+' : ''}${p.choice.name}` : `?${p.options.map((o) => o.name).join('/')}`)).join(', ')}`;
};

describe('tap to talk', () => {
  it.each([
    // the two ways it was first asked for
    ['Hey, can you add my layout today to be push', 'replace: Push'],
    ['can you have my layout today be bench press, tricep press, shoulder raise', 'replace: Bench press, Tricep press, Shoulder raise'],
    // dictation often leaves out the commas
    ['bench press tricep press shoulder raise', 'replace: Bench press, Tricep press, Shoulder raise'],
    ['Bench press and then squats and pull ups please', 'replace: Bench press, Squat, Pull-up'],
    ['today is pull day', 'replace: Pull day'],
    ['make today leg day', 'replace: Leg day'],
    ["Let's do pullups.", 'replace: Pull-up'],
    // add only when it starts with add
    ['add squat', 'add: Squat'],
    ['Can you also add the barbell row and squat', 'add: Barbell row, Squat'],
    ['add my push workout', 'add: Push'],
    ['bench press and add squat', 'replace: Bench press, Squat'],
    // misheard or shortened
    ['try set press', 'replace: Tricep press'],
    ['bench, barbell roe', 'replace: Bench press, Barbell row'],
    ['push then squat', 'replace: Push, Squat'],
  ])('%s', (said, want) => expect(read(said)).toBe(want));

  it.each([
    ['bench press and lateral raises', 'replace: Bench press, +Lateral raise'],
    ['lateral raise face pull', 'replace: +Lateral raise, +Face pull'],
    ['zottman curl', 'replace: +Zottman curl'],
    ['bench press, cable shoulder thing', 'replace: Bench press, +Cable shoulder thing'],
    ['tricep pushdown', 'replace: +Tricep pushdown'],
  ])('offers to create: %s', (said, want) => expect(read(said)).toBe(want));

  it('asks when it could be more than one thing', () => {
    expect(read('press')).toBe('replace: ?Bench press/Tricep press/Incline press');
    expect(read('incline bench press')).toBe('replace: ?Bench press/Incline press/Incline bench press');
    expect(read('push', blocks, named('Push A', 'Push B'))).toBe('replace: ?Push A/Push B');
  });

  it('keeps similar exercises apart', () => {
    expect(read('pushdown', named('Pulldown'))).toBe('replace: +Pushdown');
    expect(read('dumbbell row')).toBe('replace: +Dumbbell row');
    expect(read('push up')).toBe('replace: +Push-up');
  });

  it('handles names containing filler words, numbers it cannot use, and nothing at all', () => {
    expect(read('clean and press and squat', named('Clean and press', 'Squat'))).toBe('replace: Clean and press, Squat');
    expect(read('today is day one', blocks, named('Day one'))).toBe('replace: Day one');
    expect(read('bench press 3 sets of 10 and squat')).toBe('replace: Bench press, Squat');
    expect(read('um, can you please')).toBe('replace: ');
    expect(read('')).toBe('replace: ');
  });

  it('says when a match was a guess', () => {
    expect(understand('try set press', blocks, workouts).picks[0].sure).toBe(false);
    expect(understand('squats', blocks, workouts).picks[0].sure).toBe(true);
  });
});
