// Backups do SQLite: cópia consistente (VACUUM INTO) com rotação
import fs from 'node:fs';
import path from 'node:path';

export async function backupSqlite(db, dataDir, keep = 14, prefix = 'auto') {
  const dir = path.resolve(dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const file = path.join(dir, `duofinn-${prefix}-${stamp}.db`);
  if (fs.existsSync(file)) fs.rmSync(file);
  await db.backup(file);
  const mine = fs.readdirSync(dir).filter((f) => f.startsWith(`duofinn-${prefix}-`) && f.endsWith('.db')).sort();
  for (const old of mine.slice(0, Math.max(0, mine.length - keep))) fs.rmSync(path.join(dir, old));
  return file;
}
