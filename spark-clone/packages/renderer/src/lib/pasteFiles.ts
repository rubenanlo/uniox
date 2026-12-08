import type { OutgoingAttachment } from '@app/shared';
import type { ClipboardEvent as ReactClipboardEvent } from 'react';
import { api } from './api';

/**
 * ⌘V of files copied in Finder. Chromium's paste event exposes only the first
 * of several copied files, so the full list comes from the main process,
 * which reads the macOS pasteboard; the event's own files are the fallback
 * (e.g. a screenshot copied to the clipboard).
 *
 * Returns null, leaving the paste alone, unless the clipboard holds files and
 * no rich text: apps like Excel or Numbers put a picture of the selection
 * next to the HTML, and that paste should stay text.
 */
export function takePastedFiles(
  e: ReactClipboardEvent | ClipboardEvent,
): Promise<{ files: OutgoingAttachment[]; skipped: number }> | null {
  const data = e.clipboardData;
  if (!data) return null;
  const types = Array.from(data.types);
  if (!types.includes('Files') || types.includes('text/html')) return null;
  e.preventDefault();
  e.stopPropagation();
  // The event's data goes away once the handler returns.
  const fallback = Array.from(data.files);
  return (async () => {
    const fromFinder = await api.query('clipboard:files', undefined).catch(() => null);
    if (fromFinder && (fromFinder.files.length || fromFinder.skipped)) return fromFinder;
    return { files: await Promise.all(fallback.map(readAttachment)), skipped: 0 };
  })();
}

/**
 * A dropped, picked or pasted file as an attachment. A file on disk is sent
 * by path (the sync process streams it at send time), so even a big PDF is
 * attached at once. Only data with no file behind it (a screenshot on the
 * clipboard) is read into memory.
 */
export function readAttachment(file: File): Promise<OutgoingAttachment> {
  const base = {
    filename: file.name,
    contentType: file.type || 'application/octet-stream',
    size: file.size,
  };
  const path = api.pathForFile?.(file);
  if (path) return Promise.resolve({ ...base, path });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      resolve({ ...base, dataBase64: dataUrl.slice(dataUrl.indexOf(',') + 1) });
    };
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

/** A note for what a paste left out (folders, or files that could not be read). */
export function skippedNote(skipped: number): string | null {
  if (!skipped) return null;
  return `${skipped === 1 ? '1 item was' : `${skipped} items were`} left out: folders can't be attached`;
}
