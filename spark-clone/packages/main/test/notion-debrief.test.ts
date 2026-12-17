import { describe, expect, it } from 'vitest';
import { debriefOf, richParts, type Children } from '../src/notion';

const text = (s: string) => ({ type: 'text', plain_text: s });
const mention = (title: string, id: string) => ({
  type: 'mention',
  plain_text: title,
  mention: { type: 'page', page: { id } },
});
const block = (type: string, rich: unknown[]) => ({ type, [type]: { rich_text: rich } });

describe('project Daily brief', () => {
  it('keeps @-mentions of tasks as links and merges plain runs', () => {
    expect(
      richParts([
        text('Overdue: '),
        text('see '),
        mention('Renew domain ', 't-1'),
        text(' (11-13).'),
      ]),
    ).toEqual([
      { text: 'Overdue: see ' },
      { text: 'Renew domain', taskId: 't-1' },
      { text: ' (11-13).' },
    ]);
  });

  it('reads only the Daily brief bullets and the Updated line, stopping at the divider', () => {
    const blocks = [
      block('heading_2', [text('Claude status')]),
      block('paragraph', [text('Open tasks')]),
      block('bulleted_list_item', [mention('Not in the brief', 't-0')]),
      block('paragraph', [text('Updated 2026-12-16 17:43 Europe/Paris')]),
      block('heading_2', [text('Daily brief')]),
      block('bulleted_list_item', [text('Waiting for your review: '), mention('Zoom data', 't-1')]),
      block('bulleted_list_item', [text('No task is due in the next 7 days.')]),
      { type: 'divider', divider: {} },
      block('bulleted_list_item', [text('Template, not the brief')]),
    ];
    expect(debriefOf(blocks)).toEqual({
      updated: '2026-12-16 17:43 Europe/Paris',
      story: [
        [{ text: 'Waiting for your review: ' }, { text: 'Zoom data', taskId: 't-1' }],
        [{ text: 'No task is due in the next 7 days.' }],
      ],
    });
  });

  it('has an empty story when the page has no Daily brief', () => {
    expect(debriefOf([block('paragraph', [text('Just a page')])]).story).toEqual([]);
  });

  it('keeps plain links (pull requests) as links', () => {
    expect(
      richParts([
        text('PR '),
        {
          type: 'text',
          plain_text: '#42',
          text: { link: { url: 'https://github.com/x/y/pull/42' } },
        },
        text(' is open.'),
      ]),
    ).toEqual([
      { text: 'PR ' },
      { text: '#42', url: 'https://github.com/x/y/pull/42' },
      { text: ' is open.' },
    ]);
  });
});

describe('project Daily brief in callouts (from 18 Dec 2026)', () => {
  const b = (id: string, type: string, rich: unknown[], hasChildren = false) => ({
    id,
    type,
    has_children: hasChildren,
    [type]: { rich_text: rich },
  });
  const callout = (id: string) => ({
    id,
    type: 'callout',
    has_children: true,
    callout: { rich_text: [] },
  });
  const top = [
    b('h1', 'heading_2', [text('Claude status')]),
    callout('cs'),
    b('h2', 'heading_2', [text('Daily brief')]),
    callout('db'),
    { id: 'd', type: 'divider', divider: {} },
    b('tpl', 'bulleted_list_item', [text('Template, not the brief')]),
  ];
  const status = [
    b('s1', 'paragraph', [text('Your open tasks')]),
    b('s2', 'bulleted_list_item', [mention('Not in the brief', 't-0')]),
    b('s3', 'paragraph', [text('Waiting for you')]),
    b('s4', 'bulleted_list_item', [text('Review '), mention('Zoom data', 't-1')]),
    b('s5', 'paragraph', [text('Waiting on others')]),
    b('s6', 'bulleted_list_item', [text('Ana: '), mention('Minutes', 't-2')]),
    b('s7', 'paragraph', [text('Updated 2026-12-18 05:52 Europe/Paris')]),
  ];

  it('reads the callout bullets with nested children, mentions, links and the Updated line', () => {
    const kids: Children = new Map([
      ['cs', status],
      [
        'db',
        [
          b(
            'd1',
            'bulleted_list_item',
            [text('Waiting for your review: '), mention('Zoom data', 't-1')],
            true,
          ),
          b('d2', 'bulleted_list_item', [
            text('PR '),
            {
              type: 'text',
              plain_text: '#42',
              text: { link: { url: 'https://github.com/x/y/pull/42' } },
            },
            text(' merged.'),
          ]),
        ],
      ],
      ['d1', [b('n1', 'bulleted_list_item', [text('Idea: '), mention('Dark map', 'i-1')])]],
    ]);
    expect(debriefOf(top, kids)).toEqual({
      updated: '2026-12-18 05:52 Europe/Paris',
      story: [
        [{ text: 'Waiting for your review: ' }, { text: 'Zoom data', taskId: 't-1' }],
        [
          { text: 'Idea: ', sub: true },
          { text: 'Dark map', taskId: 'i-1' },
        ],
        [
          { text: 'PR ' },
          { text: '#42', url: 'https://github.com/x/y/pull/42' },
          { text: ' merged.' },
        ],
      ],
      waitingForYou: [[{ text: 'Review ' }, { text: 'Zoom data', taskId: 't-1' }]],
    });
  });

  it('has an empty story when the Daily brief callout is empty', () => {
    const out = debriefOf(
      top,
      new Map([
        ['cs', status],
        ['db', []],
      ]),
    );
    expect(out.story).toEqual([]);
    expect(out.updated).toBe('2026-12-18 05:52 Europe/Paris');
  });

  it('falls back to the old Updated line when the status callout has none', () => {
    const old = [
      b('h1', 'heading_2', [text('Claude status')]),
      b('u', 'paragraph', [text('Updated 2026-12-17 05:47 Europe/Paris')]),
      b('h2', 'heading_2', [text('Daily brief')]),
      callout('db'),
    ];
    const out = debriefOf(old, new Map([['db', [b('x', 'bulleted_list_item', [text('One')])]]]));
    expect(out).toEqual({ updated: '2026-12-17 05:47 Europe/Paris', story: [[{ text: 'One' }]] });
  });
});
