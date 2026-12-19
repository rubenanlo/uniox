import { create } from 'zustand';
import type { ThreadAction, UnioxApi } from '../data/api';
import { mockApi } from '../data/mock';
import { supabaseApi } from '../data/supabase';
import {
  type Address,
  type ComposeDraft,
  DEFAULT_SETTINGS,
  type MobileAccount,
  type MobileThread,
  type SharedSettings,
} from '../data/types';
import { cachedInbox, cacheInbox, enqueue, flushOutbox, isNetworkError, outbox } from './offline';
import { PendingActions, updateThread, withThread, without } from './pending';

function pickApi(): UnioxApi {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  const forceDemo = new URLSearchParams(location.search).has('demo');
  return url && key && !forceDemo ? supabaseApi(url, key) : mockApi;
}

interface Toast {
  text: string;
  undo?: () => void;
}

interface State {
  api: UnioxApi;
  ready: boolean;
  me: { email: string } | null;
  accounts: MobileAccount[];
  threads: MobileThread[];
  settings: SharedSettings;
  accountFilter: string | null;
  loading: boolean;
  online: boolean;
  queued: number;
  toast: Toast | null;
  error: string | null;
  /** Priority senders (lowercased), shared with the Mac. */
  prioritySenders: string[];

  boot(): Promise<void>;
  refresh(): Promise<void>;
  /** Send what waits in the outbox. */
  flushQueued(): Promise<void>;
  act(thread: MobileThread, action: ThreadAction, label?: string): Promise<void>;
  /** One action on many threads in one server request (Archive all, Mark all read). */
  actMany(threads: MobileThread[], action: ThreadAction, label?: string): Promise<void>;
  send(draft: ComposeDraft): Promise<'sent' | 'queued'>;
  saveSettings(patch: Partial<SharedSettings>): Promise<void>;
  setAccountFilter(id: string | null): void;
  showToast(t: Toast | null): void;
  /** The bolt: add or remove a sender from Priority, with Undo after adding. */
  setPriority(who: Address, on: boolean, quiet?: boolean): Promise<void>;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
const pending = new PendingActions();
let saveChain: Promise<void> = Promise.resolve();

/** Undo an optimistic change after the server refused it. */
const restore = (thread: MobileThread, action: ThreadAction) =>
  action.kind === 'archive' || action.kind === 'trash' || action.kind === 'snooze'
    ? withThread(thread)
    : updateThread(thread);

export const useStore = create<State>((set, get) => ({
  api: pickApi(),
  ready: false,
  me: null,
  accounts: [],
  threads: cachedInbox(),
  settings: DEFAULT_SETTINGS,
  accountFilter: null,
  prioritySenders: [],
  loading: false,
  online: navigator.onLine,
  queued: outbox().length,
  toast: null,
  error: null,

  async boot() {
    const { api } = get();
    try {
      const me = await api.session();
      set({ me });
      if (me) {
        const [settings] = await Promise.all([api.settings(), get().refresh()]);
        set({ settings });
        api.onChange(() => void get().refresh());
        void get().flushQueued();
      }
    } catch (e) {
      set({ error: (e as Error).message });
    } finally {
      set({ ready: true });
    }
    window.addEventListener('online', () => {
      set({ online: true });
      void get().flushQueued();
      void get().refresh();
    });
    window.addEventListener('offline', () => set({ online: false }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !get().me) return;
      void get().refresh();
      if (outbox().length && navigator.onLine) void get().flushQueued();
    });
  },

  async flushQueued() {
    if (!outbox().length) return;
    const { sent, failed } = await flushOutbox(get().api.send);
    set({ queued: outbox().length });
    if (failed.length)
      get().showToast({ text: `Could not send “${failed[0]}”${failed.length > 1 ? ` and ${failed.length - 1} more` : ''}` });
    else if (sent) get().showToast({ text: `Sent ${sent} queued ${sent === 1 ? 'reply' : 'replies'}` });
  },

  async refresh() {
    const { api } = get();
    set({ loading: true });
    const startedAt = Date.now();
    try {
      const [accounts, fetched, prioritySenders] = await Promise.all([
        api.accounts(),
        api.threads({ limit: 300 }),
        api.prioritySenders().catch(() => get().prioritySenders),
      ]);
      // Actions still on their way to the server stay applied on top.
      pending.prune(startedAt);
      const threads = pending.applyTo(fetched);
      set({ accounts, threads, prioritySenders, error: null });
      cacheInbox(threads);
    } catch (e) {
      if (!isNetworkError(e)) set({ error: (e as Error).message });
    } finally {
      set({ loading: false });
    }
  },

  async setPriority(who, on, quiet) {
    const { api, prioritySenders } = get();
    const k = who.email.toLowerCase();
    const name = who.name?.split(' ')[0] || who.email;
    set({
      prioritySenders: on
        ? [...new Set([...prioritySenders, k])]
        : prioritySenders.filter((e) => e !== k),
      // Their threads join the Priority section right away.
      threads: on
        ? get().threads.map((t) =>
            t.lastFrom?.email.toLowerCase() === k ? { ...t, priority: true } : t,
          )
        : get().threads,
    });
    if (!quiet)
      get().showToast(
        on
          ? { text: `${name} is now Priority`, undo: () => void get().setPriority(who, false, true) }
          : { text: `${name} is no longer Priority` },
      );
    try {
      await api.setPrioritySender(k, on);
      void get().refresh();
    } catch (e) {
      set({ prioritySenders });
      get().showToast({ text: (e as Error).message || 'Could not update Priority' });
    }
  },

  async act(thread, action, label) {
    const { api } = get();
    // Optimistic: archive/trash/snooze drop the row, read/pin update it.
    const patch =
      action.kind === 'archive' || action.kind === 'trash' || action.kind === 'snooze'
        ? without(thread.id)
        : action.kind === 'read'
          ? updateThread({ ...thread, unreadCount: action.read ? 0 : Math.max(1, thread.unreadCount) })
          : action.kind === 'pin'
            ? updateThread({ ...thread, pinned: action.pinned })
            : withThread(thread);
    const op = pending.begin(thread.id, patch);
    set({ threads: patch(get().threads) });
    try {
      await api.act(thread.id, action);
      pending.settle(op);
      void get().refresh();
      if (label) {
        get().showToast({
          text: label,
          undo:
            action.kind === 'archive' || action.kind === 'snooze'
              ? () => void get().act(thread, { kind: 'inbox' })
              : undefined,
        });
      }
    } catch (e) {
      // Put back only this thread; other actions made meanwhile stand.
      pending.drop(op);
      set({ threads: restore(thread, action)(get().threads) });
      get().showToast({ text: (e as Error).message || 'Could not update' });
    }
  },

  async actMany(threads, action, label) {
    if (!threads.length) return;
    if (threads.length === 1) return get().act(threads[0]!, action, label);
    const { api } = get();
    const patchFor = (thread: MobileThread) =>
      action.kind === 'archive' || action.kind === 'trash' || action.kind === 'snooze'
        ? without(thread.id)
        : action.kind === 'read'
          ? updateThread({ ...thread, unreadCount: action.read ? 0 : Math.max(1, thread.unreadCount) })
          : action.kind === 'pin'
            ? updateThread({ ...thread, pinned: action.pinned })
            : withThread(thread);
    const ops = threads.map((t) => {
      const patch = patchFor(t);
      return { thread: t, patch, op: pending.begin(t.id, patch) };
    });
    set({ threads: ops.reduce((list, o) => o.patch(list), get().threads) });
    if (label) get().showToast({ text: label });
    let failed: Set<string>;
    try {
      failed = new Set((await api.actMany(threads.map((t) => t.id), action)).failed);
    } catch (e) {
      failed = new Set(threads.map((t) => t.id));
      get().showToast({ text: (e as Error).message || 'Could not update' });
    }
    // Put back only the threads that did not change; the rest stand.
    let list = get().threads;
    for (const o of ops) {
      if (failed.has(o.thread.id)) {
        pending.drop(o.op);
        list = restore(o.thread, action)(list);
      } else pending.settle(o.op);
    }
    set({ threads: list });
    if (failed.size && failed.size < threads.length)
      get().showToast({ text: `${failed.size} of ${threads.length} could not be updated. Try again` });
    void get().refresh();
  },

  async send(draft) {
    const { api } = get();
    // Files can't wait in the offline outbox, so a message with files only goes out online.
    const noQueue = () => {
      throw new Error('No connection. Messages with files send once you are back online');
    };
    if (!navigator.onLine) {
      if (draft.files?.length) noQueue();
      enqueue(draft);
      set({ queued: outbox().length });
      return 'queued';
    }
    try {
      await api.send(draft);
      return 'sent';
    } catch (e) {
      if (isNetworkError(e)) {
        if (draft.files?.length) noQueue();
        enqueue(draft);
        set({ queued: outbox().length });
        return 'queued';
      }
      throw e;
    }
  },

  async saveSettings(patch) {
    set({ settings: { ...get().settings, ...patch } });
    // One save at a time: each reads, merges and writes the whole row, so
    // overlapping saves (a dragged slider, quick toggles) undid each other.
    const run = saveChain.then(async () => {
      try {
        await get().api.saveSettings(patch);
      } catch (e) {
        get().showToast({ text: `Settings not saved: ${(e as Error).message}` });
      }
    });
    saveChain = run;
    await run;
  },

  setAccountFilter(id) {
    set({ accountFilter: id });
  },

  showToast(t) {
    clearTimeout(toastTimer);
    set({ toast: t });
    if (t) toastTimer = setTimeout(() => set({ toast: null }), t.undo ? 5000 : 2600);
  },
}));

export const accountById = (accounts: MobileAccount[], id: string) =>
  accounts.find((a) => a.id === id);
