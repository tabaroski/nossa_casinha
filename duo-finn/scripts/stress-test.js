// Estresse de sincronização: 2 pessoas mandando muitas edições ao mesmo tempo enquanto
// um terceiro aparelho puxa mudanças incrementalmente. Verifica que nada se perde.
// Uso: npm run stress   (SQLite temporário)  |  DATABASE_URL=... npm run stress (Postgres VAZIO)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'duofinn-stress-'));
const env = { ...process.env };
if (!env.DATABASE_URL) env.DATA_DIR = tmp;
const { createHandler } = await import('../src/server/app.js');
const handle = createHandler({ env, hub: null });

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const headers = { host: 't.local', 'x-df-client': '1' };
    if (body) headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    const res = await handle(new Request(`http://t.local${url}`, { method, headers, body: body ? JSON.stringify(body) : undefined }));
    for (const c of res.headers.getSetCookie()) cookie = c.split(';')[0];
    return res.json();
  };
}
const A = client(); const B = client(); const C = client();
await A('POST', '/api/setup', { name: 'A', partnerName: 'B', email: 'a@x.com', password: 'senha-forte-1', month: '2026-01' });
const inv = await A('POST', '/api/invite', {});
await B('POST', `/api/invite/${inv.url.split('/convite/')[1]}/accept`, { name: 'B', email: 'b@x.com', password: 'senha-forte-2' });
await C('POST', '/api/login', { email: 'a@x.com', password: 'senha-forte-1' });
const persons = (await A('GET', '/api/sync?since=0')).docs.filter((d) => d.type === 'person');
const [pa, pb] = persons.map((p) => p.id);
await A('POST', '/api/sync', { mutations: [{ mid: 'base', ops: [{ id: 'conta', type: 'bill', create: true, set: { name: 'Conta', scope: 'casa', payerId: pa, dueDay: 5, startMonth: '2026-01', amounts: [{ from: '2026-01', value: 100 }] } }] }] });

// réplica do aparelho C: puxa sem parar durante a tempestade
const replica = new Map(); let cseq = 0; let stop = false; let pulls = 0;
const puller = (async () => {
  while (!stop) {
    const r = await C('GET', `/api/sync?since=${cseq}`);
    for (const d of r.docs) { const cur = replica.get(d.id); if (!cur || d.seq >= cur.seq) replica.set(d.id, d); }
    cseq = r.seq; pulls++;
    await new Promise((res) => setTimeout(res, 3));
  }
})();

const N = 150; const t0 = Date.now();
const jobs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < N; i++) {
  if (i % 10 === 0) await sleep(15); // ondas, para os pulls se intercalarem com as escritas
  const mm = `2026-${String((i % 12) + 1).padStart(2, '0')}`;
  jobs.push(A('POST', '/api/sync', { mutations: [{ mid: `a${i}`, ops: [
    { id: 'conta', type: 'bill', set: { [`overrides.${mm}`]: 1000 + i } },
    { id: `e-a-${i}`, type: 'entry', create: true, set: { kind: 'despesa', personId: pa, amount: i + 1, date: '2026-03-10', description: `A${i}` } },
  ] }] }));
  jobs.push(B('POST', '/api/sync', { mutations: [{ mid: `b${i}`, ops: [
    { id: 'conta', type: 'bill', set: { [`paid.${mm}`]: { at: '2026-03-10T00:00:00.000Z', by: pb } } },
    { id: `e-b-${i}`, type: 'entry', create: true, set: { kind: 'despesa', personId: pb, amount: i + 1, date: '2026-03-11', description: `B${i}` } },
  ] }] }));
}
const res = await Promise.all(jobs);
const ms = Date.now() - t0;
stop = true; await puller;
// último pull para alcançar o fim
const fin = await C('GET', `/api/sync?since=${cseq}`);
for (const d of fin.docs) replica.set(d.id, d);

assert.ok(res.every((r) => r.results?.[0]?.ok), 'alguma mutação falhou');
const all = await A('GET', '/api/sync?since=0');
const server = new Map(all.docs.map((d) => [d.id, d]));
const entries = all.docs.filter((d) => d.type === 'entry');
assert.equal(entries.length, N * 2, 'lançamentos perdidos');
const conta = server.get('conta').data;
assert.equal(Object.keys(conta.paid).length, 12, 'pagamentos perdidos');
assert.equal(Object.keys(conta.overrides).length, 12, 'valores perdidos');
// a réplica que puxou incrementalmente deve ser idêntica ao servidor
for (const [id, d] of server) assert.deepEqual(replica.get(id)?.data, d.data, `réplica divergiu em ${id}`);
// cada mutação ganha um seq próprio (docs da mesma mutação compartilham o mesmo)
const seqs = new Set(all.docs.map((d) => d.seq));
assert.ok(seqs.size >= N * 2, 'mutações com seq repetido');
console.log(`\n  ✓ ${N * 2} mutações simultâneas em ${ms} ms, ${pulls} pulls incrementais durante a carga`);
console.log('  ✓ nenhuma edição perdida; a réplica incremental ficou idêntica ao servidor\n');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
