import type {
  AssistantTurn,
  BriefNotion,
  MorningBrief,
  NudgeDraft,
  ComposeDraft,
  FirstRead,
  GmailDraft,
  GmailDraftFull,
  MobileAttachment,
  MobileAccount,
  MobileCalendar,
  MobileEvent,
  MobileMessage,
  MobileThread,
  RsvpAnswer,
  SearchQuery,
  SearchResults,
  SharedSettings,
} from './types';

/** Mail folders besides the Inbox (drafts are listed separately). */
export type Folder = 'pinned' | 'snoozed' | 'done' | 'sent' | 'trash' | 'spam';
/** A meeting with its name, for Find a time. Title is '' where Google hides it. */
export type NamedBlock = { startMs: number; endMs: number; title: string };
export type FreeBusy = {
  me: string;
  busy: Record<string, { startMs: number; endMs: number }[] | null>;
  events?: Record<string, NamedBlock[]>;
};

export interface AiKeyStatus {
  set: boolean;
  hint?: string;
}

export type ThreadAction =
  | { kind: 'archive' }
  /** Back to the inbox (undo archive/snooze). */
  | { kind: 'inbox' }
  | { kind: 'trash' }
  | { kind: 'read'; read: boolean }
  | { kind: 'pin'; pinned: boolean }
  | { kind: 'snooze'; until: number };

/**
 * Everything the phone UI needs from a backend. Two implementations:
 * `mockApi` (sample data, used for demos and when Supabase isn't configured)
 * and `supabaseApi` (the real backend).
 */
export interface EventPatch {
  title?: string;
  startMs?: number;
  endMs?: number;
  /** The full guest list (you left out); Google emails whoever is added or removed. */
  attendees?: { email: string; name?: string }[];
  /** true adds a Meet link, false removes it. */
  addMeet?: boolean;
}

export interface UnioxApi {
  readonly kind: 'mock' | 'supabase';
  /** Signed-in user's email, or null when signed out. */
  session(): Promise<{ email: string } | null>;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  /** Opens Google's consent screen to connect another Gmail account. */
  connectAccount(): Promise<void>;
  accounts(): Promise<MobileAccount[]>;
  /** Asks the server to pull from Gmail/Calendar right now. */
  syncNow(): Promise<void>;

  threads(opts: { accountId?: string; limit?: number }): Promise<MobileThread[]>;
  /** Threads in a folder other than the Inbox, newest first (Snoozed: soonest back first). */
  /** Gmail drafts of every account, newest first. */
  drafts(): Promise<GmailDraft[]>;
  draft(accountId: string, id: string): Promise<GmailDraftFull>;
  folder(name: Folder, opts?: { accountId?: string; limit?: number }): Promise<MobileThread[]>;
  thread(id: string): Promise<{ thread: MobileThread; messages: MobileMessage[] }>;
  act(threadId: string, action: ThreadAction): Promise<void>;
  /** The same action on many threads (Archive all, Mark all read). Returns the ids that failed. */
  actMany(threadIds: string[], action: ThreadAction): Promise<{ failed: string[] }>;
  send(draft: ComposeDraft): Promise<void>;

  events(fromMs: number, toMs: number): Promise<MobileEvent[]>;
  rsvp(eventId: string, accountId: string, answer: RsvpAnswer): Promise<void>;
  /** Propose a new time to the organizer (iTIP COUNTER, like Gmail). */
  proposeTime(eventId: string, startMs: number, endMs: number, label: string): Promise<void>;
  /** A received file's bytes, for the viewer and the share sheet. */
  attachment(messageId: string, attachment: MobileAttachment): Promise<Blob>;
  /**
   * Busy blocks per email (null = not visible to you); `me` is your own address.
   * `events` names the meetings where Google shares details: always yours, and
   * a colleague's when their calendar shares event details with you.
   */
  freeBusy(accountId: string, emails: string[], fromMs: number, toMs: number): Promise<FreeBusy>;
  /** The calendars of each account you can write to (e.g. a "Family" calendar next to the main one). */
  calendars(): Promise<MobileCalendar[]>;
  createEvent(input: {
    accountId: string;
    /** Which calendar of the account; the account's main calendar when left out. */
    calendarId?: string;
    title: string;
    startMs: number;
    endMs: number;
    addMeet: boolean;
    /** Guests to invite; Google emails them the invite. */
    attendees?: { email: string; name?: string }[];
  }): Promise<void>;
  /** Change an event you organize; guests get Google's update email. */
  updateEvent(eventId: string, patch: EventPatch): Promise<void>;
  /** Delete an event you organize; guests get Google's cancellation. */
  deleteEvent(eventId: string): Promise<void>;

  /** Priority senders, shared with the Mac through Gmail's Uniox/Priority label (lowercased). */
  prioritySenders(): Promise<string[]>;
  setPrioritySender(email: string, priority: boolean): Promise<void>;

  /**
   * Structured search over emails (subject, body, people, file names),
   * invites and attached files. `limit` caps the emails returned.
   */
  search(query: SearchQuery, limit?: number): Promise<SearchResults>;

  firstRead(threadId: string): Promise<FirstRead>;
  rewrite(body: string, instruction: string): Promise<string>;
  assistant(history: AssistantTurn[]): Promise<string>;

  /**
   * The morning brief. `make` writes a new one (one AI call); otherwise
   * today's saved brief, or null. Projects and tasks are always fresh.
   */
  brief(make: boolean): Promise<{ brief: MorningBrief | null; notion: BriefNotion }>;
  /** Sets a Notion task's status (Assign to Claude, Done, or back after an Undo). */
  setTaskStatus(taskId: string, status: string): Promise<void>;
  /** A check-in email to the people holding these tasks. */
  nudgeDraft(taskIds: string[]): Promise<NudgeDraft>;

  /** Whether this user has stored an Anthropic key; `hint` is its last 4 characters. */
  aiKey(): Promise<AiKeyStatus>;
  /** Sends the key to the server once. It is stored encrypted and never comes back. */
  setAiKey(key: string): Promise<AiKeyStatus>;
  clearAiKey(): Promise<void>;

  settings(): Promise<SharedSettings>;
  saveSettings(patch: Partial<SharedSettings>): Promise<void>;
  /** Registers this device for Web Push (requires Home Screen install on iOS). */
  registerPush(sub: PushSubscriptionJSON): Promise<void>;

  /** Called when the backend pushes changes; returns an unsubscribe. */
  onChange(cb: () => void): () => void;
}
