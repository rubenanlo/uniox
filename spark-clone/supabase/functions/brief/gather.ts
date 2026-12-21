/**
 * The phone's morning brief, made on the server from the synced mail and
 * calendar, with the same rules, prompt and checks as the Mac's
 * (packages/renderer/src/lib/brief), so both write the same brief.
 */
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import { dedupeMirroredEvents } from '../../../packages/shared/src/eventDedupe.ts';
import {
  briefPrompt,
  BRIEF_SYSTEM,
  BRIEF_VERSION,
  checkBrief,
  type Brief,
  type BriefSettings,
  type Candidate,
  type RawBrief,
} from '../../../packages/renderer/src/lib/brief/compose.ts';
import {
  dateLine,
  dayShape,
  isMeeting,
  timeRange,
  zonedDayStart,
  type BriefEvent,
} from '../../../packages/renderer/src/lib/brief/shape.ts';
import { claude, parseJson, userKey } from '../_shared/claude.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;

interface Addr {
  name?: string;
  email?: string;
}
interface ThreadRow {
  id: string;
  account_id: string;
  subject: string;
  snippet: string;
  last_from: Addr | null;
  last_message_at: number;
  category: string;
  in_inbox: boolean;
}
interface MsgRow {
  thread_id: string;
  from_me: boolean;
  from_addr: Addr | null;
  date: number;
  to_addrs?: Addr[];
  cc_addrs?: Addr[];
  body_text?: string | null;
  snippet?: string;
}
interface EventRow {
  id: string;
  calendar_id: string;
  title: string;
  start_ms: number;
  end_ms: number;
  all_day: boolean;
  free: boolean;
  description: string | null;
  meeting_url: string | null;
  attendees: { name?: string; email: string }[] | null;
}

type Ev = BriefEvent & { calendarId: string; description?: string };

const person = (a: Addr | null | undefined) => a?.name || a?.email || 'someone';

function when(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(ms);
}

function eventLine(e: Ev, tz: string, mine: Set<string>): string {
  const at = e.allDay ? 'All day' : timeRange(e.startMs, e.endMs, tz);
  const people = (e.attendees ?? []).filter((p) => !mine.has(p.email.toLowerCase()));
  return (
    `- ${at}: ${e.title}` +
    (e.transparency === 'transparent' ? ' (shown as free)' : '') +
    (e.meetingUrl ? ' [video call]' : '') +
    (people.length ? ` · with ${people.map((p) => p.name || p.email).join(', ')}` : '') +
    (e.description ? `\n  Notes: ${e.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300)}` : '')
  );
}

const STOP = new Set(['with', 'and', 'the', 'for', 'call', 'meeting', 'sync', 'weekly', 'review', 'catch', 'chat', 'from', 'about']);
const keywords = (title: string) =>
  title
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 3 && !STOP.has(w.toLowerCase()))
    .slice(0, 3);

function fallbackActs(dayStart: number, tz: string) {
  return [
    { range: timeRange(dayStart + 9 * HOUR, dayStart + 12 * HOUR, tz), text: 'The morning.' },
    { range: timeRange(dayStart + 12 * HOUR, dayStart + 15 * HOUR, tz), text: 'Midday.' },
    { range: `${timeRange(dayStart + 15 * HOUR, dayStart + 16 * HOUR, tz).split(' – ')[0]} PM onward`, text: 'The rest of the day.' },
  ];
}

export interface PhoneBriefExtras {
  /** Today's timed events, for the Today section. */
  today: { id: string; title: string; range: string; startMs: number }[];
}

/** The mail and calendar part of the brief: one Claude call. */
export async function makeMailBrief(
  db: SupabaseClient,
  userId: string,
  settings: BriefSettings,
  name: string,
  now = Date.now(),
): Promise<Brief & PhoneBriefExtras> {
  const tz = settings.timeZone;
  const dayStart = zonedDayStart(now, tz);
  const [{ data: accts }, { data: evRows }, { data: thRows }] = await Promise.all([
    db.from('accounts').select('email').eq('user_id', userId),
    db
      .from('events')
      .select('id, calendar_id, title, start_ms, end_ms, all_day, free, description, meeting_url, attendees')
      .eq('user_id', userId)
      .lt('start_ms', dayStart + 2 * DAY)
      .gt('end_ms', dayStart)
      .order('start_ms'),
    db
      .from('threads')
      .select('id, account_id, subject, snippet, last_from, last_message_at, category, in_inbox')
      .eq('user_id', userId)
      .gte('last_message_at', now - 7 * DAY)
      .order('last_message_at', { ascending: false })
      .limit(120),
  ]);
  const mine = new Set((accts ?? []).map((a) => (a.email as string).toLowerCase()));

  const events: Ev[] = dedupeMirroredEvents(
    ((evRows ?? []) as EventRow[]).map((e) => ({
      id: e.id,
      calendarId: e.calendar_id,
      title: e.title,
      startMs: e.start_ms,
      endMs: e.end_ms,
      allDay: e.all_day,
      transparency: e.free ? ('transparent' as const) : ('opaque' as const),
      attendees: (e.attendees ?? []).map((a) => ({ name: a.name ?? '', email: a.email })),
      ...(e.meeting_url ? { meetingUrl: e.meeting_url } : {}),
      ...(e.description ? { description: e.description } : {}),
    })),
  );
  const today = events.filter((e) => e.startMs < dayStart + DAY && e.endMs > dayStart);
  const tomorrow = events.filter((e) => e.startMs >= dayStart + DAY);
  const shape = dayShape(today, dayStart);

  // Who wrote last in each recent thread, from the messages themselves.
  const threads = (thRows ?? []) as ThreadRow[];
  const ids = threads.map((t) => t.id);
  const { data: metaRows } = ids.length
    ? await db.from('messages').select('thread_id, from_me, date').in('thread_id', ids).order('date')
    : { data: [] };
  const meta = new Map<string, { lastMine: boolean; anyMine: boolean; last: number }>();
  for (const m of (metaRows ?? []) as MsgRow[]) {
    const cur = meta.get(m.thread_id) ?? { lastMine: false, anyMine: false, last: 0 };
    if (m.date >= cur.last) {
      cur.last = m.date;
      cur.lastMine = m.from_me;
    }
    cur.anyMine ||= m.from_me;
    meta.set(m.thread_id, cur);
  }
  const info = (t: ThreadRow) => meta.get(t.id) ?? { lastMine: false, anyMine: false, last: t.last_message_at };

  const personal = (t: ThreadRow) => t.in_inbox && t.category === 'personal';
  const waiting = threads.filter((t) => personal(t) && !info(t).lastMine).slice(0, 10);
  const recent = threads
    .filter((t) => personal(t) && now - t.last_message_at < 36 * HOUR && info(t).anyMine && !waiting.includes(t))
    .slice(0, 6);
  const asks = threads
    .filter((t) => info(t).lastMine && now - t.last_message_at > 20 * HOUR)
    .slice(0, 6);

  const tailOf = async (t: ThreadRow, count: number, chars: number) => {
    const { data } = await db
      .from('messages')
      .select('from_me, from_addr, date, to_addrs, cc_addrs, body_text, snippet')
      .eq('thread_id', t.id)
      .order('date', { ascending: false })
      .limit(count);
    const rows = ((data ?? []) as MsgRow[]).reverse().map((m) => {
      const to = (m.to_addrs?.length ?? 0) + (m.cc_addrs?.length ?? 0);
      const body = (m.body_text || m.snippet || '').replace(/\n{2,}/g, '\n').slice(0, chars);
      return `${m.from_me ? 'ME' : person(m.from_addr)} (${when(m.date, tz)}${to > 1 ? `, to ${to} people` : ''}): ${body}`;
    });
    return `Thread "${t.subject || '(no subject)'}"\n${rows.join('\n---\n')}`;
  };
  const tails = await Promise.all([
    ...waiting.map((t) => tailOf(t, 3, 900)),
    ...recent.map((t) => tailOf(t, 3, 600)),
    ...asks.map((t) => tailOf(t, 2, 600)),
  ]);

  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  const add = (c: Candidate, key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };
  const ref = (t: ThreadRow) => ({ type: 'thread', threadId: t.id, accountId: t.account_id }) as const;
  let i = 0;
  for (const t of waiting) add({ id: `r${i}`, kind: 'reply', context: `Unanswered mail. ${tails[i++]}`, ref: ref(t) }, t.id);
  for (const [j, t] of recent.entries())
    add({ id: `c${j}`, kind: 'recent', context: `Recent thread I'm on. ${tails[i++]}`, ref: ref(t) }, t.id);
  for (const [j, t] of asks.entries())
    add({ id: `s${j}`, kind: 'sent', context: `I wrote last, no answer yet. ${tails[i++]}`, ref: ref(t) }, t.id);

  // Tomorrow's meetings, with what the last week of mail says about them.
  const prep = tomorrow.filter(isMeeting).slice(0, 4);
  const prepCtx = await Promise.all(
    prep.map(async (e) => {
      const terms = keywords(e.title);
      const { data: hits } = terms.length
        ? await db
            .from('threads')
            .select('subject, snippet, last_from, last_message_at')
            .eq('user_id', userId)
            .gte('last_message_at', now - 7 * DAY)
            .textSearch('search', terms.join(' | '), { config: 'simple' })
            .order('last_message_at', { ascending: false })
            .limit(3)
        : { data: [] };
      const lines = ((hits ?? []) as ThreadRow[]).map(
        (t) => `  · "${t.subject}" (${person(t.last_from)}, ${when(t.last_message_at, tz)}): ${t.snippet}`,
      );
      return `Tomorrow's meeting:\n${eventLine(e, tz, mine)}\nRecent mail on it:\n${lines.join('\n') || '  (none found)'}`;
    }),
  );
  const evRef = (e: Ev) =>
    ({
      type: 'event',
      eventId: e.id,
      startMs: e.startMs,
      endMs: e.endMs,
      title: e.title,
      attendees: e.attendees,
      editable: true,
    }) as const;
  prep.forEach((e, j) => add({ id: `m${j}`, kind: 'prep', context: prepCtx[j]!, ref: evRef(e) }, e.id));
  today
    .filter((e) => !e.allDay)
    .slice(0, 8)
    .forEach((e, j) => add({ id: `e${j}`, kind: 'prep', context: `Today's event:\n${eventLine(e, tz, mine)}`, ref: evRef(e) }, e.id));

  const line = dateLine(now, tz);
  const out = await claude(
    await userKey(db, userId),
    BRIEF_SYSTEM,
    [
      {
        role: 'user',
        content: briefPrompt({
          name,
          settings,
          now,
          dateLine: line,
          kind: shape.kind,
          today: today.map((e) => eventLine(e, tz, mine)).join('\n'),
          tomorrow: tomorrow.map((e) => eventLine(e, tz, mine)).join('\n'),
          candidates,
        }),
      },
    ],
    2000,
  );
  const raw = parseJson<RawBrief>(out) ?? {};
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
  const brief = checkBrief(raw, candidates, { version: BRIEF_VERSION, day, madeAt: now, dateLine: line, shape }, fallbackActs(dayStart, tz));
  return {
    ...brief,
    today: today
      .filter((e) => !e.allDay && e.transparency !== 'transparent')
      .map((e) => ({ id: e.id, title: e.title, range: timeRange(e.startMs, e.endMs, tz), startMs: e.startMs })),
  };
}
