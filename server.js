import { createApp } from './app.js';
import { createPool } from './db/connection.js';

function requireSetting(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Укажите ${name} в .env или окружении.`);
  return value;
}

const author = {
  login: requireSetting('MOODLE_LOGIN'),
  fullName: requireSetting('MOODLE_FULL_NAME'),
};
const token = requireSetting('API_TOKEN');
if (!/^[\x21-\x7e]+$/.test(token)) {
  throw new Error('API_TOKEN должен содержать только печатные ASCII-символы без пробелов.');
}

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT должен быть целым числом от 1 до 65535.');
}

const pool = createPool(requireSetting('DATABASE_URL'));
const app = createApp({ pool, author, token });
const server = app.listen(port, host, () => {
  console.log(`Список дел доступен на http://${host}:${port}/`);
});

function stop() {
  server.close(async () => {
    await pool.end();
  });
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
