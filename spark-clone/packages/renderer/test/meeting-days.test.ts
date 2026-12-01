import { describe, expect, it } from 'vitest';
import { daysPhrase, describeDays, isoDay, mentionedMeetingDays, parseIsoDays } from '../src/lib/meetingDays';
import { parseReplyIdeas } from '../src/lib/quickReply';
import { looksLikeAvailabilityAsk, parseAvailabilityAsk } from '../src/lib/availability';
import { notesForEvent, pruneNotes, type MeetingNote } from '../src/lib/meetingNotes';

// Tuesday 1 December 2026, 14:14 local.
const SENT = new Date(2026, 11, 1, 14, 14).getTime();
const day = (m: number, d: number) => new Date(2026, m, d).getTime();
const iso = (days: number[]) => days.map(isoDay);

describe('mentionedMeetingDays', () => {
  it('reads "on Friday" as the coming Friday and skips deadlines', () => {
    const text =
      'Aline gave them a deadline until December 15th to let us know. ' +
      "Let's talk about it on Friday, sorry I'm too swamped today.";
    expect(iso(mentionedMeetingDays(text, SENT, SENT))).toEqual(['2026-12-04']);
  });

  it('reads tomorrow, next week and explicit dates introduced with "on"', () => {
    expect(iso(mentionedMeetingDays('Can we chat tomorrow?', SENT, SENT))).toEqual(['2026-12-02']);
    expect(iso(mentionedMeetingDays("Let's meet next week", SENT, SENT))).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
    ]);
    expect(iso(mentionedMeetingDays('Could we talk on Dec 15?', SENT, SENT))).toEqual(['2026-12-15']);
    expect(iso(mentionedMeetingDays('Free on the 9th of December?', SENT, SENT))).toEqual(['2026-12-09']);
    expect(mentionedMeetingDays('Please send it by December 15th.', SENT, SENT)).toEqual([]);
  });

  it('reads Spanish weekdays and leaves out days already past', () => {
    expect(iso(mentionedMeetingDays('¿Hablamos el viernes?', SENT, SENT))).toEqual(['2026-12-04']);
    expect(mentionedMeetingDays('¿Hablamos el viernes por la mañana?', SENT, day(11, 6))).toEqual([]);
  });

  it('ignores bare short words that only look like days', () => {
    expect(mentionedMeetingDays('The sun was out, see you soon', SENT, SENT)).toEqual([]);
  });
});

describe('parseIsoDays', () => {
  it('keeps valid upcoming dates, sorted and deduped', () => {
    expect(parseIsoDays(['2026-12-04', '2026-12-04', '2026-11-30', '2026-02-31', 'Friday', 3], SENT)).toEqual([
      day(11, 4),
    ]);
    expect(parseIsoDays(undefined, SENT)).toEqual([]);
  });
});

describe('describeDays', () => {
  it('names a day within the week, a full week as "next week", else dates', () => {
    expect(describeDays([day(11, 4)], SENT)).toBe('Friday');
    expect(daysPhrase([day(11, 4)], SENT)).toBe('on Friday');
    expect(daysPhrase([7, 8, 9, 10, 11].map((d) => day(11, d)), SENT)).toBe('next week');
    expect(describeDays([day(11, 3), day(11, 4)], SENT)).toBe('Thursday or Friday');
  });
});

describe('assistant reads', () => {
  it('parses meeting days and topic from the first read', () => {
    const r = parseReplyIdeas(
      '{"summary":"x","meetingMinutes":30,"meetingDays":["2026-12-04","soon"],"meetingTopic":" Observer status updates "}',
    );
    expect(r.meetingDays).toEqual(['2026-12-04']);
    expect(r.meetingTopic).toBe('Observer status updates');
  });

  it('parses days and topic from the availability check', () => {
    const a = parseAvailabilityAsk('{"asks":true,"durationMinutes":30,"days":["2026-12-04"],"topic":"Observers"}');
    expect(a.days).toEqual(['2026-12-04']);
    expect(a.topic).toBe('Observers');
  });

  it('flags "let\'s talk about it" for the availability check', () => {
    expect(looksLikeAvailabilityAsk("Let's talk about it on Friday")).toBe(true);
    expect(looksLikeAvailabilityAsk('¿Hablamos el viernes?')).toBe(true);
  });
});

describe('meeting notes', () => {
  const note = (over: Partial<MeetingNote>): MeetingNote => ({
    id: 'm1',
    threadId: 't1',
    topic: 'Observer status',
    who: 'Julia',
    email: 'julia@example.org',
    subject: 'Blog title',
    savedAt: SENT,
    eventId: 'e1',
    title: 'Weekly sync',
    startMs: day(11, 4) + 10 * 3_600_000,
    ...over,
  });

  it('matches by event id, or by title and start for the same invite on another calendar', () => {
    const notes = [note({}), note({ id: 'm2', eventId: 'other-cal' }), note({ id: 'm3', eventId: 'x', title: 'Else' })];
    const found = notesForEvent(notes, { eventId: 'e1', title: 'Weekly sync', startMs: day(11, 4) + 10 * 3_600_000 });
    expect(found.map((n) => n.id)).toEqual(['m1', 'm2']);
  });

  it('drops notes for meetings long past', () => {
    expect(pruneNotes([note({}), note({ id: 'old', startMs: SENT - 5 * 86_400_000 })], SENT).map((n) => n.id)).toEqual([
      'm1',
    ]);
  });
});
