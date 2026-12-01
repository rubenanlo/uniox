import type { CalendarEvent } from '@app/shared';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { expandEvent } from '../lib/rrule';
import { notesForEvent, pruneNotes, type ExistingMeeting, type MeetingNote } from '../lib/meetingNotes';

export { notesForEvent, pruneNotes, type ExistingMeeting, type MeetingNote };

/**
 * When an email proposes talking about something and the user already has a
 * meeting with the sender coming up, the chat points to that meeting instead
 * of offering new times, and keeps the topic as a note on it. Home's meeting
 * prep reads those notes back ("To discuss"). Notes live in settings so the
 * ⌥⌘N island and the main window share them.
 */

const SETTING = 'meetingNotes';
const DAY_MS = 86_400_000;
/** How far ahead a meeting with the sender counts as "already planned". */
export const MEETING_LOOKAHEAD_DAYS = 14;

/**
 * The next meeting with any of `emails` in the coming two weeks, preferring
 * one on `namedDays` (local midnights). All-day events, out-of-office blocks
 * and meetings already over don't count.
 */
export async function findMeetingWith(
  emails: string[],
  namedDays: number[] = [],
  now = Date.now(),
): Promise<ExistingMeeting | null> {
  const wanted = new Set(emails.map((e) => e.toLowerCase()).filter(Boolean));
  if (!wanted.size) return null;
  const endMs = now + MEETING_LOOKAHEAD_DAYS * DAY_MS;
  // Own calendars only: a colleague's shared calendar lists their meetings, not yours.
  const events = await api.query('calendar:busy', { startMs: now, endMs }).catch(() => [] as CalendarEvent[]);
  const meetings = events
    .flatMap((e) => expandEvent(e, now, endMs))
    .filter(
      (e) =>
        !e.allDay &&
        e.eventType !== 'outOfOffice' &&
        e.endMs > now &&
        (e.attendees ?? []).some((a) => wanted.has(a.email.toLowerCase())),
    )
    .sort((a, b) => a.startMs - b.startMs);
  if (!meetings.length) return null;
  const dayOf = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  const named = new Set(namedDays);
  const pick = meetings.find((e) => named.has(dayOf(e.startMs))) ?? meetings[0]!;
  return {
    eventId: pick.id,
    title: pick.title || 'Meeting',
    startMs: pick.startMs,
    endMs: pick.endMs,
    meetingUrl: pick.meetingUrl,
    onNamedDay: named.has(dayOf(pick.startMs)),
  };
}

export async function loadMeetingNotes(): Promise<MeetingNote[]> {
  try {
    const v = await api.query('settings:get', { key: SETTING });
    return Array.isArray(v) ? (v as MeetingNote[]) : [];
  } catch {
    return [];
  }
}

/** Save (or replace) the note from one email. */
export async function addMeetingNote(note: MeetingNote): Promise<void> {
  const notes = (await loadMeetingNotes()).filter((n) => n.id !== note.id);
  await api.command('settings:set', { key: SETTING, value: pruneNotes([note, ...notes]) });
}

export async function removeMeetingNote(id: string): Promise<void> {
  const notes = await loadMeetingNotes();
  await api.command('settings:set', { key: SETTING, value: notes.filter((n) => n.id !== id) });
}

/** Live notes for a meeting: loaded on mount and whenever the window regains focus. */
export function useMeetingNotes(event: { eventId: string; title: string; startMs: number }): {
  notes: MeetingNote[];
  remove: (id: string) => void;
} {
  const [all, setAll] = useState<MeetingNote[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => void loadMeetingNotes().then((n) => live && setAll(n));
    load();
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, []);
  return {
    notes: notesForEvent(all, event),
    remove: (id) => {
      setAll((n) => n.filter((x) => x.id !== id));
      void removeMeetingNote(id);
    },
  };
}
