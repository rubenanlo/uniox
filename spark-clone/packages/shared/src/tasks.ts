import type { Address, Category } from './models';

/**
 * A file to send. Exactly one source is set: a file on disk (`path`), a part
 * already saved with a stored message (`storedPath`), or the bytes themselves
 * (`dataBase64`, for pasted images that live nowhere on disk). Files are read
 * from disk at send time, so big attachments never travel through IPC or the
 * task queue as text.
 */
export interface OutgoingAttachment {
  filename: string;
  contentType: string;
  /** Absolute path of a file on this Mac (dropped, picked or pasted from Finder). */
  path?: string;
  /** A stored message's part, relative to the attachments folder (a saved draft's files, a forward). */
  storedPath?: string;
  /** The file's bytes, base64, when it has no path on disk. */
  dataBase64?: string;
  /** Content-ID of an inline part (e.g. a saved draft's signature image). */
  cid?: string;
  /** Size in bytes, for the composer's chips and the size warning. */
  size?: number;
}

/** Bytes of one attachment, from its size or its inline data. */
export function attachmentBytes(a: OutgoingAttachment): number {
  if (typeof a.size === 'number') return a.size;
  return a.dataBase64 ? Math.floor(a.dataBase64.length * 0.75) : 0;
}

/**
 * Gmail (and most providers) cap a message at about 25 MB as sent, and base64
 * makes every attachment about 37% bigger on the wire.
 */
export const MESSAGE_SIZE_LIMIT = 25_000_000;
const BASE64_OVERHEAD = 1.37;

/** Roughly how big the message will be once its attachments are encoded. */
export function encodedAttachmentsSize(list: OutgoingAttachment[]): number {
  return Math.round(list.reduce((n, a) => n + attachmentBytes(a), 0) * BASE64_OVERHEAD);
}

export interface OutgoingDraft {
  accountId: string;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  html: string;
  text: string;
  /** Message id (our DB id) being replied to, for In-Reply-To/References. */
  inReplyToMessageId?: string;
  /** Sending an edited draft: remove this draft message once the send succeeds. */
  deleteDraftMessageId?: string;
  attachments: OutgoingAttachment[];
  /** Out-of-office reply: stamped `Auto-Submitted: auto-replied` (RFC 3834). */
  autoReply?: boolean;
}

/**
 * Durable UI → sync commands. The renderer never touches IMAP/SMTP or writes
 * the DB; it enqueues one of these and the sync process executes it.
 */
export type Task =
  | { type: 'send-draft'; draft: OutgoingDraft }
  | { type: 'save-draft'; draft: OutgoingDraft }
  | { type: 'set-seen'; accountId: string; messageIds: string[]; seen: boolean }
  | { type: 'set-flagged'; accountId: string; messageIds: string[]; flagged: boolean }
  | { type: 'move-thread'; accountId: string; threadId: string; toRole: 'archive' | 'trash' | 'inbox' }
  /** folderId/uid are stamped at enqueue time so the local row can be removed
   *  instantly (local-first) while the server-side move still knows its target. */
  | { type: 'delete-draft'; accountId: string; messageId: string; folderId?: string; uid?: number }
  | { type: 'purge-drafts' }
  | { type: 'set-pinned'; accountId: string; threadId: string; pinned: boolean }
  | { type: 'snooze-thread'; accountId: string; threadId: string; wakeAt: number | null; alert: boolean }
  | { type: 'unsnooze-thread'; accountId: string; threadId: string; markUnread: boolean; notify: boolean }
  | { type: 'set-aside-thread'; accountId: string; threadId: string; aside: boolean }
  | { type: 'set-reminder'; accountId: string; threadId: string; remindAt: number }
  | { type: 'cancel-reminder'; accountId: string; threadId: string }
  | { type: 'fire-reminder'; accountId: string; threadId: string }
  | { type: 'schedule-send'; draft: OutgoingDraft; sendAt: number }
  | { type: 'send-scheduled-now'; scheduledId: string }
  | { type: 'cancel-scheduled'; scheduledId: string }
  /** Add or remove a custom label (a Gmail label; created when missing). */
  | { type: 'set-label'; accountId: string; threadId: string; label: string; add: boolean }
  | { type: 'set-category'; accountId: string; key: string; kind: 'address' | 'domain'; category: Category }
  /** Priority senders sync as the Uniox/Priority Gmail label so every client agrees. */
  | { type: 'set-priority-sender'; accountId: string; email: string; priority: boolean }
  /** Copy one message into an app label (Uniox/<label>); enqueued by the ingest hook. */
  | { type: 'apply-label'; accountId: string; messageId: string; label: string }
  | { type: 'gatekeeper-decide'; accountId: string; key: string; kind: 'address' | 'domain'; decision: 'accepted' | 'blocked' }
  | { type: 'fetch-body'; accountId: string; messageId: string }
  | { type: 'sync-now'; accountId?: string };

export type TaskStatus = 'pending' | 'running' | 'done' | 'failed';

export interface TaskRow {
  id: number;
  type: Task['type'];
  payload: Task;
  status: TaskStatus;
  attempts: number;
  lastError: string | null;
  createdAt: number;
}
