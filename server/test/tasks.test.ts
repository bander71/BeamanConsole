import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { api, create, useTestServer } from './helpers.ts';

useTestServer();

const isoDay = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};

describe('tasks on ended projects', () => {
  test('a project past its end date takes no new tasks', async () => {
    const resource = await create('/resources', { name: 'Pat Lee' });
    const ended = await create('/projects', { code: 'OLD', name: 'Old work', startDate: '2025-01-01', endDate: '2025-06-30' });
    const current = await create('/projects', { code: 'NOW', name: 'Current work', startDate: '2025-01-01', endDate: isoDay(30) });
    const open = await create('/projects', { code: 'OPEN', name: 'No end date' });
    const task = (taskNumber: number, projectId: string) => ({ taskNumber, projectId, resourceId: resource.id, name: 'Work' });

    const refused = await api('POST', '/tasks', task(501, ended.id));
    assert.equal(refused.status, 400);
    assert.match(refused.body.error.message, /OLD ended on 2025-06-30/);

    assert.equal((await api('POST', '/tasks', task(502, current.id))).status, 201);
    const onOpen = await create('/tasks', task(503, open.id));

    // Moving a task onto an ended project is refused too.
    const moved = await api('PATCH', `/tasks/${onOpen.id}`, { projectId: ended.id });
    assert.equal(moved.status, 400);
  });

  test('tasks already on a project that has ended stay editable', async () => {
    const resource = await create('/resources', { name: 'Pat Lee' });
    const project = await create('/projects', { code: 'WRAP', name: 'Wrapping up', startDate: '2025-01-01' });
    const existing = await create('/tasks', { taskNumber: 601, projectId: project.id, resourceId: resource.id, name: 'Work' });
    assert.equal((await api('PATCH', `/projects/${project.id}`, { endDate: '2025-12-31' })).status, 200);

    const renamed = await api('PATCH', `/tasks/${existing.id}`, { name: 'Final work', projectId: project.id, active: false });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.data.name, 'Final work');
  });
});
