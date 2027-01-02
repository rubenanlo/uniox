// deno test --sloppy-imports supabase/functions/_shared/reminders_test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { dueReminders, startsIn } from './reminders.ts';
import { popupMinutes } from './mailsync.ts';

const T0 = Date.parse('2027-01-05T10:00:00Z');
const ev = (over: Record<string, unknown> = {}) => ({
  id: 'a:cal:1',
  account_id: 'a',
  calendar_id: 'cal',
  title: 'Standup',
  start_ms: T0,
  end_ms: T0 + 30 * 60_000,
  all_day: false,
  location: null,
  meeting_url: null,
  reminders: [10],
  ...over,
});

Deno.test('popupMinutes: calendar defaults unless the event overrides them', () => {
  const defs = [{ method: 'popup', minutes: 10 }, { method: 'email', minutes: 60 }];
  assertEquals(popupMinutes({ reminders: { useDefault: true } }, defs), [10]);
  assertEquals(popupMinutes({}, defs), [10]);
  assertEquals(
    popupMinutes({ reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }, { method: 'popup', minutes: 5 }] } }, defs),
    [5, 30],
  );
  assertEquals(popupMinutes({ reminders: { useDefault: false } }, defs), []);
});

Deno.test('dueReminders: fires from the reminder time for 10 minutes', () => {
  assertEquals(dueReminders([ev()], T0 - 11 * 60_000).length, 0);
  assertEquals(dueReminders([ev()], T0 - 10 * 60_000).length, 1);
  assertEquals(dueReminders([ev()], T0 - 1 * 60_000).length, 1);
  assertEquals(dueReminders([ev()], T0).length, 0);
  assertEquals(dueReminders([ev({ reminders: [0] })], T0 + 60_000).length, 1);
  assertEquals(dueReminders([ev({ reminders: [] })], T0 - 5 * 60_000).length, 0);
});

Deno.test('dueReminders: one reminder per meeting across mirrors and accounts', () => {
  const rows = [
    ev(),
    ev({ id: 'b:cal2:1', account_id: 'b', calendar_id: 'cal2' }),
    ev({ id: 'b:cal3:9', account_id: 'b', calendar_id: 'cal3', title: 'Busy' }),
  ];
  const due = dueReminders(rows, T0 - 5 * 60_000);
  assertEquals(due.length, 1);
  assertEquals(due[0]!.event.title, 'Standup');
});

Deno.test('dueReminders: skips accounts set to Off', () => {
  assertEquals(dueReminders([ev()], T0 - 5 * 60_000, new Set(['a'])).length, 0);
});

Deno.test('startsIn', () => {
  assertEquals(startsIn(T0, T0 - 10 * 60_000), 'In 10 min');
  assertEquals(startsIn(T0, T0 - 90 * 60_000), 'In 1 h 30 min');
  assertEquals(startsIn(T0, T0), 'Now');
  assertEquals(startsIn(T0, T0 - 2 * 86_400_000), '');
});
