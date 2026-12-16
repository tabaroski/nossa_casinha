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
// "internet" falsa para o teste do Client ID Metadata Document (client_id = URL https)
const CIMD_URL = 'https://agente.exemplo.com/oauth/client.json';
const fakeFetch = async (url) => {
  if (url === CIMD_URL) {
    return new Response(JSON.stringify({ client_id: CIMD_URL, client_name: 'Agente CIMD', redirect_uris: ['https://agente.exemplo.com/callback'], token_endpoint_auth_method: 'none' }), { headers: { 'content-type': 'application/json' } });
  }
  return new Response('não encontrado', { status: 404 });
};
const handle = createHandler({ env, hub, fetchImpl: fakeFetch });
const crypto = await import('node:crypto');
const BASE = 'http://test.local';

let passed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}\n    ${e.stack || e.message}`); process.exitCode = 1; throw e; }
}

function client(name) {
  const jar = new Map(); // cookies (nome → valor)
  return {
    name,
    jar,
    async req(method, url, body, { raw = false, noHeader = false, headers: extra = {}, form = null } = {}) {
      const headers = { host: 'test.local', ...extra };
      if (!noHeader) headers['x-df-client'] = '1';
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (form) headers['content-type'] = 'application/x-www-form-urlencoded';
      if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
      const payload = form ? new URLSearchParams(form).toString() : body !== undefined ? JSON.stringify(body) : undefined;
      const res = await handle(new Request(BASE + url, { method, headers, body: payload, redirect: 'manual' }));
      const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      for (const c of sc) {
        const [kv] = c.split(';'); const i = kv.indexOf('=');
        const k = kv.slice(0, i).trim(); const v = kv.slice(i + 1).trim();
        if (!v || /max-age=0/i.test(c)) jar.delete(k); else jar.set(k, v);
      }
      if (raw) return res;
      const text = await res.text();
      let data = null; try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data, headers: res.headers };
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

  await step('gastos por categoria: planejado × real fecha com o saldo e segue o mês da compra', async () => {
    const { buildModel } = await import('../public/js/data/model.js');
    const me = await A.req('GET', '/api/me');
    const load = async () => {
      const all = await A.req('GET', '/api/sync?since=0');
      return buildModel(all.data.docs.filter((d) => !d.deleted).map((d) => ({ ...d.data, id: d.id, type: d.type })), { userId: me.data.user.id, today: '2026-12-16' });
    };
    let model = await load();
    const rep = model.categoryReport('2026-12', { pid: personA, mode: 'meu' });
    assert.equal(rep.basis, 'fatura', 'o exemplo conta o cartão pelo mês da fatura');
    const s = model.month('2026-12').saldo(personA);
    // real = o que o saldo previsto desconta (casa + pessoais + gastos) + aportes avulsos na reserva
    const aportes = rep.rows.flatMap((x) => x.items).filter((it) => it.kind === 'aporte').reduce((acc, it) => acc + it.amount, 0);
    assert.ok(Math.abs(rep.totals.real - (s.casa + s.pessoais + s.diaSpent + aportes)) <= 2, `real ${rep.totals.real} ≠ saldo ${s.casa + s.pessoais + s.diaSpent} + aportes ${aportes}`);
    assert.equal(rep.rows.find((r) => r.id === 'mercado').planned, 140000);
    assert.ok(rep.rows.some((r) => r.diff < 0), 'alguma categoria passou do planejado');
    const casal = model.categoryReport('2026-12', { pid: personA, mode: 'casal' });
    assert.ok(casal.totals.planned > rep.totals.planned && casal.missing.length === 0);
    // compra parcelada em 10/12 no Santander (fecha dia 27): fatura de janeiro em diante
    const buy = { cardId: 'ex-card-santander', description: 'Show', amount: 90000, installments: 3, date: '2026-12-10', firstStatement: '2027-01', category: 'lazer', personId: personA };
    let r = await A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'buy-cat', type: 'purchase', create: true, set: buy }])] });
    assert.equal(r.data.results[0].ok, true, JSON.stringify(r.data.results));
    model = await load();
    const line = (mm, basis) => model.categoryReport(mm, { pid: personA, basis }).rows.find((x) => x.id === 'lazer')?.items.find((it) => it.ref.id === 'buy-cat');
    assert.equal(line('2026-12', 'compra')?.amount, 30000, 'mês da compra: 1ª parcela em dezembro');
    assert.equal(line('2027-02', 'compra')?.inst, '3/3');
    assert.equal(line('2026-12', 'fatura'), undefined, 'mês da fatura: nada em dezembro');
    assert.equal(line('2027-03', 'fatura')?.inst, '3/3');
    // planejado com "a partir de": dezembro fica, janeiro muda
    r = await A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: personA, type: 'person', set: { 'budgets.lazer.amounts': [{ from: '2026-12', value: 30000 }, { from: '2027-01', value: 50000 }] } }], 'atualizou o planejado')] });
    assert.equal(r.data.results[0].ok, true, JSON.stringify(r.data.results));
    const bad = await A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: personA, type: 'person', set: { 'budgets.naoexiste.amounts': [{ from: '2026-12', value: 1 }] } }])] });
    assert.equal(bad.data.results[0].ok, false, 'categoria inválida no planejado é recusada');
    model = await load();
    assert.equal(model.budgetOf(personA, 'lazer', '2026-12'), 30000);
    assert.equal(model.budgetOf(personA, 'lazer', '2027-04'), 50000);
    // B vê o planejado e a configuração da casa
    r = await B.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'settings', type: 'settings', set: { cardBasis: 'compra' } }])] });
    assert.equal(r.data.results[0].ok, true);
    model = await load();
    assert.equal(model.categoryReport('2026-12', { pid: personA }).basis, 'compra');
    await A.req('POST', '/api/sync', { since: 0, mutations: [M([{ id: 'settings', type: 'settings', set: { cardBasis: 'fatura' } }, { id: 'buy-cat', type: 'purchase', del: true }])] });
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


  // ======================= agentes de IA: login OAuth + MCP =======================
  const pkce = () => { const verifier = crypto.randomBytes(48).toString('base64url'); return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }; };
  const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
  const MCP_URL = `${BASE}/api/mcp`;
  let claudeId; let tokens; let gastoId; let grantId;
  const agent = client('agente'); // o servidor do Claude (sem cookie)
  const rpc = async (token, method, params, { id = 1 } = {}) => {
    const r = await agent.req('POST', '/api/mcp', { jsonrpc: '2.0', id, method, params }, { noHeader: true, headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' } });
    return r;
  };
  const call = async (token, name, args) => {
    const r = await rpc(token, 'tools/call', { name, arguments: args });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.result;
  };
  // percorre o fluxo inteiro como o Claude/Muse fariam: autorizar → tela de permissão → token
  async function connect(person, clientId, { access = 'write', redirect = REDIRECT, scope = 'duofinn:read duofinn:write' } = {}) {
    const { verifier, challenge } = pkce();
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-123', scope, resource: MCP_URL });
    const az = await person.req('GET', `/api/oauth/authorize?${q}`, undefined, { noHeader: true });
    assert.equal(az.status, 302, String(az.data));
    const loc = az.headers.get('location');
    assert.match(loc, /^\/#\/conectar\/[A-Za-z0-9_-]{40,}$/);
    const reqId = loc.split('/').pop();
    const info = await person.req('GET', `/api/oauth/request/${reqId}`);
    assert.equal(info.status, 200, JSON.stringify(info.data));
    const ok = await person.req('POST', `/api/oauth/request/${reqId}/approve`, { access });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    const back = new URL(ok.data.redirect);
    assert.equal(back.origin + back.pathname, redirect);
    assert.equal(back.searchParams.get('state'), 'st-123');
    assert.equal(back.searchParams.get('iss'), BASE);
    const tk = await agent.req('POST', '/api/oauth/token', undefined, { noHeader: true, form: { grant_type: 'authorization_code', code: back.searchParams.get('code'), redirect_uri: redirect, client_id: clientId, code_verifier: verifier, resource: MCP_URL } });
    assert.equal(tk.status, 200, JSON.stringify(tk.data));
    return { ...tk.data, reqId, info: info.data };
  }

  await step('agentes: sem token o MCP responde 401 apontando para o login (descoberta OAuth)', async () => {
    const r = await agent.req('POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { noHeader: true });
    assert.equal(r.status, 401);
    const wa = r.headers.get('www-authenticate');
    assert.match(wa, /^Bearer /);
    assert.match(wa, /resource_metadata="http:\/\/test\.local\/\.well-known\/oauth-protected-resource\/api\/mcp"/);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    const prm = await agent.req('GET', '/.well-known/oauth-protected-resource/api/mcp', undefined, { noHeader: true });
    assert.equal(prm.status, 200);
    assert.equal(prm.data.resource, MCP_URL);
    assert.deepEqual(prm.data.authorization_servers, [BASE]);
    // na Vercel o caminho chega reescrito (vercel.json): /api?__p=.well-known/...
    const as = await agent.req('GET', '/api?__p=.well-known/oauth-authorization-server', undefined, { noHeader: true });
    assert.equal(as.status, 200);
    assert.equal(as.data.issuer, BASE);
    assert.equal(as.data.token_endpoint, `${BASE}/api/oauth/token`);
    assert.deepEqual(as.data.code_challenge_methods_supported, ['S256']);
    assert.ok(as.data.registration_endpoint && as.data.client_id_metadata_document_supported);
    const pre = await agent.req('OPTIONS', '/api/mcp', undefined, { noHeader: true, raw: true });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  });

  await step('agentes: registro dinâmico aceita o app e recusa endereços de retorno perigosos', async () => {
    const r = await agent.req('POST', '/api/oauth/register', { client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }, { noHeader: true, headers: { origin: 'https://claude.ai' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.match(r.data.client_id, /^dfc_/);
    assert.equal(r.data.client_secret, undefined);
    claudeId = r.data.client_id;
    for (const bad of ['javascript:alert(1)', 'http://evil.com/cb', 'https://x.com/cb#frag', 'data:text/html,oi']) {
      const b = await agent.req('POST', '/api/oauth/register', { client_name: 'X', redirect_uris: [bad], token_endpoint_auth_method: 'none' }, { noHeader: true });
      assert.equal(b.status, 400, bad);
      assert.equal(b.data.error, 'invalid_redirect_uri');
    }
    const loop = await agent.req('POST', '/api/oauth/register', { redirect_uris: ['http://127.0.0.1:33418/callback'], token_endpoint_auth_method: 'none' }, { noHeader: true });
    assert.equal(loop.status, 201);
  });

  await step('agentes: autorização exige PKCE e recusa app ou retorno desconhecidos', async () => {
    const q = (o) => `/api/oauth/authorize?${new URLSearchParams(o)}`;
    const base = { response_type: 'code', client_id: claudeId, redirect_uri: REDIRECT, state: 's1' };
    const noPkce = await A.req('GET', q(base), undefined, { noHeader: true });
    assert.equal(noPkce.status, 302);
    const loc = new URL(noPkce.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, REDIRECT);
    assert.equal(loc.searchParams.get('error'), 'invalid_request');
    assert.equal(loc.searchParams.get('state'), 's1');
    const unknown = await A.req('GET', q({ ...base, client_id: 'dfc_naoexiste', code_challenge: pkce().challenge, code_challenge_method: 'S256' }), undefined, { noHeader: true });
    assert.equal(unknown.status, 400);
    assert.match(unknown.data, /App não reconhecido/);
    const wrongBack = await A.req('GET', q({ ...base, redirect_uri: 'https://evil.com/cb', code_challenge: pkce().challenge, code_challenge_method: 'S256' }), undefined, { noHeader: true });
    assert.equal(wrongBack.status, 400, 'não pode redirecionar para um endereço não registrado');
    const plain = await A.req('GET', q({ ...base, code_challenge: 'a'.repeat(43), code_challenge_method: 'plain' }), undefined, { noHeader: true });
    assert.equal(new URL(plain.headers.get('location')).searchParams.get('error'), 'invalid_request');
  });

  await step('agentes: pedido de conexão só vale no navegador que o iniciou e é de uso único', async () => {
    const { challenge } = pkce();
    const q = new URLSearchParams({ response_type: 'code', client_id: claudeId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'x' });
    const az = await A.req('GET', `/api/oauth/authorize?${q}`, undefined, { noHeader: true });
    const reqId = az.headers.get('location').split('/').pop();
    // link repassado para outra pessoa (B logada, mas sem o cookie do pedido) não funciona
    const other = await B.req('POST', `/api/oauth/request/${reqId}/approve`, { access: 'write' });
    assert.equal(other.status, 403);
    const info = await B.req('GET', `/api/oauth/request/${reqId}`);
    assert.equal(info.data.sameBrowser, false);
    // sem o cabeçalho do app (CSRF) também não
    const csrf = await A.req('POST', `/api/oauth/request/${reqId}/approve`, { access: 'write' }, { noHeader: true });
    assert.equal(csrf.status, 403);
    const deny = await A.req('POST', `/api/oauth/request/${reqId}/deny`, {});
    assert.equal(deny.status, 200);
    assert.equal(new URL(deny.data.redirect).searchParams.get('error'), 'access_denied');
    const again = await A.req('POST', `/api/oauth/request/${reqId}/approve`, { access: 'write' });
    assert.equal(again.status, 404);
  });

  await step('agentes: fluxo completo (autorizar → permitir → token) e código de uso único', async () => {
    tokens = await connect(A, claudeId);
    assert.match(tokens.access_token, /^dfa_/);
    assert.match(tokens.refresh_token, /^dfr_/);
    assert.equal(tokens.token_type, 'Bearer');
    assert.equal(tokens.expires_in, 3600);
    assert.equal(tokens.scope, 'duofinn:read duofinn:write');
    assert.equal(tokens.info.client.name, 'Claude');
    assert.equal(tokens.info.client.known, 'Claude');
    assert.equal(tokens.info.client.host, 'claude.ai');
    // PKCE errado não passa (e queima o código)
    const { challenge } = pkce();
    const q = new URLSearchParams({ response_type: 'code', client_id: claudeId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' });
    const X = client('X2');
    await X.req('POST', '/api/login', { email: 'a@teste.com', password: 'senha-forte-1' });
    const az = await X.req('GET', `/api/oauth/authorize?${q}`, undefined, { noHeader: true });
    const reqId = az.headers.get('location').split('/').pop();
    const ok = await X.req('POST', `/api/oauth/request/${reqId}/approve`, { access: 'write' });
    const code = new URL(ok.data.redirect).searchParams.get('code');
    const bad = await agent.req('POST', '/api/oauth/token', undefined, { noHeader: true, form: { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: claudeId, code_verifier: pkce().verifier } });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.error, 'invalid_grant');
    const reuse = await agent.req('POST', '/api/oauth/token', undefined, { noHeader: true, form: { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: claudeId, code_verifier: pkce().verifier } });
    assert.equal(reuse.data.error, 'invalid_grant');
    // a conexão anterior do mesmo app foi substituída por esta (que agora caiu): reconecta para seguir
    tokens = await connect(A, claudeId);
  });

  await step('MCP: initialize, tools/list e notificações', async () => {
    const init = await rpc(tokens.access_token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teste', version: '1' } });
    assert.equal(init.status, 200, JSON.stringify(init.data));
    assert.equal(init.data.result.protocolVersion, '2025-06-18');
    assert.ok(init.data.result.capabilities.tools);
    assert.equal(init.data.result.serverInfo.name, 'duo-finn');
    const old = await rpc(tokens.access_token, 'initialize', { protocolVersion: '1999-01-01' });
    assert.equal(old.data.result.protocolVersion, '2025-11-25');
    const note = await agent.req('POST', '/api/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, { noHeader: true, headers: { authorization: `Bearer ${tokens.access_token}` } });
    assert.equal(note.status, 202);
    const list = await rpc(tokens.access_token, 'tools/list', {});
    const names = list.data.result.tools.map((t) => t.name);
    for (const n of ['ver_contexto', 'resumo_do_mes', 'listar_contas', 'ver_fatura', 'listar_lancamentos', 'gastos_por_categoria', 'lancar_gasto', 'lancar_receita', 'lancar_compra_cartao', 'adicionar_assinatura', 'marcar_conta_paga', 'desfazer_lancamento', 'importar_compras_cartao']) assert.ok(names.includes(n), n);
    assert.ok(list.data.result.tools.every((t) => t.inputSchema?.type === 'object' && t.description));
    const unknown = await rpc(tokens.access_token, 'tools/call', { name: 'nao_existe', arguments: {} });
    assert.equal(unknown.data.error.code, -32602);
    const nf = await rpc(tokens.access_token, 'metodo/estranho', {});
    assert.equal(nf.data.error.code, -32601);
  });

  await step('MCP: ver_contexto e resumo_do_mes batem com o modelo do app', async () => {
    const ctx = await call(tokens.access_token, 'ver_contexto', {});
    assert.equal(ctx.isError, false);
    const c = ctx.structuredContent;
    assert.equal(c.voce.id, personA);
    assert.equal(c.pessoas.length, 2);
    assert.ok(c.cartoes.some((k) => /Nubank/.test(k.nome)));
    assert.equal(JSON.parse(ctx.content[0].text).voce.id, personA);
    const res = await call(tokens.access_token, 'resumo_do_mes', { mes: '2026-12' });
    const { buildModel } = await import('../public/js/data/model.js');
    const all = await A.req('GET', '/api/sync?since=0');
    const me = await A.req('GET', '/api/me');
    const model = buildModel(all.data.docs.filter((d) => !d.deleted).map((d) => ({ ...d.data, id: d.id, type: d.type })), { userId: me.data.user.id });
    const sA = model.month('2026-12').saldo(personA);
    const pA = res.structuredContent.pessoas.find((p) => p.id === personA);
    assert.equal(pA.sobra_prevista, sA.sobra / 100);
    assert.equal(pA.renda, sA.renda / 100);
    assert.equal(res.structuredContent.casa.total_das_contas, model.month('2026-12').houseTotal / 100);
    assert.ok(res.structuredContent.resumo.includes('Dezembro 2026'));
  });

  await step('MCP: gastos_por_categoria mostra o mesmo planejado × real do app', async () => {
    const r = await call(tokens.access_token, 'gastos_por_categoria', { mes: '2026-12' });
    assert.equal(r.isError, false, JSON.stringify(r));
    const o = r.structuredContent;
    const { buildModel } = await import('../public/js/data/model.js');
    const all = await A.req('GET', '/api/sync?since=0');
    const me = await A.req('GET', '/api/me');
    const model = buildModel(all.data.docs.filter((d) => !d.deleted).map((d) => ({ ...d.data, id: d.id, type: d.type })), { userId: me.data.user.id });
    const rep = model.categoryReport('2026-12', { pid: personA, mode: 'meu' });
    assert.equal(o.total.real, rep.totals.real / 100);
    assert.equal(o.total.planejado, rep.totals.planned / 100);
    assert.match(o.resumo, /planejados/);
    const one = await call(tokens.access_token, 'gastos_por_categoria', { mes: '2026-12', categoria: 'Compras' });
    assert.equal(one.structuredContent.categorias.length, 1);
    assert.ok(one.structuredContent.categorias[0].itens.some((it) => it.descricao === 'Notebook' && it.parcela === '10/10'));
    const casal = await call(tokens.access_token, 'gastos_por_categoria', { mes: '2026-12', visao: 'casal' });
    assert.ok(casal.structuredContent.total.real > o.total.real);
  });

  await step('MCP: lançar gasto aparece para a outra pessoa com "via Claude" e não duplica com id_externo', async () => {
    const before = await B.req('GET', '/api/sync?since=0');
    const seen = [];
    const un = hub.subscribe((await A.req('GET', '/api/me')).data.household.id, (sq) => seen.push(sq));
    const r = await call(tokens.access_token, 'lancar_gasto', { descricao: 'Mercado', valor: 87.3, data: '2026-12-10', id_externo: 'wpp-msg-1' });
    un();
    assert.equal(r.isError, false, JSON.stringify(r));
    gastoId = r.structuredContent.id;
    assert.match(r.structuredContent.resumo, /R\$\s87,30/);
    assert.equal(r.structuredContent.lancamento.categoria, 'mercado', 'categoria deduzida da descrição');
    assert.equal(seen.length, 1, 'avisa os aparelhos abertos na hora');
    const inc = await B.req('GET', `/api/sync?since=${before.data.seq}`);
    const doc = inc.data.docs.find((d) => d.id === gastoId);
    assert.ok(doc, 'B recebe o lançamento');
    assert.equal(doc.data.amount, 8730);
    assert.equal(doc.data.kind, 'despesa');
    assert.equal(doc.data.via, 'Claude');
    assert.equal(doc.data.personId, personA);
    assert.equal(doc.by, personA);
    const act = await B.req('GET', '/api/activity?limit=5');
    const a1 = act.data.items.find((i) => i.via === 'Claude' && /Mercado/.test(i.note));
    assert.ok(a1, JSON.stringify(act.data.items));
    assert.equal(a1.userId, personA);
    const dup = await call(tokens.access_token, 'lancar_gasto', { descricao: 'Mercado', valor: 87.3, data: '2026-12-10', id_externo: 'wpp-msg-1' });
    assert.equal(dup.structuredContent.duplicado, true);
    assert.equal(dup.structuredContent.id, gastoId);
    // duas chamadas iguais ao mesmo tempo (o agente repetiu a ferramenta): só uma grava
    const both = await Promise.all([1, 2, 3].map(() => call(tokens.access_token, 'lancar_receita', { descricao: 'Freela', valor: '1.500,00', id_externo: 'freela-dez' })));
    assert.equal(both.filter((x) => !x.structuredContent.duplicado).length, 1);
    const bad = await call(tokens.access_token, 'lancar_gasto', { descricao: 'X', valor: -5 });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /valor/);
  });

  await step('MCP: compra parcelada no cartão cai na fatura certa e assinatura entra todo mês', async () => {
    const r = await call(tokens.access_token, 'lancar_compra_cartao', { cartao: 'nubank', descricao: 'Tênis', valor: 600, parcelas: 3, data: '2026-12-02', pessoa: 'Ana' });
    assert.equal(r.isError, false, JSON.stringify(r));
    // Nubank do exemplo fecha dia 3 e vence dia 10: compra em 02/12 entra na fatura de dezembro
    assert.equal(r.structuredContent.compra.primeira_fatura, '2026-12');
    assert.equal(r.structuredContent.compra.ultima_fatura, '2027-02');
    assert.equal(r.structuredContent.compra.quem, 'Ana');
    const f = await call(tokens.access_token, 'ver_fatura', { cartao: 'Nubank Ultravioleta', mes: '2027-01' });
    const line = f.structuredContent.compras.find((l) => l.id === r.structuredContent.id);
    assert.equal(line.parcela, '2/3');
    assert.equal(line.valor_nesta_fatura, 200);
    const s = await call(tokens.access_token, 'adicionar_assinatura', { cartao: 'itaú', descricao: 'Spotify Família', valor_mensal: 34.9, inicio: '2026-12-15' });
    assert.equal(s.isError, false, JSON.stringify(s));
    const f2 = await call(tokens.access_token, 'ver_fatura', { cartao: 'Itaú', mes: '2027-06' });
    assert.ok(f2.structuredContent.compras.some((l) => l.descricao === 'Spotify Família' && l.parcela.startsWith('assinatura')));
    const amb = await call(tokens.access_token, 'lancar_compra_cartao', { cartao: 'cartão que não existe', descricao: 'X', valor: 10 });
    assert.equal(amb.isError, true);
    assert.match(amb.content[0].text, /Cartões:/);
  });

  await step('MCP: marcar conta como paga pelo nome e listar pendentes', async () => {
    const r = await call(tokens.access_token, 'marcar_conta_paga', { conta: 'internet', mes: '2026-12' });
    assert.equal(r.isError, false, JSON.stringify(r));
    assert.equal(r.structuredContent.mudou, true);
    const all = await B.req('GET', '/api/sync?since=0');
    const net = all.data.docs.find((d) => d.id === 'ex-internet');
    assert.equal(net.data.paid['2026-12'].by, personA);
    const again = await call(tokens.access_token, 'marcar_conta_paga', { conta: 'ex-internet', mes: '2026-12' });
    assert.equal(again.structuredContent.mudou, false);
    const fat = await call(tokens.access_token, 'marcar_conta_paga', { conta: 'fatura do nubank', mes: '2026-12' });
    assert.equal(fat.isError, false, JSON.stringify(fat));
    const pend = await call(tokens.access_token, 'listar_contas', { mes: '2026-12', situacao: 'pendentes' });
    assert.ok(!pend.structuredContent.contas.some((c) => c.id === 'ex-internet'));
    const lanc = await call(tokens.access_token, 'listar_lancamentos', { mes: '2026-12', busca: 'tenis' });
    assert.equal(lanc.structuredContent.itens.length, 1);
  });

  await step('MCP: desfazer só apaga o que um agente lançou', async () => {
    const no = await call(tokens.access_token, 'desfazer_lancamento', { id: 'ex-pc-mercado' });
    assert.equal(no.isError, true);
    const r = await call(tokens.access_token, 'desfazer_lancamento', { id: gastoId });
    assert.equal(r.isError, false, JSON.stringify(r));
    const all = await B.req('GET', '/api/sync?since=0');
    assert.equal(all.data.docs.find((d) => d.id === gastoId).deleted, true);
    // depois de desfeito, o mesmo id_externo não volta sozinho
    const dup = await call(tokens.access_token, 'lancar_gasto', { descricao: 'Mercado', valor: 87.3, id_externo: 'wpp-msg-1' });
    assert.equal(dup.structuredContent.duplicado, true);
  });

  await step('MCP: importação em lote pula o que já foi importado e o que parece lançado à mão', async () => {
    const compras = [
      { id_externo: 'nu-tx-1', descricao: 'SUPERMERCADO ANGELONI', data: '2026-12-01', valor: 245.9 },
      { id_externo: 'nu-tx-2', descricao: 'NETSHOES*TENIS', data: '2026-12-02', valor_parcela: 200, parcelas: 3 }, // = Tênis lançado antes
      { id_externo: 'nu-tx-3', descricao: 'LIVRARIA', data: '2026-11-20', valor_parcela: 50, parcelas: 4, parcela_atual: 2, fatura: '2027-01' },
      { id_externo: 'nu-tx-1', descricao: 'repetida no mesmo pedido', data: '2026-12-01', valor: 1 },
      { id_externo: 'nu-tx-4', descricao: 'sem valor', data: '2026-12-01' },
    ];
    const r = await call(tokens.access_token, 'importar_compras_cartao', { cartao: 'nubank', compras });
    assert.equal(r.isError, false, JSON.stringify(r));
    const o = r.structuredContent;
    assert.deepEqual(o.importadas.map((x) => x.id_externo).sort(), ['nu-tx-1', 'nu-tx-3']);
    assert.equal(o.importadas.find((x) => x.id_externo === 'nu-tx-1').valor_total, 245.9);
    assert.equal(o.importadas.find((x) => x.id_externo === 'nu-tx-3').primeira_fatura, '2026-12', 'parcela 2 em jan → começou em dez');
    assert.equal(o.parecidas.length, 1);
    assert.equal(o.parecidas[0].id_externo, 'nu-tx-2');
    assert.equal(o.erros.length, 1);
    assert.equal(o.repetidas_no_pedido.length, 1);
    const again = await call(tokens.access_token, 'importar_compras_cartao', { cartao: 'nubank', compras: compras.slice(0, 3) });
    assert.equal(again.structuredContent.importadas.length, 0);
    assert.equal(again.structuredContent.ja_importadas.length, 2);
    const forced = await call(tokens.access_token, 'importar_compras_cartao', { cartao: 'nubank', compras: [compras[1]], pular_parecidas: false });
    assert.equal(forced.structuredContent.importadas.length, 1);
    const all = await A.req('GET', '/api/sync?since=0');
    const angeloni = all.data.docs.find((d) => d.data?.description === 'SUPERMERCADO ANGELONI');
    assert.equal(angeloni.data.category, 'mercado');
    assert.equal(angeloni.data.via, 'Claude');
  });

  await step('agentes: refresh token troca a cada uso e não pode ser reaproveitado', async () => {
    const r1 = await agent.req('POST', '/api/oauth/token', undefined, { noHeader: true, form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: claudeId } });
    assert.equal(r1.status, 200, JSON.stringify(r1.data));
    assert.notEqual(r1.data.refresh_token, tokens.refresh_token);
    const r2 = await agent.req('POST', '/api/oauth/token', undefined, { noHeader: true, form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: claudeId } });
    assert.equal(r2.status, 400);
    assert.equal(r2.data.error, 'invalid_grant');
    const other = await agent.req('POST', '/api/oauth/token', undefined, { noHeader: true, form: { grant_type: 'refresh_token', refresh_token: r1.data.refresh_token, client_id: 'dfc_outro' } });
    assert.equal(other.status, 401);
    tokens = { ...tokens, ...r1.data };
    const ok = await rpc(tokens.access_token, 'ping', {});
    assert.deepEqual(ok.data.result, {});
  });

  await step('agentes: tela Integrações lista, cria token pessoal (só leitura) e desconecta', async () => {
    const list = await B.req('GET', '/api/agents');
    assert.equal(list.status, 200);
    assert.equal(list.data.mcpUrl, MCP_URL);
    const claude = list.data.items.find((i) => i.name === 'Claude');
    assert.ok(claude && claude.alive && claude.access === 'write' && claude.mine === false && claude.known === 'Claude');
    grantId = claude.id;
    const pt = await B.req('POST', '/api/agents/token', { name: 'n8n', access: 'read' });
    assert.equal(pt.status, 201, JSON.stringify(pt.data));
    assert.match(pt.data.token, /^dfp_/);
    const tl = await rpc(pt.data.token, 'tools/list', {});
    const names = tl.data.result.tools.map((t) => t.name);
    assert.ok(names.includes('resumo_do_mes') && !names.includes('lancar_gasto'), 'só leitura não vê ferramentas de escrita');
    const w = await call(pt.data.token, 'lancar_gasto', { descricao: 'X', valor: 1 });
    assert.equal(w.isError, true);
    const ctxB = await call(pt.data.token, 'ver_contexto', {});
    assert.equal(ctxB.structuredContent.voce.id, personB, 'token da B age como B');
    const noCsrf = await B.req('DELETE', `/api/agents/${grantId}`, undefined, { noHeader: true });
    assert.equal(noCsrf.status, 403);
    const del = await B.req('DELETE', `/api/agents/${grantId}`);
    assert.equal(del.status, 200);
    const after = await rpc(tokens.access_token, 'tools/list', {});
    assert.equal(after.status, 401);
    assert.match(after.headers.get('www-authenticate'), /error="invalid_token"/);
    const rf = await agent.req('POST', '/api/oauth/token', undefined, { noHeader: true, form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: claudeId } });
    assert.equal(rf.data.error, 'invalid_grant', 'refresh também morre ao desconectar');
    const act = await A.req('GET', '/api/activity?limit=10');
    assert.ok(act.data.items.some((i) => /desconectou “Claude”/.test(i.note) && i.userId === personB));
  });

  await step('agentes: cliente por URL (CIMD), cliente confidencial e conexão só leitura', async () => {
    const t1 = await connect(A, CIMD_URL, { redirect: 'https://agente.exemplo.com/callback', access: 'read' });
    assert.equal(t1.info.client.name, 'Agente CIMD');
    assert.equal(t1.scope, 'duofinn:read');
    const tl = await rpc(t1.access_token, 'tools/list', {});
    assert.ok(!tl.data.result.tools.some((t) => t.name === 'lancar_gasto'));
    const reg = await agent.req('POST', '/api/oauth/register', { client_name: 'App com segredo', redirect_uris: ['https://app.exemplo.com/cb'], token_endpoint_auth_method: 'client_secret_basic' }, { noHeader: true });
    assert.ok(reg.data.client_secret);
    const { verifier, challenge } = pkce();
    const q = new URLSearchParams({ response_type: 'code', client_id: reg.data.client_id, redirect_uri: 'https://app.exemplo.com/cb', code_challenge: challenge, code_challenge_method: 'S256' });
    const az = await A.req('GET', `/api/oauth/authorize?${q}`, undefined, { noHeader: true });
    const reqId = az.headers.get('location').split('/').pop();
    const ok = await A.req('POST', `/api/oauth/request/${reqId}/approve`, { access: 'write' });
    const code = new URL(ok.data.redirect).searchParams.get('code');
    const noSecret = await agent.req('POST', '/api/oauth/token', undefined, { noHeader: true, form: { grant_type: 'authorization_code', code, redirect_uri: 'https://app.exemplo.com/cb', client_id: reg.data.client_id, code_verifier: verifier } });
    assert.equal(noSecret.status, 401);
    assert.equal(noSecret.data.error, 'invalid_client');
  });

  console.log(`\n  ${passed} verificações passaram.\n`);
} catch {
  console.error('\n  Falhou. Veja o erro acima.\n');
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignora */ }
  setTimeout(() => process.exit(process.exitCode || 0), 50);
}
