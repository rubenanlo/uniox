import type { CloudSyncStatus, DesktopSharedPrefs } from './cloudPrefs';
import type {
  Account,
  AccountConfig,
  Address,
  AutoReply,
  AutoReplyState,
  Category,
  Folder,
  GatekeeperPending,
  GlassRect,
  IslandStyle,
  MessageBodyPayload,
  MessageMeta,
  PersonFreeBusy,
  ScheduledSend,
  Signature,
  SyncStatus,
  Template,
  ThreadQuery,
  ThreadSummary,
} from './models';
import type { Calendar, CalendarEvent, CalendarEventInput } from './calendar';
import type { KanbanBoard, NotionBlock, RoutineFireResult } from './notion';
import type { MailtoDraft } from './mailto';
import type { ComposerState, ComposerWindowState } from './compose';
import type { OutgoingAttachment, OutgoingDraft, Task } from './tasks';
import type { InviteInfo, InviteResponse } from './ical';

/** Typed invoke channels: renderer → main → (mostly) sync process. */
export interface Queries {
  'accounts:list': { args: undefined; result: Account[] };
  'folders:list': { args: { accountId?: string }; result: Folder[] };
  'threads:list': { args: ThreadQuery; result: ThreadSummary[] };
  /** Inbox threads from priority senders, newest first; `before` pages back by date. */
  'threads:priority': { args: { before?: number; limit: number }; result: ThreadSummary[] };
  /**
   * Unread inbox threads (one account, or all), newest arrival first, for the
   * ⌥⌘N list. `includeRead` lists every thread still in the inbox instead.
   */
  'threads:unread': {
    args: { accountId?: string; limit: number; includeRead?: boolean };
    result: (ThreadSummary & { prioritySender: boolean })[];
  };
  'thread:messages': { args: { threadId: string }; result: MessageMeta[] };
  /** One thread regardless of view filters, for reading what the list hides. */
  'thread:get': { args: { threadId: string }; result: ThreadSummary | null };
  'message:body': { args: { messageId: string }; result: MessageBodyPayload | null };
  /** The meeting invite a message carries (null when none, or not downloaded yet). */
  'invite:get': { args: { messageId: string }; result: InviteInfo | null };
  /** The quick-reply overlay's notifications and what it is showing (main process). */
  'quick-reply:state': { args: undefined; result: QuickReplyState };
  /**
   * Files copied in Finder, read from the system clipboard (all of them: the
   * paste event only exposes the first). Folders are skipped and counted.
   */
  'clipboard:files': { args: undefined; result: { files: OutgoingAttachment[]; skipped: number } };
  /** Recent sent bodies for the writing-style profile; queues fetches for the rest. */
  'style:samples': {
    args: { accountId: string; limit?: number };
    result: { messageId: string; html: string | null; text: string | null }[];
  };
  'search:threads': {
    args: { query: string; limit?: number; accountId?: string };
    result: ThreadSummary[];
  };
  /**
   * Threads with mail from senders whose name or address contains any term
   * (case-insensitive), newest first. Used by the AI news digest.
   */
  'threads:fromSenders': {
    args: { terms: string[]; sinceMs: number; limit: number };
    result: ThreadSummary[];
  };
  /** Address autocomplete from mail history, ranked by use and recency. */
  'contacts:suggest': { args: { query: string; limit?: number }; result: Address[] };
  'settings:get': { args: { key: string }; result: unknown };
  /** Settings → Accounts: state of "Sync with phone". */
  'cloud:status': { args: undefined; result: CloudSyncStatus };
  'outbox:list': { args: undefined; result: ScheduledSend[] };
  'gatekeeper:pending': { args: undefined; result: GatekeeperPending[] };
  'templates:list': { args: undefined; result: Template[] };
  /** Custom label folders of one account; labels are only offered on Gmail. */
  'labels:list': { args: { accountId: string }; result: { supported: boolean; labels: string[] } };
  'signatures:list': { args: undefined; result: Signature[] };
  /** Gmail OAuth accounts read Gmail's vacation responder; others the local setting. */
  'autoreply:get': { args: { accountId: string }; result: AutoReplyState };
  'priority:list': {
    args: undefined;
    result: { accountId: string; email: string; updatedAt: number }[];
  };
  /** Handled in the main process (not the sync worker), like all notion:*. */
  'notion:status': { args: undefined; result: { configured: boolean; hasClient: boolean } };
  'notion:board': { args: undefined; result: KanbanBoard | null };
  'notion:page': { args: { pageId: string }; result: NotionBlock[] };
  /** Main process: the Claude routine trigger's URL, and whether a token is stored (never the token). */
  'claude-routine:status': { args: undefined; result: { url: string | null; tokenSet: boolean } };
  /** Whether the Claude API key is stored and which model is selected. */
  'ai:status': { args: undefined; result: { configured: boolean; model: string } };
  /** Events overlapping [startMs, endMs) — stored local/Google rows only. */
  'calendar:events': { args: { startMs: number; endMs: number }; result: CalendarEvent[] };
  /** All calendars (per-account local calendars are ensured on first call). */
  'calendar:list': { args: undefined; result: Calendar[] };
  /** Main process: a mailto: link that arrived before the renderer was listening
   *  (cold start). Returned once, then cleared. */
  'mailto:pending': { args: undefined; result: MailtoDraft | null };
  /** Main process: whether Uniox is the OS handler for mailto: links. */
  'mailto:is-default': { args: undefined; result: boolean };
  /** Main process: the draft a popped-out composer window opens with (null elsewhere). */
  'composer:window-state': { args: undefined; result: ComposerWindowState | null };
  /**
   * Busy events overlapping [startMs, endMs) across every account, hidden
   * calendars included; subscribed colleague calendars and 'transparent'
   * (Free) events are left out. Local recurring series come back unexpanded.
   */
  'calendar:busy': { args: { startMs: number; endMs: number }; result: CalendarEvent[] };
  /** Other people's free/busy and zone, keyed by lowercased email. */
  'calendar:freebusy': {
    args: { emails: string[]; startMs: number; endMs: number };
    result: Record<string, PersonFreeBusy>;
  };
  /** ⌘F in the calendar: stored events on visible calendars whose title,
   *  location or notes contain every word, nearest to now first. */
  'calendar:search': { args: { query: string; limit?: number }; result: CalendarEvent[] };
  /** The same search asked of Google for the years outside the synced window.
   *  Hits are not stored until `calendar:search:keep` picks one. */
  'calendar:search:remote': { args: { query: string }; result: CalendarEvent[] };
}

export type QueryChannel = keyof Queries;

/** A single turn in an assistant conversation sent to the model. */
export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** Streamed output of an `ai:chat` turn, keyed by the request `id`. */
export type AiChunk =
  | { id: string; type: 'delta'; text: string }
  | { id: string; type: 'done' }
  | { id: string; type: 'error'; text: string };

export interface Commands {
  'task:enqueue': { args: Task; result: { taskId: number } };
  'account:add': {
    args: { config: AccountConfig; password: string };
    result: { ok: true; accountId: string } | { ok: false; error: string };
  };
  'account:test': {
    args: { config: AccountConfig; password: string };
    result: { ok: boolean; error?: string };
  };
  /** Interactive Google OAuth in the main process; client config persists after first use. */
  'account:add-google': {
    args: { clientId?: string; clientSecret?: string };
    result: { ok: true; accountId: string; email: string } | { ok: false; error: string };
  };
  /** `builtIn` = the build-time client will be used (no saved custom client). */
  'account:google-status': { args: undefined; result: { hasClient: boolean; builtIn: boolean } };
  /**
   * Re-run Google consent for an existing account (grants the calendar scope;
   * upgrades app-password Gmail accounts to OAuth). `calendars` counts the
   * account's visible Google calendars as scope verification.
   */
  'account:reconnect-google': {
    args: { accountId: string };
    result: { ok: boolean; error?: string; calendars?: number; warning?: string };
  };
  /**
   * Full disconnect: revoke the Google grant (if OAuth), forget credentials,
   * and delete the account with its locally cached mail and calendar. Mail on
   * the server is untouched.
   */
  'account:remove': {
    args: { accountId: string };
    result: { ok: boolean; error?: string };
  };
  'settings:set': { args: { key: string; value: unknown }; result: { ok: boolean } };
  /** Switch "Sync with phone" on (hands the Google accounts to Uniox cloud) or off (takes them back). */
  'cloud:set': { args: { enabled: boolean }; result: CloudSyncStatus };
  /** ⌘R: sync every account's folders and Google calendars now, off-cadence. */
  'sync:now': { args: undefined; result: { ok: boolean } };
  /** Play a system sound in the main process so the settings picker can audition it. */
  'notify-sound:preview': { args: { sound: string }; result: { ok: boolean } };
  /** The renderer keeps main's copy of account colours + theme current for notification cards. */
  'notify:context': { args: NotifyContext; result: { ok: boolean } };
  /** Settings: show a sample Uniox notification card. */
  'notify:preview': { args: undefined; result: { ok: boolean } };
  'templates:save': { args: Template; result: { ok: boolean } };
  'templates:delete': { args: { id: string }; result: { ok: boolean } };
  'signatures:save': { args: Signature & { accountId?: string }; result: { ok: boolean } };
  'autoreply:save': {
    args: { accountId: string; reply: AutoReply };
    result: { ok: boolean; error?: string; needsReconnect?: boolean };
  };
  /**
   * Download a remote image pasted into a signature (main process) so it is
   * stored with the signature and sent inline instead of hotlinked.
   */
  'signature:fetch-image': {
    args: { url: string };
    result: { ok: boolean; dataUri?: string; error?: string };
  };
  /** Move a composer's draft into its own window (main process). */
  'composer:pop-out': {
    args: ComposerWindowState;
    result: { ok: boolean };
  };
  /**
   * A popped-out composer hands its draft to the main window, which runs the
   * usual Undo Send countdown (or sends it straight away if that window is gone).
   */
  'composer:send': { args: { draft: OutgoingDraft }; result: { ok: boolean } };
  /** A popped-out composer's closing message ("Draft saved"), shown as a main-window toast. */
  'composer:notice': { args: { message: string }; result: { ok: boolean } };
  /** Show the quick-reply overlay as the notification list or the reply widget. */
  'quick-reply:show': {
    /** `item` opens an email that isn't listed yet (an unread thread). */
    args: { mode: QuickReplyMode; currentId?: string | null; item?: NotifyPayload };
    result: { ok: boolean };
  };
  /** Hide the overlay (it stays warm for a minute, so a pending Undo Send still fires). */
  /**
   * Close the overlay. `returnFocus` (default true) hands the keyboard back to
   * whatever was in front before it opened; false when the page just opened
   * something else (a meeting link) that should keep it.
   */
  'quick-reply:close': { args: { returnFocus?: boolean } | undefined; result: { ok: boolean } };
  /** Switch the list between the whole inbox and unread only (the header menu). */
  'quick-reply:view': { args: { view: QuickReplyView }; result: { ok: boolean } };
  /** Frosted island: where the page's glass panels are, so main can put macOS's blur behind them. */
  'quick-reply:glass': { args: { rects: GlassRect[] }; result: { ok: boolean } };
  /** Drop a handled notification from the list (done, or dismissed with ⌫). */
  'quick-reply:dismiss': { args: { id: string }; result: { ok: boolean } };
  /** Keep an email in the list (or let it go again): a listed one by id, or an unread thread by payload. */
  'quick-reply:keep': {
    args: { id: string; keep: boolean } | { item: NotifyPayload; keep: boolean };
    result: { ok: boolean; id: string | null };
  };
  /** Leave the overlay for the main window: the thread, or a composer with the draft so far. */
  'quick-reply:open-in-app': {
    args: { threadId: string; accountId?: string; composer?: ComposerState };
    result: { ok: boolean };
  };
  /** ⌘P: print a conversation from a hidden window via the system print dialog. */
  'print:thread': { args: { html: string; title: string }; result: { ok: boolean; error?: string } };
  /** Quick Look (macOS) / default-app preview of a downloaded attachment. */
  'attachment:preview': { args: { localPath: string }; result: { ok: boolean } };
  /** Save dialog defaulting to ~/Downloads/<filename>, then copy the file. */
  'attachment:save': {
    args: { localPath: string; filename: string };
    result: { ok: boolean; path?: string };
  };
  /** One folder picker, then copy every file there (collisions get " (1)" names). */
  'attachment:save-all': {
    args: { files: { localPath: string; filename: string }[] };
    result: { ok: boolean; path?: string; saved?: number };
  };
  /** Validates against the Sprint board before storing (encrypted). */
  'notion:set-token': { args: { token: string }; result: { ok: boolean; error?: string } };
  /** Writes the task's Status back to Notion (board cache invalidated). */
  'notion:set-status': {
    args: { pageId: string; status: string };
    result: { ok: boolean; error?: string };
  };
  /**
   * Store the Claude routine trigger (encrypted). An omitted field is kept;
   * `clear` forgets both.
   */
  'claude-routine:config': {
    args: { url?: string; token?: string; clear?: boolean };
    result: { ok: boolean; error?: string };
  };
  /**
   * Start the Claude routine for a task assigned to Claude, after its Undo
   * window closed. Re-reads the status from Notion first; never retried.
   */
  'claude-routine:fire': { args: { pageId: string }; result: RoutineFireResult };
  /** Browser OAuth grant flow; client config persists after first use (like Google). */
  'notion:connect': {
    args: { clientId?: string; clientSecret?: string };
    result: { ok: boolean; error?: string; workspace?: string };
  };
  /** Register Uniox as the OS handler for mailto: links (macOS may confirm). */
  'mailto:make-default': { args: undefined; result: { ok: boolean; error?: string } };
  /** Store the Claude API key and/or model (main process, safeStorage-backed). */
  'ai:config': {
    args: { key?: string; model?: string };
    result: { ok: boolean; error?: string };
  };
  /**
   * Start a streaming assistant turn. Tokens arrive out-of-band as `ai:chunk`
   * push events keyed by `id`; the promise resolves once the turn is accepted.
   */
  'ai:chat': {
    args: { id: string; messages: AiMessage[]; system?: string };
    result: { ok: boolean; error?: string };
  };
  /** Abort an in-flight `ai:chat` turn. */
  'ai:stop': { args: { id: string }; result: { ok: boolean } };
  /** Create (no id) or update a local calendar event. */
  'calendar:event:save': {
    args: { event: CalendarEventInput };
    result: { ok: boolean; id: string; error?: string };
  };
  /** Show/hide a calendar's events everywhere. */
  'calendar:setVisible': { args: { id: string; visible: boolean }; result: { ok: boolean } };
  /** Add another calendar (e.g. a colleague's, by email) to a Google account. */
  'calendar:subscribe': {
    args: { accountId: string; email: string };
    result: { ok: boolean; error?: string };
  };
  /** Unsubscribe from a Google calendar (removes it from the account entirely). */
  'calendar:unsubscribe': { args: { id: string }; result: { ok: boolean; error?: string } };
  /** Store a `calendar:search:remote` hit so the grid can show it once jumped to. */
  'calendar:search:keep': { args: { id: string }; result: { ok: boolean } };
  /** Delete a calendar event; Google-sourced events are deleted upstream first. */
  'calendar:event:delete': { args: { id: string }; result: { ok: boolean; error?: string } };
  /**
   * Answer an emailed invite on the event itself: Google accounts set your
   * status on the Google event (Google tells the organizer); others send the
   * iTIP calendar REPLY. Never a written email.
   */
  'invite:respond': {
    args: { messageId: string; response: InviteResponse; note?: string };
    result: { ok: boolean; error?: string; info?: InviteInfo | null };
  };
  /** Propose a new time to the organizer (iTIP COUNTER). */
  'invite:propose': {
    args: { messageId: string; startMs: number; endMs: number; note?: string };
    result: { ok: boolean; error?: string };
  };
  /**
   * Partial update (drag reschedule / edit) that keeps the event's source.
   * Google-sourced events PATCH upstream first; text fields only when changed.
   */
  'calendar:event:patch': {
    args: {
      id: string;
      startMs: number;
      endMs: number;
      allDay: boolean;
      title?: string;
      location?: string;
      description?: string;
      transparency?: 'opaque' | 'transparent';
    };
    result: { ok: boolean; error?: string };
  };
}

export type CommandChannel = keyof Commands;

/**
 * A notification. title/body are what the plain macOS banner shows; the rest
 * feeds Uniox's own notification card (avatar, preview, quick actions).
 */
export interface NotifyPayload {
  title: string;
  body: string;
  threadId?: string;
  /** 'event' = meeting alert: shown even while the window is focused. */
  category?: 'event';
  accountId?: string;
  /** The new message, so "Mark read" can flag it. */
  messageId?: string;
  fromEmail?: string;
  /** Mail preview text (empty until the body has been fetched). */
  snippet?: string;
  /** Smart Inbox category of the thread, and whether the sender is a priority sender. */
  mailCategory?: Category;
  priority?: boolean;
  /** The message carries files (the ⌥⌘N list's Docs tab). */
  hasAttachments?: boolean;
  /** Why an old thread is back: a reminder fired or a snooze ended. */
  reason?: 'reminder' | 'snoozed';
  /** Meeting alerts only. */
  startMs?: number;
  endMs?: number;
  location?: string;
  meetingUrl?: string;
  /** Opened from the ⌥⌘N list's inbox rows (unread or read) rather than notified. */
  origin?: 'unread';
  /** Inbox rows only: the thread still has unread mail. */
  unread?: boolean;
}

export type QuickReplyMode = 'list' | 'reply';
/** What the ⌥⌘N list shows besides notifications: the whole inbox, or only unread mail. */
export type QuickReplyView = 'inbox' | 'unread';

/** One notification as the quick-reply list (⌥⌘N) and the widget's queue keep it. */
export interface QuickReplyItem extends NotifyPayload {
  id: string;
  /** When it arrived (ms). */
  at: number;
  /** Kept (K): stays in the list after it's read, past the day and the size cap, across restarts. */
  kept?: boolean;
}

export interface QuickReplyState {
  mode: QuickReplyMode;
  /** Newest first. */
  items: QuickReplyItem[];
  /** The item the widget shows (reply mode) or the list starts on. */
  currentId: string | null;
  /** False while the overlay fades out before its window hides (and while hidden). */
  shown: boolean;
  /** A reply typed in Notification Center: the widget for item `id` sends it once (seq tells repeats apart). */
  send?: { id: string; text: string; seq: number } | null;
  /** The widget was opened from the ⌥⌘N list: Esc goes back to it instead of closing. */
  canGoBack?: boolean;
  /** The list's view. Each open starts on unread only; ⌥⌘N while open flips it. */
  view: QuickReplyView;
  /** The island's look; the page styles its panels to match. */
  island?: IslandStyle;
  /** Panels sit on real macOS Liquid Glass (macOS 26+): the page drops its own fill. */
  liquid?: boolean;
}

/** Per-account label and colour for notification cards, plus the app theme. */
export interface NotifyContext {
  dark: boolean;
  /** The app's theme setting. Main mirrors it into nativeTheme so macOS
   *  materials (the Frosted island's blur) match the app, not the system. */
  theme?: 'system' | 'light' | 'dark';
  accounts: { id: string; label: string; color: string }[];
}

/** Push events: sync → main → renderer. Coarse deltas; the renderer re-queries. */
export type DeltaEvent =
  | { kind: 'threads-changed'; accountIds: string[] }
  /** Bodies that just landed. Batched: a hydration pass fills many at once,
   *  and threadIds lets the reading pane ignore ones it isn't showing. */
  | { kind: 'message-body'; messageIds: string[]; threadIds: string[] }
  | { kind: 'accounts-changed' }
  /** View preferences changed on the phone (Sync with phone): apply them here. */
  | { kind: 'cloud-prefs'; prefs: Partial<DesktopSharedPrefs> }
  | { kind: 'sync-status'; status: SyncStatus }
  /** category 'event' = meeting alert: shown even while the window is focused. */
  | ({ kind: 'notify' } & NotifyPayload)
  /** A notification was clicked — the renderer opens that thread (and a reply, from its Reply button). */
  | { kind: 'open-thread'; threadId: string; accountId?: string; reply?: boolean }
  /** The notification stack's "N more" was clicked. */
  | { kind: 'open-inbox' }
  /** A meeting-alert notification was clicked — the renderer shows the calendar. */
  | { kind: 'open-calendar' }
  /** A mailto: link was opened (browser, another app, or a link in an email). */
  | { kind: 'compose'; draft: MailtoDraft }
  /** A popped-out composer sent this draft; the main window runs Undo Send. */
  | { kind: 'send-draft'; draft: OutgoingDraft }
  /** A popped-out composer's closing message, shown as a toast. */
  | { kind: 'toast'; message: string }
  /** Calendar events changed (local edit, or Google sync); renderer re-queries. */
  | { kind: 'calendar-changed' }
  /** The quick-reply overlay's list or current email changed (sent to that window only). */
  | { kind: 'quick-reply'; state: QuickReplyState }
  /** The quick-reply widget handed its draft over: open the thread with this composer. */
  | { kind: 'open-composer'; threadId: string; state: ComposerState };

/** Surface exposed on window.api by the preload script. */
export interface RendererApi {
  query<C extends QueryChannel>(channel: C, args: Queries[C]['args']): Promise<Queries[C]['result']>;
  command<C extends CommandChannel>(
    channel: C,
    args: Commands[C]['args'],
  ): Promise<Commands[C]['result']>;
  onDelta(cb: (event: DeltaEvent) => void): () => void;
  /** Streamed tokens for assistant turns started via the `ai:chat` command. */
  onAiChunk(cb: (chunk: AiChunk) => void): () => void;
  /** macOS routes ⌘Z through the app menu; this is the renderer handler. */
  onTriageUndo(cb: () => void): () => void;
  /** ⌘R from the app menu (which replaces Electron's page reload); manual refresh. */
  onAppRefresh(cb: () => void): () => void;
  /** True for the installed .app / .dmg build (not pnpm dev). */
  isPackaged: boolean;
  /** Where a dropped or picked file lives on disk; null for pasted data with no file behind it. */
  pathForFile(file: File): string | null;
}

/** Messages between main and the sync utility process. */
export type MainToSync =
  | { kind: 'init'; dbPath: string; attachmentsDir: string }
  | { kind: 'account-added'; accountId: string; password: string }
  | { kind: 'query'; id: number; channel: string; args: unknown } // query or command channel
  | { kind: 'enqueue-task'; id: number; task: Task }
  /** secret is the password, or a fresh access token for oauth accounts */
  | { kind: 'credentials'; accountId: string; password: string; authType?: 'password' | 'oauth' }
  /** System sleep/wake: sync pauses its timers while suspended. */
  | { kind: 'power'; state: 'suspend' | 'resume' };

export type SyncToMain =
  | { kind: 'ready' }
  | { kind: 'query-result'; id: number; result: unknown; error?: string }
  | { kind: 'task-enqueued'; id: number; taskId: number }
  | { kind: 'delta'; event: DeltaEvent }
  | { kind: 'need-credentials'; accountId: string };
