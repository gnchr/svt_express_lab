import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { createApp } from '../app.js';

const author = { login: 'test.student', fullName: 'Тестовый Студент' };
const token = randomUUID();
const connectionString = process.env.TEST_DATABASE_URL;

async function serve(pool) {
  const server = createApp({ pool, author, token }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function request(path, { method = 'GET', body, authorization = token } = {}) {
    const headers = {};
    if (authorization) headers.Authorization = `Bearer ${authorization}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const type = response.headers.get('content-type');
    const data = type?.startsWith('application/json') ? await response.json() : await response.text();
    return { status: response.status, type, data };
  }

  return { request, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('Отказ PostgreSQL возвращает 503 с JSON-ошибкой', async () => {
  const pool = { query: async () => { throw Object.assign(new Error(), { code: 'ECONNREFUSED' }); } };
  const service = await serve(pool);
  try {
    const result = await service.request('/api/tasks/?runId=manual');
    assert.equal(result.status, 503);
    assert.match(result.type, /^application\/json/);
    assert.equal(typeof result.data.error, 'string');
  } finally {
    await service.close();
  }
});

test('HTTP-контракт и синхронизация с PostgreSQL', {
  skip: !connectionString && 'Укажите TEST_DATABASE_URL для теста PostgreSQL',
}, async () => {
  const schema = `todo_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool({ connectionString });
  const poolConfig = { connectionString, options: `-c search_path=${schema}` };
  const appPool = new pg.Pool(poolConfig);
  const directPool = new pg.Pool(poolConfig);
  let service;

  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await appPool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
    service = await serve(appPool);
    const { request } = service;
    const login = await request('/login/', { authorization: '' });
    assert.equal(login.status, 200);
    assert.match(login.type, /^text\/plain/);
    assert.equal(login.data, author.login);
    assert.equal((await request('/api/author/', { authorization: '' })).status, 401);
    assert.deepEqual((await request('/api/author/')).data, author);
    assert.equal((await request('/api/author')).status, 404);

    for (const path of ['/api/tasks/', '/api/tasks/?runId=a&runId=b', '/api/tasks/?runId=a%0A', '/api/tasks/no-uuid/']) {
      assert.equal((await request(path)).status, 400);
    }
    assert.deepEqual((await request('/api/tasks/?runId=manual')).data, []);
    const create = (body, authorization = token) => request('/api/tasks/', { method: 'POST', body, authorization });
    assert.equal((await create('{', 'invalid')).status, 401);
    for (const body of ['{', [], { title: '  ', runId: 'manual' }, { title: 'я'.repeat(201), runId: 'manual' },
      { title: true, runId: 'manual' }, { title: 'Дело', runId: 'ручной' }, { title: 'Дело' },
      { title: 'Дело', runId: 'manual', ownerLogin: 'someone' }]) {
      assert.equal((await create(body)).status, 400);
    }

    const created = await create({ title: '  Проверить API  ', runId: 'manual' });
    assert.equal(created.status, 201);
    assert.match(created.type, /^application\/json/);
    const task = created.data;
    assert.deepEqual(Object.keys(task).sort(), ['createdAt', 'done', 'id', 'ownerLogin', 'runId', 'title']);
    assert.equal(task.title, 'Проверить API');
    assert.equal(task.ownerLogin, author.login);
    assert.equal(task.runId, 'manual');
    assert.equal(task.done, false);
    assert.equal(task.createdAt, new Date(task.createdAt).toISOString());
    const path = `/api/tasks/${task.id}/`;
    assert.deepEqual((await request(path)).data, task);

    const selectTask = () => directPool.query('SELECT title, done FROM tasks WHERE id = $1', [task.id]);
    assert.deepEqual((await selectTask()).rows, [{ title: 'Проверить API', done: false }]);
    const patch = (body) => request(path, { method: 'PATCH', body });
    for (const body of [{}, { done: null }, { done: 'true' }, { runId: 'another' }]) {
      assert.equal((await patch(body)).status, 400);
    }
    assert.equal((await patch({ title: 'Переименовано', done: true })).status, 200);
    assert.deepEqual((await selectTask()).rows, [{ title: 'Переименовано', done: true }]);
    assert.deepEqual((await patch({ done: false })).data, { ...task, title: 'Переименовано', done: false });

    const externalId = randomUUID();
    const foreignId = randomUUID();
    await directPool.query('UPDATE tasks SET title = $1, done = true WHERE id = $2', ['Из SQL', task.id]);
    await directPool.query(`INSERT INTO tasks (id, owner_login, title, run_id)
      VALUES ($1, $2, 'Вставлено через SQL', 'manual'), ($3, 'other', 'Чужое дело', 'manual')`,
    [externalId, author.login, foreignId]);
    assert.equal((await request(path)).data.title, 'Из SQL');
    assert.equal((await request(path)).data.done, true);
    assert.equal((await request(`/api/tasks/${foreignId}/`)).status, 404);
    assert.deepEqual((await request('/api/tasks/?runId=manual')).data.map((record) => record.id), [task.id, externalId]);
    assert.deepEqual((await request('/api/tasks/?runId=another')).data, []);

    await service.close();
    service = await serve(appPool);
    assert.equal((await service.request(path)).data.title, 'Из SQL');
    await directPool.query('DELETE FROM tasks WHERE id = $1', [externalId]);
    assert.equal((await service.request(`/api/tasks/${externalId}/`)).status, 404);
    assert.equal((await service.request(path, { method: 'DELETE' })).status, 204);
    assert.equal((await selectTask()).rowCount, 0);
    assert.equal((await service.request(path, { method: 'DELETE' })).status, 404);
    assert.equal((await service.request(path, { method: 'PATCH', body: { done: true } })).status, 404);
    assert.deepEqual((await service.request('/api/tasks/?runId=manual')).data, []);
  } finally {
    await service?.close();
    await Promise.all([appPool.end(), directPool.end()]);
    try {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await admin.end();
    }
  }
});
