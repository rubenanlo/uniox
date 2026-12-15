import { create } from 'zustand';
import { api } from '../lib/api';
import { dayKey } from '../lib/aiCards/util';
import type { Brief } from '../lib/brief/compose';
import { makeBrief } from '../lib/brief/gather';

/** Setting holding today's brief; yesterday's is ignored, never shown. */
const SETTING = 'morningBrief';

interface BriefState {
  brief: Brief | null;
  open: boolean;
  running: boolean;
  error: string | null;
  /** Open the sheet: shows today's brief, or makes it when there is none yet. */
  show(): Promise<void>;
  /** Make it again from fresh mail and calendar. Only from an explicit user action. */
  refresh(): Promise<void>;
  close(): void;
}

let loaded = false;

async function loadSaved(): Promise<Brief | null> {
  const saved = (await api
    .query('settings:get', { key: SETTING })
    .catch(() => null)) as Brief | null;
  return saved?.day === dayKey() ? saved : null;
}

export const useBrief = create<BriefState>((set, get) => ({
  brief: null,
  open: false,
  running: false,
  error: null,

  show: async () => {
    set({ open: true, error: null });
    if (!loaded) {
      loaded = true;
      const saved = await loadSaved();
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
      const brief = await makeBrief();
      set({ brief });
      void api.command('settings:set', { key: SETTING, value: brief }).catch(() => {});
    } catch (e) {
      set({ error: e instanceof Error ? e.message : 'The assistant could not make the brief.' });
    } finally {
      set({ running: false });
    }
  },

  close: () => set({ open: false }),
}));
