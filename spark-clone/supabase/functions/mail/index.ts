import { admin, callerId } from '../_shared/db.ts';
import { cors, json, preflight } from '../_shared/cors.ts';
import { type Addr, accessToken, buildMime, CAL, encodeB64Url, GMAIL, GMAIL_UPLOAD, type GmailMessage, gfetch, parseMessage } from '../_shared/google.ts';
import { type AccountRow, forgetPriorityCache, priorityLabelId, syncCalendar, syncThread } from '../_shared/mailsync.ts';
import { learnSenderName } from '../_shared/sender.ts';

type Body =
  | { action: 'archive' | 'trash' | 'inbox'; threadId: string }
  | { action: 'read'; threadId: string; read: boolean }
  | { action: 'pin'; threadId: string; pinned: boolean }
  | { action: 'snooze'; threadId: string; until: number }
  | { action: 'bulk'; threadIds: string[]; op: ThreadOp }
  | { action: 'send'; accountId: string; to: Addr[]; cc: Addr[]; bcc?: Addr[]; subject: string; body: string; html?: string; threadId?: string; inReplyToMessageId?: string; attachments?: OutFile[]; gmailDraftId?: string }
  | { action: 'attachment'; messageId: string; attachmentId: string; filename?: string; size?: number }
  | { action: 'rsvp'; eventId: string; answer: 'accepted' | 'tentative' | 'declined' }
  | { action: 'propose'; eventId: string; startMs: number; endMs: number; note?: string; label?: string }
  | { action: 'freebusy'; accountId: string; emails: string[]; fromMs: number; toMs: number }
  | { action: 'calendars' }
  | { action: 'drafts' }
  | { action: 'draft'; accountId: string; draftId: string }
  | { action: 'updateEvent'; eventId: string; title?: string; startMs?: number; endMs?: number; addMeet?: boolean; attendees?: { email: string; name?: string }[] }
  | { action: 'deleteEvent'; eventId: string }
  | { action: 'setPrioritySender'; email: string; priority: boolean }
  | { action: 'createEvent'; accountId: string; calendarId?: string; title: string; startMs: number; endMs: number; addMeet: boolean; attendees?: { email: string; name?: string }[] };

/** A per-thread change, as sent alone or inside a bulk request. */
type ThreadOp =
  | { action: 'archive' } | { action: 'trash' } | { action: 'inbox' }
  | { action: 'read'; read: boolean }
  | { action: 'pin'; pinned: boolean }
  | { action: 'snooze'; until: number };

const BULK_OPS = new Set<string>(['archive', 'trash', 'inbox', 'read', 'pin', 'snooze']);
/** Threads one bulk request may change; the phone sends bigger sets in chunks. */
const BULK_MAX = 100;
/** Gmail writes in flight at once for a bulk request (Gmail refuses many concurrent ones per user). */
const BULK_PARALLEL = 3;

/** The Gmail side of a thread action. */
async function threadAct(token: string, gmailThreadId: string, op: ThreadOp) {
  const base = `${GMAIL}/threads/${gmailThreadId}`;
  if (op.action === 'trash') {
    await gfetch(token, `${base}/trash`, { method: 'POST' });
    return;
  }
  let mod: { addLabelIds?: string[]; removeLabelIds?: string[] };
  if (op.action === 'archive' || op.action === 'snooze') mod = { removeLabelIds: ['INBOX'] };
  else if (op.action === 'inbox') mod = { addLabelIds: ['INBOX'] };
  else if (op.action === 'read') mod = op.read ? { removeLabelIds: ['UNREAD'] } : { addLabelIds: ['UNREAD'] };
  else mod = op.pinned ? { addLabelIds: ['STARRED'] } : { removeLabelIds: ['STARRED'] };
  await gfetch(token, `${base}/modify`, { method: 'POST', body: JSON.stringify(mod) });
}

/** The same change on our copy of the threads, once Gmail took it. */
async function saveLocal(db: ReturnType<typeof admin>, ids: string[], op: ThreadOp) {
  if (!ids.length) return;
  let local: Record<string, unknown>;
  // Archiving or trashing a snoozed thread cancels the snooze, or it would come back later.
  if (op.action === 'trash' || op.action === 'archive') local = { in_inbox: false, snooze_until: null };
  else if (op.action === 'inbox') local = { in_inbox: true, snooze_until: null };
  else if (op.action === 'snooze') local = { in_inbox: false, snooze_until: op.until };
  else if (op.action === 'read') local = { unread_count: op.read ? 0 : 1 };
  else local = { pinned: op.pinned };
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { error } = await db.from('threads').update(local).in('id', chunk);
    if (error) throw error;
    if (op.action === 'read') await db.from('messages').update({ unread: !op.read }).in('thread_id', chunk);
  }
}

/** A file the phone uploaded to the private `outgoing` bucket before sending. */
type OutFile = { path: string; filename: string; contentType: string };

/** Gmail's limit for a whole message is 25 MB; base64 makes files about a third bigger. */
const MAX_FILES_BYTES = 25 * 1024 * 1024;
const OUT_BUCKET = 'outgoing';

/** Mail and calendar writes for the phone. Every call acts on the caller's own data. */
Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const userId = await callerId(req);
  if (!userId) return json({ error: 'unauthorized' }, 401);
  const db = admin();
  const b = (await req.json()) as Body;

  const account = async (id: string) => {
    const { data } = await db
      .from('accounts')
      .select('id, user_id, email, display_name, sender_name, history_id, calendar_synced_at')
      .eq('id', id)
      .eq('user_id', userId)
      .single();
    if (!data) throw new Error('account not found');
    const row = data as AccountRow & { display_name: string | null; sender_name: string | null };
    return { ...row, sender_name: row.sender_name || (await learnSenderName(db, row)) };
  };
  const thread = async (id: string) => {
    const { data } = await db.from('threads').select('id, account_id, gmail_thread_id').eq('id', id).eq('user_id', userId).single();
    if (!data) throw new Error('thread not found');
    return data as { id: string; account_id: string; gmail_thread_id: string };
  };

  try {
    switch (b.action) {
      case 'archive':
      case 'inbox':
      case 'trash':
      case 'read':
      case 'pin':
      case 'snooze': {
        const t = await thread(b.threadId);
        const token = await accessToken(db, t.account_id);
        await threadAct(token, t.gmail_thread_id, b);
        await saveLocal(db, [t.id], b);
        return json({ ok: true });
      }

      case 'bulk': {
        // Archive all / Mark all read: one request for many threads. Gmail
        // allows only a few writes at once per user, so they go a few at a time
        // (with gfetch retrying 429s) instead of one function call per thread.
        if (!Array.isArray(b.threadIds) || !BULK_OPS.has(b.op?.action)) return json({ error: 'bad bulk request' }, 400);
        const ids = [...new Set(b.threadIds)].slice(0, BULK_MAX);
        if (!ids.length) return json({ ok: true, failed: [] });
        const { data, error } = await db
          .from('threads')
          .select('id, account_id, gmail_thread_id')
          .in('id', ids)
          .eq('user_id', userId);
        if (error) throw error;
        const rows = (data ?? []) as { id: string; account_id: string; gmail_thread_id: string }[];
        const found = new Set(rows.map((r) => r.id));
        const failed = ids.filter((id) => !found.has(id));
        const tokens = new Map<string, Promise<string>>();
        const tokenFor = (acct: string) => {
          if (!tokens.has(acct)) tokens.set(acct, accessToken(db, acct));
          return tokens.get(acct)!;
        };
        const done: string[] = [];
        let next = 0;
        const worker = async () => {
          while (next < rows.length) {
            const r = rows[next++];
            try {
              await threadAct(await tokenFor(r.account_id), r.gmail_thread_id, b.op);
              done.push(r.id);
            } catch (e) {
              console.error(e);
              failed.push(r.id);
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(BULK_PARALLEL, rows.length) }, worker));
        await saveLocal(db, done, b.op);
        return json({ ok: true, failed });
      }

      case 'send': {
        const acct = await account(b.accountId);
        const token = await accessToken(db, acct.id);
        let inReplyTo: string | null = null;
        let references: string | null = null;
        let gmailThreadId: string | undefined;
        if (b.threadId) {
          const t = await thread(b.threadId);
          gmailThreadId = t.gmail_thread_id;
          const { data: m } = await db
            .from('messages')
            .select('rfc_message_id, rfc_references')
            .eq('thread_id', t.id)
            .order('date', { ascending: false })
            .limit(1)
            .maybeSingle();
          inReplyTo = m?.rfc_message_id ?? null;
          references = m?.rfc_references ?? null;
        }
        const { data: s } = await db.from('settings').select('data').eq('user_id', userId).maybeSingle();
        const sig = (s?.data as { signatures?: Record<string, string> } | undefined)?.signatures?.[acct.email];
        // Files were uploaded under the caller's own folder; read them back here.
        const outFiles = (b.attachments ?? []).slice(0, 20);
        const files: { filename: string; contentType: string; data: Uint8Array }[] = [];
        let total = 0;
        for (const f of outFiles) {
          if (!f.path.startsWith(`${userId}/`) || f.path.includes('..')) throw new Error('bad attachment path');
          const { data: blob, error } = await db.storage.from(OUT_BUCKET).download(f.path);
          if (error || !blob) throw new Error(`attachment missing: ${f.filename}`);
          const data = new Uint8Array(await blob.arrayBuffer());
          total += data.length;
          if (total > MAX_FILES_BYTES) throw new Error('Attachments are over Gmail’s 25 MB limit');
          files.push({ filename: f.filename || 'file', contentType: f.contentType, data });
        }
        const mime = buildMime({
          attachments: files,
          from: { email: acct.email, name: acct.sender_name || undefined },
          to: b.to,
          cc: b.cc,
          bcc: b.bcc ?? [],
          subject: b.subject,
          body: b.body,
          html: b.html ?? null,
          signature: sig ?? null,
          inReplyTo,
          references,
        });
        let sent: { threadId: string };
        if (files.length) {
          // Big messages go through Gmail's upload endpoint (35 MB) rather than the JSON one (5 MB).
          const q = gmailThreadId ? `&threadId=${encodeURIComponent(gmailThreadId)}` : '';
          const res = await fetch(`${GMAIL_UPLOAD}/messages/send?uploadType=media${q}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'message/rfc822' },
            body: mime,
          });
          if (!res.ok) throw new Error(`send: ${res.status} ${await res.text()}`);
          sent = (await res.json()) as { threadId: string };
        } else {
          sent = await gfetch<{ threadId: string }>(token, `${GMAIL}/messages/send`, {
            method: 'POST',
            body: JSON.stringify({ raw: encodeB64Url(mime), ...(gmailThreadId ? { threadId: gmailThreadId } : {}) }),
          });
        }
        if (outFiles.length) await db.storage.from(OUT_BUCKET).remove(outFiles.map((f) => f.path));
        // Sent from a Gmail draft: the draft is done, so remove it (best effort).
        if (b.gmailDraftId) {
          await fetch(`${GMAIL}/drafts/${encodeURIComponent(b.gmailDraftId)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => {});
        }
        // The mail is out: a failed refresh must not report a failure (a retry would send it twice).
        await syncThread(db, token, acct, sent.threadId).catch((e) => console.error('after send', e));
        return json({ ok: true });
      }

      case 'attachment': {
        // One received file, streamed back as its own bytes for the viewer / share sheet.
        const { data: m } = await db
          .from('messages')
          .select('id, account_id, gmail_id, attachments')
          .eq('id', b.messageId)
          .eq('user_id', userId)
          .single();
        if (!m) throw new Error('message not found');
        // Gmail hands out a new attachmentId every time a message is fetched, so each
        // re-sync rewrites the stored ids and the phone can be holding an older one.
        // Match by id first, then by the file's name (and size), never by id alone.
        type Att = { id: string; filename: string; contentType: string; size?: number };
        const pick = (list: Att[]): Att | undefined =>
          list.find((a) => a.id === b.attachmentId) ??
          (b.filename ? list.find((a) => a.filename === b.filename && (b.size == null || a.size === b.size)) : undefined) ??
          (b.filename ? list.find((a) => a.filename === b.filename) : undefined) ??
          (!b.filename && list.length === 1 ? list[0] : undefined);
        let att = pick((m.attachments ?? []) as Att[]);
        const token = await accessToken(db, m.account_id);
        const download = (id: string) =>
          gfetch<{ data?: string }>(token, `${GMAIL}/messages/${m.gmail_id}/attachments/${id}`);
        let got: { data?: string } | null = null;
        if (att) got = await download(att.id).catch(() => null);
        if (!got?.data) {
          // Stale or unknown id: read the message again for today's ids and try once more.
          const fresh = parseMessage(await gfetch<GmailMessage>(token, `${GMAIL}/messages/${m.gmail_id}?format=full`));
          const known = att?.filename;
          att = pick(fresh.attachments) ?? fresh.attachments.find((a) => a.filename === known);
          if (!att) throw new Error('attachment not found');
          got = await download(att.id);
          await db.from('messages').update({ attachments: fresh.attachments }).eq('id', m.id);
        }
        if (!att || !got.data) throw new Error('empty attachment');
        const bin = atob(got.data.replace(/-/g, '+').replace(/_/g, '/'));
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        return new Response(bytes, {
          headers: {
            ...cors,
            'Content-Type': att.contentType || 'application/octet-stream',
            'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(att.filename)}`,
            'Cache-Control': 'private, max-age=300',
          },
        });
      }

      case 'rsvp': {
        const { data: ev } = await db
          .from('events')
          .select('id, account_id, calendar_id, google_event_id')
          .eq('id', b.eventId)
          .eq('user_id', userId)
          .single();
        if (!ev) throw new Error('event not found');
        const acct = await account(ev.account_id);
        const token = await accessToken(db, acct.id);
        const url = `${CAL}/calendars/${encodeURIComponent(ev.calendar_id)}/events/${ev.google_event_id}`;
        const g = await gfetch<{ attendees?: { email: string; self?: boolean; responseStatus?: string }[] }>(token, url);
        let found = false;
        const attendees = (g.attendees ?? []).map((a) => {
          if (!(a.self || a.email.toLowerCase() === acct.email.toLowerCase())) return a;
          found = true;
          return { ...a, responseStatus: b.answer };
        });
        // Invited through a group or an alias: add yourself, or Google never hears the answer.
        if (!found && attendees.length) attendees.push({ email: acct.email, responseStatus: b.answer });
        await gfetch(token, `${url}?sendUpdates=all`, { method: 'PATCH', body: JSON.stringify({ attendees }) });
        await db.from('events').update({ my_answer: b.answer }).eq('id', ev.id);
        // Reflect the answer on invite cards that point at this event.
        const { data: msgs } = await db.from('messages').select('id, invite').eq('user_id', userId).filter('invite->>eventId', 'eq', ev.id);
        for (const m of msgs ?? []) await db.from('messages').update({ invite: { ...m.invite, myAnswer: b.answer } }).eq('id', m.id);
        return json({ ok: true });
      }

      case 'propose': {
        // Google's API has no "propose a new time" call. Like Gmail, Outlook and
        // the desktop app, send the organizer an iTIP COUNTER; Google Calendar
        // shows it on the event as a proposed new time.
        const { data: ev } = await db
          .from('events')
          .select('id, account_id, calendar_id, google_event_id')
          .eq('id', b.eventId)
          .eq('user_id', userId)
          .single();
        if (!ev) throw new Error('event not found');
        if (!(b.endMs > b.startMs)) throw new Error('bad time');
        const acct = await account(ev.account_id);
        const token = await accessToken(db, acct.id);
        const g = await gfetch<{
          iCalUID: string;
          sequence?: number;
          summary?: string;
          location?: string;
          organizer?: { email: string; displayName?: string };
          originalStartTime?: { dateTime?: string; date?: string };
        }>(token, `${CAL}/calendars/${encodeURIComponent(ev.calendar_id)}/events/${ev.google_event_id}`);
        if (!g.organizer?.email) throw new Error('this event has no organizer to ask');
        const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
        const q = (t: string) => `"${t.replace(/"/g, "'")}"`;
        const rid = g.originalStartTime?.dateTime
          ? `RECURRENCE-ID:${stamp(Date.parse(g.originalStartTime.dateTime))}`
          : g.originalStartTime?.date
            ? `RECURRENCE-ID;VALUE=DATE:${g.originalStartTime.date.replace(/-/g, '')}`
            : null;
        const fold = (l: string) => {
          const out: string[] = [];
          let rest = l;
          while (rest.length > 74) {
            out.push(rest.slice(0, 74));
            rest = ' ' + rest.slice(74);
          }
          out.push(rest);
          return out.join('\r\n');
        };
        const summary = g.summary || 'Invitation';
        const ics =
          [
            'BEGIN:VCALENDAR',
            'PRODID:-//Uniox//Mail//EN',
            'VERSION:2.0',
            'CALSCALE:GREGORIAN',
            'METHOD:COUNTER',
            'BEGIN:VEVENT',
            `UID:${g.iCalUID}`,
            ...(rid ? [rid] : []),
            `SEQUENCE:${g.sequence ?? 0}`,
            `DTSTAMP:${stamp(Date.now())}`,
            `DTSTART:${stamp(b.startMs)}`,
            `DTEND:${stamp(b.endMs)}`,
            `SUMMARY:${esc(summary)}`,
            ...(g.location ? [`LOCATION:${esc(g.location)}`] : []),
            `ORGANIZER${g.organizer.displayName ? `;CN=${q(g.organizer.displayName)}` : ''}:mailto:${g.organizer.email}`,
            `ATTENDEE;PARTSTAT=TENTATIVE${acct.sender_name ? `;CN=${q(acct.sender_name)}` : ''}:mailto:${acct.email}`,
            ...(b.note?.trim() ? [`COMMENT:${esc(b.note.trim())}`] : []),
            'END:VEVENT',
            'END:VCALENDAR',
          ]
            .map(fold)
            .join('\r\n') + '\r\n';
        const when = b.label?.slice(0, 80) || new Date(b.startMs).toUTCString();
        const mime = buildMime({
          from: { email: acct.email, name: acct.sender_name || undefined },
          to: [{ email: g.organizer.email, name: g.organizer.displayName }],
          cc: [],
          subject: `New time proposed: ${summary}`,
          body: `${acct.sender_name || acct.email} proposed a new time for ${summary}: ${when}.${b.note?.trim() ? `\n\n${b.note.trim()}` : ''}`,
          calendar: { method: 'COUNTER', content: ics },
        });
        await gfetch(token, `${GMAIL}/messages/send`, { method: 'POST', body: JSON.stringify({ raw: encodeB64Url(mime) }) });
        return json({ ok: true });
      }

      case 'setPrioritySender': {
        // Same as the Mac's bolt: the sender's mail gets (or loses) the
        // Uniox/Priority label in every account, which is how the Mac reads it.
        const email = b.email.trim().toLowerCase();
        if (!/.+@.+\..+/.test(email)) throw new Error('bad email');
        if (b.priority) await db.from('priority_senders').upsert({ user_id: userId, email, updated_at: Date.now() });
        else await db.from('priority_senders').delete().eq('user_id', userId).eq('email', email);
        forgetPriorityCache(userId);
        const { data: accts } = await db
          .from('accounts')
          .select('id, user_id, email, display_name, history_id, calendar_synced_at')
          .eq('user_id', userId);
        const touched = new Set<string>();
        for (const acct of (accts ?? []) as AccountRow[]) {
          const token = await accessToken(db, acct.id);
          const label = await priorityLabelId(token, acct.id, b.priority);
          if (!label) continue;
          const q = encodeURIComponent(`from:${email}`);
          const { messages = [] } = await gfetch<{ messages?: { id: string; threadId: string }[] }>(
            token,
            `${GMAIL}/messages?q=${q}&maxResults=500`,
          );
          if (!messages.length) continue;
          await gfetch(token, `${GMAIL}/messages/batchModify`, {
            method: 'POST',
            body: JSON.stringify({
              ids: messages.map((m) => m.id),
              ...(b.priority ? { addLabelIds: [label] } : { removeLabelIds: [label] }),
            }),
          });
          // Refresh the newest few threads so the Inbox's Priority section follows.
          for (const t of [...new Set(messages.map((m) => m.threadId))].slice(0, 15)) {
            const r = await syncThread(db, token, acct, t).catch((e) => (console.error(e), null));
            if (r) touched.add(r.thread.id);
          }
        }
        return json({ ok: true, threads: [...touched] });
      }

      case 'freebusy': {
        // Busy times for you and the other guests, for the propose-time picker.
        // People outside your organization usually come back empty (no access).
        const acct = await account(b.accountId);
        const token = await accessToken(db, acct.id);
        const emails = [...new Set([acct.email, ...b.emails.slice(0, 20)].map((e) => e.toLowerCase()))];
        const r = await gfetch<{ calendars: Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }> }>(
          token,
          `${CAL}/freeBusy`,
          {
            method: 'POST',
            body: JSON.stringify({
              timeMin: new Date(b.fromMs).toISOString(),
              timeMax: new Date(b.toMs).toISOString(),
              items: emails.map((id) => ({ id: id === acct.email.toLowerCase() ? 'primary' : id })),
            }),
          },
        );
        const me = acct.email.toLowerCase();
        const out: Record<string, { startMs: number; endMs: number }[] | null> = {};
        for (const e of emails) {
          const c = r.calendars[e === me ? 'primary' : e];
          out[e] = !c || c.errors?.length ? null : (c.busy ?? []).map((x) => ({ startMs: Date.parse(x.start), endMs: Date.parse(x.end) }));
        }
        // Name the meetings where we can: always yours, and a colleague's when
        // they share event details (same as the Mac's Find a time, PR 159).
        const seen = emails.filter((e) => out[e]);
        const named = await Promise.all(seen.map((e) => personEvents(token, e === me ? 'primary' : e, e, b.fromMs, b.toMs)));
        const events: Record<string, { startMs: number; endMs: number; title: string }[]> = {};
        seen.forEach((e, i) => {
          if (named[i]) events[e] = named[i]!;
        });
        return json({ me, busy: out, events });
      }

      case 'drafts': {
        // Gmail drafts of every account, newest first, for the phone's Drafts folder.
        const { data: accts } = await db.from('accounts').select('id, email').eq('user_id', userId);
        const out: { id: string; accountId: string; to: Addr[]; subject: string; snippet: string; updatedAt: number; threadId: string | null }[] = [];
        await Promise.all(
          (accts ?? []).map(async (a: { id: string; email: string }) => {
            try {
              const token = await accessToken(db, a.id);
              const list = await gfetch<{ drafts?: { id: string }[] }>(token, `${GMAIL}/drafts?maxResults=30`);
              const got = await Promise.all(
                (list.drafts ?? []).map((d) =>
                  gfetch<{ id: string; message: GmailMessage }>(
                    token,
                    `${GMAIL}/drafts/${d.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=To`,
                  ).catch(() => null),
                ),
              );
              for (const d of got) {
                if (!d) continue;
                const p = parseMessage(d.message);
                const { data: t } = await db
                  .from('threads')
                  .select('id')
                  .eq('account_id', a.id)
                  .eq('gmail_thread_id', d.message.threadId)
                  .maybeSingle();
                out.push({ id: d.id, accountId: a.id, to: p.to, subject: p.subject, snippet: p.snippet, updatedAt: p.date, threadId: t?.id ?? null });
              }
            } catch (e) {
              console.error('drafts', a.email, e);
            }
          }),
        );
        return json(out.sort((x, y) => y.updatedAt - x.updatedAt));
      }

      case 'draft': {
        // One Gmail draft in full, to open it in the phone composer.
        const acct = await account(b.accountId);
        const token = await accessToken(db, acct.id);
        const d = await gfetch<{ id: string; message: GmailMessage }>(token, `${GMAIL}/drafts/${encodeURIComponent(b.draftId)}?format=full`);
        const p = parseMessage(d.message);
        return json({ id: d.id, accountId: acct.id, to: p.to, cc: p.cc, subject: p.subject, text: p.text ?? p.snippet, html: p.html });
      }

      case 'updateEvent':
      case 'deleteEvent': {
        // Change or delete an event you organize; guests get Google's update.
        const { data: ev } = await db
          .from('events')
          .select('id, account_id, calendar_id, google_event_id')
          .eq('id', b.eventId)
          .eq('user_id', userId)
          .single();
        if (!ev) throw new Error('event not found');
        const acct = await account(ev.account_id);
        const token = await accessToken(db, acct.id);
        const url = `${CAL}/calendars/${encodeURIComponent(ev.calendar_id)}/events/${encodeURIComponent(ev.google_event_id)}`;
        type Att = { email: string; self?: boolean; resource?: boolean; responseStatus?: string; displayName?: string };
        const cur = await gfetch<{ organizer?: { self?: boolean; email?: string }; attendees?: Att[] }>(token, url);
        const mine = cur.organizer?.self || cur.organizer?.email?.toLowerCase() === acct.email.toLowerCase();
        if (!mine) throw new Error('Only the organizer can change this event');
        const send = (cur.attendees ?? []).some((a) => !a.self) ? '?sendUpdates=all' : '';
        if (b.action === 'deleteEvent') {
          const res = await fetch(`${url}${send}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
          if (!res.ok && res.status !== 410) throw new Error(`delete: ${res.status} ${await res.text()}`);
          await db.from('events').delete().eq('id', ev.id);
          return json({ ok: true });
        }
        if (b.startMs !== undefined && b.endMs !== undefined && !(b.endMs > b.startMs)) throw new Error('bad time');
        const patch: Record<string, unknown> = {};
        if (b.title !== undefined) patch.summary = b.title;
        if (b.startMs !== undefined) patch.start = { dateTime: new Date(b.startMs).toISOString() };
        if (b.endMs !== undefined) patch.end = { dateTime: new Date(b.endMs).toISOString() };
        if (b.attendees) {
          // Keep guests who stay as Google has them (their answers, your own
          // entry, rooms); only add the new ones and drop the removed ones.
          const wanted = b.attendees
            .filter((a) => /.+@.+\..+/.test(a.email) && a.email.toLowerCase() !== acct.email.toLowerCase())
            .slice(0, 50);
          const want = new Set(wanted.map((a) => a.email.toLowerCase()));
          const kept = (cur.attendees ?? []).filter(
            (a) => a.self || a.resource || a.email.toLowerCase() === acct.email.toLowerCase() || want.has(a.email.toLowerCase()),
          );
          const have = new Set(kept.map((a) => a.email.toLowerCase()));
          patch.attendees = [
            ...kept,
            ...wanted
              .filter((a) => !have.has(a.email.toLowerCase()))
              .map((a) => ({ email: a.email, ...(a.name ? { displayName: a.name } : {}) })),
          ];
        }
        if (b.addMeet === true)
          patch.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
        if (b.addMeet === false) patch.conferenceData = null;
        const guests = !!send || (b.attendees?.length ?? 0) > 0;
        const q = `conferenceDataVersion=1${guests ? '&sendUpdates=all' : ''}`;
        await gfetch(token, `${url}?${q}`, { method: 'PATCH', body: JSON.stringify(patch) });
        await syncCalendar(db, token, acct).catch((e) => console.error('after update', e));
        return json({ ok: true });
      }

      case 'calendars': {
        // Every calendar the caller owns, account by account. An account whose
        // token fails is left out rather than failing the whole list.
        const { data: accts } = await db.from('accounts').select('id, email').eq('user_id', userId);
        const out: { accountId: string; id: string; name: string; color: string; primary: boolean }[] = [];
        await Promise.all(
          ((accts ?? []) as { id: string; email: string }[]).map(async (a) => {
            try {
              const token = await accessToken(db, a.id);
              const r = await gfetch<{ items: { id: string; summary: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; hidden?: boolean }[] }>(
                token,
                // Only calendars the user owns (their main one, Family…): colleagues' calendars they can
                // edit and shared ones like office holidays are not places to put their own events.
                `${CAL}/users/me/calendarList?minAccessRole=owner`,
              );
              for (const c of r.items) {
                if (c.hidden) continue;
                out.push({ accountId: a.id, id: c.id, name: c.summaryOverride || c.summary, color: c.backgroundColor ?? '#888', primary: !!c.primary });
              }
            } catch (e) {
              console.error('calendarList', a.email, e);
            }
          }),
        );
        return json(out);
      }

      case 'createEvent': {
        const acct = await account(b.accountId);
        const token = await accessToken(db, acct.id);
        const cal = encodeURIComponent(b.calendarId || 'primary');
        const guests = (b.attendees ?? [])
          .filter((a) => /.+@.+\..+/.test(a.email) && a.email.toLowerCase() !== acct.email.toLowerCase())
          .slice(0, 50)
          .map((a) => ({ email: a.email, ...(a.name ? { displayName: a.name } : {}) }));
        // With guests, Google emails them the invite (sendUpdates=all), like sending from Calendar.
        const send = guests.length ? '&sendUpdates=all' : '';
        await gfetch(token, `${CAL}/calendars/${cal}/events?conferenceDataVersion=1${send}`, {
          method: 'POST',
          body: JSON.stringify({
            summary: b.title,
            ...(guests.length ? { attendees: guests } : {}),
            start: { dateTime: new Date(b.startMs).toISOString() },
            end: { dateTime: new Date(b.endMs).toISOString() },
            ...(b.addMeet ? { conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } } : {}),
          }),
        });
        await syncCalendar(db, token, acct).catch((e) => console.error('after create', e));
        return json({ ok: true });
      }
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});

/**
 * A person's timed meetings in [fromMs, toMs) from their primary calendar, or
 * null when Google refuses (no access to event details). Free, cancelled and
 * declined events are left out, matching what free/busy counts. Title is ''
 * where Google hides it (private events).
 */
async function personEvents(
  token: string,
  calendarId: string,
  email: string,
  fromMs: number,
  toMs: number,
): Promise<{ startMs: number; endMs: number; title: string }[] | null> {
  type Item = {
    status?: string;
    summary?: string;
    transparency?: string;
    start?: { dateTime?: string };
    end?: { dateTime?: string };
    attendees?: { email?: string; responseStatus?: string }[];
  };
  try {
    const q = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
      timeMin: new Date(fromMs).toISOString(),
      timeMax: new Date(toMs).toISOString(),
      fields: 'items(status,summary,start,end,transparency,attendees(email,responseStatus))',
    });
    const r = await gfetch<{ items?: Item[] }>(token, `${CAL}/calendars/${encodeURIComponent(calendarId)}/events?${q}`);
    return (r.items ?? [])
      .filter(
        (i) =>
          i.status !== 'cancelled' &&
          i.transparency !== 'transparent' &&
          !!i.start?.dateTime &&
          !!i.end?.dateTime &&
          !i.attendees?.some((a) => a.email?.toLowerCase() === email && a.responseStatus === 'declined'),
      )
      .map((i) => ({ startMs: Date.parse(i.start!.dateTime!), endMs: Date.parse(i.end!.dateTime!), title: (i.summary ?? '').trim() }))
      .filter((e) => e.endMs > e.startMs);
  } catch {
    return null;
  }
}
