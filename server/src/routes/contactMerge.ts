// Merge two contact records that are the same person or company.
//
// POST /contacts/:id/merge   { fromId }
//
// The contact in the URL is kept; `fromId` is folded into it and deleted.
//
// - Blank fields on the kept contact are filled from the other one. Nothing
//   already there is overwritten; a value that differs is added to the notes,
//   so nothing typed is lost.
// - Emails and tags are combined. Referral Partner stays ticked if either had it.
//   The earlier follow-up date and date added are kept.
// - Activity notes, mileage trips and opportunities move to the kept contact.
//
// All or nothing. It needs both Update and Delete on Contacts.

import { Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../auth/session.ts';
import { camelRow, ident, type Row, toSnake, transaction } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { tripMatchesContact } from './reports.ts';

export const contactMergeRoutes = Router();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const body = z.strictObject({ fromId: z.uuid() });

/** Single-value text fields, with the label used when a differing value goes into the notes. */
const TEXT_FIELDS: [key: string, label: string][] = [
  ['name', 'Name'], ['firstName', 'First name'], ['lastName', 'Last name'], ['nickname', 'Nickname'], ['title', 'Job title'],
  ['company', 'Company'], ['mobile', 'Mobile phone'], ['businessPhone', 'Business phone'], ['homePhone', 'Home phone'],
  ['otherPhone', 'Other phone'], ['businessAddress', 'Business address'], ['homeAddress', 'Home address'], ['website', 'Website'],
  ['birthday', 'Birthday'], ['category', 'Category'], ['relationship', 'Relationship'], ['keywords', 'Keywords'], ['source', 'Source'],
];
// The same limits the contact form saves under (see resources.ts), so a merged record can still be edited.
const MAX_EMAILS = 20;
const MAX_TAGS = 100;
const MAX_NOTES = 20_000;

/** Both lists, without repeats (ignoring case); the first list's order and spelling win. */
function union(a: string[], b: string[]) {
  const seen = new Map<string, string>();
  for (const v of [...a, ...b]) if (!seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
  return [...seen.values()];
}

const earlier = (a: unknown, b: unknown) => [a, b].filter(Boolean).sort()[0] ?? null;

/** The kept contact's new values. Exported for the tests. */
export function mergedFields(keep: Row, from: Row): Row {
  const out: Row = {};
  const differing: string[] = [];
  for (const [key, label] of TEXT_FIELDS) {
    const kept = String(keep[key] ?? '').trim();
    const other = String(from[key] ?? '').trim();
    if (!other) continue;
    if (!kept) out[key] = other;
    else if (kept.toLowerCase() !== other.toLowerCase()) differing.push(`${label}: ${other}`);
  }

  const emails = union(keep.emails as string[], from.emails as string[]);
  out.emails = emails.slice(0, MAX_EMAILS);
  if (emails.length > MAX_EMAILS) differing.push(`More emails: ${emails.slice(MAX_EMAILS).join(', ')}`);
  const tags = union(keep.tags as string[], from.tags as string[]);
  out.tags = tags.slice(0, MAX_TAGS);
  if (tags.length > MAX_TAGS) differing.push(`More tags: ${tags.slice(MAX_TAGS).join(', ')}`);

  const notes = [String(keep.notes ?? '').trim()];
  const otherNotes = String(from.notes ?? '').trim();
  if (otherNotes && !notes[0]!.includes(otherNotes)) notes.push(otherNotes);
  if (differing.length) notes.push([`Merged from ${from.name || 'a duplicate contact'}:`, ...differing].join('\n'));
  out.notes = notes.filter(Boolean).join('\n\n');

  out.accountId = keep.accountId ?? from.accountId ?? null;
  out.referralPartner = !!(keep.referralPartner || from.referralPartner);
  out.followUp = earlier(keep.followUp, from.followUp);
  out.dateAdded = earlier(keep.dateAdded, from.dateAdded);
  return out;
}

contactMergeRoutes.post('/contacts/:id/merge', async (req, res) => {
  requirePermission(req, 'contacts', 'delete');
  const id = req.params.id;
  if (!UUID.test(id)) throw notFound('Contact');
  const { fromId } = body.parse(req.body ?? {});
  if (fromId.toLowerCase() === id.toLowerCase()) throw new HttpError(400, "A contact can't be merged with itself");

  const merged = await transaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM contacts WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[id, fromId]]);
    const keep = rows.find((r) => r.id === id.toLowerCase());
    const from = rows.find((r) => r.id === fromId.toLowerCase());
    if (!keep || !from) throw notFound('Contact');

    const set = mergedFields(camelRow(keep), camelRow(from));
    if (String(set.notes).length > MAX_NOTES) {
      throw new HttpError(409, 'The two sets of notes are too long to combine. Shorten one, then merge again.');
    }

    // Trips that only match the old contact by the typed name would drop off, so link them.
    // This runs first, while both records still have their own names.
    await client.query(
      `UPDATE trips SET contact_id = $1
       WHERE contact_id = $2 OR (contact_id IS NULL AND id IN (
         SELECT t.id FROM trips t, contacts c WHERE c.id = $2 AND ${tripMatchesContact}))`,
      [id, fromId],
    );
    await client.query('UPDATE activities SET contact_id = $1 WHERE contact_id = $2', [id, fromId]);
    await client.query(
      `INSERT INTO opportunity_contacts (opportunity_id, contact_id)
       SELECT opportunity_id, $1 FROM opportunity_contacts WHERE contact_id = $2 ON CONFLICT DO NOTHING`,
      [id, fromId],
    );
    // Deleting first frees legacy_id (unique) and removes the old opportunity links.
    await client.query('DELETE FROM contacts WHERE id = $1', [fromId]);
    if (!keep.legacy_id && from.legacy_id) set.legacyId = from.legacy_id;

    const keys = Object.keys(set);
    const { rows: [row] } = await client.query(
      `UPDATE contacts SET ${keys.map((k, i) => `${ident(toSnake(k))} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
      [id, ...keys.map((k) => set[k])],
    );
    return camelRow(row);
  });
  res.json({ data: merged });
});
