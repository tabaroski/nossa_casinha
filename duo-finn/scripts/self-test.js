// Teste de ponta a ponta da API (sem navegador): duas pessoas, convite, edições simultâneas, conflitos.
// Uso: npm run check            → testa com um SQLite temporário
//      DATABASE_URL=... npm run check  → testa no Postgres informado (use um banco vazio!)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'duofinn-test-'));
const env = { ...process.env };
if (!env.DATABASE_URL) env.DATA_DIR = tmp;
delete env.SETUP_TOKEN;
delete env.VERCEL;

const { createHandler } = await import('../src/server/app.js');
const { createHub } = await import('../src/server/hub.js');
const { exampleOps } = await import('../public/js/shared/seed.js');
const hub = createHub();
const handle = createHandler({ env, hub });
const BASE = 'http://test.local';

let passed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}\n    ${e.stack || e.message}`); process.exitCode = 1; throw e; }
}

function client(name) {
  let cookie = '';
  return {
    name,
    async req(method, url, body, { raw = false, noHeader = false } = {}) {
      const headers = { host: 'test.local' };
      if (!noHeader) headers['x-df-client'] = '1';
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (cookie) headers.cookie = cookie;
      const res = await handle(new Request(BASE + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }));
      const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      for (const c of sc) { const v = c.split(';')[0]; cookie = v.endsWith('=') ? '' : v; }
      if (raw) return res;
      const text = await res.text();
      let data = null; try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data };
    },
  };
}

let mid = 0;
const M = (ops, note) => ({ mid: `t${Date.now().toString(36)}${++mid}`, ops, note });

console.log(`\nDuo Finn — autoteste (${env.DATABASE_URL ? 'Postgres' : `SQLite em ${tmp}`})\n`);
const A = client('A');
const B = client('B');
let personA; let personB; let inviteToken; let seqA = 0;

try {
  await step('instalação nova pede configuração', async () => {
    const r = await A.req('GET', '/api/me');
    assert.equal(r.status, 401);
    assert.equal(r.data.needsSetup, true);
  });

  await step('bloqueia POST sem o cabeçalho do app (CSRF)', async () => {
    const r = await A.req('POST', '/api/setup', { name: 'X' }, { noHeader: true });
    assert.equal(r.status, 403);
  });

  await step('cria a casa (pessoa A)', async () => {
    const r = await A.req('POST', '/api/setup', { name: 'Gabriel', partnerName: 'Esposa', email: 'a@teste.com', password: 'senha-forte-1', month: '2026-12' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.user.email, 'a@teste.com');
    const me = await A.req('GET', '/api/me');
    assert.equal(me.status, 200);
  });

  await step('não deixa configurar duas vezes', async () => {
    const r = client('X'); const res = await r.req('POST', '/api/setup', { name: 'Y', partnerName: 'Z', email: 'y@teste.com', password: 'senha-forte-2' });
    assert.equal(res.status, 403);
  });

  await step('sincroniza o estado inicial', async () => {
    const r = await A.req('GET', '/api/sync?since=0');
    assert.equal(r.status, 200);
    const persons = r.data.docs.filter((d) => d.type === 'person').sort((a, b) => a.data.order - b.data.order);
    assert.equal(persons.length, 2);
    personA = persons[0].id; personB = persons[1].id;
    assert.ok(persons[0].data.userId);
    assert.equal(persons[1].data.userId, null);
    seqA = r.data.seq;
  });

  await step('carrega os dados de exemplo (uma mutação grande)', async () => {
    const ops = exampleOps({ meId: personA, partnerId: personB, today: '2026-11-10' });
    const r = await A.req('POST', '/api/sync', { since: seqA, mutations: [M(ops, 'carregou exemplo')] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.results[0].ok, true, JSON.stringify(r.data.results));
    assert.ok(r.data.docs.length > 20);
  });

  await step('gera convite e B aceita com o próprio login', async () => {
    const r = await A.req('POST', '/api/invite', {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    inviteToken = r.data.url.split('/convite/')[1];
    const info = await B.req('GET', `/api/invite/${inviteToken}`);
    assert.equal(info.data.valid, true);
    const acc = await B.req('POST', `/api/invite/${inviteToken}/accept`, { name: 'Esposa', email: 'b@teste.com', password: 'senha-forte-3' });
    assert.equal(acc.status, 201, JSON.stringify(acc.data));
    assert.equal(acc.data.personId, personB);
  });

  await step('convite não pode ser reutilizado', async () => {
    const C = client('C');
    const acc = await C.req('POST', `/api/invite/${inviteToken}/accept`, { name: 'Outro', email: 'c@teste.com', password: 'senha-forte-4' });
    assert.equal(acc.status, 400);
    const inv = await A.req('POST', '/api/invite', {});
    assert.equal(inv.status, 409);
  });

  await step('edições simultâneas em campos diferentes do mesmo item não se perdem', async () => {
    const months = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'];
    const jobs = [];
    months.forEach((mm, i) => {
      const who = i % 2 ? B : A;
      jobs.push(who.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'ex-luz', type: 'bill', set: { [`paid.${mm}`]: { at: new Date().toISOString(), by: who === A ? personA : personB } } }])] }));
    });
    jobs.push(B.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'ex-luz', type: 'bill', set: { amounts: [{ from: '2026-12', value: 34000 }, { from: '2027-03', value: 36000 }] } }])] }));
    jobs.push(A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'ex-luz', type: 'bill', set: { dueDay: 7 } }])] }));
    const res = await Promise.all(jobs);
    for (const r of res) { assert.equal(r.status, 200); assert.ok(r.data.results.every((x) => x.ok), JSON.stringify(r.data.results)); }
    const a = await A.req('GET', '/api/sync?since=0');
    const luz = a.data.docs.find((d) => d.id === 'ex-luz').data;
    for (const mm of months) assert.ok(luz.paid[mm], `faltou paid.${mm}`);
    assert.equal(luz.amounts.length, 2);
    assert.equal(luz.dueDay, 7);
  });

  await step('mesmo campo editado pelos dois: os dois aparelhos convergem para o mesmo valor', async () => {
    await Promise.all([
      A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'ex-internet', type: 'bill', set: { name: 'Internet (A)' } }])] }),
      B.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'ex-internet', type: 'bill', set: { name: 'Internet (B)' } }])] }),
    ]);
    const a = await A.req('GET', '/api/sync?since=0');
    const b = await B.req('GET', '/api/sync?since=0');
    const na = a.data.docs.find((d) => d.id === 'ex-internet').data.name;
    const nb = b.data.docs.find((d) => d.id === 'ex-internet').data.name;
    assert.equal(na, nb);
    assert.ok(['Internet (A)', 'Internet (B)'].includes(na));
  });

  await step('pull incremental devolve só o que mudou', async () => {
    const base = await A.req('GET', '/api/sync?since=0');
    const s0 = base.data.seq;
    await B.req('POST', '/api/sync', { since: s0, mutations: [M([{ id: 'ex-condominio', type: 'bill', set: { [`overrides.2026-12`]: 160000 } }], 'mudou o condomínio')] });
    const inc = await A.req('GET', `/api/sync?since=${s0}`);
    assert.deepEqual(inc.data.docs.map((d) => d.id), ['ex-condominio']);
    assert.equal(inc.data.docs[0].by, personB);
    assert.ok(inc.data.seq > s0);
  });

  await step('reenviar a mesma mutação não aplica duas vezes', async () => {
    const m = M([{ id: 'mv-dup', type: 'movement', create: true, set: { kind: 'aporte', amount: 1000, date: '2026-12-02', personId: personA } }]);
    const r1 = await A.req('POST', '/api/sync', { since: 0, mutations: [m] });
    const r2 = await A.req('POST', '/api/sync', { since: 0, mutations: [m] });
    assert.equal(r1.data.results[0].duplicate, false);
    assert.equal(r2.data.results[0].duplicate, true);
  });

  await step('editar algo que a outra pessoa apagou dá erro amigável', async () => {
    await A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'ex-academia', type: 'bill', del: true }])] });
    const r = await B.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'ex-academia', type: 'bill', set: { name: 'Academia nova' } }])] });
    assert.equal(r.data.results[0].ok, false);
    assert.match(r.data.results[0].error, /apagado/);
  });

  await step('dados inválidos são recusados pelo servidor', async () => {
    const bad = [
      [{ id: 'x1', type: 'bill', create: true, set: { name: 'X', scope: 'casa', dueDay: 40, startMonth: '2026-12', amounts: [] } }],
      [{ id: 'x2', type: 'bill', create: true, set: { name: 'X', scope: 'casa', dueDay: 5, startMonth: '2026-12', amounts: [{ from: '2026-12', value: '100' }] } }],
      [{ id: 'x3', type: 'entry', create: true, set: { kind: 'despesa', personId: personA, amount: 100, date: '2026-12-01', description: 'ok', hack: 1 } }],
      [{ id: 'x4', type: 'nope', create: true, set: {} }],
      [{ id: '../x', type: 'bill', create: true, set: {} }],
      [{ id: 'ex-luz', type: 'bill', set: { '__proto__.polluted': 1 } }],
    ];
    for (const ops of bad) {
      const r = await A.req('POST', '/api/sync', { since: 0, mutations: [M(ops)] });
      assert.equal(r.data.results[0].ok, false, JSON.stringify(ops));
    }
    assert.equal({}.polluted, undefined);
  });

  await step('assinatura no cartão: o servidor aceita, reajusta e encerra', async () => {
    const sub = { cardId: 'ex-card-santander', description: 'Academia app', amount: 4990, installments: 1, date: '2026-11-15', firstStatement: '2026-12', recurring: true, category: 'assinaturas', personId: personA };
    const ok = await A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'sub-teste', type: 'purchase', create: true, set: sub }], 'adicionou assinatura')] });
    assert.equal(ok.data.results[0].ok, true, JSON.stringify(ok.data.results));
    const up = await B.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'sub-teste', type: 'purchase', set: { amounts: [{ from: '2026-12', value: 4990 }, { from: '2027-04', value: 5490 }], endStatement: '2027-09' } }])] });
    assert.equal(up.data.results[0].ok, true, JSON.stringify(up.data.results));
    const bad = await A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'sub-teste', type: 'purchase', set: { endStatement: 'setembro' } }])] });
    assert.equal(bad.data.results[0].ok, false);
    const { buildModel } = await import('../public/js/data/model.js');
    const all = await A.req('GET', '/api/sync?since=0');
    const model = buildModel(all.data.docs.filter((d) => !d.deleted).map((d) => ({ ...d.data, id: d.id, type: d.type })), { today: '2026-11-10' });
    const card = model.cards.find((c) => c.id === 'ex-card-santander');
    const line = (mm) => model.statementLines(card, mm).find((l) => l.purchase.id === 'sub-teste');
    assert.equal(line('2027-03').amount, 4990);
    assert.equal(line('2027-04').amount, 5490);
    assert.equal(line('2027-09').amount, 5490);
    assert.equal(line('2027-10'), undefined, 'encerrada depois de set/27');
  });

  await step('ninguém troca o login de uma pessoa pela API', async () => {
    const r = await B.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: personA, type: 'person', set: { userId: 'u_hacker' } }])] });
    assert.equal(r.data.results[0].ok, false);
    const ok = await B.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: personB, type: 'person', set: { name: 'Ana', color: 'purple' } }])] });
    assert.equal(ok.data.results[0].ok, true);
  });

  await step('histórico mostra o que a outra pessoa fez', async () => {
    const r = await A.req('GET', '/api/activity?limit=10');
    assert.ok(r.data.items.some((i) => i.note === 'mudou o condomínio' && i.userId === personB));
  });

  await step('login: senha errada recusa; certa entra', async () => {
    const X = client('X');
    const bad = await X.req('POST', '/api/login', { email: 'a@teste.com', password: 'errada' });
    assert.equal(bad.status, 401);
    const ok = await X.req('POST', '/api/login', { email: 'A@Teste.com', password: 'senha-forte-1' });
    assert.equal(ok.status, 200);
    const out = await X.req('POST', '/api/logout', {});
    assert.equal(out.status, 200);
    const me = await X.req('GET', '/api/me');
    assert.equal(me.status, 401);
  });

  await step('backup: exportar e importar de volta', async () => {
    const ex = await A.req('GET', '/api/export');
    assert.equal(ex.status, 200);
    const backup = ex.data;
    assert.ok(backup.docs.length > 20);
    await A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'ex-luz', type: 'bill', del: true }])] });
    const im = await A.req('POST', '/api/import', backup);
    assert.equal(im.status, 200, JSON.stringify(im.data));
    const after = await A.req('GET', '/api/sync?since=0');
    assert.ok(after.data.docs.find((d) => d.id === 'ex-luz' && !d.deleted));
  });

  await step('tempo real: avisa as conexões abertas da casa', async () => {
    const seen = [];
    const me = await A.req('GET', '/api/me');
    const un = hub.subscribe(me.data.household.id, (s) => seen.push(s));
    await B.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'ex-luz', type: 'bill', set: { dueDay: 8 } }])] });
    un();
    assert.equal(seen.length, 1);
  });

  await step('troca de senha encerra as outras sessões', async () => {
    const X = client('X');
    await X.req('POST', '/api/login', { email: 'b@teste.com', password: 'senha-forte-3' });
    const r = await B.req('POST', '/api/password', { current: 'senha-forte-3', next: 'senha-nova-123' });
    assert.equal(r.status, 200);
    assert.equal((await X.req('GET', '/api/me')).status, 401);
    assert.equal((await B.req('GET', '/api/me')).status, 200);
  });

  console.log(`\n  ${passed} verificações passaram.\n`);
} catch {
  console.error('\n  Falhou. Veja o erro acima.\n');
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignora */ }
  setTimeout(() => process.exit(process.exitCode || 0), 50);
}
