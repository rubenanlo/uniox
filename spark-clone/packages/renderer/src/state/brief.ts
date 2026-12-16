import { create } from 'zustand';
import { api } from '../lib/api';
import { dayKey } from '../lib/aiCards/util';
import type { Brief } from '../lib/brief/compose';
import { makeBrief } from '../lib/brief/gather';
import { prune, readDismissed, type DismissMode, type Dismissed } from '../lib/brief/dismiss';
import type { BriefTasks } from '../lib/brief/tasks';
import { settleOnce, type Settling } from '../lib/undoSettle';

/** Setting holding today's brief; yesterday's is ignored, never shown. */
const SETTING = 'morningBrief';
/** Items taken out of the brief: for today, or for good. */
const DISMISSED = 'briefDismissed';
/** When the last brief was made, for "new since yesterday" tasks. */
const LAST_MADE = 'briefLastMadeAt';

export interface UndoStep {
  /** "Hidden for today", "Won't show again", "Marked done in Notion". */
  label: string;
  run(): void;
  /** Once the Undo is gone without being used (timed out, replaced, sheet closed). */
  onSettled?(): void;
}

interface BriefState {
  brief: Brief | null;
  open: boolean;
  running: boolean;
  error: string | null;
  dismissed: Dismissed;
  /** The last dismissal, offered as Undo (⌘Z) until the next one or a few seconds pass. */
  undo: UndoStep | null;
  /** Open the sheet: shows today's brief, or makes it when there is none yet. */
  show(): Promise<void>;
  /** Make it again from fresh mail and calendar. Only from an explicit user action. */
  refresh(): Promise<void>;
  close(): void;
  dismiss(key: string, mode: DismissMode): void;
  /** Change the saved brief's tasks (a task marked done or taken). */
  setTasks(fn: (t: BriefTasks) => BriefTasks): void;
  offerUndo(step: UndoStep | null): void;
}

let loaded = false;
let undoTimer = 0;
/** The step on offer, so it settles when its Undo goes away unused. */
let offered: Settling | null = null;

async function loadSaved(): Promise<Brief | null> {
  const saved = (await api
    .query('settings:get', { key: SETTING })
    .catch(() => null)) as Brief | null;
  return saved?.day === dayKey() ? saved : null;
}

function saveDismissed(map: Dismissed) {
  void api.command('settings:set', { key: DISMISSED, value: prune(map, dayKey()) }).catch(() => {});
}

export const useBrief = create<BriefState>((set, get) => ({
  brief: null,
  open: false,
  running: false,
  error: null,
  dismissed: {},
  undo: null,

  show: async () => {
    set({ open: true, error: null });
    if (!loaded) {
      loaded = true;
      const [saved, dismissed] = await Promise.all([
        loadSaved(),
        api.query('settings:get', { key: DISMISSED }).catch(() => null),
      ]);
      set({ dismissed: prune(readDismissed(dismissed), dayKey()) });
      if (saved) set({ brief: saved });
    }
    const b = get().brief;
    if (b && b.day !== dayKey()) set({ brief: null });
    if (!b || b.day !== dayKey()) await get().refresh();
  },

  refresh: async () => {
    if (get().running) return;
    set({ running: true, error: null });
    try {
      const last = (await api.query('settings:get', { key: LAST_MADE }).catch(() => null)) as
        number | null;
      const now = Date.now();
      // At most a week back, so a long break doesn't flood "new" with old tasks.
      const since = typeof last === 'number' ? Math.max(last, now - 7 * 86_400_000) : undefined;
      const brief = await makeBrief(now, since);
      set({ brief });
      void api.command('settings:set', { key: SETTING, value: brief }).catch(() => {});
      void api.command('settings:set', { key: LAST_MADE, value: now }).catch(() => {});
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'The assistant could not make the brief.' });
    } finally {
      set({ running: false });
    }
  },

  close: () => {
    get().offerUndo(null);
    set({ open: false });
  },

  dismiss: (key, mode) => {
    const prev = get().dismissed;
    const next = { ...prev, [key]: { mode, day: dayKey() } };
    set({ dismissed: next });
    saveDismissed(next);
    get().offerUndo({
      label: mode === 'forever' ? "Won't show this again" : 'Dismissed for today',
      run: () => {
        const cur = { ...get().dismissed };
        if (prev[key]) cur[key] = prev[key]!;
        else delete cur[key];
        set({ dismissed: cur });
        saveDismissed(cur);
      },
    });
  },

  setTasks: (fn) => {
    const b = get().brief;
    if (!b?.tasks) return;
    const brief = { ...b, tasks: fn(b.tasks) };
    set({ brief });
    void api.command('settings:set', { key: SETTING, value: brief }).catch(() => {});
  },

  offerUndo: (step) => {
    window.clearTimeout(undoTimer);
    // The previous Undo is out of reach now: settle it (a no-op if it ran).
    offered?.settle();
    offered = step ? settleOnce(step.run, step.onSettled) : null;
    set({ undo: step && offered ? { label: step.label, run: offered.run } : null });
    if (step) undoTimer = window.setTimeout(() => get().offerUndo(null), 6000);
  },
}));
