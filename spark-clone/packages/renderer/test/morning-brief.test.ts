import { describe, expect, it } from 'vitest';
import {
  classifyDay,
  dateLine,
  dayShape,
  isHoldTitle,
  timeRange,
  zonedDayStart,
  type BriefEvent,
} from '../src/lib/brief/shape';
import {
  briefPrompt,
  checkBrief,
  draftAsk,
  itemAction,
  withAgenda,
  type Candidate,
} from '../src/lib/brief/compose';

const TZ = 'Europe/Paris';
// Tuesday 15 Dec 2026, 09:41 in Paris (UTC+1).
const NOW = Date.UTC(2026, 11, 15, 8, 41);
const DAY0 = Date.UTC(2026, 11, 14, 23, 0); // Paris midnight
const H = 3_600_000;
const at = (h: number) => DAY0 + h * H;
const ppl = [{ name: 'Aline', email: 'aline@example.org' }];
const meet = (
  id: string,
  from: number,
  to: number,
  extra: Partial<BriefEvent> = {},
): BriefEvent => ({
  id,
  title: id,
  startMs: at(from),
  endMs: at(to),
  attendees: ppl,
  ...extra,
});

describe('time zone helpers', () => {
  it('finds midnight in the home time zone', () => {
    expect(zonedDayStart(NOW, TZ)).toBe(DAY0);
    expect(zonedDayStart(NOW, 'America/New_York')).toBe(Date.UTC(2026, 11, 15, 5, 0));
  });
  it('handles a DST morning', () => {
    // 29 Mar 2026: Paris jumps from +1 to +2 at 02:00; midnight is still +1.
    expect(zonedDayStart(Date.UTC(2026, 2, 29, 10, 0), TZ)).toBe(Date.UTC(2026, 2, 28, 23, 0));
  });
  it('writes the date line like the skill', () => {
    expect(dateLine(NOW, TZ)).toBe('Tuesday · December 15 2026');
  });
  it('writes ranges with AM/PM on the trailing time, and both when crossing noon', () => {
    expect(timeRange(at(9), at(12), TZ)).toBe('9 AM – 12 PM');
    expect(timeRange(at(12), at(13), TZ)).toBe('12 – 1 PM');
    expect(timeRange(at(9.5), at(13), TZ)).toBe('9:30 AM – 1 PM');
    expect(timeRange(at(13), at(15.5), TZ)).toBe('1 – 3:30 PM');
  });
});

describe('classifyDay', () => {
  it('is open with no meetings or one short one', () => {
    expect(classifyDay([])).toBe('open');
    expect(classifyDay([meet('a', 12, 13)])).toBe('open');
  });
  it('ignores holds, free blocks and solo blocks', () => {
    expect(
      classifyDay([
        meet('Busy', 11, 18),
        meet('x', 9, 17, { transparency: 'transparent' }),
        meet('Lunch', 12, 13, { attendees: [] }),
      ]),
    ).toBe('open');
    expect(isHoldTitle('Busy')).toBe(true);
    expect(isHoldTitle('Business review')).toBe(false);
  });
  it('is heavy at 5 hours or a cluster of three', () => {
    expect(classifyDay([meet('a', 9, 12), meet('b', 13, 15)])).toBe('heavy');
    expect(classifyDay([meet('a', 10, 10.5), meet('b', 10.5, 11), meet('c', 11.25, 12)])).toBe(
      'heavy',
    );
  });
  it('is normal in between', () => {
    expect(classifyDay([meet('a', 10, 11), meet('b', 15, 16)])).toBe('normal');
  });
});

describe('dayShape', () => {
  it('draws one stroke edge to edge with a dot per event, holds in grey', () => {
    const s = dayShape([meet('Busy', 11, 12), meet('Lunch', 12, 13)], DAY0);
    expect(s.path.startsWith('M0.0 ')).toBe(true);
    expect(s.path.split(' L')).toHaveLength(85);
    expect(s.dots.map((d) => d.grey)).toEqual([true, false]);
    expect(s.motifs[0]).toBe('sun');
  });
  it('marks overlapping meetings hollow and keeps the sun to one act', () => {
    const s = dayShape([meet('a', 9, 10), meet('b', 9.5, 10.5)], DAY0);
    expect(s.dots.every((d) => d.hollow)).toBe(true);
    expect(s.motifs.filter((m) => m === 'sun')).toHaveLength(1);
  });
  it('a late finish gets the moon', () => {
    expect(dayShape([meet('a', 19, 21)], DAY0).motifs[2]).toBe('moon');
  });
});

describe('checkBrief', () => {
  const cands: Candidate[] = [
    {
      id: 'r0',
      kind: 'reply',
      context: '',
      ref: { type: 'thread', threadId: 't1', accountId: 'a' },
    },
    {
      id: 'm0',
      kind: 'prep',
      context: '',
      ref: { type: 'event', eventId: 'e1', startMs: 0, endMs: 1, title: 'Catch-up' },
    },
  ];
  const base = { day: '2026-12-15', madeAt: NOW, dateLine: 'x', shape: dayShape([], DAY0) };
  const acts = [
    { range: 'a', text: 'a' },
    { range: 'b', text: 'b' },
    { range: 'c', text: 'c' },
  ];

  it('keeps only items that point at real candidates, once each', () => {
    const b = checkBrief(
      {
        headline: 'The day is yours — Ruben.',
        acts,
        needs: [
          {
            id: 'r0',
            title: 'Reply to Alyson',
            text: 'Alyson asked in email last night.',
            source: 'in email last night',
            action: 'reply',
          },
          { id: 'zz', title: 'Made up', text: 'Nope.' },
          { id: 'r0', title: 'Twice', text: 'Again.' },
          {
            id: 'm0',
            title: 'Agenda',
            text: 'Tomorrow.',
            source: 'on your calendar',
            action: 'reply',
          },
        ],
        resolved: [{ id: 'r0', title: 'Dup', text: 'Dup.' }],
      },
      cands,
      base,
      acts,
    );
    expect(b.headline).toBe('The day is yours, Ruben.');
    expect(b.needs.map((n) => n.title)).toEqual(['Reply to Alyson', 'Agenda']);
    expect(b.needs[0]!.action).toBe('reply');
    expect(b.needs[0]!.source).toBe('in email last night');
    // A source not in the sentence is dropped; an event always gets prep.
    expect(b.needs[1]!.source).toBe('');
    expect(b.needs[1]!.action).toBe('prep');
    expect(b.resolved).toEqual([]);
  });

  it('falls back to plain acts and refuses an empty headline', () => {
    const b = checkBrief({ headline: 'Hi', acts: [{ range: 'x', text: 'y' }] }, cands, base, acts);
    expect(b.acts).toBe(acts);
    expect(() => checkBrief({ headline: '' }, cands, base, acts)).toThrow();
  });

  it('puts the settings and candidates in the prompt', () => {
    const p = briefPrompt({
      name: 'Ruben',
      settings: { language: 'English', role: 'Engineering', timeZone: TZ },
      now: NOW,
      dateLine: 'Tuesday · December 15 2026',
      kind: 'open',
      today: '- 12 – 1 PM: Lunch',
      tomorrow: '',
      candidates: cands,
    });
    expect(p).toContain('Write the brief in English');
    expect(p).toContain('Their role: Engineering');
    expect(p).toContain('OPEN');
    expect(p).toContain('=== [r0]');
    expect(p).toContain('9:41 AM');
  });
});

describe('brief buttons', () => {
  const thread = (kind: Candidate['kind']): Candidate => ({
    id: 'x',
    kind,
    context: '',
    ref: { type: 'thread', threadId: 't', accountId: 'a' },
  });
  const event: Candidate = {
    id: 'e',
    kind: 'prep',
    context: '',
    ref: { type: 'event', eventId: 'e', startMs: 0, endMs: 1, title: 'Sync' },
  };

  it('turns a reply on my own unanswered ask into a nudge', () => {
    expect(itemAction('reply', thread('sent'))).toBe('nudge');
    expect(itemAction('nudge', thread('sent'))).toBe('nudge');
    expect(itemAction('nudge', thread('reply'))).toBe('reply');
    expect(itemAction('reply', thread('reply'))).toBe('reply');
    expect(itemAction('open', thread('sent'))).toBe('nudge');
    expect(itemAction('open', thread('reply'))).toBe('reply');
  });

  it('gives events prep and threads a reply, whatever the model said', () => {
    expect(itemAction('prep', event)).toBe('prep');
    expect(itemAction('open', event)).toBe('prep');
    expect(itemAction('prep', thread('reply'))).toBe('reply');
  });

  it('asks for a nudge or a reply grounded in the brief', () => {
    const item = { title: 'Limits note', text: 'Nobody replied on Monday.' };
    expect(draftAsk('nudge', item)).toMatch(/follow-up to my own last message/);
    expect(draftAsk('reply', item)).toMatch(/reply to the latest message/);
    expect(draftAsk('reply', item)).toContain('Limits note: Nobody replied on Monday.');
  });

  it('adds the agenda to a plain description, replacing one added before', () => {
    const once = withAgenda('Weekly sync.', ['Limits', 'Owners']);
    expect(once).toBe('Weekly sync.\n\nAgenda\n1. Limits\n2. Owners');
    expect(withAgenda(once, ['Only this'])).toBe('Weekly sync.\n\nAgenda\n1. Only this');
    expect(withAgenda(undefined, ['A'])).toBe('Agenda\n1. A');
  });

  it('adds the agenda as HTML to an HTML description', () => {
    const once = withAgenda('<p>Join on Meet</p>', ['Limits', 'Owners']);
    expect(once).toBe('<p>Join on Meet</p><p><b>Agenda</b><br>1. Limits<br>2. Owners</p>');
    expect(withAgenda(once, ['Next'])).toBe('<p>Join on Meet</p><p><b>Agenda</b><br>1. Next</p>');
  });
});
