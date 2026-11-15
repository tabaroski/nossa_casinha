// Cópia de segurança do banco SQLite (Raspberry Pi). Guarda em data/backups e mantém as últimas N.
// Uso: npm run backup            (N = BACKUP_KEEP, padrão 14)
// Na Vercel/Postgres use o botão "Baixar backup" do app (Nossa renda → Dados) ou o pg_dump.
import fs from 'node:fs';
import path from 'node:path';

const envFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

if (process.env.DATABASE_URL) {
  console.log('\n  Usando Postgres: faça o backup pelo app (Nossa renda → Dados → Baixar backup) ou com pg_dump.\n');
  process.exit(0);
}

const { openDb } = await import('../src/server/db/index.js');
const { backupSqlite } = await import('../src/server/backup.js');
const db = await openDb(process.env);
const file = await backupSqlite(db, process.env.DATA_DIR || './data', Number(process.env.BACKUP_KEEP || 14), 'manual');
console.log(`\n  Backup salvo em ${file}\n`);
db.close();
