import { describe, expect, it, vi } from 'vitest';

const events: unknown[] = [];
vi.mock('../src/lib/api', () => ({
  api: { query: vi.fn(async () => events), command: vi.fn() },
}));

const { findMeetingWith } = await import('../src/state/meetingNotes');

const DAY = 86_400_000;
const now = new Date(2026, 11, 11, 10).getTime();
const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
const ev = (id: string, startMs: number, who: string[]) => ({
  id,
  title: id,
  startMs,
  endMs: startMs + 3_600_000,
  allDay: false,
  attendees: [{ email: 'me@org.org' }, ...who.map((email) => ({ email }))],
});

describe('findMeetingWith across a thread', () => {
  it('prefers the meeting with most of the people, even weeks ahead when the thread names those days', async () => {
    const crashCourse = now + 33 * DAY; // 13 January
    events.splice(0, events.length,
      ev('1:1 with Maria', now + 2 * DAY, ['maria@org.org']),
      ev('Crash course', crashCourse, ['maria@org.org', 'isabela@org.org', 'giovanni@org.org']),
    );
    const people = ['giovanni@org.org', 'isabela@org.org', 'maria@org.org', 'andrija@org.org'];
    const named = [midnight(now + 32 * DAY), midnight(crashCourse)];
    const m = await findMeetingWith(people, named, now);
    expect(m?.title).toBe('Crash course');
    expect(m?.onNamedDay).toBe(true);
    expect(m?.with?.sort()).toEqual(['giovanni@org.org', 'isabela@org.org', 'maria@org.org']);
  });

  it('counts a meeting with just one of them', async () => {
    events.splice(0, events.length, ev('1:1 with Maria', now + 2 * DAY, ['maria@org.org']));
    const m = await findMeetingWith(['giovanni@org.org', 'maria@org.org'], [], now);
    expect(m?.title).toBe('1:1 with Maria');
    expect(m?.with).toEqual(['maria@org.org']);
  });

  it('finds nothing with people who are not invited', async () => {
    events.splice(0, events.length, ev('Other', now + DAY, ['x@org.org']));
    expect(await findMeetingWith(['maria@org.org'], [], now)).toBeNull();
  });
});
