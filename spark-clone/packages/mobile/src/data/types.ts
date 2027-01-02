import type { Address, Category } from '@app/shared';

export type { Address, Category };

/** A calendar you can add events to, inside one connected account. */
export interface MobileCalendar {
  accountId: string;
  /** Google calendar id; 'primary' style ids come back as the account's address. */
  id: string;
  name: string;
  color: string;
  primary: boolean;
}

/** A connected Google account. Tokens never reach the phone; they live server-side. */
export interface MobileAccount {
  id: string;
  email: string;
  displayName: string;
  color: string;
  status: 'syncing' | 'ok' | 'error';
  lastSyncAt: number | null;
}

export interface MobileThread {
  id: string;
  accountId: string;
  subject: string;
  snippet: string;
  participants: Address[];
  lastFrom: Address | null;
  lastMessageAt: number;
  messageCount: number;
  unreadCount: number;
  hasAttachments: boolean;
  pinned: boolean;
  priority: boolean;
  category: Category;
  inInbox: boolean;
  snoozeUntil: number | null;
}

export interface MobileAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
}

export interface MobileMessage {
  id: string;
  threadId: string;
  accountId: string;
  from: Address | null;
  to: Address[];
  cc: Address[];
  /** The Reply-To header, when the sender asked for replies to go elsewhere. */
  replyTo?: Address[];
  date: number;
  snippet: string;
  /** Sanitized server-side and again on render. */
  html: string | null;
  text: string | null;
  /** `text` with its links kept for the chat bubbles (mailLinks markers); absent when it has none. */
  linked?: string;
  fromMe: boolean;
  unread: boolean;
  attachments: MobileAttachment[];
  /** Present when the message carries a calendar invitation. */
  invite?: InviteInfo;
}

export type RsvpAnswer = 'accepted' | 'tentative' | 'declined';

export interface InviteInfo {
  eventId: string | null;
  title: string;
  startMs: number;
  endMs: number;
  meetingUrl?: string;
  organizer: Address | null;
  guests: Address[];
  myAnswer: RsvpAnswer | null;
}

export interface MobileEvent {
  id: string;
  accountId: string;
  /** Google calendar id; with accountId it tells mirrored copies apart. */
  calendarId: string;
  calendarName: string;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  color: string;
  location?: string;
  description?: string;
  meetingUrl?: string;
  attendees: Address[];
  organizer?: Address | null;
  myAnswer: RsvpAnswer | null;
  /** Free-time blocks (focus time, transparency=transparent). */
  free: boolean;
}

export interface ComposeDraft {
  accountId: string;
  to: Address[];
  cc: Address[];
  bcc?: Address[];
  subject: string;
  /** Plain text of the message (the text/plain part). */
  body: string;
  /** The formatted body as HTML (bold, lists, quotes, links), when there is any. */
  html?: string;
  /** The Gmail draft this was opened from; it is removed once sent. */
  gmailDraftId?: string;
  /** Gmail thread being answered, when replying. */
  threadId?: string;
  inReplyToMessageId?: string;
  /**
   * Files picked on the phone. Uploaded when the message is sent; never kept
   * in the offline outbox (localStorage can't hold them).
   */
  files?: File[];
}

/** Gmail's limit for a whole message; files count about a third more once encoded. */
export const MAX_ATTACH_BYTES = 25 * 1024 * 1024;

export interface FirstRead {
  summary: string;
  replyIdeas: string[];
  freeSlots?: { startMs: number; endMs: number }[];
}

export interface AssistantTurn {
  role: 'user' | 'assistant';
  text: string;
}

export type NotifyMode = 'all' | 'priority';
/** What one account pushes: every email, Priority senders only, or nothing. */
export type NotifyLevel = NotifyMode | 'off';
export type ThemeMode = 'light' | 'dark' | 'auto';
export type ThreadLayout = 'cards' | 'chat';

/** Settings shared with the desktop app (one row per user in Supabase). */
export interface SharedSettings {
  theme: ThemeMode;
  /** Color theme used in light mode ('default', 'linen', 'glacier', 'sage'). */
  palette: string;
  /** Color theme used in dark mode ('default', 'midnight', 'ember', 'aubergine'). */
  paletteDark: string;
  glassTransparency: number;
  threadLayout: ThreadLayout;
  pushEnabled: boolean;
  notifyMode: NotifyMode;
  /** Push new calendar invites whatever notifyMode says. */
  notifyInvites: boolean;
  /** Push before meetings, at the notification times set on the Google Calendar event. */
  notifyMeetings: boolean;
  /** Level per account id; an account without one follows notifyMode. */
  notifyLevels: Record<string, NotifyLevel>;
  aiFirstRead: boolean;
  signatures: Record<string, string>;
}

export const DEFAULT_SETTINGS: SharedSettings = {
  theme: 'auto',
  palette: 'default',
  paletteDark: 'default',
  glassTransparency: 60,
  threadLayout: 'chat',
  pushEnabled: true,
  notifyMode: 'priority',
  notifyInvites: true,
  notifyMeetings: true,
  notifyLevels: {},
  aiFirstRead: true,
  signatures: {},
};

/** What the search sentence asks for. Empty strings mean "any". */
export type SearchKind = 'anything' | 'emails' | 'invites' | 'files';
export interface SearchQuery {
  kind: SearchKind;
  /** The free words ("about …"). For kind 'files' they match file names. */
  text: string;
  from: string;
  to: string;
  subject: string;
  /** "where the file name is …" */
  fileName: string;
  withFiles: boolean;
}
export const EMPTY_SEARCH: SearchQuery = {
  kind: 'anything',
  text: '',
  from: '',
  to: '',
  subject: '',
  fileName: '',
  withFiles: false,
};

/** One attached file that matched, with the email that carries it. */
export interface FileHit {
  messageId: string;
  threadId: string;
  accountId: string;
  subject: string;
  from: Address | null;
  date: number;
  attachment: MobileAttachment;
}

export interface SearchResults {
  /** Emails, newest first: one row per thread. */
  threads: MobileThread[];
  events: MobileEvent[];
  files: FileHit[];
}

/** A Gmail draft, as the Drafts folder lists it. */
export interface GmailDraft {
  id: string;
  accountId: string;
  to: Address[];
  subject: string;
  snippet: string;
  updatedAt: number;
  /** Our thread id when the draft answers a synced thread. */
  threadId: string | null;
}

/** A Gmail draft in full, to open in the composer. */
export interface GmailDraftFull {
  id: string;
  accountId: string;
  to: Address[];
  cc: Address[];
  subject: string;
  text: string;
  html: string | null;
}

/* ───────────── Morning brief (Home › Brief me) ───────────── */

/** Where a brief item lives: a mail thread or a calendar event. */
export type BriefRef =
  | { type: 'thread'; threadId: string; accountId: string }
  | { type: 'event'; eventId: string; startMs: number; endMs: number; title: string };

export interface BriefItem {
  title: string;
  /** One sentence; `source` occurs in it once. */
  text: string;
  source: string;
  ref: BriefRef;
  /** reply: draft a reply; nudge: follow up your own unanswered ask; prep: open the meeting. */
  action?: 'open' | 'reply' | 'prep' | 'nudge';
}

/** The mail and calendar part, made on the server like the Mac's brief. */
export interface MorningBrief {
  day: string;
  madeAt: number;
  dateLine: string;
  headline: string;
  acts: { range: string; text: string }[];
  needs: BriefItem[];
  resolved: BriefItem[];
  /** Today's timed meetings. */
  today: { id: string; title: string; range: string; startMs: number }[];
}

export type Health = 'risk' | 'soon' | 'ok';

/** A Notion task as the brief shows it. */
export interface BriefTask {
  id: string;
  url: string;
  title: string;
  status: string;
  project: string;
  /** "2 days late", "Due today", "Due Fri" or "". */
  due: string;
  tone: 'late' | 'today' | 'soon' | 'later' | null;
  high: boolean;
  requestedBy: string | null;
  /** Who holds it; empty: nobody (yours). */
  assignees: string[];
}

/** A task under Projects, sorted by whose move it is. */
export interface MoveTask extends BriefTask {
  health: Health;
  /** Why it is here, in a few words. */
  why: string;
  /** Drawn in red: late, due today, untouched for days. */
  urgent: boolean;
}

export interface BriefMoves {
  projects: { id: string; name: string; url: string; health: Health }[];
  you: MoveTask[];
  team: MoveTask[];
  claude: MoveTask[];
}

export interface BriefTasks {
  urgent: BriefTask[];
  fresh: BriefTask[];
  waiting: { project: string; people: string[]; tasks: BriefTask[] }[];
}

/** Projects and tasks, read fresh from Notion; `none` until the Mac hands Notion over. */
export type BriefNotion =
  | { state: 'none' }
  | { state: 'error'; error: string }
  | { state: 'ok'; tasks: BriefTasks; moves: BriefMoves | null };

/** A written check-in email for the people holding some tasks. */
export interface NudgeDraft {
  accountId: string;
  to: { name?: string; email: string }[];
  /** Names with no address found in mail. */
  missing: string[];
  subject: string;
  body: string;
}
