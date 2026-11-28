// Vendor details: what Beaman needs to pay an account that has the Vendor type.
// The account itself holds the name, phone, website, mailing address and notes.
//
//   GET    /vendor-details                  every account's vendor details (for the Accounts list)
//   GET    /accounts/:id/vendor             one account's, or null if none are saved
//   PUT    /accounts/:id/vendor             save: send only what changes (the first save needs "create")
//   DELETE /accounts/:id/vendor             remove the saved details (the account stays)
//   GET    /accounts/:id/vendor/sensitive   the decrypted tax ID and bank details (needs "update"; logged)
//
// All of these go by the "Vendor details" permission area, not Accounts. Each
// route checks it itself as well as the rules in auth/permissions.ts, because
// those match the path exactly and Express also accepts other capitals and a
// trailing slash.
//
// The tax ID and bank details are sent in as `taxId` and `bank`, encrypted
// before they're saved (src/secrets.ts), and never included in the normal
// responses: those carry only `taxIdLast4`, `hasBankDetails` and `bankSummary`.
// Leave them out to keep them, or send null to remove them.

import { type Request, Router } from 'express';
import { z } from 'zod';
import { requirePermission } from '../auth/session.ts';
import { ident, pool, query, type Row, toSnake } from '../db.ts';
import { HttpError, notFound } from '../errors.ts';
import { decrypt, encrypt, last4 } from '../secrets.ts';

export const VENDOR_CATEGORIES = [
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

/** Every field is optional: a new row takes the column defaults. */
const saveSchema = z.strictObject({
  legalName: text(200),
  category: z.enum(VENDOR_CATEGORIES),
  status: z.enum(VENDOR_STATUSES),
  contactName: text(200),
  email: z.union([z.email().max(320), z.literal('')]),
  remitSameAsMailing: z.boolean(),
  remitStreet: text(),
  remitCity: text(100),
  remitState: text(100),
  remitPostalCode: text(20),
  remitCountry: text(100),
  is1099: z.boolean(),
  taxForm: z.enum(TAX_FORMS),
  taxFormReceived: z.iso.date().nullable(),
  paymentTerms: z.enum(PAYMENT_TERMS),
  paymentMethod: z.enum(VENDOR_PAYMENT_METHODS),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Currency is a 3-letter code like USD'),
  taxId: z.string().trim().max(40).regex(/^[0-9A-Za-z -]*$/, 'Tax ID can only have letters, digits, spaces and dashes').nullable(),
  bank: bankSchema.nullable(),
}).partial();

// Never send the encrypted columns out; add who created and last changed it.
const SELECT = `
  SELECT v.account_id, v.vendor_number, v.legal_name, v.category, v.status, v.contact_name, v.email,
         v.remit_same_as_mailing, v.remit_street, v.remit_city, v.remit_state, v.remit_postal_code, v.remit_country,
         v.tax_id_last4, (v.tax_id_encrypted IS NOT NULL) AS has_tax_id, v.is_1099, v.tax_form, v.tax_form_received,
         v.payment_terms, v.payment_method, v.currency,
         (v.bank_details_encrypted IS NOT NULL) AS has_bank_details, v.bank_summary,
         v.created_at, v.created_by, cu.name AS created_by_name, cu.email AS created_by_email,
         v.updated_at, v.updated_by, uu.name AS updated_by_name, uu.email AS updated_by_email
  FROM account_vendor_details v
  LEFT JOIN users cu ON cu.id = v.created_by
  LEFT JOIN users uu ON uu.id = v.updated_by`;

const one = async (accountId: string) => (await query(`${SELECT} WHERE v.account_id = $1`, [accountId]))[0];
const idParam = (raw: string) => {
  if (!UUID.test(raw)) throw notFound('Account');
  return raw;
};

async function findAccount(id: string) {
  const [account] = await query('SELECT types FROM accounts WHERE id = $1', [id]);
  if (!account) throw notFound('Account');
  return account as { types: string[] };
}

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

// toSnake doesn't split before digits, so is1099 is named here.
const column = (k: string) => ident(k === 'is1099' ? 'is_1099' : toSnake(k));

const userId = (req: Request) => req.auth?.user.id ?? null;

export const vendorRoutes = Router();

vendorRoutes.get('/vendor-details', async (req, res) => {
  requirePermission(req, 'vendors', 'read');
  const rows = await query(`${SELECT} ORDER BY v.vendor_number`);
  res.json({ data: rows, total: rows.length, limit: rows.length, offset: 0 });
});

vendorRoutes.get('/accounts/:id/vendor', async (req, res) => {
  requirePermission(req, 'vendors', 'read');
  const id = idParam(req.params.id);
  await findAccount(id);
  res.json({ data: (await one(id)) ?? null });
});

vendorRoutes.get('/accounts/:id/vendor/sensitive', async (req, res) => {
  requirePermission(req, 'vendors', 'update');
  const id = idParam(req.params.id);
  const [row] = await query('SELECT tax_id_encrypted, bank_details_encrypted FROM account_vendor_details WHERE account_id = $1', [id]);
  if (!row) throw notFound('Vendor details');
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

vendorRoutes.put('/accounts/:id/vendor', async (req, res) => {
  requirePermission(req, 'vendors', 'update');
  const id = idParam(req.params.id);
  const { taxId, bank, ...plain } = saveSchema.parse(req.body ?? {});
  const account = await findAccount(id);
  const exists = !!(await one(id));
  if (!exists) {
    requirePermission(req, 'vendors', 'create');
    if (!account.types.includes('Vendor')) throw new HttpError(409, "This account doesn't have the Vendor type");
  }
  const body: Row = { ...plain, ...secretColumns({ taxId, bank }), updatedBy: userId(req) };
  const insert: Row = { ...body, accountId: id, createdBy: userId(req) };
  const keys = Object.keys(insert);
  await query(
    `INSERT INTO account_vendor_details (${keys.map(column).join(', ')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(', ')})
     ON CONFLICT (account_id) DO UPDATE SET ${Object.keys(body).map((k) => `${column(k)} = EXCLUDED.${column(k)}`).join(', ')}`,
    keys.map((k) => insert[k]));
  res.status(exists ? 200 : 201).json({ data: await one(id) });
});

vendorRoutes.delete('/accounts/:id/vendor', async (req, res) => {
  requirePermission(req, 'vendors', 'delete');
  const [row] = await query('DELETE FROM account_vendor_details WHERE account_id = $1 RETURNING account_id', [idParam(req.params.id)]);
  if (!row) throw notFound('Vendor details');
  res.status(204).end();
});

// Deleting an account takes its saved tax and bank details with it, so that also
// needs Delete on Vendor details. Otherwise the request goes on to the accounts routes.
vendorRoutes.delete('/accounts/:id', async (req, _res, next) => {
  const id = req.params.id;
  if (UUID.test(id) && (await one(id))) requirePermission(req, 'vendors', 'delete');
  next();
});
