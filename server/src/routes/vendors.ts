// Vendors: the people and companies Beaman pays.
//
//   GET    /vendors                 list (?q= search, ?status=, ?type=)
//   GET    /vendors/:id             one vendor
//   POST   /vendors                 create
//   PATCH  /vendors/:id             change some fields
//   DELETE /vendors/:id             delete
//   GET    /vendors/:id/sensitive   the decrypted tax ID and bank details (needs Vendors "update"; logged)
//
// The tax ID and bank details are sent in as `taxId` and `bank`, encrypted
// before they're saved (src/secrets.ts), and never included in the normal
// responses: those carry only `taxIdLast4`, `hasBankDetails` and `bankSummary`.
// On PATCH, leave them out to keep them, or send null to remove them.

import { type Request, Router } from 'express';
import { z } from 'zod';
import { ident, pool, query, type Row, toSnake } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { decrypt, encrypt, last4 } from '../secrets.ts';

export const VENDOR_TYPES = [
  'Supplier', 'Contractor', 'Service provider', 'Professional services',
  'Software & subscriptions', 'Utility', 'Government / tax agency', 'Other',
] as const;
export const VENDOR_STATUSES = ['Active', 'Inactive', 'On hold'] as const;
export const TAX_FORMS = ['', 'W-9', 'W-8BEN', 'W-8BEN-E', 'W-8 (other)'] as const;
export const PAYMENT_TERMS = ['Due on receipt', 'Net 10', 'Net 15', 'Net 30', 'Net 45', 'Net 60', 'Net 90'] as const;
export const VENDOR_PAYMENT_METHODS = ['', 'ACH', 'Check', 'Card', 'Wire'] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (max = 500) => z.string().trim().max(max);

/** US bank routing (ABA) numbers are 9 digits with a checksum. */
const abaOk = (n: string) => {
  if (!/^\d{9}$/.test(n)) return false;
  const d = [...n].map(Number);
  return (3 * (d[0]! + d[3]! + d[6]!) + 7 * (d[1]! + d[4]! + d[7]!) + (d[2]! + d[5]! + d[8]!)) % 10 === 0;
};

const bankSchema = z.strictObject({
  bankName: text(200).default(''),
  accountHolder: text(200).default(''),
  accountType: z.enum(['Checking', 'Savings', '']).default(''),
  routingNumber: z.string().trim().default('').refine((s) => !s || abaOk(s), 'Routing number must be a valid 9-digit US routing number'),
  accountNumber: z.string().trim().regex(/^[0-9A-Za-z-]{0,34}$/, 'Account number can only have letters, digits and dashes').default(''),
  swiftBic: z.string().trim().toUpperCase().regex(/^([A-Z0-9]{8}|[A-Z0-9]{11})?$/, 'SWIFT/BIC is 8 or 11 letters and digits').default(''),
  iban: z.string().trim().toUpperCase().transform((s) => s.replace(/\s+/g, '')).pipe(z.string().regex(/^([A-Z]{2}[0-9]{2}[A-Z0-9]{10,30})?$/, 'Check the IBAN')).default(''),
}).refine((b) => b.accountNumber || b.iban, 'Enter an account number or an IBAN');
export type BankDetails = z.infer<typeof bankSchema>;

/** Plain columns the API can write directly (camelCase; the column is its snake_case form). */
const fields = {
  legalName: z.string().trim().min(1, 'Enter the legal business name').max(200),
  displayName: text(200).optional(),
  type: z.enum(VENDOR_TYPES).optional(),
  status: z.enum(VENDOR_STATUSES).optional(),
  contactName: text(200).optional(),
  email: z.union([z.email().max(320), z.literal('')]).optional(),
  phone: text(50).optional(),
  website: text().optional(),
  mailStreet: text().optional(),
  mailCity: text(100).optional(),
  mailState: text(100).optional(),
  mailPostalCode: text(20).optional(),
  mailCountry: text(100).optional(),
  remitSameAsMailing: z.boolean().optional(),
  remitStreet: text().optional(),
  remitCity: text(100).optional(),
  remitState: text(100).optional(),
  remitPostalCode: text(20).optional(),
  remitCountry: text(100).optional(),
  is1099: z.boolean().optional(),
  taxForm: z.enum(TAX_FORMS).optional(),
  taxFormReceived: z.iso.date().nullable().optional(),
  paymentTerms: z.enum(PAYMENT_TERMS).optional(),
  paymentMethod: z.enum(VENDOR_PAYMENT_METHODS).optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Currency is a 3-letter code like USD').optional(),
  notes: z.string().max(20_000).optional(),
};
const secretFields = {
  taxId: z.string().trim().max(40).regex(/^[0-9A-Za-z -]*$/, 'Tax ID can only have letters, digits, spaces and dashes').nullable().optional(),
  bank: bankSchema.nullable().optional(),
};
const createSchema = z.strictObject({ ...fields, ...secretFields });
const updateSchema = z.strictObject({ ...fields, ...secretFields }).partial()
  .refine((b) => Object.keys(b).length > 0, 'Send at least one field to change');

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(VENDOR_STATUSES).optional(),
  type: z.enum(VENDOR_TYPES).optional(),
});

// Never send the encrypted columns out; add who created and last changed it.
const SELECT = `
  SELECT v.id, v.vendor_number, v.legal_name, v.display_name, v.type, v.status,
         v.contact_name, v.email, v.phone, v.website,
         v.mail_street, v.mail_city, v.mail_state, v.mail_postal_code, v.mail_country,
         v.remit_same_as_mailing, v.remit_street, v.remit_city, v.remit_state, v.remit_postal_code, v.remit_country,
         v.tax_id_last4, (v.tax_id_encrypted IS NOT NULL) AS has_tax_id, v.is_1099, v.tax_form, v.tax_form_received,
         v.payment_terms, v.payment_method, v.currency,
         (v.bank_details_encrypted IS NOT NULL) AS has_bank_details, v.bank_summary,
         v.notes, v.created_at, v.created_by, cu.name AS created_by_name, cu.email AS created_by_email,
         v.updated_at, v.updated_by, uu.name AS updated_by_name, uu.email AS updated_by_email
  FROM vendors v
  LEFT JOIN users cu ON cu.id = v.created_by
  LEFT JOIN users uu ON uu.id = v.updated_by`;

const one = async (id: string) => (await query(`${SELECT} WHERE v.id = $1`, [id]))[0];
const idParam = (raw: string) => {
  if (!UUID.test(raw)) throw notFound('Vendor');
  return raw;
};

/** Turns the body's taxId / bank into the encrypted columns. */
function secretColumns(body: { taxId?: string | null; bank?: BankDetails | null }): Row {
  const out: Row = {};
  if (body.taxId !== undefined) {
    const t = body.taxId?.trim() ?? '';
    out.taxIdEncrypted = t ? encrypt(t) : null;
    out.taxIdLast4 = t ? last4(t) : '';
  }
  if (body.bank !== undefined) {
    const b = body.bank;
    out.bankDetailsEncrypted = b ? encrypt(JSON.stringify(b)) : null;
    out.bankSummary = b ? [b.bankName || 'Bank account', `••${last4(b.accountNumber || b.iban)}`].join(' ') : '';
  }
  return out;
}

function columnsFor(body: Row) {
  const keys = Object.keys(body);
  // toSnake doesn't split before digits, so is1099 is named here.
  return { cols: keys.map((k) => ident(k === 'is1099' ? 'is_1099' : toSnake(k))), values: keys.map((k) => body[k]) };
}

const userId = (req: Request) => req.auth?.user.id ?? null;

export const vendorRoutes = Router();

vendorRoutes.get('/vendors', async (req, res) => {
  const { q, status, type } = listQuery.parse(req.query);
  const where: string[] = [];
  const values: unknown[] = [];
  if (status) { values.push(status); where.push(`v.status = $${values.length}`); }
  if (type) { values.push(type); where.push(`v.type = $${values.length}`); }
  if (q) {
    values.push('%' + q.replace(/[\\%_]/g, '\\$&') + '%');
    const p = '$' + values.length;
    where.push(`(v.legal_name ILIKE ${p} OR v.display_name ILIKE ${p} OR v.contact_name ILIKE ${p} OR v.email ILIKE ${p}
      OR ('V-' || v.vendor_number) ILIKE ${p} OR v.mail_city ILIKE ${p} OR v.notes ILIKE ${p})`);
  }
  const rows = await query(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY lower(v.legal_name)`, values);
  res.json({ data: rows, total: rows.length, limit: rows.length, offset: 0 });
});

vendorRoutes.get('/vendors/:id', async (req, res) => {
  const row = await one(idParam(req.params.id));
  if (!row) throw notFound('Vendor');
  res.json({ data: row });
});

vendorRoutes.get('/vendors/:id/sensitive', async (req, res) => {
  const id = idParam(req.params.id);
  const [row] = await query('SELECT tax_id_encrypted, bank_details_encrypted FROM vendors WHERE id = $1', [id]);
  if (!row) throw notFound('Vendor');
  let taxId: string | null = null;
  let bank: BankDetails | null = null;
  try {
    taxId = row.taxIdEncrypted ? decrypt(row.taxIdEncrypted as string) : null;
    bank = row.bankDetailsEncrypted ? JSON.parse(decrypt(row.bankDetailsEncrypted as string)) : null;
  } catch {
    throw new HttpError(500, "The saved tax ID or bank details can't be read with this server's encryption key.");
  }
  // Reads aren't normally audited; seeing bank details is.
  const u = req.auth?.user;
  await pool.query('INSERT INTO audit_log (user_id, user_email, method, path, status) VALUES ($1, $2, $3, $4, $5)',
    [u?.id ?? null, u?.email ?? '', 'GET', req.originalUrl.slice(0, 1000), 200]);
  res.set('Cache-Control', 'no-store').json({ data: { taxId, bank } });
});

vendorRoutes.post('/vendors', async (req, res) => {
  const { taxId, bank, ...plain } = createSchema.parse(req.body ?? {});
  const body: Row = { ...plain, ...secretColumns({ taxId, bank }), createdBy: userId(req), updatedBy: userId(req) };
  const { cols, values } = columnsFor(body);
  const [row] = await query(
    `INSERT INTO vendors (${cols.join(', ')}) VALUES (${values.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`, values);
  res.status(201).location(`/api/vendors/${row!.id}`).json({ data: await one(row!.id as string) });
});

vendorRoutes.patch('/vendors/:id', async (req, res) => {
  const id = idParam(req.params.id);
  const { taxId, bank, ...plain } = updateSchema.parse(req.body ?? {});
  const body: Row = { ...plain, ...secretColumns({ taxId, bank }), updatedBy: userId(req) };
  const { cols, values } = columnsFor(body);
  const [row] = await query(
    `UPDATE vendors SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING id`, [id, ...values]);
  if (!row) throw notFound('Vendor');
  res.json({ data: await one(id) });
});

vendorRoutes.delete('/vendors/:id', async (req, res) => {
  const [row] = await query('DELETE FROM vendors WHERE id = $1 RETURNING id', [idParam(req.params.id)]);
  if (!row) throw notFound('Vendor');
  res.status(204).end();
});
