import type { Address, AttachmentMeta, MessageBodyPayload, MessageMeta, OutgoingAttachment, OutgoingDraft } from '@app/shared';
import { Forward, Loader2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { forwardBlock, parseAddressList, prefixedSubject, textToHtml } from '../../lib/quickReply';
import { formatAddress } from '../../lib/addresses';
import { cn } from '../../lib/utils';
import { AddressField } from '../composer/Composer';
import { FileCard } from './Cards';

/**
 * The forward, as a card inside the chat: who it goes to, a short note, and
 * which of the email's files ride along. Forwarding hands the draft back to
 * the widget, which shows the Undo countdown.
 */
export function ForwardCard({
  message,
  body,
  files,
  accountId,
  suggestedTo,
  onForward,
  onCancel,
}: {
  message: MessageMeta;
  body: MessageBodyPayload | undefined;
  files: AttachmentMeta[];
  accountId: string;
  suggestedTo: Address | null;
  onForward: (draft: OutgoingDraft, label: string) => void;
  onCancel: () => void;
}) {
  const [to, setTo] = useState(suggestedTo ? formatAddress(suggestedTo) : '');
  const [note, setNote] = useState('');
  // Every file rides along unless unticked. Kept as the files left OUT, so
  // files that load after the card opens (the body arrives a beat later) are
  // in by default.
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const included = (f: AttachmentMeta) => !excluded.has(f.id);
  const [busy, setBusy] = useState(false);
  const toRef = useRef<HTMLInputElement>(null);

  const send = async () => {
    const recipients = parseAddressList(to);
    if (!recipients.length) return void toast('Add who to forward it to');
    const pending = files.filter((f) => included(f) && !f.localPath);
    if (pending.length) return void toast(`${pending[0]!.filename} is still downloading`);
    setBusy(true);
    const attachments: OutgoingAttachment[] = [];
    // Sent straight from the downloaded copy: no size cap, nothing copied as text.
    for (const f of files) {
      if (!included(f) || !f.localPath) continue;
      attachments.push({ filename: f.filename, contentType: f.contentType, storedPath: f.localPath, size: f.size });
    }
    const bodyPart = body ?? { html: null, text: message.snippet };
    onForward(
      {
        accountId,
        to: recipients,
        cc: [],
        bcc: [],
        subject: prefixedSubject('Fwd', message.subject),
        html: `${note.trim() ? textToHtml(note) : ''}${forwardBlock(message, bodyPart)}`,
        text: `${note.trim()}\n\n---------- Forwarded message ---------\n${bodyPart.text ?? message.snippet}`,
        attachments,
      },
      recipients.map((r) => r.name?.split(/\s+/)[0] || r.email).join(', '),
    );
  };

  return (
    <div className="qr-field rounded-[14px] p-3" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onCancel())}>
      <label className="mb-2 flex items-center gap-2">
        <span className="text-ink-muted w-6 text-[12px]">To</span>
        <AddressField
          inputRef={toRef}
          autoFocus
          value={to}
          onChange={setTo}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            }
          }}
          ariaLabel="Forward to"
          placeholder="Name or email"
          className="placeholder:text-ink-faint w-full bg-transparent text-[13px] outline-none"
        />
      </label>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send();
          }
        }}
        rows={2}
        placeholder="Add a note (optional)"
        className="placeholder:text-ink-faint mb-2 w-full resize-none bg-transparent text-[13px] leading-relaxed outline-none"
      />
      {files.length > 0 && (
        <div className="mb-2.5 flex flex-wrap gap-2">
          {files.map((f) => (
            <FileCard
              key={f.id}
              att={f}
              selected={included(f)}
              onToggle={() =>
                setExcluded((s) => {
                  const n = new Set(s);
                  if (n.has(f.id)) n.delete(f.id);
                  else n.add(f.id);
                  return n;
                })
              }
            />
          ))}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => void send()}
          disabled={busy}
          className={cn(
            'border-accent/35 bg-accent/10 text-accent flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium',
          )}
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Forward size={13} />} Forward
          <span className="opacity-60">⌘↩</span>
        </button>
        <button onClick={onCancel} className="qr-field h-7 rounded-full px-3 text-[12.5px]">
          Cancel
        </button>
      </div>
    </div>
  );
}
