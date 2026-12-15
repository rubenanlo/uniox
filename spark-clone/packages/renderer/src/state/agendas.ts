import { create } from 'zustand';
import { api } from '../lib/api';
import {
  agendaKey,
  pruneAgendas,
  rememberTopic,
  type MeetingAgenda,
  type TopicMemories,
} from '../lib/agendas/agenda';

/**
 * Private meeting agendas, kept in Uniox only (settings), never on the event
 * unless the person shares them; and the answers to "Same topic?", which the
 * next search uses.
 */
const AGENDAS = 'meetingAgendas';
const TOPICS = 'agendaTopics';

interface AgendasState {
  loaded: boolean;
  all: Record<string, MeetingAgenda>;
  topics: TopicMemories;
  load(): Promise<void>;
  get(e: { id?: string; eventId?: string; title: string; startMs: number }): MeetingAgenda | null;
  save(a: MeetingAgenda): Promise<void>;
  remove(eventId: string): Promise<void>;
  /** Remember a "Same topic?" answer for this meeting's topic. */
  remember(title: string, subject: string, same: boolean): Promise<void>;
  /** When ⌘J last asked for "Prep an agenda for…": the brief's search takes focus. */
  searchAt: number;
  askSearch(): void;
}

export const useAgendas = create<AgendasState>((set, get) => ({
  loaded: false,
  all: {},
  topics: {},
  searchAt: 0,
  askSearch: () => set({ searchAt: Date.now() }),

  load: async () => {
    if (get().loaded) return;
    const [a, t] = await Promise.all([
      api.query('settings:get', { key: AGENDAS }).catch(() => null),
      api.query('settings:get', { key: TOPICS }).catch(() => null),
    ]);
    set({
      loaded: true,
      all: pruneAgendas((a as Record<string, MeetingAgenda> | null) ?? {}),
      topics: (t as TopicMemories | null) ?? {},
    });
  },

  get: (e) => {
    const all = get().all;
    const key = agendaKey(e);
    if (all[key]) return all[key];
    // An agenda made before the event had its id (or under a mirrored copy):
    // match on title and start.
    return Object.values(all).find((a) => a.title === e.title && a.startMs === e.startMs) ?? null;
  },

  // Each write loads first, so a save before anything was read can't wipe the stored agendas.
  save: async (a) => {
    await get().load();
    const all = pruneAgendas({ ...get().all, [a.eventId]: a });
    set({ all });
    await api.command('settings:set', { key: AGENDAS, value: all }).catch(() => {});
  },

  remove: async (eventId) => {
    await get().load();
    const all = { ...get().all };
    delete all[eventId];
    set({ all });
    await api.command('settings:set', { key: AGENDAS, value: all }).catch(() => {});
  },

  remember: async (title, subject, same) => {
    await get().load();
    const topics = rememberTopic(get().topics, title, subject, same);
    set({ topics });
    await api.command('settings:set', { key: TOPICS, value: topics }).catch(() => {});
  },
}));
