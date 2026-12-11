/**
 * Topics saved from email for an upcoming meeting with the sender (see
 * state/meetingNotes.ts). Pure helpers, so they can be unit-tested.
 */

const DAY_MS = 86_400_000;
const MAX_NOTES = 200;

/** A meeting already on the calendar with the email's sender. */
export interface ExistingMeeting {
  eventId: string;
  title: string;
  startMs: number;
  endMs: number;
  meetingUrl?: string;
  /** It falls on a day the email named ("Friday"). */
  onNamedDay: boolean;
  /** Which of the asked-about people are invited to it (lower-case emails). */
  with?: string[];
}

/** A topic to raise at a meeting, saved from an email. */
export interface MeetingNote {
  /** The email it came from (one note per email). */
  id: string;
  threadId: string;
  topic: string;
  /** Who raised it: name, else address. */
  who: string;
  email: string;
  subject: string;
  savedAt: number;
  /** The meeting it is for. Same invite on two calendars: matched by title and start too. */
  eventId: string;
  title: string;
  startMs: number;
}

/** Keep notes for meetings that haven't long passed, newest saved first, capped. */
export function pruneNotes(notes: MeetingNote[], now = Date.now()): MeetingNote[] {
  return notes
    .filter((n) => n.startMs > now - 2 * DAY_MS)
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, MAX_NOTES);
}

/** The notes for one meeting, oldest first. */
export function notesForEvent(
  notes: MeetingNote[],
  event: { eventId: string; title: string; startMs: number },
): MeetingNote[] {
  return notes
    .filter(
      (n) => n.eventId === event.eventId || (n.startMs === event.startMs && n.title === event.title),
    )
    .sort((a, b) => a.savedAt - b.savedAt);
}
