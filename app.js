import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';

const publicDirectory = fileURLToPath(new URL('./public/', import.meta.url));
const taskColumns = 'id, owner_login AS "ownerLogin", title, done, run_id AS "runId", created_at AS "createdAt"';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validateId(id) {
  if (id.length !== 36 || !uuidPattern.test(id)) throw new HttpError(400, 'Неверный UUID дела.');
  return id;
}

function validateTitle(value) {
  const title = typeof value === 'string' ? value.trim() : '';
  const length = [...title].length;
  if (length < 1 || length > 200 || title.includes('\0') || !title.isWellFormed()) {
    throw new HttpError(400, 'Укажите название длиной от 1 до 200 символов.');
  }
  return title;
}

function validateRunId(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 64 || /[^A-Za-z0-9_-]/.test(value)) {
    throw new HttpError(400, 'runId должен содержать 1–64 символа: A–Z, a–z, 0–9, _ или -.');
  }
  return value;
}

function validateBody(body, allowedFields) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Ожидается JSON-объект.');
  }
  const fields = Object.keys(body);
  if (fields.length === 0 || fields.some((field) => !allowedFields.includes(field))) {
    throw new HttpError(400, `Допустимые поля: ${allowedFields.join(', ')}.`);
  }
}

function requireTask(task) {
  if (!task) throw new HttpError(404, 'Дело не найдено.');
  return task;
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest();
}

export function createApp({ pool, author, token }) {
  const app = express();
  const expectedTokenDigest = tokenDigest(token);
  const parseJson = express.json();

  app.disable('x-powered-by');
  app.disable('etag');
  app.enable('strict routing');
  app.use((_request, response, next) => {
    response.set('X-Content-Type-Options', 'nosniff');
    response.set('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    next();
  });

  async function query(sql, params) {
    try {
      const { rows } = await pool.query(sql, params);
      return rows;
    } catch (error) {
      console.error('Ошибка запроса PostgreSQL', error.code ?? error.name);
      throw new HttpError(503, 'База данных временно недоступна.');
    }
  }

  app.get('/login/', (_request, response) => {
    response.set('Cache-Control', 'no-store').type('text/plain').send(author.login);
  });

  app.use('/api', (request, response, next) => {
    response.set('Cache-Control', 'no-store');
    const bearer = /^Bearer +(\S+)$/i.exec(request.get('authorization') ?? '');
    if (!bearer || !timingSafeEqual(tokenDigest(bearer[1]), expectedTokenDigest)) {
      response.set('WWW-Authenticate', 'Bearer');
      throw new HttpError(401, 'Требуется действующий токен.');
    }
    next();
  });

  app.get('/api/author/', (_request, response) => response.json(author));

  app.post('/api/tasks/', parseJson, async (request, response) => {
    validateBody(request.body, ['title', 'runId']);
    const title = validateTitle(request.body.title);
    const runId = validateRunId(request.body.runId);
    const [task] = await query(
      `INSERT INTO tasks (id, owner_login, title, run_id)
       VALUES ($1, $2, $3, $4) RETURNING ${taskColumns}`,
      [randomUUID(), author.login, title, runId],
    );
    response.status(201).json(task);
  });

  app.get('/api/tasks/', async (request, response) => {
    const runId = validateRunId(request.query.runId);
    const tasks = await query(
      `SELECT ${taskColumns} FROM tasks
       WHERE owner_login = $1 AND run_id = $2 ORDER BY created_at, id`,
      [author.login, runId],
    );
    response.json(tasks);
  });

  app.get('/api/tasks/:id/', async (request, response) => {
    const [task] = await query(
      `SELECT ${taskColumns} FROM tasks WHERE id = $1 AND owner_login = $2`,
      [validateId(request.params.id), author.login],
    );
    response.json(requireTask(task));
  });

  app.patch('/api/tasks/:id/', parseJson, async (request, response) => {
    const id = validateId(request.params.id);
    validateBody(request.body, ['title', 'done']);
    const title = Object.hasOwn(request.body, 'title') ? validateTitle(request.body.title) : null;
    const done = Object.hasOwn(request.body, 'done') ? request.body.done : null;
    if (Object.hasOwn(request.body, 'done') && typeof done !== 'boolean') {
      throw new HttpError(400, 'Поле done должно быть логическим значением.');
    }
    const [task] = await query(
      `UPDATE tasks SET title = COALESCE($3, title), done = COALESCE($4, done)
       WHERE id = $1 AND owner_login = $2 RETURNING ${taskColumns}`,
      [id, author.login, title, done],
    );
    response.json(requireTask(task));
  });

  app.delete('/api/tasks/:id/', async (request, response) => {
    const [task] = await query('DELETE FROM tasks WHERE id = $1 AND owner_login = $2 RETURNING id',
      [validateId(request.params.id), author.login]);
    requireTask(task);
    response.status(204).end();
  });

  app.use('/api', (_request, _response) => {
    throw new HttpError(404, 'Маршрут API не найден.');
  });
  app.use(express.static(publicDirectory));

  app.use((error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof HttpError) return response.status(error.status).json({ error: error.message });
    if (error.status >= 400 && error.status < 500) {
      return response.status(400).json({ error: 'Некорректный запрос или JSON.' });
    }
    console.error('Ошибка приложения', error.code ?? error.name);
    return response.status(500).json({ error: 'Внутренняя ошибка сервера.' });
  });

  return app;
}
