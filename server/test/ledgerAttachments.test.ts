import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, apiAs, create, signInAs, useTestServer } from './helpers.ts';

useTestServer();

const PDF = new TextEncoder().encode('%PDF-1.4\nan invoice\n%%EOF');
const expense = () => create('/ledger', { entryDate: '2026-03-02', type: 'expense', category: 'Travel', amount: 120 });

const upload = async (id: string, file: Uint8Array, name = 'bill.pdf') => {
  const admin = (await signInAs('Admin')).token;
  return apiAs(admin, 'PUT', `/ledger/${id}/attachment?name=${encodeURIComponent(name)}`, file, { 'content-type': 'application/octet-stream' });
};

test('an invoice can be attached to an expense, viewed and removed', async () => {
  const { id } = await expense();
  assert.equal((await api('GET', `/ledger/${id}/attachment`)).status, 404);

  const put = await upload(id, PDF, 'C:\\bills\\March bill.pdf');
  assert.equal(put.status, 200);
  assert.deepEqual(put.body.data, { attachmentName: 'March bill.pdf', contentType: 'application/pdf' });
  assert.equal((await api('GET', '/ledger')).body.data[0].attachmentName, 'March bill.pdf');

  const got = await api('GET', `/ledger/${id}/attachment`);
  assert.equal(got.status, 200);
  assert.equal(got.type, 'application/pdf');
  assert.equal(got.body, new TextDecoder().decode(PDF));

  assert.equal((await api('DELETE', `/ledger/${id}/attachment`)).status, 204);
  assert.equal((await api('GET', `/ledger/${id}`)).body.data.attachmentName, '');
  assert.equal((await api('GET', `/ledger/${id}/attachment`)).status, 404);
});

test('only PDFs and pictures up to 10 MB are accepted', async () => {
  const { id } = await expense();
  assert.equal((await upload(id, new TextEncoder().encode('<script>alert(1)</script>'), 'x.pdf')).status, 400);
  const big = new Uint8Array(10 * 1024 * 1024 + 1);
  big.set(PDF);
  assert.equal((await upload(id, big)).status, 413);
  assert.equal((await upload('00000000-0000-0000-0000-000000000000', PDF)).status, 404);
  // The name is set by the upload only, never by editing the entry.
  assert.equal((await api('PATCH', `/ledger/${id}`, { attachmentName: 'fake.pdf' })).status, 400);
});

test('attachments need Accounting permission and go when the entry is deleted', async () => {
  const { id } = await expense();
  await upload(id, PDF);
  const employee = (await signInAs('Employee')).token;
  assert.equal((await apiAs(employee, 'GET', `/ledger/${id}/attachment`)).status, 403);
  const viewer = (await signInAs('Viewer')).token;
  assert.equal((await apiAs(viewer, 'GET', `/ledger/${id}/attachment`)).status, 200);
  assert.equal((await apiAs(viewer, 'DELETE', `/ledger/${id}/attachment`)).status, 403);

  assert.equal((await api('DELETE', `/ledger/${id}`)).status, 204);
  assert.equal((await api('GET', `/ledger/${id}/attachment`)).status, 404);
});
