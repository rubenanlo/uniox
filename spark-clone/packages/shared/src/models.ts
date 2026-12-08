export type FolderRole =
  | 'inbox'
  | 'sent'
  | 'drafts'
  | 'archive'
  | 'trash'
  | 'spam'
  | 'snoozed'
  | 'outbox'
  | 'other';

/** Non-secret connection config. Credentials go to the OS keychain, never the DB. */
export interface ImapEndpoint {
  host: string;
  port: number;
  secure: boolean;
  /** Dev-only escape hatch for self-signed certs (the local Dovecot). */
  allowInsecureTls?: boolean;
}

export interface SmtpEndpoint {
  host: string;
  port: number;
  secure: boolean;
  allowInsecureTls?: boolean;
}

export type AuthType = 'password' | 'oauth-google';

export interface AccountConfig {
  email: string;
  displayName?: string;
  imap: ImapEndpoint;
  smtp: SmtpEndpoint;
  authType?: AuthType;
}

export interface Account {
  id: string;
  email: string;
  displayName: string;
  imap: ImapEndpoint;
  smtp: SmtpEndpoint;
  authType: AuthType;
}

export const GMAIL_ENDPOINTS = {
  imap: { host: 'imap.gmail.com', port: 993, secure: true },
  smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
} as const;

export interface Folder {
  id: string;
  accountId: string;
  path: string;
  role: FolderRole;
  delimiter: string | null;
}

export interface Address {
  name?: string;
  email: string;
}

/** One row in the mail list. */
export interface ThreadSummary {
  id: string;
  accountId: string;
  subject: string;
  participants: Address[];
  lastMessageDate: number;
  snippet: string;
  messageCount: number;
  unreadCount: number;
  hasAttachments: boolean;
  /** The thread contains an unsent draft (pencil row treatment, Spark-style). */
  hasDraft?: boolean;
  /** Everyone who wrote in the thread, most recent sender first. */
  senders?: Address[];
  /** The addresses from `senders`, same most-recent-first order. */
  fromEmails?: string[];
  /**
   * Date of the newest message that did NOT come from us (0 when the thread is
   * only our own mail). Unlike lastMessageDate this does not move when we save
   * a draft or send a reply, so it answers "did anything actually arrive?".
   */
  lastInboundDate?: number;
  /** Who sent that message, for surfaces that must name a real correspondent. */
  lastInboundFrom?: Address | null;
  pinned: boolean;
  category: Category;
  /** Snooze wake time when the thread is snoozed; null = Someday. */
  snoozeWakeAt?: number | null;
  /** Custom labels (Gmail label folder paths), sorted. */
  labels?: string[];
}

export interface MessageMeta {
  id: string;
  threadId: string;
  accountId: string;
  folderId: string;
  uid: number;
  subject: string;
  from: Address | null;
  to: Address[];
  cc: Address[];
  date: number;
  snippet: string;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  draft: boolean;
  hasAttachments: boolean;
}

export interface AttachmentMeta {
  id: string;
  messageId: string;
  filename: string;
  contentType: string;
  size: number;
  cid: string | null;
  /** Set once streamed to disk; renderer loads it via the app:// protocol. */
  localPath: string | null;
}

export interface MessageBodyPayload {
  messageId: string;
  html: string | null;
  text: string | null;
  attachments: AttachmentMeta[];
}

export type MailView =
  | 'home'
  | 'calendar'
  | 'inbox'
  | 'sent'
  | 'drafts'
  | 'archive'
  | 'trash'
  | 'spam'
  | 'pinned'
  | 'snoozed'
  | 'set_aside'
  | 'outbox';

export type Category = 'personal' | 'invites' | 'notifications' | 'newsletters' | 'promotions';

export type Placement = 'inbox' | 'done' | 'set_aside' | 'snoozed';

export type GatekeeperStatus = 'unknown' | 'pending' | 'accepted' | 'blocked';

export interface ScheduledSend {
  id: string;
  accountId: string;
  sendAt: number;
  status: 'pending' | 'sending' | 'sent' | 'overdue';
  subject: string;
  toLabel: string;
}

export interface Template {
  id: string;
  name: string;
  subject: string;
  bodyHtml: string;
  to: Address[];
  cc: Address[];
  bcc: Address[];
}

export interface Signature {
  id: string;
  name: string;
  bodyHtml: string;
}

/** Out-of-office auto reply for one account. Times are epoch ms; null = open-ended. */
export interface AutoReply {
  enabled: boolean;
  subject: string;
  /** Plain text; line breaks are kept. */
  message: string;
  startMs: number | null;
  /** Exclusive: midnight after the last day away. */
  endMs: number | null;
  /** Gmail: only people in Google Contacts. Uniox: only people you have emailed. */
  contactsOnly: boolean;
}

export const EMPTY_AUTO_REPLY: AutoReply = {
  enabled: false,
  subject: '',
  message: '',
  startMs: null,
  endMs: null,
  contactsOnly: false,
};

/**
 * Where an account's auto reply runs. 'gmail' is Gmail's own vacation
 * responder, which answers even while Uniox is closed; 'local' is Uniox
 * replying to new mail as it syncs, so only while the app is running.
 */
export interface AutoReplyState {
  mode: 'gmail' | 'local';
  reply: AutoReply;
  error?: string;
  /** The Google grant predates the Gmail settings scope: reconnect to fix. */
  needsReconnect?: boolean;
}

export interface GatekeeperPending {
  key: string; // sender address
  kind: 'address' | 'domain';
  accountId: string;
  senderName: string;
  threadCount: number;
  latestThreadId: string;
  latestSubject: string;
  latestSnippet: string;
  latestDate: number;
}

export interface SchedulingPresets {
  laterTodayHours: number; // +N hours
  eveningHour: number; // e.g. 18
  morningHour: number; // e.g. 9
  weekendDay: 6 | 0; // Saturday | Sunday
  notify: boolean;
}

export const DEFAULT_SCHEDULING: SchedulingPresets = {
  laterTodayHours: 3,
  eveningHour: 18,
  morningHour: 9,
  weekendDay: 6,
  notify: true,
};

/**
 * When availability suggestions may offer times: a daily window in local
 * minutes after midnight, on these weekdays (Date#getDay: 0 = Sunday).
 */
/**
 * Another person's calendar as Google shows it to the user: busy blocks when
 * their free/busy is visible (same Workspace, or shared), else null.
 */
export interface PersonFreeBusy {
  busy: { startMs: number; endMs: number }[] | null;
  /**
   * Their timed meetings, when they share event details with the user (a
   * colleague's default in many Workspaces). Title is '' where Google hides
   * it (private events, free/busy-only access). Absent when not readable.
   */
  events?: { startMs: number; endMs: number; title: string }[] | null;
  /** Their calendar's IANA zone, when the user can read the calendar. */
  timeZone: string | null;
}

export interface AvailabilityPrefs {
  startMinutes: number;
  endMinutes: number;
  weekdays: number[];
}

export const DEFAULT_AVAILABILITY: AvailabilityPrefs = {
  startMinutes: 9 * 60 + 30,
  endMinutes: 17 * 60 + 30,
  weekdays: [2, 3, 4],
};

/** Stored prefs merged over the defaults; anything unusable falls back to them. */
export function normalizeAvailability(stored: unknown): AvailabilityPrefs {
  const s = (stored ?? {}) as Partial<AvailabilityPrefs>;
  const mins = (v: unknown, d: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 24 * 60 ? v : d;
  let startMinutes = mins(s.startMinutes, DEFAULT_AVAILABILITY.startMinutes);
  let endMinutes = mins(s.endMinutes, DEFAULT_AVAILABILITY.endMinutes);
  if (endMinutes <= startMinutes) {
    startMinutes = DEFAULT_AVAILABILITY.startMinutes;
    endMinutes = DEFAULT_AVAILABILITY.endMinutes;
  }
  const days = Array.isArray(s.weekdays)
    ? [...new Set(s.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
    : [];
  return { startMinutes, endMinutes, weekdays: days.length ? days : DEFAULT_AVAILABILITY.weekdays };
}

export interface ThreadQuery {
  view: MailView;
  /** undefined = unified across all accounts */
  accountId?: string;
  limit: number;
  offset: number;
}

export interface SyncStatus {
  accountId: string;
  state: 'connecting' | 'backfilling' | 'idle' | 'syncing' | 'error';
  detail?: string;
}

/** macOS system sounds offered for the new-mail notification. 'None' = silent. */
export const NOTIFY_SOUNDS = ['Glass', 'Ping', 'Pop', 'Purr', 'Hero', 'Submarine', 'Tink'] as const;
export type NotifySound = (typeof NOTIFY_SOUNDS)[number] | 'None';
export const DEFAULT_NOTIFY_SOUND: NotifySound = 'Glass';

/** Who draws notifications: Uniox's own cards, or the macOS banner. */
export type NotifyStyle = 'uniox' | 'system';
export const DEFAULT_NOTIFY_STYLE: NotifyStyle = 'uniox';

/**
 * Settings → Appearance → Island style: the look of the notification island
 * (⌥⌘N list, reply widget, toasts). Glass is a solid tinted card; Frosted is
 * a clear panel over macOS's own blur of whatever is behind it (macOS only).
 */
export type IslandStyle = 'glass' | 'frosted';
export const DEFAULT_ISLAND_STYLE: IslandStyle = 'glass';
export const ISLAND_STYLE_KEY = 'islandStyle';
/**
 * Settings → Appearance → Transparency behind (Liquid glass only): how much
 * of what's behind the island shows through, 0 (frosted, nearly solid) to
 * 100 (clear, no fill of its own). 100 is the look before the setting existed.
 */
export const ISLAND_GLASS_CLEAR_KEY = 'islandGlassClear';
export const DEFAULT_ISLAND_GLASS_CLEAR = 100;
/** A stored transparency, clamped to 0–100 in steps of 5; anything else is the default. */
export function islandGlassClear(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_ISLAND_GLASS_CLEAR;
  return Math.min(100, Math.max(0, Math.round(n / 5) * 5));
}
/** The share of the theme's surface colour laid over the glass for a transparency: 90% at 0, none at 100. */
export function islandGlassFrost(clear: unknown): number {
  return Math.round((100 - islandGlassClear(clear)) * 0.9);
}
/**
 * Settings → Appearance → Island display: which screen the ⌥⌘N list and the
 * reply widget open on. 'pointer' follows the mouse; 'primary' is always the
 * main display (the one with the menu bar in System Settings → Displays).
 */
export type IslandDisplay = 'pointer' | 'primary';
export const DEFAULT_ISLAND_DISPLAY: IslandDisplay = 'pointer';
export const ISLAND_DISPLAY_KEY = 'islandDisplay';
/** One glass panel on screen, in its window's CSS pixels, for the native blur behind it. */
export interface GlassRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}
