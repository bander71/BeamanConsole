import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

// A throwaway key, so tests never touch the real key file.
process.env.BEAMAN_DATA_KEY ??= randomBytes(32).toString('base64');

const { pool } = await import('../src/db.ts');
const { api, apiAs, create, signInAs, useTestServer } = await import('./helpers.ts');

useTestServer();

const BANK = { bankName: 'First Bank', accountHolder: 'Acme Supply LLC', accountType: 'Checking', routingNumber: '021000021', accountNumber: '000123456789' };
const vendor = (name: string) => create('/accounts', { name, types: ['Vendor'] });
const save = (id: string, body: unknown) => api('PUT', `/accounts/${id}/vendor`, body);

describe('account types', () => {
  test('an account can have several, filtered by any one of them', async () => {
    const both = await create('/accounts', { name: 'Acme', types: ['Vendor', 'Client', 'Vendor'] });
    assert.deepEqual(both.types, ['Client', 'Vendor'], 'no repeats, in the list order');
    await create('/accounts', { name: 'Beta', types: ['Client'] });
    assert.deepEqual((await create('/accounts', { name: 'Gamma' })).types, []);

    const names = async (q: string) => (await api('GET', `/accounts${q}`)).body.data.map((a: any) => a.name);
    assert.deepEqual(await names('?type=Vendor'), ['Acme']);
    assert.deepEqual(await names('?type=Client'), ['Acme', 'Beta']);
    assert.equal((await api('POST', '/accounts', { name: 'X', types: ['Customer'] })).status, 400);
    assert.deepEqual((await api('PATCH', `/accounts/${both.id}`, { types: [] })).body.data.types, []);
  });
});

describe('vendor details', () => {
  test('save gives a vendor number and keeps secrets out of responses and the database', async () => {
    const a = await vendor('Acme');
    assert.equal((await api('GET', `/accounts/${a.id}/vendor`)).body.data, null);

    const res = await save(a.id, {
      legalName: 'Acme Supply LLC', category: 'Supplier', email: 'ap@acme.test', taxId: '12-3456789', is1099: true,
      taxForm: 'W-9', taxFormReceived: '2026-01-15', paymentTerms: 'Net 30', paymentMethod: 'ACH', bank: BANK,
    });
    assert.equal(res.status, 201);
    const v = res.body.data;
    assert.equal(v.accountId, a.id);
    assert.equal(v.vendorNumber, 1001);
    assert.equal(v.is1099, true);
    assert.equal(v.taxIdLast4, '6789');
    assert.equal(v.bankSummary, 'First Bank ••6789');
    assert.equal(v.status, 'Active');
    assert.ok(v.createdBy && v.createdByEmail && v.updatedBy);
    const everything = JSON.stringify([v, (await api('GET', '/vendor-details')).body, (await api('GET', '/accounts')).body]);
    assert.doesNotMatch(everything, /3456789|000123456789|021000021|Encrypted/, 'no secrets in any response');

    const { rows: [raw] } = await pool.query('SELECT * FROM account_vendor_details WHERE account_id = $1', [a.id]);
    assert.match(raw.tax_id_encrypted, /^v1:/);
    assert.doesNotMatch(raw.bank_details_encrypted + raw.tax_id_encrypted, /000123456789|3456789/, 'stored encrypted');

    const s = await api('GET', `/accounts/${a.id}/vendor/sensitive`);
    assert.equal(s.body.data.taxId, '12-3456789');
    assert.equal(s.body.data.bank.accountNumber, '000123456789');
    const { rows: audit } = await pool.query("SELECT * FROM audit_log WHERE path LIKE '%/sensitive'");
    assert.equal(audit.length, 1, 'viewing bank details is logged');
  });

  test('a later save changes only what is sent, and validates', async () => {
    const a = await vendor('Acme');
    await save(a.id, { taxId: '12-3456789', bank: BANK, category: 'Utility' });
    const kept = await save(a.id, { status: 'On hold', remitSameAsMailing: false, remitStreet: 'PO Box 9' });
    assert.equal(kept.status, 200);
    assert.equal(kept.body.data.status, 'On hold');
    assert.equal(kept.body.data.category, 'Utility');
    assert.equal(kept.body.data.hasBankDetails, true, 'leaving bank out keeps it');

    const cleared = await save(a.id, { bank: null, taxId: null });
    assert.equal(cleared.body.data.hasBankDetails, false);
    assert.equal(cleared.body.data.hasTaxId, false);
    assert.equal(cleared.body.data.bankSummary, '');

    assert.equal((await save(a.id, { bank: { ...BANK, routingNumber: '123456789' } })).status, 400);
    assert.equal((await save(a.id, { status: 'Gone' })).status, 400);
  });

  test('only a Vendor account can get them, and they outlive unticking the type', async () => {
    const client = await create('/accounts', { name: 'Beta', types: ['Client'] });
    assert.equal((await save(client.id, {})).status, 409);
    const a = await vendor('Acme');
    await save(a.id, { bank: BANK });
    await api('PATCH', `/accounts/${a.id}`, { types: ['Client'] });
    assert.equal((await api('GET', `/accounts/${a.id}/vendor`)).body.data.hasBankDetails, true);
    assert.equal((await api('DELETE', `/accounts/${a.id}`)).status, 204);
    assert.equal((await pool.query('SELECT 1 FROM account_vendor_details')).rowCount, 0);
  });

  test('roles: bank details need Update, however the address is typed', async () => {
    const a = await vendor('Acme');
    await save(a.id, { bank: BANK });
    const { token } = await signInAs('Viewer');
    assert.equal((await apiAs(token, 'GET', `/accounts/${a.id}/vendor`)).status, 200);
    for (const p of ['vendor/sensitive', 'vendor/Sensitive', 'vendor/sensitive/', 'Vendor/sensitive']) {
      assert.equal((await apiAs(token, 'GET', `/accounts/${a.id}/${p}`)).status, 403, p);
    }
    assert.equal((await apiAs(token, 'PUT', `/accounts/${a.id}/vendor`, { status: 'Inactive' })).status, 403);

    const { token: emp } = await signInAs('Employee');
    assert.equal((await apiAs(emp, 'GET', '/accounts')).status, 200);
    for (const p of [`/accounts/${a.id}/vendor`, `/accounts/${a.id}/VENDOR`, '/vendor-details', '/Vendor-Details']) {
      assert.equal((await apiAs(emp, 'GET', p)).status, 403, p);
    }

    // A manager can delete accounts, but not ones holding bank details they can't delete.
    const { token: manager } = await signInAs('Manager');
    assert.equal((await apiAs(manager, 'DELETE', `/accounts/${a.id}`)).status, 403);
    const { token: books } = await signInAs('Accounting');
    assert.equal((await apiAs(books, 'PUT', `/accounts/${a.id}/vendor`, { status: 'Inactive' })).status, 200);
    assert.equal((await apiAs(books, 'DELETE', `/accounts/${a.id}/vendor`)).status, 204);
    assert.equal((await apiAs(manager, 'DELETE', `/accounts/${a.id}`)).status, 204);
  });
});

describe('moving the old vendors table into accounts (migration 008)', () => {
  test('joins matching accounts, creates the rest, and keeps every detail', async () => {
    const dir = path.resolve(import.meta.dirname, '../../db/migrations');
    const sql = (f: string) => readFile(path.join(dir, f), 'utf8');
    const client = await pool.connect();
    try {
      // Rebuild the schema as it was before 008 in a scratch schema, then run 008 on it.
      await client.query('BEGIN');
      await client.query('CREATE SCHEMA move_test');
      await client.query('SET LOCAL search_path = move_test, public');
      for (const f of ['001_initial_schema.sql', '004_auth.sql', '006_vendors.sql']) await client.query(await sql(f));
      await client.query(`INSERT INTO accounts (name, aliases, type, phone) VALUES
        ('Acme', '{Acme Supply LLC}', 'Client', '111'), ('Plain', '{}', NULL, '')`);
      await client.query(`INSERT INTO vendors (legal_name, display_name, phone, notes, tax_id_encrypted, mail_street, mail_city)
        VALUES ('Acme Supply LLC', '', '222', 'Pays monthly', 'v1:x', '1 Main St', 'Austin')`);
      await client.query(`INSERT INTO vendors (legal_name, display_name, phone) VALUES ('Cloud Software Inc', 'CloudCo', '333')`);
      await client.query(await sql('008_vendors_into_accounts.sql'));

      const { rows } = await client.query(`SELECT a.name, a.types, a.phone, a.address, a.notes, d.vendor_number, d.legal_name, d.tax_id_encrypted
        FROM accounts a LEFT JOIN account_vendor_details d ON d.account_id = a.id ORDER BY a.name`);
      assert.deepEqual(rows.map((r) => [r.name, r.types, r.vendor_number, r.legal_name]), [
        ['Acme', ['Client', 'Vendor'], 1001, 'Acme Supply LLC'],
        ['CloudCo', ['Vendor'], 1002, 'Cloud Software Inc'],
        ['Plain', [], null, null],
      ]);
      assert.equal(rows[0].phone, '111', 'what the account had is not overwritten');
      assert.equal(rows[0].notes, 'Pays monthly\n\nVendor phone: 222');
      assert.equal(rows[0].address, '1 Main St, Austin, United States');
      assert.equal(rows[0].tax_id_encrypted, 'v1:x');
      assert.equal(rows[1].address, '');
      const { rows: [{ n }] } = await client.query("SELECT nextval('vendor_number_seq')::int AS n");
      assert.equal(n, 1003, 'numbering carries on');
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
