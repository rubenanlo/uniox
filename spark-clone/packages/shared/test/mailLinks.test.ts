import { describe, expect, it } from 'vitest';
import { htmlAnchors, linkParts, linkPlainText, markLink, stripLinks } from '../src/mailLinks';

const DOC = 'https://docs.google.com/document/d/1DtmRht/edit?usp=sharing';

// Gmail's text part for a link on the word "document", wrapped at 76 columns.
const PLAIN = `Hi Alyson,

I went ahead and gathered my feedback on the SDSN15 page. It's looking
great! Most of the things I caught were slight link errors. I outlined
everything in this document
<${DOC}>.
Please let me know if I can help implement these changes!`;
const HTML = `<div dir="ltr">Hi Alyson,<div>I outlined everything in this <a href="${DOC.replace('?', '?')}">document</a>. Please…</div></div>`;

describe('linkPlainText', () => {
  it('folds a wrapped Gmail target into the linked word, with no stray full stop line', () => {
    const out = linkPlainText(PLAIN, HTML);
    expect(stripLinks(out)).toContain('everything in this document.\nPlease let me know');
    const link = linkParts(out).find((p) => p.href);
    expect(link).toEqual({ text: 'document', href: DOC });
  });

  it('uses the HTML anchor words, even across a line wrap', () => {
    const plain = 'We are VERY close to finalizing the SDSN15\npage <https://15years.example.dev/sdsn15/>and I would';
    const html = '<a href="https://15years.example.dev/sdsn15/">SDSN15 page </a>';
    const parts = linkParts(linkPlainText(plain, html));
    expect(parts.find((p) => p.href)).toEqual({ text: 'SDSN15 page', href: 'https://15years.example.dev/sdsn15/' });
    expect(parts.map((p) => p.text).join('')).toBe('We are VERY close to finalizing the SDSN15 pageand I would');
  });

  it('links the last word when there is no HTML part', () => {
    const parts = linkParts(linkPlainText('See the report <https://a.example/r> for more'));
    expect(parts).toEqual([
      { text: 'See the ' },
      { text: 'report', href: 'https://a.example/r' },
      { text: ' for more' },
    ]);
  });

  it('leaves a target alone on its own line (a logo link) for the cleanup', () => {
    const plain = 'Thanks\n\n<https://logo.example/>\nBest';
    expect(linkPlainText(plain)).toBe(plain);
  });

  it('decodes &amp; in the HTML href so it matches the text target', () => {
    const html = '<a href="https://x.example/?a=1&amp;b=2">here</a>';
    expect(htmlAnchors(html)).toEqual([{ label: 'here', href: 'https://x.example/?a=1&b=2' }]);
    const out = linkPlainText('Click here <https://x.example/?a=1&b=2>.', html);
    expect(linkParts(out)[1]).toEqual({ text: 'here', href: 'https://x.example/?a=1&b=2' });
  });
});

describe('linkParts', () => {
  it('makes bare addresses links without their trailing punctuation', () => {
    expect(linkParts('Suggestions here: https://docs.example/d/1. Thanks')).toEqual([
      { text: 'Suggestions here: ' },
      { text: 'https://docs.example/d/1', href: 'https://docs.example/d/1' },
      { text: '. Thanks' },
    ]);
    expect(linkParts('(see www.unsdsn.org)')[1]).toEqual({ text: 'www.unsdsn.org', href: 'https://www.unsdsn.org' });
  });

  it('never links unsafe schemes', () => {
    expect(markLink('click', 'javascript:alert(1)')).toBe('click');
    expect(linkParts(`a ${markLink('b', 'https://ok.example')} c`).filter((p) => p.href)).toHaveLength(1);
  });
});
