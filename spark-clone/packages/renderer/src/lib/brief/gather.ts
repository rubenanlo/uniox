/**
 * Gathers the morning brief's inputs from Uniox's own synced data (no
 * connectors): today's and tomorrow's calendar in the home time zone, mail
 * that asked something and has no answer, asks that never came back, recent
 * threads that may have closed on their own, and context for tomorrow's
 * meetings. Then one Claude call writes the brief.
 */
import type { CalendarEvent, MessageMeta, ThreadSummary } from '@app/shared';
import { api } from '../api';
import { dedupeMirroredEvents } from '../eventDedupe';
import { useUi } from '../../state/store';
import { askJson, dayKey, keywords, messageText, myAddresses, personName } from '../aiCards/util';
import {
  briefPrompt,
  BRIEF_SYSTEM,
  BRIEF_VERSION,
  checkBrief,
  DEFAULT_BRIEF_SETTINGS,
  type Brief,
  type BriefSettings,
  type Candidate,
  type RawBrief,
} from './compose';
import { dateLine, dayShape, isMeeting, timeRange, zonedDayStart } from './shape';
import { briefTasks, type BriefTasks } from './tasks';
import { projectLines, type ProjectLine } from './projects';
import { useKanban } from '../../state/kanban';
import { loadBoard } from '../aiCards/generators';

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const BRIEF_SETTINGS_KEY = 'briefSettings';

export async function loadBriefSettings(): Promise<BriefSettings> {
  const v = (await api
    .query('settings:get', { key: BRIEF_SETTINGS_KEY })
    .catch(() => null)) as Partial<BriefSettings> | null;
  return { ...DEFAULT_BRIEF_SETTINGS, ...(v ?? {}) };
}

export async function eventsBetween(from: number, to: number): Promise<CalendarEvent[]> {
  const [raw, cals] = await Promise.all([
    api.query('calendar:events', { startMs: from, endMs: to }),
    api.query('calendar:list', undefined).catch(() => []),
  ]);
  const hidden = new Set(cals.filter((c) => !c.visible).map((c) => c.id));
  return dedupeMirroredEvents(raw.filter((e) => !hidden.has(e.calendarId))).sort(
    (a, b) => a.startMs - b.startMs,
  );
}

function eventLine(e: CalendarEvent, tz: string, mine: Set<string>): string {
  const when = e.allDay ? 'All day' : timeRange(e.startMs, e.endMs, tz);
  const people = (e.attendees ?? []).filter((p) => !mine.has(p.email.toLowerCase()));
  return (
    `- ${when}: ${e.title}` +
    (e.transparency === 'transparent' ? ' (shown as free)' : '') +
    (e.meetingUrl ? ' [video call]' : '') +
    (people.length ? ` · with ${people.map((p) => p.name || p.email).join(', ')}` : '') +
    (e.description ? `\n  Notes: ${e.description.replace(/\s+/g, ' ').slice(0, 300)}` : '')
  );
}

function when(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(ms);
}

/** The thread's last few messages as text, oldest first, marked "me" where it's ours. */
async function threadTail(
  t: ThreadSummary,
  mine: Set<string>,
  tz: string,
  count: number,
  chars: number,
): Promise<string> {
  const msgs = await api
    .query('thread:messages', { threadId: t.id })
    .catch(() => [] as MessageMeta[]);
  const tail = msgs.filter((m) => !m.draft).slice(-count);
  const rows = await Promise.all(
    tail.map(async (m) => {
      const me = mine.has((m.from?.email ?? '').toLowerCase());
      const body = await messageText(m, chars);
      const to = [...m.to, ...m.cc].length;
      return (
        `${me ? 'ME' : personName(m.from)} (${when(m.date, tz)}${to > 1 ? `, to ${to} people` : ''}): ` +
        body.text.replace(/\n{2,}/g, '\n')
      );
    }),
  );
  return `Thread "${t.subject || '(no subject)'}"\n${rows.join('\n---\n')}`;
}

const ref = (t: ThreadSummary) =>
  ({ type: 'thread', threadId: t.id, accountId: t.accountId }) as const;

/**
 * The Tasks and Projects sections, or nothing when Notion isn't connected or
 * the board can't load. Projects need the project pages too; without them
 * the brief still has its tasks.
 */
async function gatherTasks(
  now: number,
  since: number,
): Promise<{ tasks?: BriefTasks; projects?: ProjectLine[] }> {
  if (!useKanban.getState().configured) return {};
  const [board, pages] = await Promise.all([
    loadBoard().catch(() => null),
    api.query('notion:projects', undefined).catch(() => []),
  ]);
  if (!board) return {};
  const me =
    ((await api.query('settings:get', { key: 'aiNotionAssignee' }).catch(() => '')) as string) ||
    useUi.getState().userName ||
    '';
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const tasks = briefTasks(board, me, now, since, today.getTime());
  const projects = pages.length ? projectLines(pages, board, me, now, today.getTime()) : undefined;
  return { tasks, projects };
}

/** `since`: when the last brief was made, for "new since yesterday" tasks. */
export async function makeBrief(now = Date.now(), since = now - DAY): Promise<Brief> {
  const settings = await loadBriefSettings();
  const tz = settings.timeZone;
  const dayStart = zonedDayStart(now, tz);
  const mine = await myAddresses();

  const [events, inbox, sent, notion] = await Promise.all([
    eventsBetween(dayStart, dayStart + 2 * DAY),
    api.query('threads:list', { view: 'inbox', limit: 150, offset: 0 }),
    api.query('threads:list', { view: 'sent', limit: 60, offset: 0 }).catch(() => []),
    gatherTasks(now, since),
  ]);
  const today = events.filter((e) => e.startMs < dayStart + DAY && e.endMs > dayStart);
  const tomorrow = events.filter((e) => e.startMs >= dayStart + DAY);
  const shape = dayShape(today, dayStart);

  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  const add = (c: Candidate, key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(c);
  };

  // 1. Asked and not answered: someone else wrote last, in the last week.
  const waiting = inbox
    .filter(
      (t) =>
        t.category === 'personal' &&
        !t.hasDraft &&
        (t.lastInboundDate ?? 0) >= t.lastMessageDate - 60_000 &&
        now - (t.lastInboundDate ?? 0) < 7 * DAY,
    )
    .slice(0, 10);
  // 2. Recent threads I'm on where the last word is someone else's: may have closed on their own.
  const recent = inbox
    .filter(
      (t) =>
        t.category === 'personal' &&
        now - t.lastMessageDate < 36 * HOUR &&
        (t.fromEmails ?? []).some((e) => mine.has(e.toLowerCase())) &&
        !waiting.includes(t),
    )
    .slice(0, 6);
  // 3. My asks with no reply yet: I wrote last, 1–7 days ago.
  const asks = sent
    .filter(
      (t) =>
        (t.lastInboundDate ?? 0) < t.lastMessageDate &&
        now - t.lastMessageDate > 20 * HOUR &&
        now - t.lastMessageDate < 7 * DAY,
    )
    .slice(0, 6);

  const tails = await Promise.all([
    ...waiting.map((t) => threadTail(t, mine, tz, 3, 900)),
    ...recent.map((t) => threadTail(t, mine, tz, 3, 600)),
    ...asks.map((t) => threadTail(t, mine, tz, 2, 600)),
  ]);
  let i = 0;
  for (const t of waiting)
    add(
      { id: `r${i}`, kind: 'reply', context: `Unanswered mail. ${tails[i++]}`, ref: ref(t) },
      t.id,
    );
  for (const [j, t] of recent.entries())
    add(
      { id: `c${j}`, kind: 'recent', context: `Recent thread I'm on. ${tails[i++]}`, ref: ref(t) },
      t.id,
    );
  for (const [j, t] of asks.entries())
    add(
      {
        id: `s${j}`,
        kind: 'sent',
        context: `I wrote last, no answer yet. ${tails[i++]}`,
        ref: ref(t),
      },
      t.id,
    );

  // 4. Tomorrow's meetings: what's open on each, from the last week of mail.
  const prep = tomorrow.filter(isMeeting).slice(0, 4);
  const prepCtx = await Promise.all(
    prep.map(async (e) => {
      const terms = keywords(e.title).slice(0, 3).join(' ');
      const hits = terms
        ? await api
            .query('search:threads', { query: terms, limit: 6 })
            .catch(() => [] as ThreadSummary[])
        : [];
      const lines = hits
        .filter((t) => now - t.lastMessageDate < 7 * DAY)
        .slice(0, 3)
        .map(
          (t) =>
            `  · "${t.subject}" (${personName(t.lastInboundFrom ?? t.participants[0])}, ${when(t.lastMessageDate, tz)}): ${t.snippet}`,
        );
      return `Tomorrow's meeting:\n${eventLine(e, tz, mine)}\nRecent mail on it:\n${lines.join('\n') || '  (none found)'}`;
    }),
  );
  prep.forEach((e, j) =>
    add(
      {
        id: `m${j}`,
        kind: 'prep',
        context: prepCtx[j]!,
        ref: {
          type: 'event',
          eventId: e.id,
          startMs: e.startMs,
          endMs: e.endMs,
          title: e.title,
          attendees: e.attendees,
          description: e.description?.slice(0, 2000),
          editable: e.source !== 'notion',
        },
      },
      e.id,
    ),
  );
  // Today's events can be linked too ("on your calendar").
  today
    .filter((e) => !e.allDay)
    .slice(0, 8)
    .forEach((e, j) =>
      add(
        {
          id: `e${j}`,
          kind: 'prep',
          context: `Today's event:\n${eventLine(e, tz, mine)}`,
          ref: {
            type: 'event',
            eventId: e.id,
            startMs: e.startMs,
            endMs: e.endMs,
            title: e.title,
            attendees: e.attendees,
            editable: e.source !== 'notion',
          },
        },
        e.id,
      ),
    );

  const line = dateLine(now, tz);
  const name = useUi.getState().userName?.split(/\s+/)[0] || 'there';
  const raw = await askJson<RawBrief>(
    briefPrompt({
      name,
      settings,
      now,
      dateLine: line,
      kind: shape.kind,
      today: today.map((e) => eventLine(e, tz, mine)).join('\n'),
      tomorrow: tomorrow.map((e) => eventLine(e, tz, mine)).join('\n'),
      candidates,
    }),
    BRIEF_SYSTEM,
  );
  const brief = checkBrief(
    raw,
    candidates,
    { version: BRIEF_VERSION, day: dayKey(now), madeAt: now, dateLine: line, shape },
    fallbackActs(dayStart, tz),
  );
  return { ...brief, ...notion };
}

function fallbackActs(dayStart: number, tz: string) {
  return [
    { range: timeRange(dayStart + 9 * HOUR, dayStart + 12 * HOUR, tz), text: 'The morning.' },
    { range: timeRange(dayStart + 12 * HOUR, dayStart + 15 * HOUR, tz), text: 'Midday.' },
    {
      range: `${timeRange(dayStart + 15 * HOUR, dayStart + 16 * HOUR, tz).split(' – ')[0]} PM onward`,
      text: 'The rest of the day.',
    },
  ];
}
