// Escolhe o banco: Postgres se houver DATABASE_URL (Vercel/Neon), senão SQLite local (Raspberry Pi)
let pending = null;

export function openDb(env = process.env) {
  if (!pending) {
    pending = (async () => {
      const url = env.DATABASE_URL || env.POSTGRES_URL || env.POSTGRES_PRISMA_URL || env.DATABASE_URL_UNPOOLED;
      if (url) {
        const { createPostgres } = await import('./postgres.js');
        return createPostgres(url, env);
      }
      if (env.VERCEL) {
        throw new Error('Na Vercel é preciso um banco Postgres: conecte o Neon em Storage (cria DATABASE_URL) e faça um novo deploy.');
      }
      const { createSqlite } = await import('./sqlite.js');
      return createSqlite(env.DATA_DIR || './data');
    })();
    pending.catch(() => { pending = null; });
  }
  return pending;
}
