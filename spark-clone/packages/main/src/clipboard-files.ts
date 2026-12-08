import { clipboard } from 'electron';
import { stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OutgoingAttachment } from '@app/shared';

/**
 * Files copied in Finder (⌘C on one or more items), read from the macOS
 * pasteboard. Chromium's paste event only exposes the first of several copied
 * files, so the composer asks the main process for the full list.
 */

/** Paths from an NSFilenamesPboardType property list (`<array><string>/a</string>…`). */
export function pathsFromFilenamesPlist(xml: string): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(/<string>([\s\S]*?)<\/string>/g)) {
    const p = decodeXml(m[1]!).trim();
    if (p.startsWith('/')) out.push(p);
  }
  return out;
}

/** Paths from one or more `file://` URLs (public.file-url / text/uri-list). */
export function pathsFromFileUrls(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/[\r\n\0]+/)) {
    const url = line.trim();
    if (!url.startsWith('file://')) continue;
    try {
      out.push(fileURLToPath(url));
    } catch {
      /* not a local file URL */
    }
  }
  return out;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.key': 'application/vnd.apple.keynote',
  '.pages': 'application/vnd.apple.pages',
  '.numbers': 'application/vnd.apple.numbers',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.ics': 'text/calendar',
  '.eml': 'message/rfc822',
};

export function contentTypeFor(filename: string): string {
  return MIME[extname(filename).toLowerCase()] ?? 'application/octet-stream';
}

/** The file paths currently on the system clipboard, in the order they were copied. */
export function clipboardFilePaths(): string[] {
  const formats = clipboard.availableFormats();
  let paths: string[] = [];
  if (process.platform === 'darwin') {
    paths = pathsFromFilenamesPlist(clipboard.read('NSFilenamesPboardType'));
    if (!paths.length) paths = pathsFromFileUrls(clipboard.read('public.file-url'));
  }
  if (!paths.length && formats.includes('text/uri-list')) {
    paths = pathsFromFileUrls(clipboard.read('text/uri-list'));
  }
  return [...new Set(paths)];
}

/**
 * Copied files as attachments; folders and unreadable items are skipped. Only
 * the path travels: the file is read from disk when the email is sent.
 */
export async function clipboardFiles(): Promise<{ files: OutgoingAttachment[]; skipped: number }> {
  const files: OutgoingAttachment[] = [];
  let skipped = 0;
  for (const path of clipboardFilePaths()) {
    try {
      const info = await stat(path);
      if (!info.isFile()) {
        skipped += 1;
        continue;
      }
      const filename = basename(path);
      files.push({
        filename,
        contentType: contentTypeFor(filename),
        path,
        size: info.size,
      });
    } catch {
      skipped += 1;
    }
  }
  return { files, skipped };
}
