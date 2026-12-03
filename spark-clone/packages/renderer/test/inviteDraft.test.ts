import { describe, expect, it } from 'vitest';
import {
  cleanSubject,
  inviteDescriptionHtml,
  nextFreeFor,
  normalizeLink,
  parseInviteText,
} from '../src/lib/inviteDraft';

const at = (h: number, m = 0) => new Date(2027, 0, 12, h, m).getTime();
const day = new Date(2027, 0, 12).getTime();

describe('invite draft', () => {
  it('cleans reply prefixes off the subject', () => {
    expect(cleanSubject('Re: Fwd: Newsletters automation')).toBe('Newsletters automation');
  });

  it('reads the AI JSON and falls back to the subject', () => {
    expect(parseInviteText('{"title":"Sync","description":"We talk."}', 'X')).toEqual({
      title: 'Sync',
      description: 'We talk.',
    });
    expect(parseInviteText('{"title":"","description":"D"}', 'Subject')).toEqual({
      title: 'Subject',
      description: 'D',
    });
    expect(parseInviteText('just text', 'Subject')).toEqual({ title: 'Subject', description: 'just text' });
  });

  it('writes escaped text and links as HTML', () => {
    expect(inviteDescriptionHtml('a < b\nnext', ['https://x.org/?a=1&b=2'])).toBe(
      'a &lt; b<br>next<br><br><a href="https://x.org/?a=1&amp;b=2">https://x.org/?a=1&amp;b=2</a>',
    );
    expect(inviteDescriptionHtml('only text', [])).toBe('only text');
  });

  it('accepts links with or without a scheme', () => {
    expect(normalizeLink('docs.google.com/x')).toBe('https://docs.google.com/x');
    expect(normalizeLink('not a link')).toBeNull();
    expect(normalizeLink('localhost')).toBeNull();
  });

  it('finds the next time that suits everyone', () => {
    const ctx = {
      myBusy: [{ startMs: at(11), endMs: at(12) }],
      participants: [
        { email: 'a@x.org', timeZone: null, busy: [{ startMs: at(9), endMs: at(11) }] },
      ],
      startHour: 9,
      endHour: 18,
    };
    expect(nextFreeFor({ startMs: at(10), endMs: at(10, 30) }, [day], ctx, 0)).toEqual({
      startMs: at(12),
      endMs: at(12, 30),
    });
  });
});
