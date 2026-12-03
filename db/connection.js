import pg from 'pg';

export function createPool(connectionString) {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 3000 });
  pool.on('error', (error) => {
    console.error('Ошибка фонового подключения к PostgreSQL', error.code ?? error.name);
  });
  return pool;
}
