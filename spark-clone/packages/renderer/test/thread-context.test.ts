import { describe, expect, it, vi } from 'vitest';
import type { Address, MessageBodyPayload, MessageMeta } from '@app/shared';

vi.mock('../src/lib/api', () => ({ api: { query: vi.fn(), command: vi.fn() } }));

const { threadContext, myName } = await import('../src/lib/quickReplyAi');
const { othersOnThread } = await import('../src/state/availability');

const me: Address = { name: 'Ruben Andino', email: 'ruben@org.org' };
const andrija: Address = { name: 'Andrija Erac', email: 'andrija@org.org' };
const isabela: Address = { name: 'Isabela Joia', email: 'isabela@org.org' };
const maria: Address = { name: 'Maria Cortes', email: 'maria@org.org' };
const giovanni: Address = { name: 'Giovanni Bruna', email: 'giovanni@org.org' };
const own = new Set([me.email]);

const msg = (id: string, from: Address, to: Address[], cc: Address[], day: number): MessageMeta =>
  ({ id, threadId: 't', accountId: 'a', from, to, cc, date: Date.UTC(2026, 11, day, 9), subject: 'Re: Claude AI Licence', snippet: id }) as unknown as MessageMeta;

// The ask sits in the first message; five replies later the newest one is a thank-you.
const thread = [
  msg('ask', andrija, [isabela, me, maria, giovanni], [], 10),
  msg('r1', isabela, [andrija], [me, maria, giovanni], 10),
  msg('r2', me, [isabela, andrija], [maria, giovanni], 10),
  msg('r3', maria, [me], [isabela, andrija, giovanni], 11),
  msg('r4', isabela, [maria], [me, andrija, giovanni], 11),
  msg('r5', giovanni, [isabela], [maria, me, andrija], 11),
];
const text: Record<string, string> = {
  ask: '@Ruben, can you please have a look at yours and everyone else\'s availability over the coming days and suggest a time?',
  r1: 'Thank you!',
  r2: 'I can set it up for the first week of January.',
  r3: 'January would also be better for me.',
  r4: 'I would be available after 11 January.',
  r5: 'I too look forward to the January training.',
};
const bodies = Object.fromEntries(
  Object.entries(text).map(([id, t]) => [id, { text: t, html: null } as unknown as MessageBodyPayload]),
);

describe('threadContext', () => {
  it('keeps the opening ask of a long thread and names the user', () => {
    const ctx = threadContext(thread, bodies, own);
    expect(ctx).toContain('suggest a time');
    expect(ctx).toContain('after 11 January');
    expect(ctx).toContain('(1 message in between left out)');
    expect(ctx).not.toContain('Thank you!');
    expect(ctx).toContain('"Me" is the user (Ruben Andino); a mention of Ruben is me');
    expect(myName(thread, own)).toBe('Ruben Andino');
  });

  it('reads a short thread whole', () => {
    const ctx = threadContext(thread.slice(0, 3), bodies, own);
    expect(ctx).toContain('Thank you!');
    expect(ctx).not.toContain('left out');
  });
});

describe('othersOnThread', () => {
  it('lists everyone on the thread but the user, newest message first', () => {
    const short = [msg('a', andrija, [me, isabela], [], 1), msg('b', giovanni, [me], [], 2)];
    expect(othersOnThread(short, own).map((a) => a.email)).toEqual([
      giovanni.email,
      andrija.email,
      isabela.email,
    ]);
  });
});
