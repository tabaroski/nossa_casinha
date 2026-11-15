// Redefine a senha de uma conta (para quem esqueceu). Encerra as sessões abertas dessa conta.
// Uso:  npm run reset-password -- email@exemplo.com
//       (na Vercel: rode no seu computador com DATABASE_URL=<string do Neon> npm run reset-password -- email)
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const envFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

const { openDb } = await import('../src/server/db/index.js');
const { hashPassword, normalizeEmail } = await import('../src/server/auth.js');

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); else rl.output.write('*'); };
    }
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer); });
  });
}

const email = normalizeEmail(process.argv[2] || (await ask('E-mail da conta: ')));
const db = await openDb(process.env);
const user = await db.getUserByEmail(email);
if (!user) {
  console.error(`\n  Nenhuma conta com o e-mail ${email}.\n`);
  process.exit(1);
}
const p1 = await ask('Nova senha (mín. 8 caracteres): ', true);
const p2 = await ask('Repita a nova senha: ', true);
if (p1 !== p2) { console.error('\n  As senhas não conferem.\n'); process.exit(1); }
if (p1.length < 8) { console.error('\n  A senha precisa ter pelo menos 8 caracteres.\n'); process.exit(1); }
await db.setPassword(user.id, await hashPassword(p1));
await db.deleteOtherSessions(user.id, '');
console.log(`\n  Senha de ${user.name} (${email}) redefinida. Entre de novo no app.\n`);
try { await db.close(); } catch { /* ignora */ }
process.exit(0);
