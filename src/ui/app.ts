import { sfx } from '../audio';
import * as m from '../model';
import { data, exportBackup, replaceAll, save, saveFailed } from '../storage';
import { progressChart } from './chart';
import { confirmSheet, h, readNumber, sheet, stepper, toast } from './dom';
import { draggable, type DropZone } from './drag';

type Tab = 'today' | 'blocks' | 'progress';

const STARTERS: [string, number, number, number, number][] = [ // name, color, sets, reps, rest
  ['Bench press', 0, 3, 8, 120], ['Squat', 5, 3, 8, 150], ['Deadlift', 6, 3, 5, 180],
  ['Barbell row', 3, 3, 10, 90], ['Overhead press', 1, 3, 8, 120], ['Pull-up', 4, 3, 8, 90],
];
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const kg = (w: number) => (w ? `${w} ${data.settings.unit}` : 'bodyweight');
const setText = (x: { weight: number; reps: number }) => (x.weight ? `${x.weight}×${x.reps}` : `${x.reps}`);
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export class App {
  private tab: Tab = 'today';
  private trayKind: 'blocks' | 'workouts' = 'blocks';
  private openId: string | null = null; // expanded block during a workout
  private adding = false; // tray shown mid-workout
  private chartId: string | null = null;
  private goUntil = 0; // keeps "Go!" up briefly after a rest
  private wake: WakeLockSentinel | null = null;

  private main = h('main');
  private head = h('header', { class: 'top' });
  private dock = h('div', { class: 'dock' });
  private nav = h('nav');

  constructor(root: HTMLElement) {
    root.append(this.head, this.main, this.dock, this.nav);
    if (data.today.startedAt !== null) this.openId = this.nextItem()?.id ?? null;
    this.render();
    setInterval(() => this.tick(), 200);
    document.addEventListener('visibilitychange', () => { this.tick(); void this.keepAwake(); });
  }

  private commit() {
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
      live ? h('button', { class: 'btn primary small', onclick: () => this.finishSheet() }, 'Finish')
        : t.items.length ? h('button', { class: 'btn small', onclick: () => this.saveWorkoutSheet() }, 'Save') : null);

    const stack = h('div', { class: 'stack' }, ...t.items.map((it, i) => this.stacked(it, i, live)));
    if (!t.items.length) {
      stack.append(h('div', { class: 'empty' }, h('b', {}, 'Nothing stacked yet'),
        h('span', {}, data.blocks.length ? 'Pull a block up from the tray, or tap it.' : 'Make your first block below.')));
    }
    const out: Node[] = [];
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
    return out;
  }

  private stacked(it: m.Item, i: number, live: boolean) {
    const doneN = it.sets.filter((x) => x.done).length;
    const open = live && it.id === this.openId;
    const first = it.sets[0];
    const el = this.brick(it, it.sets.length,
      live ? `${doneN}/${it.sets.length} sets` : `${it.sets.length}×${first.reps} · ${kg(first.weight)}`,
      h('span', { class: 'grip', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')));
    el.dataset.item = it.id;
    el.style.zIndex = String(50 - Math.min(i, 49)); // each brick covers the studs of the one below it
    el.classList.toggle('complete', live && doneN === it.sets.length);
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
      onDrop: (at) => {
        if (at === null) m.removeItem(data, it.id);
        else m.moveItem(data, it.id, at);
        sfx.snap();
        this.commit();
      },
    });
    if (open) el.append(this.logger(it));
    return el;
  }

  private zone(): DropZone | null {
    const stack = this.main.querySelector<HTMLElement>('.stack');
    return stack && { stack, scroller: this.main, tray: this.dock.querySelector<HTMLElement>('.tray') };
  }

  /** The set-by-set rows inside an open block. */
  private logger(it: m.Item) {
    const last = m.lastTime(data, it.blockId);
    const inputs: { weight: HTMLInputElement; reps: HTMLInputElement }[] = [];
    const field = (i: number, key: 'weight' | 'reps') => {
      const input = h('input', { inputmode: key === 'weight' ? 'decimal' : 'numeric', value: it.sets[i][key], 'aria-label': `Set ${i + 1} ${key}` });
      input.addEventListener('focus', () => input.select());
      // Updates fields in place: re-rendering here would eat the tap that moved focus away.
      input.addEventListener('change', () => {
        const n = readNumber(input.value);
        if (n !== null) m.editSet(it, i, { [key]: m.clamp(n, key) });
        inputs.forEach((x, k) => { x[key].value = String(it.sets[k][key]); });
        save();
      });
      return input;
    };
    const rows = it.sets.map((st, i) => {
      inputs.push({ weight: field(i, 'weight'), reps: field(i, 'reps') });
      return h('div', { class: st.done ? 'set done' : 'set' },
        h('span', { class: 'n' }, i + 1), inputs[i].weight, h('span', { class: 'u' }, data.settings.unit),
        inputs[i].reps, h('span', { class: 'u' }, 'reps'),
        h('button', { class: 'check', 'aria-pressed': st.done, 'aria-label': `Set ${i + 1} done`, onclick: () => this.toggleSet(it, i) }, '✓'));
    });
    return h('div', { class: 'logger' },
      last ? h('p', { class: 'last' }, `Last time, ${day(last.at)}: ${last.sets.map(setText).join(', ')}`) : null,
      ...rows,
      h('div', { class: 'row tools' },
        h('button', { disabled: it.sets.length <= 1 || it.sets[it.sets.length - 1].done, onclick: () => { m.resizeSets(it, it.sets.length - 1); this.commit(); } }, '− Set'),
        h('button', { disabled: it.sets.length >= m.LIMITS.sets[1], onclick: () => { m.resizeSets(it, it.sets.length + 1); this.commit(); } }, '+ Set'),
        h('button', { onclick: () => this.itemSheet(it) }, 'More')));
  }

  private nextItem(after?: m.Item) {
    const l = data.today.items;
    const todo = (i: m.Item) => i.sets.some((x) => !x.done);
    return l.slice(after ? l.indexOf(after) : 0).find(todo) ?? l.find(todo);
  }

  private toggleSet(it: m.Item, i: number) {
    const st = it.sets[i];
    st.done = !st.done;
    data.rest = null;
    this.goUntil = 0;
    if (st.done) {
      sfx.done();
      const next = this.nextItem(it);
      if (next) {
        this.openId = next.id;
        this.adding = false;
        const label = `Next: ${next.name}, set ${next.sets.findIndex((x) => !x.done) + 1}`;
        if (it.rest) data.rest = { endsAt: Date.now() + it.rest * 1000, total: it.rest, label };
      }
    }
    this.commit();
    const open = this.main.querySelector('.logger .set:not(.done)');
    if (st.done) open?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    if (st.done && !this.nextItem()) this.finishSheet();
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
      const s = m.finish(data)!;
      this.adding = false;
      this.commit();
      this.summary(s);
    }, false);
  }

  private summary(ses: m.Session) {
    const ups = m.upgrades(data, ses);
    const mins = Math.max(1, Math.round((ses.endedAt - ses.startedAt) / 60000));
    sheet('Workout saved', (close) => [
      h('p', {}, `${plural(ses.items.length, 'exercise')}, ${plural(ses.items.reduce((n, i) => n + i.sets.length, 0), 'set')}, ${mins} min.`),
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
    const next = () => Math.max(0, it.sets.findIndex((x) => !x.done));
    const doneN = it.sets.filter((x) => x.done).length;
    const d = sheet(it.name, (close) => [
      h('p', { class: 'muted' }, 'Changes here are for today only.'),
      live ? null : stepper('Sets', () => it.sets.length, (n) => { m.resizeSets(it, n); return it.sets.length; }, 1),
      doneN === it.sets.length ? null : stepper('Reps', () => it.sets[next()].reps, (n) => { m.editSet(it, next(), { reps: m.clamp(n, 'reps') }); return it.sets[next()].reps; }, 1),
      doneN === it.sets.length ? null : this.weightStepper(() => it.sets[next()].weight, (n) => { m.editSet(it, next(), { weight: n }); }),
      stepper('Rest (sec)', () => it.rest, (n) => (it.rest = m.clamp(n, 'rest')), 15),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => { this.shift(it, -1); close(); } }, 'Move up'),
        h('button', { class: 'btn', onclick: () => { this.shift(it, 1); close(); } }, 'Move down')),
      h('div', { class: 'row' },
        h('button', { class: 'btn danger', onclick: () => { m.removeItem(data, it.id); close(); } }, 'Remove'),
        h('button', { class: 'btn primary', onclick: close }, 'Done')),
    ]);
    d.addEventListener('close', () => this.commit());
  }
  private shift(it: m.Item, by: number) {
    m.moveItem(data, it.id, Math.max(0, data.today.items.indexOf(it) + by));
  }
  private weightStepper(get: () => number, set: (n: number) => void) {
    return stepper(`Weight (${data.settings.unit})`, get, (n) => { set(m.clamp(n, 'weight')); return get(); }, data.settings.unit === 'kg' ? 2.5 : 5);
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
      () => this.brick(b, b.sets, this.blockSub(b)), (at) => m.insertBlock(data, b.id, at)))
      : data.workouts.map((w) => this.tile(this.workoutBrick(w), w.name, () => this.workoutBrick(w), (at) => m.insertWorkout(data, w.id, at)));
    const seg = (k: 'blocks' | 'workouts', label: string) =>
      h('button', { 'aria-pressed': this.trayKind === k, onclick: () => { this.trayKind = k; this.render(); } }, label);
    return h('section', { class: 'tray', 'aria-label': 'Saved blocks' },
      data.workouts.length ? h('div', { class: 'seg' }, seg('blocks', 'Exercises'), seg('workouts', 'Workouts')) : null,
      h('div', { class: 'tiles' }, ...tiles,
        this.trayKind === 'blocks' ? h('button', { class: 'new', onclick: () => this.blockSheet() }, '+ New block') : null),
      h('div', { class: 'bin' }, 'Drop here to remove'));
  }

  private tile(el: HTMLElement, name: string, ghost: () => HTMLElement, add: (at?: number) => void) {
    const put = (at?: number) => { add(at); sfx.snap(); this.commit(); };
    const tap = () => { put(); this.main.scrollTo({ top: this.main.scrollHeight, behavior: 'smooth' }); };
    el.classList.add('tile');
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `Add ${name}`);
    el.addEventListener('click', tap);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') tap(); });
    draggable(el, el, { from: 'tray', ghost, zone: () => this.zone(), onDrop: (at) => { if (at !== null) put(at); } });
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
          for (const [name, color, sets, reps, rest] of STARTERS) m.saveBlock(data, { id: m.uid(), name, color, sets, reps, weight: 0, rest });
          this.commit();
        } }, 'Add six common lifts')));
    }
    out.push(h('div', { class: 'shelf' }, ...data.blocks.map((b) => {
      const el = this.brick(b, b.sets, this.blockSub(b));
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
      h('ul', {}, ...w.parts.map((p) => h('li', {}, `${data.blocks.find((b) => b.id === p.blockId)?.name ?? 'Deleted block'}: ${p.sets}×${p.reps}`))),
      h('p', { class: 'muted' }, 'To change it, stack it on Today, rearrange, and save under the same name.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn danger', onclick: () => { close(); confirmSheet(`Delete “${w.name}”?`, 'Its blocks and your history stay.', 'Delete', () => { data.workouts = data.workouts.filter((x) => x !== w); this.commit(); }); } }, 'Delete'),
        h('button', { class: 'btn primary', onclick: () => { m.insertWorkout(data, w.id); close(); sfx.snap(); this.tab = 'today'; this.commit(); } }, 'Add to today')),
    ]);
  }

  private blockSheet(old?: m.Block) {
    const b: m.Block = old ? { ...old } : { id: m.uid(), name: '', color: data.blocks.length % m.COLORS.length, sets: 3, reps: 10, weight: 0, rest: 90 };
    const preview = h('div', { class: 'preview' });
    const name = h('input', { class: 'text', maxlength: 40, value: b.name, placeholder: 'Exercise name', 'aria-label': 'Exercise name', enterkeyhint: 'done' });
    const paint = () => preview.replaceChildren(this.brick({ name: b.name || 'New block', color: b.color }, b.sets, this.blockSub(b)));
    name.addEventListener('input', () => { b.name = name.value.trim(); paint(); });
    const num = (label: string, key: 'sets' | 'reps' | 'rest', step: number) => stepper(label, () => b[key], (n) => { b[key] = m.clamp(n, key); paint(); return b[key]; }, step);
    const colors = h('div', { class: 'colors', role: 'group', 'aria-label': 'Color' }, ...m.COLORS.map((c, i) =>
      h('button', { type: 'button', '--c': c, 'aria-label': `Color ${i + 1}`, 'aria-pressed': i === b.color, onclick: () => {
        b.color = i;
        [...colors.children].forEach((x, k) => x.setAttribute('aria-pressed', String(k === i)));
        paint();
      } })));
    paint();
    const d = sheet(old ? 'Edit block' : 'New block', (close) => [
      h('form', { onsubmit: (e: Event) => {
        e.preventDefault();
        if (!b.name) return name.focus();
        m.saveBlock(data, b);
        close();
        this.trayKind = 'blocks';
        this.commit();
      } },
        preview, name, colors,
        num('Sets', 'sets', 1), num('Reps', 'reps', 1),
        this.weightStepper(() => b.weight, (n) => { b.weight = n; paint(); }),
        num('Rest (sec)', 'rest', 15),
        h('div', { class: 'row' },
          old ? h('button', { type: 'button', class: 'btn danger', onclick: () => { close(); confirmSheet(`Delete “${old.name}”?`, 'It also leaves any saved workouts. Your history stays.', 'Delete', () => { m.deleteBlock(data, old.id); this.commit(); }); } }, 'Delete') : null,
          h('button', { class: 'btn primary grow' }, 'Save block'))),
    ]);
    if (!old) d.querySelector<HTMLInputElement>('input.text')?.focus();
    else (document.activeElement as HTMLElement | null)?.blur(); // don't pop the keyboard up when editing
  }

  /* ---------------- progress ---------------- */

  private progress(): Node[] {
    this.header('Progress');
    const st = m.stats(data);
    const tile = (n: number, label: string) => h('div', {}, h('b', {}, n), h('span', {}, label));
    const out: Node[] = [h('div', { class: 'stats' }, tile(st.thisWeek, 'this week'), tile(st.streak, 'week streak'), tile(st.total, 'workouts'))];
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
    out.push(h('h2', {}, 'History'), ...[...data.sessions].reverse().map((x) => h('details', { class: 'panel' },
      h('summary', {}, h('b', {}, x.name), h('span', {}, day(x.startedAt))),
      h('table', {}, h('tbody', {}, ...x.items.map((i) => h('tr', {}, h('th', { scope: 'row' }, i.name), h('td', {}, i.sets.map(setText).join(', ')))))),
      h('button', { class: 'btn danger small', onclick: () => confirmSheet('Delete this workout?', `${x.name}, ${day(x.startedAt)}. This can't be undone.`, 'Delete', () => { data.sessions = data.sessions.filter((y) => y !== x); this.commit(); }) }, 'Delete'))));
    return out;
  }

  /* ---------------- settings ---------------- */

  private settings() {
    const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    const d = sheet('Settings', (close) => {
      const seg = (label: string, opts: [string, boolean, () => void][]) => h('div', { class: 'field' }, h('span', {}, label),
        h('div', { class: 'seg' }, ...opts.map(([t, on, run]) => h('button', { 'aria-pressed': on, onclick: () => { run(); this.commit(); close(); this.settings(); } }, t))));
      const set = data.settings;
      return [
        seg('Weight unit', [['lb', set.unit === 'lb', () => { set.unit = 'lb'; }], ['kg', set.unit === 'kg', () => { set.unit = 'kg'; }]]),
        h('p', { class: 'muted' }, 'Changes the label only. Numbers you already entered are not converted.'),
        seg('Sound', [['On', set.sound, () => { set.sound = true; }], ['Off', !set.sound, () => { set.sound = false; }]]),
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
