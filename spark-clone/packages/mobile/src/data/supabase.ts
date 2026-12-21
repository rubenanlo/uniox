import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { dedupeMirroredEvents, stripLinks } from '@app/shared';
import type { FreeBusy, ThreadAction, UnioxApi } from './api';
import { linkedBodyText } from '../lib/bodyText';
import {
  type Address,
  DEFAULT_SETTINGS,
  type FileHit,
  type GmailDraft,
  type GmailDraftFull,
  type MobileAccount,
  type MobileAttachment,
  type MobileEvent,
  type MobileMessage,
  type MobileThread,
  type RsvpAnswer,
  type SharedSettings,
} from './types';

/* Rows as stored in Supabase (see supabase/migrations). */
interface ThreadRow {
  id: string;
  account_id: string;
  subject: string;
  snippet: string;
  participants: MobileThread['participants'];
  last_from: MobileThread['lastFrom'];
  last_message_at: number;
  message_count: number;
  unread_count: number;
  has_attachments: boolean;
  pinned: boolean;
  priority: boolean;
  category: MobileThread['category'];
  in_inbox: boolean;
  snooze_until: number | null;
}
interface MessageRow {
  id: string;
  thread_id: string;
  account_id: string;
  from_addr: MobileMessage['from'];
  to_addrs: MobileMessage['to'];
  cc_addrs: MobileMessage['cc'];
  /** Absent until the reply_to migration has run. */
  reply_to_addrs?: Address[] | null;
  date: number;
  snippet: string;
  html: string | null;
  body_text: string | null;
  from_me: boolean;
  unread: boolean;
  attachments: MobileMessage['attachments'];
  invite: MobileMessage['invite'] | null;
}
interface EventRow {
  id: string;
  account_id: string;
  calendar_id: string;
  calendar_name: string;
  title: string;
  start_ms: number;
  end_ms: number;
  all_day: boolean;
  color: string;
  location: string | null;
  description: string | null;
  meeting_url: string | null;
  attendees: MobileEvent['attendees'];
  organizer: MobileEvent['organizer'];
  my_answer: string | null;
  free: boolean;
}

/** Threads per bulk request; matches BULK_MAX in the mail function. */
const BULK_CHUNK = 100;

export const toThread = (r: ThreadRow): MobileThread => ({
  id: r.id,
  accountId: r.account_id,
  subject: r.subject,
  snippet: r.snippet,
  participants: r.participants ?? [],
  lastFrom: r.last_from,
  lastMessageAt: Number(r.last_message_at),
  messageCount: r.message_count,
  unreadCount: r.unread_count,
  hasAttachments: r.has_attachments,
  pinned: r.pinned,
  priority: r.priority,
  category: r.category,
  inInbox: r.in_inbox,
  snoozeUntil: r.snooze_until === null ? null : Number(r.snooze_until),
});

export const toMessage = (r: MessageRow): MobileMessage => {
  const linked = linkedBodyText(r.body_text, r.html);
  const text = linked === null ? null : stripLinks(linked);
  return {
  id: r.id,
  threadId: r.thread_id,
  accountId: r.account_id,
  from: r.from_addr,
  to: r.to_addrs ?? [],
  cc: r.cc_addrs ?? [],
  ...(r.reply_to_addrs?.length ? { replyTo: r.reply_to_addrs } : {}),
  date: Number(r.date),
  snippet: r.snippet,
  html: r.html,
  text,
  ...(linked !== null && linked !== text ? { linked } : {}),
  fromMe: r.from_me,
  unread: r.unread,
  attachments: r.attachments ?? [],
  ...(r.invite ? { invite: r.invite } : {}),
  };
};

const answer = (a: string | null): RsvpAnswer | null =>
  a === 'accepted' || a === 'tentative' || a === 'declined' ? a : null;

/**
 * All-day events are stored as UTC midnights (the sync runs in UTC), but a day is a local
 * thing: Dec 11 00:00 UTC is 1 AM in Paris, so the event reached into Dec 12 too. Read the
 * stored date back as the same calendar date at local midnight.
 */
export const utcDateToLocal = (ms: number): number => {
  const d = new Date(ms);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
};

export const toEvent = (r: EventRow): MobileEvent => ({
  id: r.id,
  accountId: r.account_id,
  calendarId: `${r.account_id}:${r.calendar_id}`,
  calendarName: r.calendar_name,
  title: r.title,
  startMs: r.all_day ? utcDateToLocal(Number(r.start_ms)) : Number(r.start_ms),
  endMs: r.all_day ? utcDateToLocal(Number(r.end_ms)) : Number(r.end_ms),
  allDay: r.all_day,
  color: r.color,
  ...(r.location ? { location: r.location } : {}),
  ...(r.description ? { description: r.description } : {}),
  ...(r.meeting_url ? { meetingUrl: r.meeting_url } : {}),
  attendees: r.attendees ?? [],
  organizer: r.organizer,
  myAnswer: answer(r.my_answer),
  free: r.free,
});

export function supabaseApi(url: string, anonKey: string): UnioxApi {
  const sb: SupabaseClient = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  const appUrl = () => `${location.origin}${location.pathname.replace(/\/$/, '')}`;

  async function fn<T>(name: string, body: unknown): Promise<T> {
    const { data, error } = await sb.functions.invoke(name, {
      body: body as Record<string, unknown>,
    });
    if (error) {
      // Surface the server's message instead of a generic "non-2xx".
      // A request that never reached the server reads as a network error,
      // so sends wait in the outbox instead of failing.
      if ((error as { name?: string }).name === 'FunctionsFetchError')
        throw new TypeError('network error');
      const ctx = (error as { context?: unknown }).context;
      const detail =
        ctx instanceof Response ? await ctx.json().catch(() => null) : null;
      throw new Error(detail?.error ?? error.message);
    }
    return data as T;
  }

  async function uid(): Promise<string> {
    const { data } = await sb.auth.getUser();
    if (!data.user) throw new Error('Not signed in');
    return data.user.id;
  }

  return {
    kind: 'supabase',
    async session() {
      // Finish a Google sign-in: the server sent us back with a one-time token.
      const hash = location.hash;
      const m = hash.match(/token_hash=([^&]+)/);
      if (m) {
        const { error } = await sb.auth.verifyOtp({
          token_hash: decodeURIComponent(m[1]!),
          type: 'magiclink',
        });
        history.replaceState({ uniox: 0 }, '', `${location.pathname}#/home`);
        if (error) throw error;
      }
      const { data } = await sb.auth.getSession();
      return data.session?.user.email ? { email: data.session.user.email } : null;
    },
    async signIn() {
      const { url: to } = await fn<{ url: string }>('google-connect', {
        mode: 'signin',
        returnTo: appUrl(),
      });
      location.href = to;
    },
    async signOut() {
      await sb.auth.signOut();
    },
    async connectAccount() {
      const { url: to } = await fn<{ url: string }>('google-connect', {
        mode: 'link',
        returnTo: appUrl(),
      });
      location.href = to;
    },
    async accounts() {
      const { data, error } = await sb
        .from('accounts')
        .select('id, email, display_name, color, status, last_sync_at')
        .order('created_at');
      if (error) throw error;
      return (data ?? []).map((r): MobileAccount => ({
        id: r.id,
        email: r.email,
        displayName: r.display_name,
        color: r.color,
        status: r.status,
        lastSyncAt: r.last_sync_at ? Date.parse(r.last_sync_at) : null,
      }));
    },
    async syncNow() {
      await fn('sync', {});
    },
    async threads({ accountId, limit = 200 }) {
      let q = sb
        .from('threads')
        .select('*')
        .eq('in_inbox', true)
        .order('last_message_at', { ascending: false })
        .limit(limit);
      if (accountId) q = q.eq('account_id', accountId);
      const { data, error } = await q;
      if (error) throw error;
      return (data as ThreadRow[]).map(toThread);
    },
    async drafts() {
      return await fn<GmailDraft[]>('mail', { action: 'drafts' });
    },
    async draft(accountId, id) {
      return await fn<GmailDraftFull>('mail', { action: 'draft', accountId, draftId: id });
    },
    async folder(name, { accountId, limit = 150 } = {}) {
      let q = sb.from('threads').select('*').limit(limit);
      if (name === 'pinned') q = q.eq('pinned', true);
      else if (name === 'snoozed') q = q.not('snooze_until', 'is', null);
      else if (name === 'sent') q = q.contains('label_ids', ['SENT']);
      else if (name === 'trash') q = q.contains('label_ids', ['TRASH']);
      else if (name === 'spam') q = q.contains('label_ids', ['SPAM']);
      // Done: archived, i.e. out of the inbox and not snoozed, trashed or spam.
      else q = q.eq('in_inbox', false).is('snooze_until', null).not('label_ids', 'ov', '{TRASH,SPAM}');
      q = name === 'snoozed'
        ? q.order('snooze_until', { ascending: true })
        : q.order('last_message_at', { ascending: false });
      if (accountId) q = q.eq('account_id', accountId);
      const { data, error } = await q;
      if (error) throw error;
      return (data as ThreadRow[]).map(toThread);
    },
    async thread(id) {
      const [{ data: t, error: e1 }, { data: m, error: e2 }] = await Promise.all([
        sb.from('threads').select('*').eq('id', id).single(),
        sb.from('messages').select('*').eq('thread_id', id).order('date'),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      return { thread: toThread(t as ThreadRow), messages: (m as MessageRow[]).map(toMessage) };
    },
    async prioritySenders() {
      const { data, error } = await sb.from('priority_senders').select('email');
      if (error) throw error;
      return (data as { email: string }[]).map((r) => r.email);
    },
    async setPrioritySender(email, priority) {
      await fn('mail', { action: 'setPrioritySender', email, priority });
    },
    async act(threadId: string, action: ThreadAction) {
      await fn('mail', { ...action, action: action.kind, threadId });
    },
    async actMany(threadIds: string[], action: ThreadAction) {
      // One request per 100 threads, one after another: firing a request per
      // thread made Gmail refuse with "Too many concurrent requests" (429).
      const { kind, ...rest } = action;
      const failed: string[] = [];
      for (let i = 0; i < threadIds.length; i += BULK_CHUNK) {
        const chunk = threadIds.slice(i, i + BULK_CHUNK);
        try {
          const r = await fn<{ failed?: string[] }>('mail', { action: 'bulk', threadIds: chunk, op: { ...rest, action: kind } });
          failed.push(...(r?.failed ?? []));
        } catch (e) {
          if (i === 0) throw e;
          failed.push(...threadIds.slice(i));
          break;
        }
      }
      return { failed };
    },
    async send(draft) {
      const { files, ...rest } = draft;
      // Files go to the caller's own folder in the private bucket first; the
      // mail function reads them back, sends, and deletes them.
      const attachments: { path: string; filename: string; contentType: string }[] = [];
      if (files?.length) {
        const me = await uid();
        const batch = crypto.randomUUID();
        for (const [i, f] of files.entries()) {
          const safe = f.name.replace(/[^\w.\- ]+/g, '_').slice(-120) || 'file';
          const path = `${me}/${batch}/${i}-${safe}`;
          const { error } = await sb.storage
            .from('outgoing')
            .upload(path, f, { contentType: f.type || 'application/octet-stream', upsert: false });
          if (error) throw new Error(`Could not upload ${f.name}: ${error.message}`);
          attachments.push({ path, filename: f.name, contentType: f.type || 'application/octet-stream' });
        }
      }
      await fn('mail', { action: 'send', ...rest, ...(attachments.length ? { attachments } : {}) });
    },
    async attachment(messageId, att) {
      // functions.invoke would read a PDF as text, so fetch the bytes directly.
      const { data } = await sb.auth.getSession();
      const res = await fetch(`${url}/functions/v1/mail`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
          Authorization: `Bearer ${data.session?.access_token ?? anonKey}`,
        },
        body: JSON.stringify({
          action: 'attachment',
          messageId,
          attachmentId: att.id,
          // The id goes stale after a re-sync; the name and size let the server find the file anyway.
          filename: att.filename,
          size: att.size,
        }),
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => null);
        throw new Error(detail?.error ?? `Could not open ${att.filename}`);
      }
      const blob = await res.blob();
      return blob.type ? blob : new Blob([blob], { type: att.contentType });
    },
    async events(from, to) {
      // A day of slack each side: all-day rows are stored in UTC and only land on their
      // local day after toEvent, so the exact window is applied after that.
      const { data, error } = await sb
        .from('events')
        .select('*')
        .gt('end_ms', from - 86_400_000)
        .lt('start_ms', to + 86_400_000)
        .order('start_ms');
      if (error) throw error;
      const evs = (data as EventRow[]).map(toEvent).filter((e) => e.endMs > from && e.startMs < to);
      // Hide "Busy" mirrors and the same invite shown by a second account.
      return dedupeMirroredEvents(evs);
    },
    async freeBusy(accountId, emails, fromMs, toMs) {
      return (await fn('mail', { action: 'freebusy', accountId, emails, fromMs, toMs })) as FreeBusy;
    },
    async proposeTime(eventId, startMs, endMs, label) {
      await fn('mail', { action: 'propose', eventId, startMs, endMs, label });
    },
    async rsvp(eventId, _accountId, ans) {
      await fn('mail', { action: 'rsvp', eventId, answer: ans });
    },
    calendars: () => fn('mail', { action: 'calendars' }),
    async updateEvent(eventId, patch) {
      await fn('mail', { action: 'updateEvent', eventId, ...patch });
    },
    async deleteEvent(eventId) {
      await fn('mail', { action: 'deleteEvent', eventId });
    },
    async createEvent(input) {
      await fn('mail', { action: 'createEvent', ...input });
    },
    async search(q, limit = 200) {
      // PostgREST filter values: drop the characters that would break .or().
      const clean = (v: string) => v.replace(/[%_,()*\\]/g, ' ').trim();
      const fileQ = q.kind === 'files' ? clean([q.fileName, q.text].join(' ')) : clean(q.fileName);
      const textQ = q.kind === 'files' ? '' : clean(q.text);
      const wantEvents =
        (q.kind === 'anything' || q.kind === 'invites') &&
        !q.to.trim() &&
        !q.subject.trim() &&
        !q.fileName.trim() &&
        !q.withFiles;
      type Hit = {
        id: string;
        thread_id: string;
        account_id: string;
        date: number;
        from_addr: Address | null;
        attachments: MobileAttachment[] | null;
        subject: string;
      };
      const mailHits = async (): Promise<Hit[]> => {
        const { data, error } = await sb.rpc('search_messages', {
          q: textQ || null,
          from_q: clean(q.from) || null,
          to_q: clean(q.to) || null,
          subject_q: clean(q.subject) || null,
          file_q: fileQ || null,
          with_files: q.withFiles || q.kind === 'files',
          invites_only: q.kind === 'invites',
          lim: Math.min(500, limit * 3),
        });
        if (error) {
          // Server without the search function yet: thread-level words only.
          if (!textQ || q.from || q.to || q.subject || fileQ || q.withFiles) throw error;
          const like = `%${textQ}%`;
          const { data: rows } = await sb
            .from('threads')
            .select('*')
            .or(
              `subject.ilike.${like},snippet.ilike.${like},last_from->>name.ilike.${like},last_from->>email.ilike.${like}`,
            )
            .order('last_message_at', { ascending: false })
            .limit(limit);
          return ((rows ?? []) as ThreadRow[]).map((r) => {
            const t = toThread(r);
            return {
              id: t.id,
              thread_id: t.id,
              account_id: t.accountId,
              date: t.lastMessageAt,
              from_addr: t.lastFrom,
              attachments: [],
              subject: t.subject,
            };
          });
        }
        return (data ?? []) as Hit[];
      };
      const fromLike = clean(q.from);
      const [hits, events] = await Promise.all([
        mailHits(),
        wantEvents
          ? (async () => {
              let req = sb.from('events').select('*');
              if (textQ) req = req.ilike('title', `%${textQ}%`);
              if (fromLike)
                req = req.or(
                  `organizer->>name.ilike.%${fromLike}%,organizer->>email.ilike.%${fromLike}%`,
                );
              const { data } = await req.order('start_ms', { ascending: false }).limit(20);
              return dedupeMirroredEvents(((data ?? []) as EventRow[]).map(toEvent));
            })()
          : Promise.resolve([] as MobileEvent[]),
      ]);
      // One row per thread, newest hit first.
      const order: string[] = [];
      for (const h of hits) if (!order.includes(h.thread_id)) order.push(h.thread_id);
      const ids = order.slice(0, limit);
      let threads: MobileThread[] = [];
      if (q.kind !== 'files' && ids.length) {
        const { data } = await sb.from('threads').select('*').in('id', ids);
        const byId = new Map(((data ?? []) as ThreadRow[]).map((r) => [r.id, toThread(r)]));
        threads = ids.map((id) => byId.get(id)).filter((t): t is MobileThread => !!t);
      }
      const fileNeedle = (fileQ || textQ).toLowerCase();
      const files: FileHit[] =
        q.kind === 'emails'
          ? []
          : hits.flatMap((h) =>
              (h.attachments ?? [])
                .filter((a) => !fileNeedle || a.filename.toLowerCase().includes(fileNeedle))
                .map((attachment) => ({
                  messageId: h.id,
                  threadId: h.thread_id,
                  accountId: h.account_id,
                  subject: h.subject,
                  from: h.from_addr,
                  date: h.date,
                  attachment,
                })),
            );
      // Files only show when the search is about files.
      const fileAsked = q.kind === 'files' || !!fileQ || !!textQ;
      return { threads, events, files: fileAsked ? files.slice(0, 50) : [] };
    },
    firstRead: (threadId) => fn('ai', { task: 'firstRead', threadId }),
    async rewrite(body, instruction) {
      return (await fn<{ text: string }>('ai', { task: 'rewrite', body, instruction })).text;
    },
    async assistant(history) {
      return (await fn<{ text: string }>('ai', { task: 'assistant', history })).text;
    },
    brief: (make) => fn('brief', { task: make ? 'make' : 'get' }),
    setTaskStatus: async (taskId, status) => {
      await fn('brief', { task: 'setStatus', taskId, status });
    },
    nudgeDraft: (taskIds) => fn('brief', { task: 'nudge', taskIds }),
    aiKey: () => fn('ai', { task: 'keyStatus' }),
    setAiKey: (key) => fn('ai', { task: 'setKey', key }),
    async clearAiKey() {
      await fn('ai', { task: 'clearKey' });
    },
    async settings() {
      const { data } = await sb.from('settings').select('data').maybeSingle();
      return { ...DEFAULT_SETTINGS, ...((data?.data ?? {}) as Partial<SharedSettings>) };
    },
    async saveSettings(patch) {
      const user_id = await uid();
      const { data } = await sb.from('settings').select('data').maybeSingle();
      const next = {
        ...((data?.data ?? {}) as object),
        ...patch,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      };
      const { error } = await sb
        .from('settings')
        .upsert({ user_id, data: next, updated_at: new Date().toISOString() });
      if (error) throw error;
    },
    async registerPush(sub) {
      const user_id = await uid();
      const { error } = await sb
        .from('push_subscriptions')
        .upsert({ user_id, endpoint: sub.endpoint, keys: sub.keys }, { onConflict: 'endpoint' });
      if (error) throw error;
    },
    onChange(cb) {
      // Pull a fresh sync when the app opens, then listen for row changes.
      void fn('sync', {}).catch(() => undefined);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const debounced = () => {
        clearTimeout(timer);
        timer = setTimeout(cb, 400);
      };
      const ch = sb
        .channel('uniox-changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'threads' }, debounced)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, debounced)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'accounts' }, debounced)
        .subscribe();
      return () => {
        clearTimeout(timer);
        void sb.removeChannel(ch);
      };
    },
  };
}
