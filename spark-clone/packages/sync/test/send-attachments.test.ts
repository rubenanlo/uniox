import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeRaw, resolveAttachment } from '../src/send';
import type { Account, OutgoingAttachment, OutgoingDraft } from '@app/shared';
import type { MailDb } from '@app/db';

const account = { email: 'me@example.com', displayName: 'Me' } as Account;
const draft = (attachments: OutgoingAttachment[], html = '<p>Hi</p>'): OutgoingDraft => ({
  accountId: 'a',
  to: [{ email: 'to@example.com' }],
  cc: [],
  bcc: [],
  subject: 'Files',
  text: 'Hi',
  html,
  attachments,
});

describe('attachments read from disk at send time', () => {
  const dir = mkdtempSync(join(tmpdir(), 'uniox-send-'));
  const file = join(dir, 'mockups.pdf');
  writeFileSync(file, 'PDF-BYTES-ON-DISK');
  const store = join(dir, 'attachments');
  mkdirSync(join(store, 'm1'), { recursive: true });
  writeFileSync(join(store, 'm1', 'old.pdf'), 'STORED-PART');
  writeFileSync(join(dir, 'secret.txt'), 'outside');

  it('sends a file by its path', async () => {
    const raw = (
      await composeRaw({} as MailDb, account, draft([{ filename: 'mockups.pdf', contentType: 'application/pdf', path: file }]))
    ).toString();
    expect(raw).toContain('filename=mockups.pdf');
    expect(raw).toContain(Buffer.from('PDF-BYTES-ON-DISK').toString('base64'));
  });

  it("sends a saved draft's stored part, inline parts with their cid", async () => {
    const raw = (
      await composeRaw(
        {} as MailDb,
        account,
        draft(
          [
            { filename: 'old.pdf', contentType: 'application/pdf', storedPath: 'm1/old.pdf' },
            { filename: 'logo.png', contentType: 'image/png', storedPath: 'm1/old.pdf', cid: 'logo@x' },
          ],
          '<p>Hi</p><img src="cid:logo@x">',
        ),
        store,
      )
    ).toString();
    expect(raw).toContain(Buffer.from('STORED-PART').toString('base64'));
    expect(raw).toMatch(/Content-Id: <logo@x>/i);
  });

  it('keeps inline base64 data working (pasted screenshots)', async () => {
    const att = await resolveAttachment(
      { filename: 'shot.png', contentType: 'image/png', dataBase64: Buffer.from('PNG').toString('base64') },
      undefined,
    );
    expect(att.content?.toString()).toBe('PNG');
  });

  it('fails the send when a file is gone, instead of sending without it', async () => {
    await expect(
      composeRaw({} as MailDb, account, draft([{ filename: 'gone.pdf', contentType: 'application/pdf', path: join(dir, 'gone.pdf') }])),
    ).rejects.toThrow(/gone\.pdf.*no longer on disk/);
  });

  it('never reads outside the attachments folder for stored parts', async () => {
    await expect(
      resolveAttachment({ filename: 'x', contentType: 'text/plain', storedPath: '../secret.txt' }, store),
    ).rejects.toThrow(/no file to send/);
  });
});
