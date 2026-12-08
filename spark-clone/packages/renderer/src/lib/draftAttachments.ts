import type { MessageBodyPayload, OutgoingAttachment } from '@app/shared';
import { cardAttachments } from './quickReply';

/**
 * A saved draft's files, ready to send again: real attachments (shown as
 * chips) and the inline images its body points at by cid: (a signature
 * logo). Both are read from the attachments folder when the email is sent.
 */
export function storedAttachments(body: MessageBodyPayload): {
  files: OutgoingAttachment[];
  inline: OutgoingAttachment[];
} {
  const cards = new Set(cardAttachments(body.attachments, body.html).map((a) => a.id));
  const files: OutgoingAttachment[] = [];
  const inline: OutgoingAttachment[] = [];
  for (const a of body.attachments) {
    if (!a.localPath) continue;
    const out: OutgoingAttachment = {
      filename: a.filename,
      contentType: a.contentType,
      storedPath: a.localPath,
      size: a.size,
    };
    if (cards.has(a.id)) files.push(out);
    else if (a.cid) inline.push({ ...out, cid: a.cid.replace(/^<|>$/g, '') });
  }
  return { files, inline };
}

/** The inline parts an outgoing body still points at; dropped images go with them. */
export function referencedInline(inline: OutgoingAttachment[], html: string): OutgoingAttachment[] {
  return inline.filter((a) => a.cid && html.includes(`cid:${a.cid}`));
}
