import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', () => ({
  api: {
    query: vi.fn(async (channel: string, args: { query?: string }) => {
      if (channel === 'accounts:list') return [{ id: 'a1', email: 'ruben@unsdsn.org' }];
      if (channel === 'contacts:suggest')
        return args.query === 'Ana' ? [{ name: 'Ana Ruiz', email: 'ana@unsdsn.org' }] : [];
      return [];
    }),
  },
}));
vi.mock('../src/lib/aiCards/util', () => ({
  askJson: vi.fn(async () => ({ subject: 'Where things stand', body: 'Hi Ana' })),
}));

const { writeNudge } = await import('../src/lib/brief/nudge');

describe('project nudge', () => {
  it('makes a Responsible name with a matching contact a recipient, and lists the rest', async () => {
    const n = await writeNudge(
      {
        project: 'Meetings',
        people: ['Ana', 'Omar'],
        tasks: [
          {
            id: 't1',
            url: '',
            title: 'Send the minutes',
            status: 'Not started',
            project: 'Meetings',
            due: '',
            tone: null,
            high: false,
            requestedBy: null,
            assignees: ['Ana'],
            age: '4 days, no change',
          },
        ],
      },
      'Ruben',
    );
    expect(n.to).toEqual([{ name: 'Ana Ruiz', email: 'ana@unsdsn.org' }]);
    expect(n.missing).toEqual(['Omar']);
    expect(n.accountId).toBe('a1');
  });
});
