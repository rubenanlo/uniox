import { ChevronRight, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { MAX_ATTACH_BYTES, type MobileAttachment } from '../data/types';
import { badgeLabel, fileKind, fileSize, KIND_COLOR } from '../lib/files';
import { FileViewer } from './FileViewer';
import './files.css';

/** Design A: a coloured type badge with the file's extension. */
function Badge({ name, type }: { name: string; type?: string }) {
  const kind = fileKind(name, type);
  return (
    <span className="fr-badge" style={{ background: KIND_COLOR[kind] }} aria-hidden="true">
      {badgeLabel(name, kind)}
    </span>
  );
}

/** Received files under an email, one row each; a tap opens the viewer. */
export function FileRows({ messageId, files }: { messageId: string; files: MobileAttachment[] }) {
  const [open, setOpen] = useState<MobileAttachment | null>(null);
  // Inline images that are only part of a signature or layout aren't files to open.
  const shown = files.filter((f) => f.filename);
  if (!shown.length) return null;
  return (
    <div className="fr" onClick={(e) => e.stopPropagation()}>
      {shown.map((f) => (
        <button key={f.id} className="fr-row" onClick={() => setOpen(f)}>
          <Badge name={f.filename} type={f.contentType} />
          <span className="fr-text">
            <span className="fr-name">{f.filename}</span>
            <span className="fr-sub">{fileSize(f.size)}</span>
          </span>
          <ChevronRight size={17} className="fr-chev" />
        </button>
      ))}
      {open && <FileViewer messageId={messageId} file={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Files picked for sending, removable, with the 25 MB meter under them. */
export function OutFiles({
  files,
  onRemove,
  meter = true,
}: {
  files: File[];
  onRemove: (f: File) => void;
  meter?: boolean;
}) {
  if (!files.length) return null;
  const total = files.reduce((n, f) => n + f.size, 0);
  const over = total > MAX_ATTACH_BYTES;
  return (
    <div className="fr out">
      {files.map((f, i) => (
        <div key={`${f.name}-${i}`} className="fr-row">
          <Badge name={f.name} type={f.type} />
          <span className="fr-text">
            <span className="fr-name">{f.name}</span>
            <span className="fr-sub">{fileSize(f.size)}</span>
          </span>
          <button className="fr-x" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f)}>
            <X size={16} />
          </button>
        </div>
      ))}
      {meter && (
        <div className={`fr-meter${over ? ' over' : ''}`} aria-live="polite">
          <span>{fileSize(total)}</span>
          <span className="bar">
            <i style={{ width: `${Math.min(100, (total / MAX_ATTACH_BYTES) * 100)}%` }} />
          </span>
          <span>{over ? 'Over the 25 MB limit' : '25 MB limit'}</span>
        </div>
      )}
    </div>
  );
}

export const filesTooBig = (files: File[]) =>
  files.reduce((n, f) => n + f.size, 0) > MAX_ATTACH_BYTES;

/** A hidden file input and the files picked with it (Photos, Files or the camera on iOS). */
export function useFilePick() {
  const ref = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const input = (
    <input
      ref={ref}
      type="file"
      multiple
      hidden
      onChange={(e) => {
        const picked = [...(e.target.files ?? [])];
        if (picked.length) setFiles((had) => [...had, ...picked]);
        e.target.value = '';
      }}
    />
  );
  return {
    files,
    input,
    pick: () => ref.current?.click(),
    remove: (f: File) => setFiles((had) => had.filter((x) => x !== f)),
    clear: () => setFiles([]),
  };
}
