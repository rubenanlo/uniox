import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import { dedupeMirroredEvents } from '../../../packages/shared/src/eventDedupe.ts';
import { pushToUser } from './push.ts';
import { inviteWhen, type NotifySettings } from './mailsync.ts';

/** How late a reminder may still go out (a slow sync run, a calendar change just before). */
const GRACE_MS = 10 * 60_000;
/** Reminders further ahead than this are not looked at (Google allows up to 4 weeks). */
const MAX_LEAD_MS = 8 * 86_400_000;

type EventRow = {
  id: string;
  account_id: string;
  calendar_id: string;
  title: string;
  start_ms: number;
  end_ms: number;
  all_day: boolean;
  location: string | null;
  meeting_url: string | null;
  reminders: number[] | null;
};

export type DueReminder = { event: EventRow; minutes: number; key: string };

/**
 * The reminders whose time has come, once per meeting: a "Busy" mirror or the
 * same invite in two calendars counts once, like the calendar shows it.
 */
export function dueReminders(rows: EventRow[], now: number, skipAccounts: Set<string> = new Set()): DueReminder[] {
  const shaped = rows.map((r) => ({
    ...r,
    startMs: Number(r.start_ms),
    endMs: Number(r.end_ms),
    allDay: r.all_day,
    calendarId: r.calendar_id,
  }));
  const out: DueReminder[] = [];
  for (const e of dedupeMirroredEvents(shaped)) {
    if (e.allDay || skipAccounts.has(e.account_id)) continue;
    for (const m of e.reminders ?? []) {
      const at = e.startMs - m * 60_000;
      if (now < at || now >= at + GRACE_MS || now >= e.endMs) continue;
      const key = `${e.startMs}:${e.endMs}:${e.title.trim().toLowerCase()}:${m}`;
      out.push({ event: e, minutes: m, key });
    }
  }
  return out;
}

/** "in 10 min", "in 1 h 30 min", "now": the real time left, not the nominal reminder. */
export function startsIn(startMs: number, now: number): string {
  const min = Math.round((startMs - now) / 60_000);
  if (min <= 0) return 'Now';
  if (min < 60) return `In ${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  if (h < 24) return `In ${h} h${rest ? ` ${rest} min` : ''}`;
  return '';
}

/** Pushes every meeting reminder now due for these users. */
export async function sendMeetingReminders(db: SupabaseClient, userIds: string[], now = Date.now()): Promise<number> {
  let sent = 0;
  for (const userId of userIds) {
    try {
      const { data: st } = await db.from('settings').select('data').eq('user_id', userId).maybeSingle();
      const s = (st?.data ?? {}) as NotifySettings;
      if (s.pushEnabled === false || s.notifyMeetings === false) continue;
      const off = new Set(Object.entries(s.notifyLevels ?? {}).filter(([, l]) => l === 'off').map(([id]) => id));
      const { data: rows, error } = await db
        .from('events')
        .select('id, account_id, calendar_id, title, start_ms, end_ms, all_day, location, meeting_url, reminders')
        .eq('user_id', userId)
        .eq('all_day', false)
        .gte('start_ms', now - GRACE_MS)
        .lte('start_ms', now + MAX_LEAD_MS);
      if (error) throw new Error(error.message);
      const due = dueReminders((rows ?? []) as EventRow[], now, off);
      if (!due.length) continue;
      // Claim first: two overlapping runs never push the same reminder twice.
      const { data: claimed } = await db
        .from('reminders_sent')
        .upsert(due.map((d) => ({ user_id: userId, key: d.key })), { onConflict: 'user_id,key', ignoreDuplicates: true })
        .select('key');
      const mine = new Set((claimed ?? []).map((c) => c.key as string));
      // Several reminders of one meeting due together (a late run): send the nearest one.
      const byEvent = new Map<string, DueReminder>();
      for (const d of due) {
        if (!mine.has(d.key)) continue;
        const prev = byEvent.get(d.event.id);
        if (!prev || d.minutes < prev.minutes) byEvent.set(d.event.id, d);
      }
      for (const { event: e } of byEvent.values()) {
        const when = inviteWhen({ startMs: Number(e.start_ms), endMs: Number(e.end_ms) }, s.timeZone);
        const lead = startsIn(Number(e.start_ms), now);
        const where = e.meeting_url ? 'Video call' : e.location;
        await pushToUser(db, userId, {
          title: lead ? `${lead} · ${e.title}` : e.title,
          body: [when, where].filter(Boolean).join('\n').slice(0, 180),
          url: `/#/calendar?event=${encodeURIComponent(e.id)}`,
          tag: `meeting:${e.id}`,
        });
        sent++;
      }
    } catch (err) {
      console.error('meeting reminders failed', userId, err);
    }
  }
  // Forget old claims now and then.
  if (new Date(now).getUTCMinutes() === 0) {
    await db.from('reminders_sent').delete().lt('sent_at', new Date(now - 2 * 86_400_000).toISOString());
  }
  return sent;
}
