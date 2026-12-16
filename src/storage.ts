import { fresh, parse, type Data } from './model';

const KEY = 'gymblocks.save.v1';

export let data: Data = read();
/** True if the last write failed, e.g. storage is full or blocked. */
export let saveFailed = false;

function read(): Data {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
    if (raw) return parse(JSON.parse(raw));
  } catch {
    // Unreadable save: keep a copy rather than silently overwriting it.
    try {
      if (raw) localStorage.setItem(KEY + '.broken', raw);
    } catch { /* storage unavailable */ }
  }
  const d = fresh();
  d.settings.unit = navigator.language === 'en-US' ? 'lb' : 'kg';
  return d;
}

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    saveFailed = false;
  } catch {
    saveFailed = true;
  }
}

export function replaceAll(d: Data) {
  data = d;
  save();
}

/** On iPhone this opens the share sheet (Save to Files); elsewhere it downloads the file. */
export async function exportBackup() {
  const name = `gym-blocks-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return; // closed the share sheet
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
