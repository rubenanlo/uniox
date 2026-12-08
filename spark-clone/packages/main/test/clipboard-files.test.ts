import { describe, expect, it } from 'vitest';
import { contentTypeFor, pathsFromFileUrls, pathsFromFilenamesPlist } from '../src/clipboard-files';

describe('clipboard files', () => {
  it('reads every path from a Finder NSFilenamesPboardType plist', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<array>
	<string>/Users/r/Desktop/Q4 report.pdf</string>
	<string>/Users/r/Desktop/Tom &amp; Jerry &lt;1&gt;.png</string>
	<string>/Users/r/Desktop/budget.xlsx</string>
</array>
</plist>`;
    expect(pathsFromFilenamesPlist(xml)).toEqual([
      '/Users/r/Desktop/Q4 report.pdf',
      '/Users/r/Desktop/Tom & Jerry <1>.png',
      '/Users/r/Desktop/budget.xlsx',
    ]);
  });

  it('returns nothing for an empty or non-plist clipboard', () => {
    expect(pathsFromFilenamesPlist('')).toEqual([]);
    expect(pathsFromFilenamesPlist('hello')).toEqual([]);
  });

  it('decodes file URLs', () => {
    expect(pathsFromFileUrls('file:///Users/r/My%20File.pdf\r\nfile:///tmp/a.txt\nhttps://x.com')).toEqual([
      '/Users/r/My File.pdf',
      '/tmp/a.txt',
    ]);
  });

  it('guesses content types from the extension', () => {
    expect(contentTypeFor('a.PDF')).toBe('application/pdf');
    expect(contentTypeFor('deck.pptx')).toContain('presentationml');
    expect(contentTypeFor('noext')).toBe('application/octet-stream');
  });
});
