// The invoice attached to a ledger entry (one per entry).
//
//   PUT    /ledger/:id/attachment?name=bill.pdf   the file itself is the request body; replaces any earlier one
//   GET    /ledger/:id/attachment                 the file, to show in the browser
//   DELETE /ledger/:id/attachment

import express, { Router } from 'express';
import { z } from 'zod';
import { query, transaction } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';

export const MAX_ATTACHMENT_MB = 10;

export const ledgerAttachmentRoutes = Router();

const entryId = (raw: string) => {
  if (!z.uuid().safeParse(raw).success) throw notFound('Ledger entry');
  return raw;
};

/**
 * The type is read from the file's first bytes, not from what the sender says,
 * because the file is later shown in the browser under this type.
 */
function typeOf(file: Buffer): string | null {
  const starts = (text: string, at = 0) => file.subarray(at, at + text.length).toString('latin1') === text;
  if (starts('%PDF-')) return 'application/pdf';
  if (starts('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (starts('\xff\xd8\xff')) return 'image/jpeg';
  if (starts('GIF87a') || starts('GIF89a')) return 'image/gif';
  if (starts('RIFF') && starts('WEBP', 8)) return 'image/webp';
  return null;
}

/** The file's own name, without any folder or control characters. */
const cleanName = (raw: unknown) =>
  (typeof raw === 'string' ? raw : '').split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(-200);

const readFile = express.raw({ type: () => true, limit: `${MAX_ATTACHMENT_MB}mb` });

ledgerAttachmentRoutes.put('/ledger/:id/attachment', (req, res, next) => {
  readFile(req, res, (err?: unknown) => {
    if ((err as { type?: string })?.type === 'entity.too.large') next(new HttpError(413, `The file is larger than ${MAX_ATTACHMENT_MB} MB`));
    else next(err);
  });
}, async (req, res) => {
  const id = entryId(req.params.id as string);
  const file: unknown = req.body;
  const type = Buffer.isBuffer(file) ? typeOf(file) : null;
  if (!type) throw new HttpError(400, 'Attach a PDF or a picture (PNG, JPEG, GIF or WebP)');
  const fileName = cleanName(req.query.name) || 'invoice';

  const row = await transaction(async (client) => {
    const { rows: [entry] } = await client.query('UPDATE ledger_entries SET attachment_name = $2 WHERE id = $1 RETURNING id', [id, fileName]);
    if (!entry) throw notFound('Ledger entry');
    await client.query(
      `INSERT INTO ledger_attachments (entry_id, content_type, content) VALUES ($1, $2, $3)
       ON CONFLICT (entry_id) DO UPDATE SET content_type = EXCLUDED.content_type, content = EXCLUDED.content, created_at = now()`,
      [id, type, file],
    );
    return { attachmentName: fileName, contentType: type };
  });
  res.json({ data: row });
});

ledgerAttachmentRoutes.get('/ledger/:id/attachment', async (req, res) => {
  const [row] = await query(
    `SELECT a.content_type, a.content, e.attachment_name
     FROM ledger_attachments a JOIN ledger_entries e ON e.id = a.entry_id WHERE a.entry_id = $1`,
    [entryId(req.params.id)],
  );
  if (!row) throw notFound('Attachment');
  res.setHeader('Content-Type', row.contentType as string);
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(row.attachmentName as string)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(row.content as Buffer);
});

ledgerAttachmentRoutes.delete('/ledger/:id/attachment', async (req, res) => {
  const id = entryId(req.params.id);
  await transaction(async (client) => {
    const { rowCount } = await client.query('DELETE FROM ledger_attachments WHERE entry_id = $1', [id]);
    if (!rowCount) throw notFound('Attachment');
    await client.query(`UPDATE ledger_entries SET attachment_name = '' WHERE id = $1`, [id]);
  });
  res.status(204).end();
});
