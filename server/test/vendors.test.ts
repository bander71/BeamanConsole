import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';

// A throwaway key, so tests never touch the real key file.
process.env.BEAMAN_DATA_KEY ??= randomBytes(32).toString('base64');

const { pool } = await import('../src/db.ts');
const { api, apiAs, create, signInAs, useTestServer } = await import('./helpers.ts');

useTestServer();

const BANK = { bankName: 'First Bank', accountHolder: 'Acme Supply LLC', accountType: 'Checking', routingNumber: '021000021', accountNumber: '000123456789' };

describe('vendors', () => {
  test('create gives a vendor number and keeps secrets out of responses and the database', async () => {
    const v = await create('/vendors', {
      legalName: 'Acme Supply LLC', displayName: 'Acme', type: 'Supplier', email: 'ap@acme.test',
      taxId: '12-3456789', is1099: true, taxForm: 'W-9', taxFormReceived: '2026-01-15', paymentTerms: 'Net 30',
      paymentMethod: 'ACH', bank: BANK,
    });
    assert.equal(v.vendorNumber, 1001);
    assert.equal(v.is1099, true);
    assert.equal(v.taxIdLast4, '6789');
    assert.equal(v.hasBankDetails, true);
    assert.equal(v.bankSummary, 'First Bank ••6789');
    assert.equal(v.status, 'Active');
    assert.ok(v.createdBy && v.createdByEmail && v.updatedBy);
    const json = JSON.stringify(v);
    assert.doesNotMatch(json, /3456789|000123456789|021000021|Encrypted/, 'no secrets in the response');

    const { rows: [raw] } = await pool.query('SELECT * FROM vendors WHERE id = $1', [v.id]);
    assert.match(raw.tax_id_encrypted, /^v1:/);
    assert.doesNotMatch(raw.bank_details_encrypted + raw.tax_id_encrypted, /000123456789|3456789/, 'stored encrypted');

    const s = await api('GET', `/vendors/${v.id}/sensitive`);
    assert.equal(s.status, 200);
    assert.equal(s.body.data.taxId, '12-3456789');
    assert.equal(s.body.data.bank.accountNumber, '000123456789');
    const { rows: audit } = await pool.query("SELECT * FROM audit_log WHERE path LIKE '%/sensitive'");
    assert.equal(audit.length, 1, 'viewing bank details is logged');

    const second = await create('/vendors', { legalName: 'Beta Services' });
    assert.equal(second.vendorNumber, 1002);
  });

  test('update keeps or clears secrets, and validates', async () => {
    const v = await create('/vendors', { legalName: 'Acme', taxId: '12-3456789', bank: BANK });
    const kept = await api('PATCH', `/vendors/${v.id}`, { status: 'On hold', remitSameAsMailing: false, remitStreet: 'PO Box 9' });
    assert.equal(kept.status, 200);
    assert.equal(kept.body.data.status, 'On hold');
    assert.equal(kept.body.data.hasBankDetails, true, 'leaving bank out keeps it');

    const cleared = await api('PATCH', `/vendors/${v.id}`, { bank: null, taxId: null });
    assert.equal(cleared.body.data.hasBankDetails, false);
    assert.equal(cleared.body.data.hasTaxId, false);
    assert.equal(cleared.body.data.bankSummary, '');

    const badRouting = await api('PATCH', `/vendors/${v.id}`, { bank: { ...BANK, routingNumber: '123456789' } });
    assert.equal(badRouting.status, 400);
    assert.equal((await api('POST', '/vendors', { legalName: 'acme' })).status, 409, 'legal names are unique');
    assert.equal((await api('POST', '/vendors', { legalName: 'X', status: 'Gone' })).status, 400);
  });

  test('list filters by status and searches', async () => {
    await create('/vendors', { legalName: 'Acme Supply', status: 'Active' });
    await create('/vendors', { legalName: 'Old Printer Co', status: 'Inactive', contactName: 'Pat Lee' });
    assert.equal((await api('GET', '/vendors?status=Inactive')).body.data.length, 1);
    assert.deepEqual((await api('GET', '/vendors?q=pat')).body.data.map((v: any) => v.legalName), ['Old Printer Co']);
    assert.equal((await api('GET', '/vendors?q=V-1001')).body.data.length, 1);
  });

  test('a read-only role sees vendors but not bank details', async () => {
    const v = await create('/vendors', { legalName: 'Acme', bank: BANK });
    const { token } = await signInAs('Viewer');
    assert.equal((await apiAs(token, 'GET', '/vendors')).status, 200);
    assert.equal((await apiAs(token, 'GET', `/vendors/${v.id}/sensitive`)).status, 403);
    assert.equal((await apiAs(token, 'POST', '/vendors', { legalName: 'Nope' })).status, 403);
    const { token: emp } = await signInAs('Employee');
    assert.equal((await apiAs(emp, 'GET', '/vendors')).status, 403);
  });
});
