/** File-type badges and sizes shared by received and outgoing attachments. */
export type FileKind = 'pdf' | 'img' | 'sheet' | 'doc' | 'slides' | 'zip' | 'other';

export function fileKind(name: string, type = ''): FileKind {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (type.startsWith('image/') || /^(png|jpe?g|gif|heic|webp|svg)$/.test(ext)) return 'img';
  if (/^(xlsx?|csv|numbers|ods)$/.test(ext)) return 'sheet';
  if (/^(docx?|pages|rtf|txt|odt|md)$/.test(ext)) return 'doc';
  if (/^(pptx?|key|odp)$/.test(ext)) return 'slides';
  if (/^(zip|rar|7z|gz|tar)$/.test(ext)) return 'zip';
  return 'other';
}

/** Short label on the badge: the file's own extension where it is short. */
export function badgeLabel(name: string, kind: FileKind): string {
  const ext = name.split('.').pop() ?? '';
  if (ext && ext !== name && ext.length <= 4) return ext.toUpperCase();
  return { pdf: 'PDF', img: 'IMG', sheet: 'XLS', doc: 'DOC', slides: 'PPT', zip: 'ZIP', other: 'FILE' }[kind];
}

export const KIND_COLOR: Record<FileKind, string> = {
  pdf: '#e5484d',
  img: '#7c5cff',
  sheet: '#1f9d55',
  doc: '#2f63e7',
  slides: '#e8833a',
  zip: '#6d6d75',
  other: '#6d6d75',
};

export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** Whether the phone can show it in the viewer (others go straight to the share sheet). */
export const canPreview = (kind: FileKind) => kind === 'pdf' || kind === 'img';
