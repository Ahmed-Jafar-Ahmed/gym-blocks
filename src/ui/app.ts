import { sfx } from '../audio';
import * as m from '../model';
import { clampShare, guessWorks, MUSCLES, MUSCLE_IDS, type Muscle } from '../muscles';
import { data, exportBackup, replaceAll, save, saveFailed } from '../storage';
import { muscleMap } from './body';
import { celebrate } from './celebrate';
import { progressChart } from './chart';
import { confirmSheet, h, readNumber, sheet, stepper, toast } from './dom';
import { micIcon, noteSheet, talkSheet, type Spoken } from './talk';
import { draggable, type Drop, type DropZone } from './drag';

type Tab = 'today' | 'blocks' | 'progress';

const STARTERS: [string, number, number, number, number][] = [ // name, color, sets, reps, rest
  ['Bench press', 0, 3, 8, 120], ['Squat', 5, 3, 8, 150], ['Deadlift', 6, 3, 5, 180],
  ['Barbell row', 3, 3, 10, 90], ['Overhead press', 1, 3, 8, 120], ['Pull-up', 4, 3, 8, 90],
];
const PERIODS: [string, number, string][] = [ // label, days, words for a muscle with no sets
  ['7 days', 7, 'Not trained in the last 7 days'], ['2 weeks', 14, 'Not trained in the last 2 weeks'],
  ['4 weeks', 28, 'Not trained in the last 4 weeks'], ['6 months', 182, 'Not trained in the last 6 months'],
  ['Last year', 365, 'Not trained in the last year'], ['All time', Infinity, 'Not trained yet'],
];
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
/** 4:05, or 1:04:05 from an hour on. */
const elapsed = (ms: number) => {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return sec < 3600 ? mmss(sec) : `${Math.floor(sec / 3600)}:${mmss(sec % 3600).padStart(5, '0')}`;
};
const kg = (w: number) => (w ? `${w} ${data.settings.unit}` : 'bodyweight');
const setText = (x: { weight: number; reps: number }) => (x.weight ? `${x.weight}×${x.reps}` : `${x.reps}`);
/** "135×8, all 4 sets" when they match, otherwise every set. */
const setsText = (l: { weight: number; reps: number }[]) =>
  l.length > 1 && l.every((x) => x.weight === l[0].weight && x.reps === l[0].reps) ? `${setText(l[0])}, all ${l.length} sets` : l.map(setText).join(', ');
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export class App {
  private tab: Tab = 'today';
  private trayKind: 'blocks' | 'workouts' = 'blocks';
  private openId: string | null = null; // expanded block during a workout
  private adding = false; // tray shown mid-workout
  private openLogs = new Set<string>(); // workouts unfolded in the history
  private chartId: string | null = null;
  private muscle: Muscle | null = null; // picked on the muscle map
  private period = PERIODS[0]; // for the muscle map; back to 7 days each time the app opens
  private glow: string | null = null; // block that just set a record, for one render
  private goUntil = 0; // keeps "Go!" up briefly after a rest
  private wake: WakeLockSentinel | null = null;

  private main = h('main');
  private head = h('header', { class: 'top' });
  private dock = h('div', { class: 'dock' });
  private nav = h('nav');

  constructor(root: HTMLElement) {
    root.append(this.head, this.main, this.dock, this.nav);
    if (data.today.startedAt !== null) this.openId = m.nextSet(data)?.item.id ?? null;
    this.render();
    setInterval(() => this.tick(), 200);
    document.addEventListener('visibilitychange', () => { this.tick(); void this.keepAwake(); });
  }

  private commit() {
    document.querySelector('.toast.undo')?.remove(); // an older undo would also throw away this change
    save();
    if (saveFailed) toast("Couldn't save. Storage may be full.");
    this.render();
  }

  private render() {
    const top = this.main.scrollTop;
    const tray = this.dock.querySelector('.tiles')?.scrollLeft ?? 0;
    const view = { today: () => this.today(), blocks: () => this.blocks(), progress: () => this.progress() }[this.tab]();
    this.main.replaceChildren(...view);
    this.main.className = this.tab;
    this.main.scrollTop = top;
    this.renderDock();
    this.dock.querySelector('.tiles')?.scrollTo(tray, 0);
    this.nav.replaceChildren(...(['today', 'blocks', 'progress'] as Tab[]).map((t) =>
      h('button', { 'aria-current': t === this.tab ? 'page' : null, onclick: () => this.go(t) }, t[0].toUpperCase() + t.slice(1))));
    void this.keepAwake();
  }

  private go(t: Tab) {
    this.tab = t;
    this.render();
    this.main.scrollTop = 0;
  }

  private header(title: string, ...right: (Node | null)[]) {
    this.head.replaceChildren(h('h1', {}, title), h('div', { class: 'row' }, ...right,
      h('button', { class: 'icon', 'aria-label': 'Settings', onclick: () => this.settings() }, '⚙︎')));
  }

  /** A studded brick. One stud per set. */
  private brick(b: { name: string; color: number }, sets: number, sub: string, ...extra: Node[]) {
    return h('div', { class: 'brick', '--c': m.COLORS[b.color] },
      h('div', { class: 'studs', 'aria-hidden': 'true' }, ...Array.from({ length: sets }, () => h('i'))),
      h('div', { class: 'face' }, h('div', { class: 'label' }, h('b', {}, b.name), h('span', {}, sub)), ...extra));
  }
  private blockSub = (b: m.Block) => `${b.sets}×${b.reps} · ${kg(b.weight)}${b.rest ? ` · ${mmss(b.rest)} rest` : ''}`;

  /* ---------------- today ---------------- */

  private today(): Node[] {
    const t = data.today;
    const live = t.startedAt !== null;
    const { done, total } = m.counts(t);
    this.header(t.name || 'Today',
      live ? h('span', { class: 'elapsed', role: 'timer', 'aria-label': 'Workout time' }, elapsed(Date.now() - t.startedAt!)) : null,
      live ? h('button', { class: 'btn primary small', onclick: () => this.finishSheet() }, 'Finish')
        : t.items.length ? h('button', { class: 'btn small', onclick: () => this.saveWorkoutSheet() }, 'Save') : null);

    const stack = h('div', { class: 'stack' }, ...m.units(t.items).map((u, i) => this.stackRow(u, i, live)));
    if (!t.items.length) {
      stack.append(h('div', { class: 'empty' }, h('b', {}, 'Nothing stacked yet'),
        h('span', {}, data.blocks.length ? 'Pull a block up from the tray, or tap it.' : 'Make your first block below.')));
    }
    const out: Node[] = [];
    const last = data.sessions[data.sessions.length - 1];
    for (const x of m.notesFor(data)) out.push(this.earlierNote(x, x === last, live));
    const old = this.reminder();
    if (old) out.push(old);
    if (live) out.push(h('div', { class: 'meter', role: 'progressbar', 'aria-valuenow': done, 'aria-valuemax': total, 'aria-label': 'Sets done' },
      h('i', { '--p': total ? done / total : 0 }), h('span', {}, `${done} of ${plural(total, 'set')}`)));
    out.push(stack);
    if (live) {
      out.push(h('button', { class: 'btn wide', onclick: () => { this.adding = !this.adding; this.render(); } }, this.adding ? 'Hide blocks' : '+ Add a block'));
    } else if (t.items.length) {
      out.push(h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => confirmSheet('Clear the stack?', 'Your saved blocks and workouts stay.', 'Clear', () => { data.today = m.emptyToday(); this.commit(); }) }, 'Clear'),
        h('button', { class: 'btn primary grow', onclick: () => this.start() }, 'Start workout')));
    }
    if (live) out.push(this.noteBox(data.today));
    else if (last && !last.note) out.push(this.noteBox(last));
    return out;
  }

  /** A note from an earlier workout, on top until this one is finished. */
  private earlierNote(ses: m.Session, newest: boolean, live: boolean) {
    const title = newest ? 'Note from last workout' : `Note from your last ${ses.name}`;
    const kept = data.today.note.includes(ses.note!);
    return h('section', { class: 'remind note', '--c': 'var(--blue)', 'aria-label': title },
      h('b', {}, title),
      h('span', { class: 'muted' }, newest ? `${ses.name}, ${day(ses.startedAt)}` : day(ses.startedAt)),
      h('p', {}, ses.note),
      kept ? null : h('div', { class: 'row' }, live
        ? h('button', { class: 'btn small', onclick: () => { m.keepNote(data, ses.note!); this.commit(); toast('Kept for next time'); } }, 'Keep for next time')
        : h('button', { class: 'btn small', onclick: () => this.editNote(ses) }, 'Edit')));
  }

  /** A workout's note with a button to change it. Repaints itself, so it also works inside a sheet. */
  private noteBox(on: m.Today | m.Session) {
    const el = h('div', { class: 'note-box' });
    const paint = () => el.replaceChildren(...(on.note ? [h('b', {}, 'Note'), h('p', { class: 'note-text' }, on.note)] : []),
      h('button', { class: 'btn wide', onclick: () => this.editNote(on, paint) }, on.note ? 'Edit note' : '+ Add a note'));
    paint();
    return el;
  }

  private editNote(on: m.Today | m.Session, then?: () => void) {
    const past = 'endedAt' in on && on !== data.sessions[data.sessions.length - 1];
    const title = 'endedAt' in on ? `Note on ${on.name}, ${day(on.startedAt)}` : 'Note on this workout';
    noteSheet(title, on.note ?? '', past ? 'It comes back if this was the last time you did this workout, and stays in your history.' : 'It shows on Today for your next workout, and the next time you do this one. It also stays in your history.', (text) => {
      if (text === (on.note ?? '')) return;
      m.setNote(on, text);
      this.commit();
      then?.();
    });
  }

  /** Now and then, an exercise you used to do regularly and then dropped. */
  private reminder() {
    const shown = data.resurfaced.length;
    const old = m.resurface(data);
    if (data.resurfaced.length !== shown || old) save(); // remember it was shown
    if (!old) return null;
    const { block } = old;
    const close = () => { m.closeReminder(data); };
    return h('section', { class: 'remind', '--c': m.COLORS[block.color], 'aria-label': 'Exercise you used to do' },
      h('b', {}, `Bring back ${block.name}?`),
      h('p', { class: 'muted' }, `You used to do it most weeks. Last time was ${Math.floor((Date.now() - old.last) / (7 * 864e5))} weeks ago.`),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', onclick: () => { close(); this.commit(); } }, 'Not now'),
        h('button', { class: 'btn small add', onclick: () => { close(); m.insertBlock(data, block.id); sfx.snap(); this.commit(); } }, 'Add to today')));
  }

  /** One row of the stack: a single block, or up to five together as a superset. */
  private stackRow(u: m.Item[], i: number, live: boolean) {
    const open = live && u.some((it) => it.id === this.openId);
    const bricks = u.map((it) => this.stacked(it, u, live, open));
    const el = u.length === 1 ? bricks[0] : h('div', { class: 'pair' }, h('div', { class: 'halves', 'data-n': u.length }, ...bricks), this.strap(u));
    el.dataset.row = '';
    el.style.zIndex = String(50 - Math.min(i, 49)); // each row covers the studs of the one below it
    if (open) el.append(this.logger(u));
    return el;
  }

  /** The bar that holds a superset together, and the handle for moving all of it at once. */
  private strap(u: m.Item[]) {
    const el = h('div', { class: 'strap' }, h('span', {}, u.length > 2 ? `Superset of ${u.length}` : 'Superset'), this.grip());
    const pair = () => h('div', { class: 'halves', 'data-n': u.length, '--c': m.COLORS[u[0].color] }, ...u.map((it) => this.brick(it, it.sets.length, `${it.sets.length} sets`)));
    queueMicrotask(() => draggable(el, el.parentElement!, {
      from: 'stack', ghost: pair, zone: () => this.zone(), canPair: false, onDrop: (d) => this.drop(u.map((it) => it.id), d),
      swipe: { name: 'superset', onDelete: () => this.remove(u.map((it) => it.id)) },
    }));
    return el;
  }
  private grip = () => h('span', { class: 'grip', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));

  private stacked(it: m.Item, u: m.Item[], live: boolean, open: boolean) {
    const doneN = it.sets.filter((x) => x.done).length;
    const first = it.sets[0];
    const multi = u.length > 1;
    const name = multi ? `${'ABCDE'[u.indexOf(it)]}  ${it.name}` : it.name;
    const el = this.brick({ name, color: it.color }, it.sets.length,
      live ? `${doneN}/${it.sets.length} sets` : `${it.sets.length}×${first.reps} · ${kg(first.weight)}`, ...(multi ? [] : [this.grip()]));
    el.dataset.id = it.id;
    el.classList.toggle('complete', live && doneN === it.sets.length);
    el.classList.toggle('gold', live && m.records(data).some((x) => x.blockId === it.blockId));
    el.classList.toggle('glow', this.glow === it.id);
    const face = el.querySelector<HTMLElement>('.face')!;
    const tap = () => {
      if (!live) return this.itemSheet(it);
      this.openId = open ? null : it.id;
      this.render();
    };
    face.tabIndex = 0;
    face.setAttribute('role', 'button');
    if (live) face.setAttribute('aria-expanded', String(open));
    face.addEventListener('click', tap);
    face.addEventListener('keydown', (e) => { if (e.key === 'Enter') tap(); });
    draggable(face, el, {
      from: 'stack',
      ghost: () => this.brick(it, it.sets.length, `${it.sets.length} sets`),
      zone: () => this.zone(),
      canPair: true,
      onSnap: sfx.snap,
      onDrop: (d) => this.drop([it.id], d),
      swipe: { name: it.name, onDelete: () => this.remove([it.id]) },
    });
    return el;
  }

  private remove(ids: string[]) {
    const before = structuredClone(data.today);
    const out = data.today.items.filter((i) => ids.includes(i.id));
    if (!out.length) return;
    m.removeItems(data, ids);
    const next = data.today.startedAt !== null ? m.nextSet(data) : null;
    if (ids.includes(this.openId ?? '')) this.openId = next?.item.id ?? null;
    if (data.rest && out.some((i) => data.rest!.label.startsWith(`Next: ${i.name}, set`))) {
      if (next) data.rest.label = `Next: ${next.item.name}, set ${next.index + 1}`;
      else data.rest = null;
    }
    this.commit();
    toast(out.length > 1 ? 'Superset removed' : `${out[0].name} removed`, () => { m.undoRemove(data, before); this.commit(); });
  }

  private drop(ids: string[], d: Drop) {
    if (d.kind === 'tray') return this.remove(ids);
    if (d.kind === 'row') m.moveItems(data, ids, d.index);
    else m.pairItems(data, ids[0], d.targetId);
    sfx.snap();
    this.commit();
  }

  private zone(): DropZone | null {
    const stack = this.main.querySelector<HTMLElement>('.stack');
    return stack && { stack, scroller: this.main, tray: this.dock.querySelector<HTMLElement>('.tray') };
  }

  /** The set-by-set rows inside an open block. A superset lists its exercises round by round. */
  private logger(u: m.Item[]) {
    const multi = u.length > 1;
    const rounds = Math.max(...u.map((it) => it.sets.length));
    const upNext = m.nextSet(data, u[0]);
    const inputs = new Map(u.map((it) => [it, [] as { weight: HTMLInputElement; reps: HTMLInputElement }[]]));
    const field = (it: m.Item, i: number, key: 'weight' | 'reps') => {
      const input = h('input', { inputmode: key === 'weight' ? 'decimal' : 'numeric', value: it.sets[i][key], 'aria-label': `${multi ? `${it.name} ` : ''}Set ${i + 1} ${key}` });
      input.addEventListener('focus', () => input.select());
      // Updates fields in place: re-rendering here would eat the tap that moved focus away.
      input.addEventListener('change', () => {
        const n = readNumber(input.value);
        if (n !== null) m.editSet(it, i, { [key]: m.clamp(n, key) });
        inputs.get(it)!.forEach((x, k) => { x[key].value = String(it.sets[k][key]); });
        save();
      });
      return input;
    };
    const row = (it: m.Item, i: number) => {
      const st = it.sets[i];
      const f = { weight: field(it, i, 'weight'), reps: field(it, i, 'reps') };
      inputs.get(it)!.push(f);
      const next = multi && upNext?.item === it && upNext.index === i;
      return h('div', { class: `set${st.done ? ' done' : ''}${next ? ' next' : ''}`, '--c': m.COLORS[it.color] },
        h('span', { class: multi ? 'n chip' : 'n' }, multi ? 'ABCDE'[u.indexOf(it)] : i + 1), f.weight, h('span', { class: 'u' }, data.settings.unit),
        f.reps, h('span', { class: 'u' }, 'reps'),
        h('button', { class: 'check', 'aria-pressed': st.done, 'aria-label': `${multi ? `${it.name} ` : ''}Set ${i + 1} done`, onclick: () => this.toggleSet(it, i) }, '✓'));
    };
    const rows = Array.from({ length: rounds }, (_, i) => [
      multi ? h('p', { class: 'round-no' }, `Round ${i + 1}`) : null,
      ...u.filter((it) => it.sets[i]).map((it) => row(it, i)),
    ]).flat();
    const longest = u.filter((it) => it.sets.length === rounds);
    const edits = u.map((it, k) => h('button', { 'aria-label': `Edit ${it.name}`, onclick: () => this.itemSheet(it) }, u.length > 2 ? 'ABCDE'[k] : multi ? `Edit ${'ABCDE'[k]}` : 'More'));
    const word = multi ? 'Round' : 'Set';
    return h('div', { class: 'logger', '--c': m.COLORS[u[0].color] },
      multi && u.some((it) => m.lastTime(data, it.blockId)) ? h('p', { class: 'round-no' }, 'Last time') : null,
      ...u.map((it, k) => {
        const last = m.lastTime(data, it.blockId);
        return last && h('p', { class: multi ? 'last tight' : 'last' }, `${multi ? 'ABCDE'[k] : `Last time, ${day(last.at)}`}: ${setsText(last.sets)}`);
      }),
      ...rows,
      h('div', { class: 'row tools' },
        h('button', { disabled: rounds <= 1 || longest.some((it) => it.sets[rounds - 1].done), onclick: () => { longest.forEach((it) => m.resizeSets(it, rounds - 1)); this.commit(); } }, `− ${word}`),
        h('button', { disabled: rounds >= m.LIMITS.sets[1], onclick: () => { u.forEach((it) => m.resizeSets(it, rounds + 1)); this.commit(); } }, `+ ${word}`),
        ...(u.length > 2 ? [] : edits)),
      u.length > 2 ? h('div', { class: 'row tools' }, h('span', {}, 'Edit'), ...edits) : null);
  }

  private toggleSet(it: m.Item, i: number) {
    const st = it.sets[i];
    const best = () => m.records(data).find((r) => r.blockId === it.blockId);
    const before = best()?.weight ?? -1;
    st.done = !st.done;
    data.rest = null;
    this.goUntil = 0;
    const record = st.done ? best() : undefined;
    const isRecord = !!record && record.weight > before;
    const next = m.nextSet(data, it);
    if (st.done) {
      if (isRecord) {
        this.glow = it.id;
        sfx.record();
        celebrate('New record!', `${record.name}: ${kg(record.weight)}${record.before ? `, up ${Math.round((record.weight - record.before) * 100) / 100}` : ''}`);
      } else sfx.done();
      if (next) {
        this.openId = next.item.id;
        this.adding = false;
        const rest = m.restAfter(data, it, i);
        if (rest) data.rest = { endsAt: Date.now() + rest * 1000, total: rest, label: `Next: ${next.item.name}, set ${next.index + 1}` };
      }
    }
    this.commit();
    this.glow = null;
    if (!st.done) return;
    const row = this.main.querySelector('.set.next') ?? this.main.querySelector('.logger .set:not(.done)');
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (!next) setTimeout(() => { if (data.today.startedAt !== null && !document.querySelector('dialog')) this.finishSheet(); }, isRecord ? 2400 : 0);
  }

  private start() {
    data.today.startedAt = Date.now();
    this.openId = data.today.items[0].id;
    this.commit();
    this.main.scrollTop = 0;
  }

  private finishSheet() {
    const { done, total } = m.counts(data.today);
    if (!done) {
      confirmSheet('End this workout?', "You haven't ticked off any sets, so nothing will be saved to your history.", 'End workout', () => { m.finish(data); this.commit(); });
      return;
    }
    const text = done === total ? `All ${plural(total, 'set')} done.` : `${done} of ${total} sets done. Only the finished ones are saved.`;
    confirmSheet('Finish workout?', text, 'Finish', () => {
      const best = m.records(data);
      const s = m.finish(data)!;
      this.adding = false;
      this.commit();
      this.summary(s, best);
    }, false);
  }

  private summary(ses: m.Session, best: ReturnType<typeof m.records>) {
    const ups = m.upgrades(data, ses);
    const mins = Math.max(1, Math.round((ses.endedAt - ses.startedAt) / 60000));
    const load = m.sessionLoad(data, ses);
    sheet('Workout saved', (close) => [
      h('p', {}, `${plural(ses.items.length, 'exercise')}, ${plural(ses.items.reduce((n, i) => n + i.sets.length, 0), 'set')}, ${mins} min.`),
      ...best.map((x) => h('p', { class: 'best' }, `★ New record: ${x.name}, ${kg(x.weight)}`)),
      Object.keys(load).length ? h('section', { class: 'worked' }, h('h3', {}, 'Muscles you worked'), muscleMap(load, null, () => {}, { span: 'workout', none: 'Not trained in this workout' })) : null,
      this.noteBox(ses),
      this.saveAgain(ses),
      ...(ups.length ? [
        h('p', {}, 'You went heavier than these blocks are set to:'),
        h('ul', {}, ...ups.map((u) => h('li', {}, `${u.block.name}: ${kg(u.block.weight)} → ${kg(u.weight)}`))),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: close }, 'Keep as is'),
          h('button', { class: 'btn primary', onclick: () => { ups.forEach((u) => { u.block.weight = u.weight; }); close(); this.commit(); toast('Blocks updated'); } }, 'Update blocks')),
      ] : [h('button', { class: 'btn primary wide', onclick: close }, 'Done')]),
    ]);
  }

  /** Targets for one block in today's stack; the saved block is untouched. */
  private itemSheet(it: m.Item) {
    const live = data.today.startedAt !== null;
    const u = m.unitOf(data, it);
    const rows = m.units(data.today.items);
    const below = rows[rows.findIndex((x) => x.includes(it)) + 1];
    const next = () => Math.max(0, it.sets.findIndex((x) => !x.done));
    const doneN = it.sets.filter((x) => x.done).length;
    const d = sheet(it.name, (close) => [
      h('p', { class: 'muted' }, u.length > 1 ? 'Changes here are for today only. A superset rests once every exercise in the round is done, using the longest of their rest times.' : 'Changes here are for today only.'),
      live ? null : stepper('Sets', () => it.sets.length, (n) => { m.resizeSets(it, n); return it.sets.length; }, 1),
      doneN === it.sets.length ? null : stepper('Reps', () => it.sets[next()].reps, (n) => { m.editSet(it, next(), { reps: m.clamp(n, 'reps') }); return it.sets[next()].reps; }, 1),
      doneN === it.sets.length ? null : this.weightStepper(() => it.sets[next()].weight, (n) => { m.editSet(it, next(), { weight: n }); }),
      stepper('Rest (sec)', () => it.rest, (n) => (it.rest = m.clamp(n, 'rest')), 15),
      u.length > 1 ? h('button', { class: 'btn wide', onclick: () => { m.splitPair(data, it); close(); } }, 'Split superset') : null,
      below?.length === 1 && u.length < m.MAX_SUPERSET ? h('button', { class: 'btn wide', onclick: () => { m.pairItems(data, below[0].id, it.id); sfx.snap(); close(); } }, u.length > 1 ? `Add ${below[0].name} to superset` : `Superset with ${below[0].name}`) : null,
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => { this.shift(it, -1); close(); } }, 'Move up'),
        h('button', { class: 'btn', onclick: () => { this.shift(it, 1); close(); } }, 'Move down')),
      h('div', { class: 'row' },
        h('button', { class: 'btn danger', onclick: () => { close(); this.remove([it.id]); } }, 'Remove'),
        h('button', { class: 'btn primary', onclick: close }, 'Done')),
    ]);
    d.addEventListener('close', () => this.commit());
  }
  private shift(it: m.Item, by: number) {
    const at = m.units(data.today.items).findIndex((u) => u.includes(it));
    m.moveItems(data, m.unitOf(data, it).map((x) => x.id), Math.max(0, at + by));
  }
  private weightStepper(get: () => number, set: (n: number) => void) {
    return stepper(`Weight (${data.settings.unit})`, get, (n) => { set(m.clamp(n, 'weight')); return get(); }, data.settings.unit === 'kg' ? 2.5 : 5);
  }

  /** Turns a finished workout into a saved one. */
  private saveAgain(ses: m.Session) {
    const b = h('button', { class: 'btn wide', onclick: () => this.saveSessionSheet(ses, (name) => { b.textContent = `Saved as “${name}”`; b.disabled = true; }) }, 'Save as a workout');
    return b;
  }

  private saveSessionSheet(ses: m.Session, then: (name: string) => void) {
    const taken = (name: string) => data.workouts.some((w) => w.name.toLowerCase() === name.trim().toLowerCase());
    const all = m.sessionBlocks(data, ses);
    const gone = all.filter((x) => x.gone).map((x) => x.block.name);
    const input = h('input', { class: 'text', maxlength: 40, value: ses.name === 'Workout' || taken(ses.name) ? '' : ses.name, placeholder: 'Name this workout', 'aria-label': 'Workout name', enterkeyhint: 'done' });
    const action = h('button', { class: 'btn primary wide' }, 'Save workout');
    input.addEventListener('input', () => { action.textContent = taken(input.value) ? `Replace “${input.value.trim()}”` : 'Save workout'; });
    const rows = m.units(all.map((x) => ({ ...x, pair: x.item.pair })));
    sheet('Save as a workout', (close) => [
      h('form', { onsubmit: (e: Event) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) return input.focus();
        m.saveSession(data, ses, name);
        close();
        this.commit();
        then(name);
        toast(`Saved “${name}”`);
      } },
        input,
        h('div', { class: 'preview' }, ...rows.map((u) => {
          const bricks = u.map(({ item, block }) => this.brick(block, item.sets.length, `${item.sets.length}×${item.sets[0].reps}${u.length > 1 ? '' : ` · ${mmss(item.rest ?? block.rest)} rest`}`));
          return u.length > 1 ? h('div', { class: 'halves', 'data-n': u.length }, ...bricks) : bricks[0];
        })),
        h('p', { class: 'muted' }, `Weights come from your blocks.${gone.length ? ` You deleted ${gone.join(', ')}, so saving brings ${gone.length > 1 ? 'them' : 'it'} back.` : ''}`),
        action),
    ]);
    input.focus();
  }

  private saveWorkoutSheet() {
    const input = h('input', { class: 'text', maxlength: 40, value: data.today.name, placeholder: 'Push day', 'aria-label': 'Workout name', enterkeyhint: 'done' });
    const d = sheet('Save this stack', (close) => [
      h('form', { onsubmit: (e: Event) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) return input.focus();
        const replaced = data.workouts.some((w) => w.name.toLowerCase() === name.toLowerCase());
        m.saveWorkout(data, name);
        close();
        this.commit();
        toast(replaced ? `Updated “${name}”` : `Saved “${name}”`);
      } },
        h('p', { class: 'muted' }, 'It becomes one big block you can drop in any day. Use the same name to replace an old one.'),
        input, h('button', { class: 'btn primary wide' }, 'Save workout')),
    ]);
    d.querySelector('input')?.focus();
  }

  /* ---------------- tray and rest timer ---------------- */

  private renderDock() {
    const resting = data.rest !== null || Date.now() < this.goUntil;
    const live = data.today.startedAt !== null;
    const rest = resting ? this.dock.querySelector('.rest') ?? this.restPanel() : null;
    const tray = this.tab === 'today' && (live ? this.adding : true) ? this.tray() : null;
    this.dock.replaceChildren(...[tray, rest].filter((x) => x !== null));
    this.paintRest();
  }

  private tray() {
    if (!data.workouts.length) this.trayKind = 'blocks';
    const tiles = this.trayKind === 'blocks' ? data.blocks.map((b) => this.tile(this.brick(b, b.sets, `${b.sets}×${b.reps} · ${kg(b.weight)}`), b.name,
      () => this.brick(b, b.sets, this.blockSub(b)), (at) => m.insertBlock(data, b.id, at), true))
      : data.workouts.map((w) => this.tile(this.workoutBrick(w), w.name, () => this.workoutBrick(w), (at) => { m.insertWorkout(data, w.id, at); return null; }, false));
    const seg = (k: 'blocks' | 'workouts', label: string) =>
      h('button', { 'aria-pressed': this.trayKind === k, onclick: () => { this.trayKind = k; this.render(); } }, label);
    return h('section', { class: 'tray', 'aria-label': 'Saved blocks' },
      h('div', { class: 'tray-top' },
        data.workouts.length ? h('div', { class: 'seg' }, seg('blocks', 'Exercises'), seg('workouts', 'Workouts')) : h('b', {}, 'Your blocks'),
        h('button', { class: 'btn small mic', onclick: () => talkSheet(data.today.startedAt !== null, (mode, items) => this.applySpoken(mode, items)) }, micIcon(), 'Say it')),
      h('div', { class: 'tiles' },
        this.trayKind === 'blocks' ? h('button', { class: 'new', onclick: () => this.blockSheet() }, '+ New block') : null, ...tiles),
      h('div', { class: 'bin' }, 'Drop here to remove'));
  }

  private applySpoken(mode: 'replace' | 'add', items: Spoken[]) {
    const before = structuredClone(data.today);
    const made: string[] = [];
    if (mode === 'replace') data.today = m.emptyToday();
    for (const x of items) {
      if (x.kind === 'workout') m.insertWorkout(data, x.id, undefined, x.without);
      else if (x.kind === 'block') m.insertBlock(data, x.id);
      else {
        m.saveBlock(data, x.block);
        made.push(x.block.id);
        m.insertBlock(data, x.block.id);
      }
    }
    sfx.snap();
    this.commit();
    toast(mode === 'replace' ? "Today's stack is set" : 'Added to today', () => {
      data.today = before;
      for (const id of made) m.deleteBlock(data, id);
      this.commit();
    });
  }

  private tile(el: HTMLElement, name: string, ghost: () => HTMLElement, add: (at?: number) => m.Item | null, canPair: boolean) {
    const put = (at?: number, beside?: string) => {
      const it = add(at);
      if (it && beside) m.pairItems(data, it.id, beside);
      sfx.snap();
      this.commit();
    };
    const tap = () => { put(); this.main.scrollTo({ top: this.main.scrollHeight, behavior: 'smooth' }); };
    el.classList.add('tile');
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `Add ${name}`);
    el.addEventListener('click', tap);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') tap(); });
    draggable(el, el, { from: 'tray', ghost, zone: () => this.zone(), canPair, onSnap: sfx.snap, onDrop: (d) => {
      if (d.kind === 'row') put(d.index);
      else if (d.kind === 'pair') put(undefined, d.targetId);
    } });
    return el;
  }

  private workoutBrick(w: m.Workout) {
    const parts = w.parts.flatMap((p) => data.blocks.find((b) => b.id === p.blockId) ?? []);
    const el = this.brick({ name: w.name, color: parts[0]?.color ?? 0 }, Math.min(6, parts.length), plural(parts.length, 'exercise'));
    el.append(h('div', { class: 'layers', 'aria-hidden': 'true' }, ...parts.slice(1, 6).map((b) => h('i', { '--c': m.COLORS[b.color] }))));
    return el;
  }

  private restPanel() {
    const bump = (by: number) => () => {
      const r = data.rest;
      if (!r) return;
      r.endsAt += by * 1000;
      r.total = Math.max(1, r.total + by);
      save();
      this.tick();
    };
    return h('section', { class: 'rest', 'aria-label': 'Rest timer' },
      h('div', { class: 'rest-row' },
        h('button', { class: 'round', 'aria-label': '15 seconds less', onclick: bump(-15) }, '−15'),
        h('div', { class: 'clock', role: 'timer' }),
        h('button', { class: 'round', 'aria-label': '15 seconds more', onclick: bump(15) }, '+15')),
      h('div', { class: 'drain' }, h('i')),
      h('p', {}),
      h('button', { class: 'btn wide skip', onclick: () => { data.rest = null; this.goUntil = 0; save(); this.renderDock(); } }, 'Skip rest'));
  }

  private paintRest() {
    const el = this.dock.querySelector<HTMLElement>('.rest');
    if (!el) return;
    const r = data.rest;
    const left = r ? Math.max(0, r.endsAt - Date.now()) : 0;
    el.classList.toggle('over', !r);
    el.querySelector('.clock')!.textContent = r ? mmss(Math.ceil(left / 1000)) : 'Go!';
    el.querySelector<HTMLElement>('.drain i')!.style.transform = `scaleX(${r ? Math.min(1, left / (r.total * 1000)) : 0})`;
    if (r) el.querySelector('p')!.textContent = r.label;
  }

  /** Counts against the clock, not ticks, so the timer stays right after the phone was locked. */
  private tick() {
    const time = this.head.querySelector('.elapsed');
    if (time && data.today.startedAt !== null) {
      const text = elapsed(Date.now() - data.today.startedAt);
      if (time.textContent !== text) time.textContent = text;
    }
    const r = data.rest;
    if (r && Date.now() >= r.endsAt) {
      const late = Date.now() - r.endsAt > 5000;
      data.rest = null;
      save();
      if (late) toast('Rest is over');
      else {
        sfx.restOver();
        navigator.vibrate?.([120, 80, 200]);
        this.goUntil = Date.now() + 2500;
      }
      this.renderDock();
    } else if (r) this.paintRest();
    else if (this.goUntil && Date.now() >= this.goUntil) {
      this.goUntil = 0;
      this.renderDock();
    }
  }

  /** Keeps the screen on during a workout, so the rest timer can beep. */
  private async keepAwake() {
    const want = data.today.startedAt !== null && document.visibilityState === 'visible';
    if (!want) {
      void this.wake?.release();
      this.wake = null;
    } else if (!this.wake || this.wake.released) {
      try { this.wake = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* low power mode or unsupported */ }
    }
  }

  /* ---------------- blocks ---------------- */

  private blocks(): Node[] {
    this.header('Blocks', h('button', { class: 'btn primary small', onclick: () => this.blockSheet() }, '+ New'));
    const out: Node[] = [];
    if (!data.blocks.length) {
      out.push(h('div', { class: 'empty' }, h('b', {}, 'No blocks yet'),
        h('span', {}, 'A block is one exercise: its sets, reps, weight and rest.'),
        h('button', { class: 'btn', onclick: () => {
          for (const [name, color, sets, reps, rest] of STARTERS) m.saveBlock(data, { id: m.uid(), name, color, sets, reps, weight: 0, rest, works: guessWorks(name) });
          this.commit();
        } }, 'Add six common lifts')));
    }
    const set = data.settings;
    if (data.blocks.length > 1) {
      const names: Record<m.Sort, string> = { used: 'Most used', newest: 'Newest', az: 'A–Z' };
      out.push(h('div', { class: 'seg sort', role: 'group', 'aria-label': 'Sort blocks' }, ...m.SORTS.map((k) =>
        h('button', { 'aria-pressed': set.sort === k, onclick: () => { set.sort = k; this.commit(); } }, names[k]))));
      if (set.sort === 'used') out.push(h('p', { class: 'muted sort-note' }, `Workouts each one was in, last ${m.USED_DAYS} days`));
    }
    const used = set.sort === 'used' ? m.timesUsed(data) : null;
    out.push(h('div', { class: 'shelf' }, ...m.sortedBlocks(data).map((b) => {
      const n = used?.get(b.id);
      const el = this.brick(b, b.sets, this.blockSub(b), ...(n ? [h('span', { class: 'used', 'aria-label': plural(n, 'workout') }, String(n))] : []));
      return h('button', { class: 'plain', 'aria-label': `Edit ${b.name}`, onclick: () => this.blockSheet(b) }, el);
    })));
    if (data.workouts.length) {
      out.push(h('h2', {}, 'Workouts'), h('div', { class: 'shelf' }, ...data.workouts.map((w) =>
        h('button', { class: 'plain', 'aria-label': `Open ${w.name}`, onclick: () => this.workoutSheet(w) }, this.workoutBrick(w)))));
    }
    return out;
  }

  private workoutSheet(w: m.Workout) {
    sheet(w.name, (close) => [
      h('ul', {}, ...m.units(w.parts).map((u) => h('li', {}, u.map((p) => `${data.blocks.find((b) => b.id === p.blockId)?.name ?? 'Deleted block'} ${p.sets}×${p.reps}`).join(' + ') + (u.length > 1 ? ' (superset)' : '')))),
      h('p', { class: 'muted' }, 'To change it, stack it on Today, rearrange, and save under the same name.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn danger', onclick: () => { close(); confirmSheet(`Delete “${w.name}”?`, 'Its blocks and your history stay.', 'Delete', () => { data.workouts = data.workouts.filter((x) => x !== w); this.commit(); }); } }, 'Delete'),
        h('button', { class: 'btn primary', onclick: () => { m.insertWorkout(data, w.id); close(); sfx.snap(); this.tab = 'today'; this.commit(); } }, 'Add to today')),
    ]);
  }

  private blockSheet(old?: m.Block) {
    const b: m.Block = old ? structuredClone(old) : { id: m.uid(), name: '', color: data.blocks.length % m.COLORS.length, sets: 3, reps: 10, weight: 0, rest: 90, works: { main: null, also: [] } };
    const preview = h('div', { class: 'preview' });
    const name = h('input', { class: 'text', maxlength: 40, value: b.name, placeholder: 'Exercise name', 'aria-label': 'Exercise name', enterkeyhint: 'done' });
    const paint = () => preview.replaceChildren(this.brick({ name: b.name || 'New block', color: b.color }, b.sets, this.blockSub(b)));
    let guessing = !old; // fill muscles in from the name until they are set by hand
    const muscles = h('div', { class: 'works' });
    const paintMuscles = () => muscles.replaceChildren(...this.muscleFields(b, () => { guessing = false; paintMuscles(); }));
    name.addEventListener('input', () => {
      b.name = name.value.trim();
      if (guessing) { b.works = guessWorks(b.name); paintMuscles(); }
      paint();
    });
    const num = (label: string, key: 'sets' | 'reps' | 'rest', step: number) => stepper(label, () => b[key], (n) => { b[key] = m.clamp(n, key); paint(); return b[key]; }, step);
    const colors = h('div', { class: 'colors', role: 'group', 'aria-label': 'Color' }, ...m.COLORS.map((c, i) =>
      h('button', { type: 'button', '--c': c, 'aria-label': `Color ${i + 1}`, 'aria-pressed': i === b.color, onclick: () => {
        b.color = i;
        [...colors.children].forEach((x, k) => x.setAttribute('aria-pressed', String(k === i)));
        paint();
      } })));
    paint();
    paintMuscles();
    const d = sheet(old ? 'Edit block' : 'New block', (close) => [
      h('form', { onsubmit: (e: Event) => {
        e.preventDefault();
        if (!b.name) return name.focus();
        m.saveBlock(data, b);
        close();
        this.trayKind = 'blocks';
        this.commit();
        if (!old) this.dock.querySelector('.tiles .tile:last-child')?.scrollIntoView({ block: 'nearest', inline: 'end' }); // new blocks go last
      } },
        preview, name, colors,
        num('Sets', 'sets', 1), num('Reps', 'reps', 1),
        this.weightStepper(() => b.weight, (n) => { b.weight = n; paint(); }),
        num('Rest (sec)', 'rest', 15),
        muscles,
        h('div', { class: 'row' },
          old ? h('button', { type: 'button', class: 'btn danger', onclick: () => { close(); confirmSheet(`Delete “${old.name}”?`, 'It also leaves any saved workouts. Your history stays.', 'Delete', () => { m.deleteBlock(data, old.id); this.commit(); }); } }, 'Delete') : null,
          h('button', { class: 'btn primary grow' }, 'Save block'))),
    ]);
    if (!old) d.querySelector<HTMLInputElement>('input.text')?.focus();
    else (document.activeElement as HTMLElement | null)?.blur(); // don't pop the keyboard up when editing
  }

  private muscleFields(b: m.Block, changed: () => void): Node[] {
    const w = b.works;
    const used = new Set([w.main, ...w.also.map((a) => a.muscle)]);
    const opts = (list: Muscle[], sel: Muscle | null) => list.map((x) => h('option', { value: x, selected: x === sel }, MUSCLES[x]));
    const main = h('select', { 'aria-label': 'Main muscle', onchange: () => {
      w.main = (main.value || null) as Muscle | null;
      w.also = w.also.filter((a) => a.muscle !== w.main);
      changed();
    } }, h('option', { value: '', selected: !w.main }, 'None'), ...opts(MUSCLE_IDS, w.main));
    const add = h('select', { 'aria-label': 'Add another muscle', onchange: () => {
      w.also.push({ muscle: add.value as Muscle, share: null });
      changed();
    } }, h('option', { value: '' }, '+ Add another muscle'), ...opts(MUSCLE_IDS.filter((x) => !used.has(x)), null));
    return [
      h('div', { class: 'field' }, h('span', {}, 'Main muscle'), main),
      ...w.also.map((a) => {
        const now = Math.round((a.share ?? data.settings.share) * 100);
        const label = h('b', {}, `${now}%`);
        const slider = h('input', { type: 'range', min: 5, max: 100, step: 5, value: now, 'aria-label': `How much ${MUSCLES[a.muscle]} works` });
        slider.addEventListener('input', () => { a.share = clampShare(Number(slider.value) / 100); label.textContent = `${slider.value}%`; });
        slider.addEventListener('change', changed); // brings up the reset button
        return h('div', { class: 'also' }, h('span', {}, MUSCLES[a.muscle]), slider, label,
          h('button', { type: 'button', class: 'icon', 'aria-label': `Remove ${MUSCLES[a.muscle]}`, onclick: () => { w.also = w.also.filter((x) => x !== a); changed(); } }, '✕'));
      }),
      w.also.length ? h('p', { class: 'muted' }, `How much of each set these muscles get. Sliders you haven't moved follow the default in Settings, now ${Math.round(data.settings.share * 100)}%.`) : null,
      w.also.some((a) => a.share !== null) ? h('button', { type: 'button', class: 'btn small', onclick: () => { w.also.forEach((a) => { a.share = null; }); changed(); } }, 'Reset sliders to default') : null,
      w.main ? add : null,
    ].filter((x) => x !== null);
  }

  /* ---------------- progress ---------------- */

  private progress(): Node[] {
    this.header('Progress');
    const st = m.stats(data);
    const tile = (n: number, label: string) => h('div', {}, h('b', {}, n), h('span', {}, label));
    const out: Node[] = [h('div', { class: 'stats' }, tile(st.last7, 'last 7 days'), tile(st.streak, 'week streak'), tile(st.total, 'workouts'))];
    const [, days, none] = this.period;
    const load = m.muscleLoad(data, Date.now(), days);
    const pickPeriod = h('select', { 'aria-label': 'Period', onchange: () => { this.period = PERIODS[pickPeriod.selectedIndex]; this.render(); } },
      ...PERIODS.map((p) => h('option', { selected: p === this.period }, p[0])));
    if (data.sessions.length || Object.keys(load).length) {
      out.push(h('section', { class: 'panel' }, h('div', { class: 'period' }, h('h2', {}, 'Muscles worked'), pickPeriod),
        muscleMap(load, this.muscle, (x) => { this.muscle = x; }, { weeks: m.weeksIn(data, days), none })));
    }
    if (!data.sessions.length) {
      out.push(h('div', { class: 'empty' }, h('b', {}, 'No workouts yet'), h('span', {}, 'Finish one and your numbers show up here.')));
      return out;
    }
    const names = new Map<string, string>(); // most recently trained first
    for (const x of [...data.sessions].reverse()) for (const i of x.items) if (!names.has(i.blockId)) names.set(i.blockId, data.blocks.find((b) => b.id === i.blockId)?.name ?? i.name);
    if (!this.chartId || !names.has(this.chartId)) this.chartId = names.keys().next().value!;
    const select = h('select', { 'aria-label': 'Exercise', onchange: () => { this.chartId = select.value; this.render(); } },
      ...[...names].map(([id, n]) => h('option', { value: id, selected: id === this.chartId }, n)));
    out.push(h('section', { class: 'panel' }, select, progressChart(m.series(data, this.chartId), data.settings.unit)));
    out.push(this.daysGrid());
    out.push(h('h2', {}, 'History'), ...[...data.sessions].reverse().map((x) => h('details', { class: 'panel', open: this.openLogs.has(x.id), ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) this.openLogs.add(x.id); else this.openLogs.delete(x.id); } },
      h('summary', {}, h('b', {}, x.name), h('span', {}, day(x.startedAt))),
      h('table', {}, h('tbody', {}, ...x.items.map((i) => h('tr', {}, h('th', { scope: 'row' }, i.name), h('td', {}, i.sets.map(setText).join(', ')))))),
      this.noteBox(x),
      this.saveAgain(x),
      h('button', { class: 'btn danger small', onclick: () => confirmSheet('Delete this workout?', `${x.name}, ${day(x.startedAt)}. This can't be undone.`, 'Delete', () => { data.sessions = data.sessions.filter((y) => y !== x); this.commit(); }) }, 'Delete'))));
    return out;
  }

  /** One box per day, a column per week: purple if you trained. Tap a box to see which day it is. */
  private daysGrid() {
    const weeks = 16;
    const days = m.attendance(data, weeks);
    const n = days.filter((x) => x.workouts?.length).length;
    const today = new Date().toDateString();
    const note = h('p', { class: 'muted', role: 'status' }, `${plural(n, 'day')} in the last ${weeks} weeks`);
    const boxes = days.map((x) => h('i', { class: `${x.workouts === null ? 'ahead' : x.workouts.length ? 'went' : ''}${new Date(x.at).toDateString() === today ? ' now' : ''}` }));
    const grid = h('div', { class: 'boxes', role: 'img', 'aria-label': `Days you trained: ${n} in the last ${weeks} weeks`, onclick: (e: Event) => {
      const i = boxes.indexOf(e.target as HTMLElement);
      const x = days[i];
      if (!x?.workouts) return;
      boxes.forEach((b, k) => b.classList.toggle('on', k === i));
      const date = new Date(x.at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      note.textContent = `${date}: ${x.workouts.join(', ') || 'no workout'}`;
    } }, ...boxes);
    // Name a month above the week it starts in, unless that would crowd the name before it.
    let last = -3;
    const months = Array.from({ length: weeks }, (_, w) => {
      const first = days.slice(w * 7, w * 7 + 7).find((x) => new Date(x.at).getDate() === 1) ?? (w === 0 ? days[0] : null);
      if (!first || w - last < 2) return h('span');
      last = w;
      return h('span', {}, new Date(first.at).toLocaleDateString(undefined, { month: 'short' }));
    });
    return h('section', { class: 'panel days' }, h('h2', {}, 'Days you trained'), note,
      h('div', { class: 'months', 'aria-hidden': 'true' }, ...months),
      h('div', { class: 'weekdays', 'aria-hidden': 'true' }, ...['M', '', 'W', '', 'F', '', 'S'].map((x) => h('span', {}, x))),
      grid);
  }

  /* ---------------- settings ---------------- */

  private settings() {
    const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    const d = sheet('Settings', (close) => {
      const seg = (label: string, opts: [string, boolean, () => void][]) => h('div', { class: 'field' }, h('span', {}, label),
        h('div', { class: 'seg' }, ...opts.map(([t, on, run]) => h('button', { 'aria-pressed': on, onclick: () => { run(); this.commit(); close(); this.settings(); } }, t))));
      const set = data.settings;
      const label = h('b', {}, `${Math.round(set.share * 100)}%`);
      const slider = h('input', { type: 'range', min: 5, max: 100, step: 5, value: Math.round(set.share * 100), 'aria-label': 'Default credit for secondary muscles' });
      slider.addEventListener('input', () => { label.textContent = `${slider.value}%`; });
      slider.addEventListener('change', () => { set.share = clampShare(Number(slider.value) / 100); this.commit(); });
      const share = h('div', { class: 'also' }, h('span', {}, 'Default'), slider, label);
      return [
        seg('Weight unit', [['lb', set.unit === 'lb', () => { set.unit = 'lb'; }], ['kg', set.unit === 'kg', () => { set.unit = 'kg'; }]]),
        h('p', { class: 'muted' }, 'Changes the label only. Numbers you already entered are not converted.'),
        seg('Sound', [['On', set.sound, () => { set.sound = true; }], ['Off', !set.sound, () => { set.sound = false; }]]),
        seg('Old exercises', [['On', set.resurface, () => { set.resurface = true; }], ['Off', !set.resurface, () => { set.resurface = false; }]]),
        h('p', { class: 'muted' }, 'Now and then, Today suggests one you did for weeks and then dropped. Once a week at most.'),
        h('h2', {}, 'Secondary muscles'),
        share,
        h('p', { class: 'muted' }, 'How much of each set they get on the muscle map by default. Sliders you set yourself on a block stay as they are.'),
        h('h2', {}, 'Backup'),
        h('p', { class: 'muted' }, 'Everything lives on this phone. Deleting the app icon deletes it, so save a backup now and then.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: () => void exportBackup() }, 'Export'),
          h('button', { class: 'btn', onclick: () => file.click() }, 'Import')),
        file,
      ];
    });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        const next = m.parse(JSON.parse(await f.text()));
        d.close();
        confirmSheet('Replace everything?', `The backup has ${plural(next.blocks.length, 'block')} and ${plural(next.sessions.length, 'workout')} in its history. It replaces what's on this phone now.`, 'Replace', () => {
          replaceAll(next);
          this.openId = null;
          this.commit();
          toast('Backup restored');
        });
      } catch {
        toast("That file isn't a Gym Blocks backup");
        file.value = '';
      }
    });
  }
}
