import { describe, expect, it } from 'vitest';
import { attachmentBytes, encodedAttachmentsSize, MESSAGE_SIZE_LIMIT } from '../src/tasks';


describe('attachment sizes', () => {
  it('uses the size when known, else the inline data', () => {
    expect(attachmentBytes({ filename: 'a', contentType: 'x', path: '/a', size: 5 })).toBe(5);
    expect(attachmentBytes({ filename: 'a', contentType: 'x', dataBase64: 'AAAA' })).toBe(3);
  });

  it("flags the Dec 7 mockups (7.6 MB + 11.3 MB) as over Gmail's limit once encoded", () => {
    const pdfs = [
      { filename: 'new.pdf', contentType: 'application/pdf', path: '/n', size: 7_582_205 },
      { filename: 'old.pdf', contentType: 'application/pdf', path: '/o', size: 11_307_214 },
    ];
    expect(encodedAttachmentsSize(pdfs)).toBeGreaterThan(MESSAGE_SIZE_LIMIT);
    expect(encodedAttachmentsSize([pdfs[0]!])).toBeLessThan(MESSAGE_SIZE_LIMIT);
    expect(MESSAGE_SIZE_LIMIT).toBe(25_000_000);
  });
});
