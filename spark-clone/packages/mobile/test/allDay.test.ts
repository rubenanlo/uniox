import { describe, expect, it } from 'vitest';
import { toEvent, utcDateToLocal } from '../src/data/supabase';

const row = (start: string, end: string, allDay: boolean) =>
  ({
    id: 'e1',
    account_id: 'a',
    calendar_id: 'c',
    calendar_name: 'Main',
    title: 'Birthday',
    start_ms: Date.parse(start),
    end_ms: Date.parse(end),
    all_day: allDay,
    color: '#000',
    attendees: [],
    organizer: null,
    my_answer: null,
    free: true,
  }) as unknown as Parameters<typeof toEvent>[0];

describe('all-day events', () => {
  it('keep their calendar date at local midnight', () => {
    expect(utcDateToLocal(Date.parse('2026-12-11T00:00:00Z'))).toBe(new Date(2026, 11, 11).getTime());
  });

  it('cover only their own day, not the next one', () => {
    const e = toEvent(row('2026-12-11T00:00:00Z', '2026-12-12T00:00:00Z', true));
    expect(e.startMs).toBe(new Date(2026, 11, 11).getTime());
    expect(e.endMs).toBe(new Date(2026, 11, 12).getTime());
    const dec12 = new Date(2026, 11, 12).getTime();
    expect(e.startMs < dec12 + 86_400_000 && e.endMs > dec12).toBe(false);
  });

  it('leave timed events alone', () => {
    const e = toEvent(row('2026-12-11T09:30:00Z', '2026-12-11T10:00:00Z', false));
    expect(e.startMs).toBe(Date.parse('2026-12-11T09:30:00Z'));
  });
});
