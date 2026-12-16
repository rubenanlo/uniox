import { describe, expect, it } from 'vitest';
import { debriefOf, richParts } from '../src/notion';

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
});
