import { describe, expect, it } from 'vitest';
import type { ThreadSummary } from '@app/shared';
import {
  agendaKey,
  agendaLines,
  applyChanges,
  previousInSeries,
  pruneAgendas,
  rememberTopic,
  scoreThreads,
  subjectKey,
  topicKey,
  type MeetingAgenda,
} from '../src/lib/agendas/agenda';
import { withAgenda, withoutAgenda } from '../src/lib/brief/compose';

const DAY = 86_400_000;

function thread(
  id: string,
  subject: string,
  from: string,
  extra: Partial<ThreadSummary> = {},
): ThreadSummary {
  return {
    id,
    accountId: 'a',
    subject,
    participants: [{ name: '', email: from }],
    fromEmails: [from],
    lastMessageDate: 1_000,
    snippet: '',
    messageCount: 1,
    unreadCount: 0,
    hasAttachments: false,
    pinned: false,
    category: 'primary',
    ...extra,
  } as ThreadSummary;
}

function agenda(
  eventId: string,
  title: string,
  startMs: number,
  extra: Partial<MeetingAgenda> = {},
): MeetingAgenda {
  return {
    eventId,
    title,
    startMs,
    endMs: startMs + 3_600_000,
    points: [],
    madeAt: 0,
    readUntil: 0,
    shared: false,
    asks: [],
    ...extra,
  };
}

describe('subjectKey and topicKey', () => {
  it('strips reply prefixes and punctuation', () => {
    expect(subjectKey('Re: Fwd: Just in Clime – handover!')).toBe('just in clime handover');
    expect(subjectKey('RE:  re: Budget')).toBe('budget');
  });
  it('makes the same key for titles with the same words in another order', () => {
    expect(topicKey('Website handover: Just in Clime')).toBe(
      topicKey('Just in Clime website handover'),
    );
  });
});

describe('scoreThreads', () => {
  const title = 'Just in Clime website handover';
  const guests = ['marc@clime.org'];

  it('is sure about two shared words, or one plus a guest', () => {
    const s = scoreThreads(
      [
        thread('t1', 'Website handover plan', 'ana@x.org'),
        thread('t2', 'Re: handover', 'marc@clime.org'),
      ],
      title,
      guests,
      undefined,
    );
    expect(s.map((x) => [x.thread.id, x.verdict])).toEqual([
      ['t2', 'sure'],
      ['t1', 'sure'],
    ]);
  });

  it('asks about a loose match: one word and no guest, or a guest on another subject', () => {
    const s = scoreThreads(
      [
        thread('t1', 'New website colours', 'ana@x.org'),
        thread('t2', 'Peace Games editor access', 'marc@clime.org'),
      ],
      title,
      guests,
      undefined,
    );
    expect(s.find((x) => x.thread.id === 't1')?.verdict).toBe('maybe');
    expect(s.find((x) => x.thread.id === 't2')?.verdict).toBe('maybe');
  });

  it('skips mail with nothing in common', () => {
    const s = scoreThreads([thread('t1', 'Lunch?', 'bob@x.org')], title, guests, undefined);
    expect(s[0]?.verdict).toBe('skip');
  });

  it('counts subjects remembered as the same topic, and keeps out the ones said no to', () => {
    let mem = rememberTopic({}, title, 'Re: Peace Games editor access', true);
    mem = rememberTopic(mem, title, 'New website colours', false);
    const s = scoreThreads(
      [
        thread('t1', 'New website colours', 'ana@x.org'),
        thread('t2', 'Peace Games editor access', 'zoe@x.org'),
      ],
      title,
      guests,
      mem[topicKey(title)],
    );
    expect(s.find((x) => x.thread.id === 't1')?.verdict).toBe('skip');
    expect(s.find((x) => x.thread.id === 't2')).toMatchObject({
      verdict: 'sure',
      remembered: true,
    });
  });

  it('lists a thread once even when several searches found it', () => {
    const t = thread('t1', 'Website handover', 'marc@clime.org');
    expect(scoreThreads([t, t, t], title, guests, undefined)).toHaveLength(1);
  });
});

describe('rememberTopic', () => {
  it('moves a subject from no to yes when the answer changes', () => {
    const title = 'SDG Index sync';
    let mem = rememberTopic({}, title, 'Index limits', false);
    expect(mem[topicKey(title)]).toEqual({ same: [], not: ['index limits'] });
    mem = rememberTopic(mem, title, 'Re: Index limits', true);
    expect(mem[topicKey(title)]).toEqual({ same: ['index limits'], not: [] });
  });
});

describe('applyChanges', () => {
  const points = [
    { id: 'a', text: 'CMS roles' },
    { id: 'b', text: 'Hosting access at the meeting' },
  ];
  let n = 0;
  const newId = () => `n${++n}`;

  it('adds new points, rewrites changed ones and ticks done ones', () => {
    const out = applyChanges(
      points,
      [
        { id: '1', kind: 'done', pointId: 'a', text: 'CMS roles', why: '' },
        {
          id: '2',
          kind: 'changed',
          pointId: 'b',
          text: 'Hosting access: transfer on Monday',
          why: '',
        },
        { id: '3', kind: 'new', text: 'Who keeps the GA4 property', why: '' },
      ],
      newId,
    );
    expect(out).toEqual([
      { id: 'a', text: 'CMS roles', done: true },
      { id: 'b', text: 'Hosting access: transfer on Monday', done: false },
      { id: 'n1', text: 'Who keeps the GA4 property', source: undefined },
    ]);
    expect(points[0]).toEqual({ id: 'a', text: 'CMS roles' });
  });

  it('leaves done and empty points out of the shared lines', () => {
    expect(
      agendaLines([
        { id: 'a', text: 'x', done: true },
        { id: 'b', text: ' ' },
        { id: 'c', text: ' y ' },
      ]),
    ).toEqual(['y']);
  });
});

describe('agendas over time', () => {
  it('falls back to title and start when the event id is not known yet', () => {
    expect(agendaKey({ id: 'gev:1', title: 'Sync', startMs: 5 })).toBe('gev:1');
    expect(agendaKey({ title: 'Re: Sync', startMs: 5 })).toBe('sync@5');
  });

  it('starts a recurring meeting from the last occurrence before it', () => {
    const all = {
      a: agenda('a', 'SDG Index sync', 1 * DAY),
      b: agenda('b', 'SDG Index sync', 8 * DAY),
      c: agenda('c', 'Other', 9 * DAY),
      d: agenda('d', 'SDG Index sync', 15 * DAY),
    };
    expect(previousInSeries(all, 'Sync: SDG Index', 15 * DAY)?.eventId).toBe('b');
    expect(previousInSeries(all, 'SDG Index sync', 1 * DAY)).toBeNull();
  });

  it('forgets agendas of meetings that ended over 30 days ago', () => {
    const now = 100 * DAY;
    const all = { old: agenda('old', 'x', 60 * DAY), recent: agenda('recent', 'y', 80 * DAY) };
    expect(Object.keys(pruneAgendas(all, now))).toEqual(['recent']);
  });
});

describe('sharing an agenda in the description', () => {
  it('adds, replaces and takes it back out', () => {
    const one = withAgenda('Hi all', ['A', 'B']);
    expect(one).toBe('Hi all\n\nAgenda\n1. A\n2. B');
    expect(withAgenda(one, ['C'])).toBe('Hi all\n\nAgenda\n1. C');
    expect(withoutAgenda(one)).toBe('Hi all');
    expect(withAgenda(one, [])).toBe('Hi all');
  });
});
