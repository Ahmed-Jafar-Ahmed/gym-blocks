import * as m from '../model';
import { guessWorks, MUSCLES, MUSCLE_IDS, type Muscle } from '../muscles';
import { data } from '../storage';
import { understand, type Choice, type Pick } from '../voice';
import { h, s, sheet, stepper } from './dom';

const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
const BLOCKED = 'gymblocks.nospeech'; // set once listening fails here, so the keyboard opens straight away next time

export function micIcon(): Node {
  return s('svg', { viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' },
    s('rect', { x: 9, y: 3, width: 6, height: 11, rx: 3, fill: 'currentColor' }), s('path', { d: 'M5 11a7 7 0 0 0 14 0M12 18v3' }));
}

/** A block to add: one that exists, a saved workout, or a new one with its details. */
export type Spoken = { kind: 'block'; id: string } | { kind: 'workout'; id: string; without: number[] } | { kind: 'new'; block: m.Block };

/** `cut` holds the exercises taken out of a saved workout, by position. */
interface Row { pick: Pick; choice: Choice | null; draft: m.Block; cut: number[]; gone: boolean }

/** The Listen button and its status line. `onText` gets everything heard since Listen was tapped. */
function dictation(onText: (text: string) => void, onStart: () => void, doneText: () => string) {
  let rec: any = null;
  const status = h('p', { class: 'muted', role: 'status' });
  const listen = h('button', { type: 'button', class: 'btn small mic', onclick: () => (rec ? rec.stop() : start()) });
  const paintMic = () => {
    listen.hidden = !Recognition;
    listen.classList.toggle('on', !!rec);
    listen.replaceChildren(micIcon(), rec ? 'Stop' : 'Listen');
  };
  const useKeyboard = () => {
    status.textContent = 'Tap the box, then the microphone on your keyboard. Or just type.';
  };
  function start() {
    if (!Recognition) return;
    let heardSound = false;
    onStart();
    const r = (rec = new Recognition());
    r.lang = navigator.language;
    r.interimResults = true;
    r.continuous = false;
    const fail = (remember: boolean) => {
      if (rec !== r) return;
      rec = null;
      clearTimeout(timer);
      try { r.abort(); } catch { /* never started */ }
      if (remember) try { localStorage.setItem(BLOCKED, '1'); } catch { /* storage unavailable */ }
      useKeyboard();
      paintMic();
    };
    // Home Screen apps can accept start() and then never listen, so give up if nothing happens.
    const timer = setTimeout(() => { if (!heardSound) fail(true); }, 6000);
    r.onaudiostart = () => {
      heardSound = true;
      try { localStorage.removeItem(BLOCKED); } catch { /* storage unavailable */ }
      if (rec === r) status.textContent = 'Listening…';
    };
    r.onresult = (e: any) => {
      heardSound = true;
      onText([...e.results].map((x: any) => x[0].transcript).join(' ').trim());
    };
    r.onerror = (e: any) => {
      if (e.error === 'no-speech') { status.textContent = "Didn't catch that. Try again, or type it."; return; }
      if (e.error !== 'aborted') fail(e.error === 'service-not-allowed' || e.error === 'not-allowed');
    };
    r.onend = () => {
      clearTimeout(timer);
      if (rec !== r) return;
      rec = null;
      const text = doneText();
      if (text) status.textContent = text;
      paintMic();
    };
    status.textContent = 'Starting…';
    try { r.start(); } catch { fail(true); }
    paintMic();
  }
  let blocked = !Recognition;
  try { blocked ||= localStorage.getItem(BLOCKED) === '1'; } catch { /* storage unavailable */ }
  paintMic();
  return { status, listen, start, useKeyboard, blocked, stop: () => { const r = rec; rec = null; r?.abort(); } };
}

const fitBox = (box: HTMLTextAreaElement) => { box.style.height = 'auto'; box.style.height = `${box.scrollHeight + 2}px`; };

/** Type or say a note. Closing the sheet any way saves it; an empty one is removed. */
export function noteSheet(title: string, text: string, hint: string, apply: (text: string) => void) {
  const box = h('textarea', { class: 'text', rows: 3, 'aria-label': 'Note', placeholder: 'Tried incline instead of flat. Do it again?' });
  box.value = text;
  let before = '';
  // What you say goes after what's already there.
  const mic = dictation((said) => { box.value = [before, said].filter(Boolean).join(' '); fitBox(box); },
    () => { before = box.value.trim(); }, () => (box.value.trim() ? 'Tap Listen again to add more.' : ''));
  box.addEventListener('input', () => fitBox(box));
  let saved = false;
  const keep = () => {
    if (saved) return;
    saved = true;
    mic.stop();
    apply(box.value.trim());
  };
  // Saves before closing: the close event can come late, and the app may be gone by then.
  const dialog = sheet(title, (close) => [
    h('p', { class: 'muted' }, hint), box, h('div', { class: 'row' }, mic.listen, mic.status),
    h('div', { class: 'row' },
      text ? h('button', { class: 'btn danger', onclick: () => { box.value = ''; keep(); close(); } }, 'Delete') : null,
      h('button', { class: 'btn primary grow', onclick: () => { keep(); close(); } }, 'Save note')),
  ]);
  dialog.addEventListener('close', keep);
  fitBox(box);
  if (mic.blocked) mic.useKeyboard();
  box.focus();
}

/** Say or type a workout, check the preview, then confirm. Nothing changes until then. */
export function talkSheet(live: boolean, apply: (mode: 'replace' | 'add', items: Spoken[]) => void) {
  let rows: Row[] = [];
  let mode: 'replace' | 'add' = 'replace';
  let removed: { row: Row; name: string; back: () => void } | null = null;
  const hasStack = data.today.items.length > 0;

  const box = h('textarea', { class: 'text', rows: 2, 'aria-label': 'Your workout', placeholder: 'Bench press, tricep press, shoulder raise' });
  const list = h('div', { class: 'heard' });
  const foot = h('div', {});

  const draft = (name: string): m.Block => ({
    id: m.uid(), name, color: (data.blocks.length + rows.length) % m.COLORS.length, sets: 3, reps: 10, weight: 0, rest: 90, works: guessWorks(name),
  });
  const read = () => {
    fitBox(box);
    const heard = understand(box.value, data.blocks, data.workouts);
    mode = live ? 'add' : heard.mode;
    // Lines that still say the same thing keep what you changed on them, including being removed.
    const old = rows;
    rows = [];
    for (const pick of heard.picks) {
      const same = old.findIndex((r) => r.pick.said === pick.said);
      if (same >= 0) {
        rows.push(...old.splice(same, 1));
        continue;
      }
      const named = pick.options.find((o) => o.kind === 'new')?.name ?? pick.said[0].toUpperCase() + pick.said.slice(1);
      rows.push({ pick, choice: pick.choice, draft: draft(named), cut: [], gone: false });
    }
    paint();
  };

  const rowView = (r: Row) => {
    const all = ([
      ...r.pick.options,
      ...data.workouts.map((w): Choice => ({ kind: 'workout', id: w.id, name: w.name })),
      ...data.blocks.map((b): Choice => ({ kind: 'block', id: b.id, name: b.name })),
      { kind: 'new', id: '', name: r.draft.name },
    ] as Choice[]).filter((c, i, l) => l.findIndex((x) => x.kind === c.kind && x.id === c.id) === i);
    const label = (c: Choice) => (c.kind === 'new' ? `New block: ${r.draft.name}` : c.kind === 'workout' ? `${c.name} (workout)` : c.name);
    const now = r.choice;
    const select = h('select', { 'aria-label': `Block for “${r.pick.said}”`, onchange: () => {
      r.choice = all[Number(select.value)];
      r.cut = [];
      paint();
    } },
      now === null ? h('option', { value: '', selected: true, disabled: true }, 'Which one?') : null,
      ...all.map((c, i) => h('option', { value: i, selected: now !== null && now.kind === c.kind && now.id === c.id }, label(c))));
    const isNew = now !== null && now.kind === 'new';
    const first = now && (now.kind === 'block' ? data.blocks.find((b) => b.id === now.id)
      : now.kind === 'workout' ? data.blocks.find((b) => b.id === data.workouts.find((w) => w.id === now.id)?.parts[0]?.blockId) : r.draft);
    const guessed = now !== null && now.kind !== 'new' && now === r.pick.choice && !r.pick.sure;
    return h('div', { class: `heard-row${now === null ? ' ask' : ''}`, '--c': first ? m.COLORS[first.color] : 'var(--line)' },
      h('div', { class: 'pick' }, select, cross(now ? (now.kind === 'new' ? r.draft.name : now.name) : r.pick.said, () => remove(r))),
      now?.kind === 'workout' ? parts(r, now) : null,
      now === null ? h('div', { class: 'answers' }, ...r.pick.options.slice(0, 6).map((c) =>
        h('button', { type: 'button', class: 'btn small', onclick: () => { r.choice = c; paint(); } }, label(c)))) : null,
      now === null || guessed ? h('p', { class: 'muted' }, `Heard “${r.pick.said}”`) : null,
      ...(isNew ? details(r.draft) : []));
  };

  const cross = (name: string, onclick: () => void) => h('button', { type: 'button', class: 'icon', 'aria-label': `Remove ${name}`, onclick }, '✕');
  const remove = (row: Row) => {
    row.gone = true;
    const name = row.choice ? (row.choice.kind === 'new' ? row.draft.name : row.choice.name) : row.pick.said;
    removed = { row, name, back: () => { row.gone = false; } };
    paint();
  };

  /** What's in a saved workout, so single exercises can be left out this time. */
  const parts = (r: Row, w: Choice) => {
    const all = data.workouts.find((x) => x.id === w.id)?.parts ?? [];
    const left = all.flatMap((p, i) => {
      const b = data.blocks.find((x) => x.id === p.blockId);
      return b && !r.cut.includes(i) ? [{ i, name: b.name }] : [];
    });
    return h('ul', { class: 'parts' }, ...left.map(({ i, name }) => h('li', {}, h('span', {}, name), cross(name, () => {
      if (left.length === 1) return remove(r);
      r.cut.push(i);
      removed = { row: r, name, back: () => { r.cut = r.cut.filter((x) => x !== i); } };
      paint();
    }))));
  };

  /** A new block only asks for what can't be assumed: its weight, and its muscle if the name gives no clue. */
  const details = (b: m.Block) => {
    const name = h('input', { class: 'text', value: b.name, maxlength: 40, 'aria-label': 'Name of the new block' });
    name.addEventListener('change', () => {
      b.name = name.value.trim() || b.name;
      if (!b.works.main) b.works = guessWorks(b.name);
      paint();
    });
    const muscle = h('select', { 'aria-label': 'Main muscle', onchange: () => { b.works = { main: (muscle.value || null) as Muscle | null, also: [] }; } },
      h('option', { value: '' }, 'Choose'), ...MUSCLE_IDS.map((x) => h('option', { value: x, selected: x === b.works.main }, MUSCLES[x])));
    return [
      name,
      stepper(`Weight (${data.settings.unit})`, () => b.weight, (n) => (b.weight = m.clamp(n, 'weight')), data.settings.unit === 'kg' ? 2.5 : 5),
      guessWorks(b.name).main ? null : h('div', { class: 'field' }, h('span', {}, 'Main muscle'), muscle),
      h('p', { class: 'muted' }, `Starts at 3×10 with 1:30 rest${b.works.main && guessWorks(b.name).main ? `, ${MUSCLES[b.works.main].toLowerCase()}` : ''}. Edit it any time in Blocks.`),
    ].filter((x) => x !== null);
  };

  const paint = () => {
    const use = rows.filter((r) => !r.gone);
    list.replaceChildren(...use.map(rowView));
    const last = removed && rows.includes(removed.row) ? removed : null;
    const asking = use.some((r) => r.choice === null);
    const seg = (k: 'replace' | 'add', text: string) => h('button', { type: 'button', 'aria-pressed': mode === k, onclick: () => { mode = k; paint(); } }, text);
    foot.replaceChildren(...[
      last ? h('button', { type: 'button', class: 'btn small back', onclick: () => { last.back(); removed = null; paint(); } }, `Put back ${last.name}`) : null,
      use.length && hasStack && !live ? h('div', { class: 'seg' }, seg('replace', 'Replace today'), seg('add', 'Add to the end')) : null,
      h('button', { type: 'button', class: 'btn primary wide', disabled: !use.length || asking, onclick: confirm },
        asking ? 'Answer “Which one?” first' : mode === 'add' && hasStack ? 'Add to today' : 'Set as today'),
    ].filter((x) => x !== null));
  };
  const confirm = () => {
    const items = rows.flatMap((r): Spoken[] => {
      const c = r.choice;
      if (c === null || r.gone) return [];
      if (c.kind === 'workout') return [{ kind: 'workout', id: c.id, without: r.cut }];
      return c.kind === 'new' ? [{ kind: 'new', block: r.draft }] : [{ kind: 'block', id: c.id }];
    });
    dialog.close();
    apply(mode, items);
  };

  const mic = dictation((said) => { box.value = said; read(); }, () => { rows = []; paint(); }, // a new recording starts a new list
    () => (box.value ? 'Check the list, then confirm.' : ''));
  box.addEventListener('input', read);
  const dialog = sheet('Say your workout', () => [
    h('p', { class: 'muted' }, live ? 'What you say is added to the end of this workout.' : 'Name a saved workout, or list exercises in order. Start with “add” to keep what’s there.'),
    box, h('div', { class: 'row' }, mic.listen, mic.status), list, foot,
  ]);
  dialog.addEventListener('close', mic.stop);

  paint();
  if (mic.blocked) {
    mic.useKeyboard();
    box.focus();
  } else {
    (document.activeElement as HTMLElement | null)?.blur();
    mic.start();
  }
}
