/** Muscle groups, what each exercise works, and guesses from exercise names. */
export const MUSCLES = {
  upperchest: 'Upper chest', lowerchest: 'Lower chest',
  frontdelts: 'Front delts', sidedelts: 'Side delts', reardelts: 'Rear delts',
  traps: 'Traps', midback: 'Mid-back', lats: 'Lats', lowerback: 'Lower back',
  biceps: 'Biceps', triceps: 'Triceps', forearms: 'Forearms', abs: 'Abs', obliques: 'Obliques',
  glutes: 'Glutes', quads: 'Quads', hamstrings: 'Hamstrings', calves: 'Calves',
} as const;
export type Muscle = keyof typeof MUSCLES;
export const MUSCLE_IDS = Object.keys(MUSCLES) as Muscle[];

export interface Works {
  main: Muscle | null; // gets one set of credit per set
  also: { muscle: Muscle; share: number | null }[]; // share of a set, 0.05 to 1; null follows the default in settings
}

// First match wins, so specific names come before general ones.
const GUESSES: [RegExp, Muscle, ...Muscle[]][] = [
  [/oblique|side plank|twist|wood.?chop|side bend/, 'obliques', 'abs'],
  [/leg raise|knee raise|crunch|sit.?up|plank|\babs?\b/, 'abs'],
  [/calf|calves/, 'calves'],
  [/farmer/, 'forearms', 'traps'],
  [/wrist|forearm/, 'forearms'],
  [/leg curl|hamstring/, 'hamstrings'],
  [/romanian|\brdl\b|good morning/, 'hamstrings', 'glutes', 'lowerback'],
  [/deadlift/, 'hamstrings', 'glutes', 'lowerback', 'traps'],
  [/back extension|hyperextension|lower back/, 'lowerback', 'glutes'],
  [/hip thrust|glute/, 'glutes', 'hamstrings'],
  [/leg extension|quad/, 'quads'],
  [/squat|lunge|leg press|step.?up/, 'quads', 'glutes'],
  [/close.?grip/, 'triceps', 'lowerchest'],
  [/tricep|skull|push.?down/, 'triceps'],
  [/face pull/, 'reardelts', 'midback', 'traps'],
  [/rear delt|reverse (cable )?fl/, 'reardelts', 'midback'],
  [/upright row/, 'sidedelts', 'traps'],
  [/front raise|front delt/, 'frontdelts'],
  [/overhead press|shoulder press|military|arnold|\bohp\b/, 'frontdelts', 'sidedelts', 'triceps'],
  [/lateral|shoulder raise|side raise|delt/, 'sidedelts'],
  [/shoulder/, 'frontdelts', 'sidedelts'],
  [/incline.*\bfl(y|ye|ies|yes)\b/, 'upperchest', 'frontdelts'],
  [/incline|upper chest/, 'upperchest', 'frontdelts', 'triceps'],
  [/decline|lower chest|\bdips?\b/, 'lowerchest', 'triceps', 'frontdelts'],
  [/\bfl(y|ye|ies|yes)\b|pec deck/, 'lowerchest', 'upperchest'],
  [/bench|chest|push.?up/, 'lowerchest', 'upperchest', 'triceps', 'frontdelts'],
  [/shrug|\btraps?\b/, 'traps'],
  [/pull.?up|chin.?up|pull.?down|\blats?\b/, 'lats', 'biceps'],
  [/\brows?\b|mid.?back/, 'midback', 'lats', 'reardelts', 'biceps'],
  [/hammer/, 'biceps', 'forearms'],
  [/curl|bicep/, 'biceps'],
];

export function guessWorks(name: string): Works {
  const n = name.toLowerCase();
  const hit = GUESSES.find(([re]) => re.test(n));
  if (!hit) return { main: null, also: [] };
  const [, main, ...also] = hit;
  return { main, also: also.map((muscle) => ({ muscle, share: null })) };
}

const isMuscle = (v: unknown): v is Muscle => (MUSCLE_IDS as unknown[]).includes(v);

/** Cleans saved tags. Returns null if there were none, or the main one no longer exists, so the caller can guess. */
export function parseWorks(raw: any): Works | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.main && !isMuscle(raw.main)) return null;
  const main: Muscle | null = raw.main || null;
  const seen = new Set<unknown>([main]);
  const also = (Array.isArray(raw.also) ? raw.also : []).flatMap((a: any) => {
    if (!isMuscle(a?.muscle) || seen.has(a.muscle)) return [];
    seen.add(a.muscle);
    return [{ muscle: a.muscle, share: typeof a.share === 'number' ? clampShare(a.share) : null }];
  });
  return { main, also };
}
export const clampShare = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0.05, Math.round(v * 100) / 100)) : 1);
