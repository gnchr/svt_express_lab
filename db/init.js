import { readFile } from 'node:fs/promises';
import { createPool } from './connection.js';

if (!process.env.DATABASE_URL) {
  console.error('Укажите DATABASE_URL в .env или окружении.');
  process.exitCode = 1;
} else {
  const pool = createPool(process.env.DATABASE_URL);
  try {
    const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
    await pool.query(schema);
    console.log('Схема tasks готова.');
  } catch (error) {
    console.error('Не удалось подготовить схему PostgreSQL', error.code ?? error.name);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
