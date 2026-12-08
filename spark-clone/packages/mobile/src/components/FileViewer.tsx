import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MobileAttachment } from '../data/types';
import { canPreview, fileKind } from '../lib/files';
import { useStore } from '../lib/store';
import { Spinner } from './ui';
import './files.css';

/**
 * A received file, full screen: PDFs and pictures show in place; "Share or
 * save…" hands the file to the iOS share sheet (Save to Files, open in another
 * app). Types the phone can't show skip the viewer and go to the share sheet.
 */
export function FileViewer({
  messageId,
  file,
  onClose,
}: {
  messageId: string;
  file: MobileAttachment;
  onClose: () => void;
}) {
  const { api, showToast } = useStore();
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const kind = fileKind(file.filename, file.contentType);

  useEffect(() => {
    let live = true;
    let made: string | null = null;
    api
      .attachment(messageId, file)
      .then((b) => {
        if (!live) return;
        made = URL.createObjectURL(b);
        setBlob(b);
        setUrl(made);
      })
      .catch((e) => {
        if (!live) return;
        showToast({ text: (e as Error).message });
        onClose();
      });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, messageId, file.id]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const share = () => void shareFile(blob, file, url);

  return createPortal(
    <div className="fv" role="dialog" aria-label={file.filename}>
      <div className="fv-top">
        <button className="fv-done" onClick={onClose}>
          Done
        </button>
        <b className="ellipsis">{file.filename}</b>
        <span className="fv-done" aria-hidden="true" style={{ visibility: 'hidden' }}>
          Done
        </span>
      </div>
      <div className="fv-body">
        {!url ? (
          <Spinner />
        ) : kind === 'img' ? (
          <img src={url} alt={file.filename} />
        ) : canPreview(kind) ? (
          <iframe src={url} title={file.filename} />
        ) : (
          <p className="muted">This file opens in another app.</p>
        )}
      </div>
      <div className="fv-bar">
        <button className="pri" disabled={!blob} onClick={share}>
          Share or save…
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** The iOS share sheet with the file itself; a plain download where sharing files isn't offered. */
export async function shareFile(blob: Blob | null, file: MobileAttachment, url?: string | null) {
  if (!blob) return;
  const f = new File([blob], file.filename, { type: blob.type || file.contentType });
  if (navigator.canShare?.({ files: [f] })) {
    try {
      await navigator.share({ files: [f] });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = url ?? URL.createObjectURL(blob);
  a.download = file.filename;
  a.click();
}
