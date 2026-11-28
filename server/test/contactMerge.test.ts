import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { pool } from '../src/db.ts';
import { api, apiAs, create, signInAs, useTestServer } from './helpers.ts';

useTestServer();

describe('referral partner', () => {
  test('is off by default, can be ticked and filtered', async () => {
    const plain = await create('/contacts', { name: 'Pat Plain' });
    assert.equal(plain.referralPartner, false);
    const ref = await create('/contacts', { name: 'Rae Referrer', referralPartner: true });
    assert.equal(ref.referralPartner, true);
    const list = await api('GET', '/contacts?referralPartner=true');
    assert.deepEqual(list.body.data.map((c: any) => c.id), [ref.id]);
    const off = await api('PATCH', `/contacts/${ref.id}`, { referralPartner: false });
    assert.equal(off.body.data.referralPartner, false);
  });
});

describe('merging contacts', () => {
  test('combines the records, moves their history and deletes the other', async () => {
    const account = await create('/accounts', { name: 'Acme' });
    const keep = await create('/contacts', {
      name: 'Jane Doe', title: 'CFO', emails: ['jane@acme.test'], tags: ['LinkedIn'], notes: 'Met at lunch',
      followUp: '2026-06-01', dateAdded: '2026-02-01',
    });
    const from = await create('/contacts', {
      name: 'Janie Doe', title: 'Controller', mobile: '913-555-0100', emails: ['JANE@acme.test', 'jd@home.test'],
      tags: ['Outlook', 'linkedin'], notes: 'Prefers text', accountId: account.id, referralPartner: true,
      followUp: '2026-05-01', dateAdded: '2026-03-01',
    });
    await create('/activities', { contactId: from.id, activityDate: '2026-04-01', type: 'Call', body: 'Called' });
    const byName = await create('/trips', { tripDate: '2026-04-02', miles: 5, contactName: 'Janie Doe' });
    const byLink = await create('/trips', { tripDate: '2026-04-03', miles: 6, contactId: from.id });
    const both = await create('/opportunities', { name: 'Both on it' });
    const only = await create('/opportunities', { name: 'Only the other' });
    await api('PUT', `/opportunities/${both.id}/contacts`, { contactIds: [keep.id, from.id] });
    await api('PUT', `/opportunities/${only.id}/contacts`, { contactIds: [from.id] });

    const res = await api('POST', `/contacts/${keep.id}/merge`, { fromId: from.id });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const c = res.body.data;
    assert.equal(c.name, 'Jane Doe');
    assert.equal(c.title, 'CFO', 'nothing on the kept record is overwritten');
    assert.equal(c.mobile, '913-555-0100', 'blanks are filled');
    assert.equal(c.accountId, account.id);
    assert.equal(c.referralPartner, true);
    assert.deepEqual(c.emails, ['jane@acme.test', 'jd@home.test']);
    assert.deepEqual(c.tags, ['LinkedIn', 'Outlook']);
    assert.equal(c.followUp, '2026-05-01');
    assert.equal(c.dateAdded, '2026-02-01');
    assert.equal(c.notes, 'Met at lunch\n\nPrefers text\n\nMerged from Janie Doe:\nName: Janie Doe\nJob title: Controller');

    assert.equal((await api('GET', `/contacts/${from.id}`)).status, 404);
    const summary = (await api('GET', `/reports/contacts/${keep.id}`)).body.data;
    assert.deepEqual(summary.trips.map((t: any) => t.id), [byLink.id, byName.id]);
    assert.deepEqual(summary.opportunities.map((o: any) => o.name).sort(), ['Both on it', 'Only the other']);
    const notes = await api('GET', `/activities?contactId=${keep.id}`);
    assert.equal(notes.body.data.length, 1);
  });

  test('refuses itself, a missing record, and notes too long to combine', async () => {
    const a = await create('/contacts', { name: 'A', notes: 'a'.repeat(15_000) });
    const b = await create('/contacts', { name: 'B', notes: 'b'.repeat(15_000) });
    assert.equal((await api('POST', `/contacts/${a.id}/merge`, { fromId: a.id })).status, 400);
    assert.equal((await api('POST', `/contacts/${a.id}/merge`, { fromId: '00000000-0000-4000-8000-000000000000' })).status, 404);
    assert.equal((await api('POST', `/contacts/${a.id}/merge`, { fromId: b.id })).status, 409);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM contacts');
    assert.equal(rows[0].n, 2, 'nothing changed');
  });

  test('needs both update and delete on contacts', async () => {
    const a = await create('/contacts', { name: 'A' });
    const b = await create('/contacts', { name: 'B' });
    const viewer = await signInAs('Viewer');
    assert.equal((await apiAs(viewer.token, 'POST', `/contacts/${a.id}/merge`, { fromId: b.id })).status, 403);
    await pool.query(`UPDATE role_permissions SET can_update = true WHERE area = 'contacts' AND role_id = $1`, [viewer.user.role_id]);
    assert.equal((await apiAs(viewer.token, 'POST', `/contacts/${a.id}/merge`, { fromId: b.id })).status, 403, 'update alone is not enough');
    const manager = await signInAs('Manager');
    assert.equal((await apiAs(manager.token, 'POST', `/contacts/${a.id}/merge`, { fromId: b.id })).status, 200);
  });
});

describe('budget project status', () => {
  test('a project is active while any of its tasks is', async () => {
    const person = await create('/resources', { name: 'Sam' });
    const project = async (code: string, actives: boolean[], taskNumber: number) => {
      const p = await create('/projects', { code, name: code });
      for (const [i, active] of actives.entries()) {
        await create('/tasks', { taskNumber: taskNumber + i, projectId: p.id, resourceId: person.id, name: 'Work', active });
      }
    };
    await project('LIVE', [false, true], 501);
    await project('DONE', [false, false], 601);
    const res = await api('GET', '/reports/budgets');
    assert.deepEqual(Object.fromEntries(res.body.data.map((p: any) => [p.code, p.active])), { LIVE: true, DONE: false });
  });
});
