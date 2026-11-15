// API do Duo Finn — um único handler (Request → Response) usado pelo servidor Node (Pi) e pela Vercel
import { openDb } from './db/index.js';
import * as A from './auth.js';
import { MutationError } from './mutate.js';
import { validateDoc } from './schema.js';

export const VERSION = '1.1.0';

class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

async function readJson(request, max = 4 * 1024 * 1024) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > max) throw new HttpError(413, 'Requisição grande demais');
  const text = await request.text();
  if (text.length > max) throw new HttpError(413, 'Requisição grande demais');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'JSON inválido'); }
}

function clientIp(request) {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return request.headers.get('x-real-ip') || request.headers.get('cf-connecting-ip') || 'local';
}

function isSecure(request, url) {
  const proto = request.headers.get('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim() === 'https';
  return url.protocol === 'https:';
}

function originOf(request, url, env) {
  if (env.PUBLIC_URL) return env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = (request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '')).split(',')[0].trim();
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host).split(',')[0].trim();
  return `${proto}://${host}`;
}

const isYM = (s) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const nowISO = () => new Date().toISOString();
const plusDays = (d) => new Date(Date.now() + d * 864e5).toISOString();

function initialOf(name) {
  const parts = String(name).trim().split(/\s+/);
  const last = parts[parts.length - 1];
  if (parts.length > 1 && /^\d{1,2}$/.test(last)) return last;
  return (parts[0][0] || '?').toUpperCase();
}

function cleanName(s, label) {
  const v = String(s || '').trim().replace(/\s+/g, ' ');
  if (!v || v.length > 40) throw new HttpError(400, `${label}: use de 1 a 40 caracteres`);
  return v;
}

function checkPassword(p) {
  if (typeof p !== 'string' || p.length < 8) throw new HttpError(400, 'A senha precisa ter pelo menos 8 caracteres');
  if (p.length > 200) throw new HttpError(400, 'Senha longa demais');
  return p;
}

export function createHandler({ env = process.env, hub = null } = {}) {
  const realtime = hub ? 'sse' : 'poll';
  let lastPrune = 0;

  async function maybePrune(db) {
    if (Date.now() - lastPrune < 6 * 3600 * 1000) return;
    lastPrune = Date.now();
    try { await db.prune(); } catch (e) { console.error('prune', e.message); }
  }

  async function session(ctx) {
    const cookies = A.parseCookies(ctx.request.headers.get('cookie'));
    const token = cookies[A.SESSION_COOKIE];
    if (!token || token.length > 200) return null;
    const hash = A.sha256(token);
    const s = await ctx.db.getSession(hash);
    if (!s) return null;
    if (s.expires_at < nowISO()) { await ctx.db.deleteSession(hash); return null; }
    const user = await ctx.db.getUserById(s.user_id);
    if (!user) return null;
    if (new Date(s.expires_at).getTime() - Date.now() < (A.SESSION_DAYS - 7) * 864e5) {
      await ctx.db.extendSession(hash, plusDays(A.SESSION_DAYS));
      ctx.setCookie = A.sessionCookie(token, { secure: ctx.secure });
    }
    return { user, tokenHash: hash };
  }

  async function requireAuth(ctx) {
    const s = await session(ctx);
    if (!s) throw new HttpError(401, 'Faça login para continuar', { needsSetup: false });
    ctx.user = s.user;
    ctx.tokenHash = s.tokenHash;
    return s.user;
  }

  async function startSession(ctx, user) {
    const token = A.newToken();
    await ctx.db.createSession({ tokenHash: A.sha256(token), userId: user.id, expiresAt: plusDays(A.SESSION_DAYS), userAgent: (ctx.request.headers.get('user-agent') || '').slice(0, 200) });
    ctx.setCookie = A.sessionCookie(token, { secure: ctx.secure });
  }

  async function mePayload(ctx, user) {
    const h = await ctx.db.getHousehold(user.household_id);
    return {
      user: { id: user.id, name: user.name, email: user.email },
      household: { id: user.household_id, name: h?.name || 'Duo Finn' },
      personId: user.person_id,
      realtime,
      server: { db: ctx.db.kind, version: VERSION },
    };
  }

  // ---------------- rotas ----------------
  const routes = {
    'GET /api/health': async (ctx) => json({ ok: true, db: ctx.db.kind, realtime, version: VERSION, time: nowISO() }),

    'GET /api/me': async (ctx) => {
      const s = await session(ctx);
      if (!s) {
        const n = await ctx.db.countUsers();
        throw new HttpError(401, 'Não autenticado', { needsSetup: n === 0, setupNeedsToken: n === 0 && !!env.SETUP_TOKEN });
      }
      return json(await mePayload(ctx, s.user));
    },

    'POST /api/setup': async (ctx) => {
      const body = await readJson(ctx.request);
      if ((await ctx.db.countUsers()) > 0) throw new HttpError(403, 'Esta instalação já foi configurada. Entre com sua conta ou use um convite.');
      if (env.SETUP_TOKEN && body.setupToken !== env.SETUP_TOKEN) throw new HttpError(403, 'Código de instalação incorreto');
      const name = cleanName(body.name, 'Seu nome');
      const partnerName = cleanName(body.partnerName, 'Nome da outra pessoa');
      const email = A.normalizeEmail(body.email);
      if (!A.validEmail(email)) throw new HttpError(400, 'E-mail inválido');
      const password = checkPassword(body.password);
      const month = isYM(body.month) ? body.month : nowISO().slice(0, 7);
      const at = nowISO();
      const hid = A.newId('h'); const uid = A.newId('u'); const pMe = A.newId('p'); const pPartner = A.newId('p');
      const docs = [
        { id: 'settings', type: 'settings', data: { splitMode: 'igual', shares: {}, housingRef: 30, housingMax: 60, startMonth: month, createdAt: at }, deleted: false },
        { id: pMe, type: 'person', data: { name, initial: initialOf(name), color: 'blue', userId: uid, order: 0, payday: 5, diaADia: { amounts: [] }, createdAt: at }, deleted: false },
        { id: pPartner, type: 'person', data: { name: partnerName, initial: initialOf(partnerName), color: 'pink', userId: null, order: 1, payday: 5, diaADia: { amounts: [] }, createdAt: at }, deleted: false },
        { id: 'reserve', type: 'reserve', data: { name: 'Nossa reserva', goal: 0, initialBalance: 0, since: month }, deleted: false },
      ];
      for (const d of docs) {
        const errs = validateDoc(d.type, d.data);
        if (errs.length) throw new HttpError(500, `Falha ao montar dados iniciais: ${errs.join(', ')}`);
      }
      const user = { id: uid, email, name, passHash: await A.hashPassword(password), personId: pMe };
      try {
        await ctx.db.createHousehold({ household: { id: hid, name: 'Duo Finn' }, user, docs, requireEmpty: true });
      } catch (e) {
        if (/unique|constraint|já foi configurada/i.test(e.message)) throw new HttpError(403, 'Esta instalação já foi configurada.');
        throw e;
      }
      await startSession(ctx, { id: uid });
      const row = await ctx.db.getUserById(uid);
      return json(await mePayload(ctx, row), 201);
    },

    'POST /api/login': async (ctx) => {
      const body = await readJson(ctx.request, 10000);
      const email = A.normalizeEmail(body.email);
      const password = String(body.password || '');
      const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const k1 = `login:${email}`; const k2 = `ip:${ctx.ip}`;
      if ((await ctx.db.loginFailures(k1, since)) >= 8 || (await ctx.db.loginFailures(k2, since)) >= 30) {
        throw new HttpError(429, 'Muitas tentativas. Aguarde 15 minutos e tente de novo.');
      }
      const user = email ? await ctx.db.getUserByEmail(email) : null;
      const ok = user ? await A.verifyPassword(password, user.pass_hash) : (await A.burnTime(password), false);
      if (!ok) {
        await ctx.db.addLoginFailure(k1); await ctx.db.addLoginFailure(k2);
        throw new HttpError(401, 'E-mail ou senha incorretos');
      }
      await ctx.db.clearLoginFailures(k1);
      await startSession(ctx, user);
      return json(await mePayload(ctx, user));
    },

    'POST /api/logout': async (ctx) => {
      const cookies = A.parseCookies(ctx.request.headers.get('cookie'));
      if (cookies[A.SESSION_COOKIE]) await ctx.db.deleteSession(A.sha256(cookies[A.SESSION_COOKIE]));
      ctx.setCookie = A.clearCookie({ secure: ctx.secure });
      return json({ ok: true });
    },

    'POST /api/password': async (ctx) => {
      const user = await requireAuth(ctx);
      const body = await readJson(ctx.request, 10000);
      if (!(await A.verifyPassword(String(body.current || ''), user.pass_hash))) throw new HttpError(400, 'Senha atual incorreta');
      const next = checkPassword(body.next);
      await ctx.db.setPassword(user.id, await A.hashPassword(next));
      await ctx.db.deleteOtherSessions(user.id, ctx.tokenHash);
      return json({ ok: true });
    },

    'POST /api/invite': async (ctx) => {
      const user = await requireAuth(ctx);
      const hid = user.household_id;
      if ((await ctx.db.countHouseholdUsers(hid)) >= 2) throw new HttpError(409, 'Vocês dois já estão conectados');
      const docs = await ctx.db.allDocs(hid);
      const partner = docs.find((d) => d.type === 'person' && !d.data.userId);
      if (!partner) throw new HttpError(409, 'Não há outra pessoa para convidar');
      const token = A.newToken();
      const expiresAt = plusDays(7);
      await ctx.db.createInvite({ tokenHash: A.sha256(token), householdId: hid, personId: partner.id, createdBy: user.id, expiresAt });
      return json({ url: `${originOf(ctx.request, ctx.url, env)}/#/convite/${token}`, expiresAt });
    },

    'GET /api/invite/:token': async (ctx, token) => {
      const inv = await ctx.db.getInvite(A.sha256(token));
      if (!inv || inv.used_at || inv.expires_at < nowISO()) return json({ valid: false, error: 'Este convite expirou ou já foi usado. Peça um novo.' });
      const inviter = await ctx.db.getUserById(inv.created_by);
      const docs = await ctx.db.allDocs(inv.household_id);
      const person = docs.find((d) => d.id === inv.person_id);
      return json({ valid: true, inviterName: inviter?.name || 'Seu par', partnerName: person?.data?.name || '' });
    },

    'POST /api/invite/:token/accept': async (ctx, token) => {
      const body = await readJson(ctx.request, 10000);
      const name = cleanName(body.name, 'Seu nome');
      const email = A.normalizeEmail(body.email);
      if (!A.validEmail(email)) throw new HttpError(400, 'E-mail inválido');
      const password = checkPassword(body.password);
      const uid = A.newId('u');
      let res;
      try {
        res = await ctx.db.acceptInvite({ tokenHash: A.sha256(token), user: { id: uid, email, name, passHash: await A.hashPassword(password) }, personPatch: { name, initial: initialOf(name) } });
      } catch (e) {
        if (e instanceof MutationError) throw new HttpError(400, e.message);
        if (/unique|constraint/i.test(e.message)) throw new HttpError(400, 'Já existe uma conta com este e-mail');
        throw e;
      }
      if (hub) hub.publish(res.householdId, res.seq);
      await startSession(ctx, { id: uid });
      return json(await mePayload(ctx, await ctx.db.getUserById(uid)), 201);
    },

    'GET /api/sync': async (ctx) => {
      const user = await requireAuth(ctx);
      const since = Math.max(0, Number(ctx.url.searchParams.get('since')) || 0);
      const r = await ctx.db.pull(user.household_id, since);
      return json({ ...r, activitySeq: await ctx.db.activitySeq(user.household_id) });
    },

    'POST /api/sync': async (ctx) => {
      const user = await requireAuth(ctx);
      const body = await readJson(ctx.request);
      const muts = Array.isArray(body.mutations) ? body.mutations : [];
      if (muts.length > 50) throw new HttpError(400, 'Mutações demais de uma vez');
      const hid = user.household_id;
      const results = [];
      let lastSeq = 0;
      for (const m of muts) {
        const mid = typeof m?.mid === 'string' && m.mid.length <= 80 ? m.mid : null;
        const note = typeof m?.note === 'string' ? m.note.slice(0, 300) : null;
        try {
          const r = await ctx.db.applyMutation(hid, user.person_id || user.id, { mid, ops: m?.ops, note });
          if (r.seq) lastSeq = Math.max(lastSeq, r.seq);
          results.push({ mid, ok: true, duplicate: !!r.duplicate });
        } catch (e) {
          if (e instanceof MutationError) results.push({ mid, ok: false, error: e.message });
          else throw e;
        }
      }
      if (hub && lastSeq) hub.publish(hid, lastSeq);
      const since = Math.max(0, Number(body.since) || 0);
      const r = await ctx.db.pull(hid, since);
      maybePrune(ctx.db);
      return json({ ...r, results, activitySeq: await ctx.db.activitySeq(hid) });
    },

    'GET /api/activity': async (ctx) => {
      const user = await requireAuth(ctx);
      const limit = Math.min(100, Math.max(1, Number(ctx.url.searchParams.get('limit')) || 40));
      const items = await ctx.db.listActivity(user.household_id, limit);
      // devolve quem fez em termos de "pessoa" (o cliente mostra o nome)
      return json({ items: items.map((i) => ({ ...i, userId: i.userId })), seq: await ctx.db.activitySeq(user.household_id) });
    },

    'GET /api/events': async (ctx) => {
      const user = await requireAuth(ctx);
      if (!hub) throw new HttpError(404, 'Tempo real via SSE não disponível neste servidor');
      const hid = user.household_id;
      const head = await ctx.db.headSeq(hid);
      const enc = new TextEncoder();
      let unsub = null; let ping = null;
      const stream = new ReadableStream({
        start(controller) {
          const send = (s) => { try { controller.enqueue(enc.encode(s)); } catch { /* fechado */ } };
          send(`retry: 3000\nevent: change\ndata: {"seq":${head}}\n\n`);
          unsub = hub.subscribe(hid, (seq) => send(`event: change\ndata: {"seq":${seq}}\n\n`));
          ping = setInterval(() => send(': ping\n\n'), 25000);
        },
        cancel() { if (unsub) unsub(); clearInterval(ping); },
      });
      return new Response(stream, {
        headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' },
      });
    },

    'GET /api/export': async (ctx) => {
      const user = await requireAuth(ctx);
      const docs = await ctx.db.allDocs(user.household_id);
      const data = { app: 'duofinn', version: 1, exportedAt: nowISO(), docs: docs.filter((d) => d.type !== 'prefs').map((d) => ({ id: d.id, type: d.type, data: d.data })) };
      const day = nowISO().slice(0, 10);
      return new Response(JSON.stringify(data, null, 1), {
        headers: { ...JSON_HEADERS, 'content-disposition': `attachment; filename="duofinn-backup-${day}.json"` },
      });
    },

    'POST /api/import': async (ctx) => {
      const user = await requireAuth(ctx);
      const body = await readJson(ctx.request, 12 * 1024 * 1024);
      if (body?.app !== 'duofinn' || !Array.isArray(body.docs)) throw new HttpError(400, 'Arquivo de backup inválido');
      const hid = user.household_id;
      const current = await ctx.db.allDocs(hid);
      const curPersons = current.filter((d) => d.type === 'person').sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0));
      const oldPersons = body.docs.filter((d) => d.type === 'person').sort((a, b) => (a.data?.order ?? 0) - (b.data?.order ?? 0));
      // backup de outra instalação: troca os ids das pessoas pelos desta
      let text = JSON.stringify(body.docs.filter((d) => d && d.type !== 'prefs'));
      oldPersons.forEach((p, i) => {
        if (curPersons[i] && p.id !== curPersons[i].id) text = text.split(JSON.stringify(p.id)).join(JSON.stringify(curPersons[i].id));
      });
      const incoming = JSON.parse(text);
      const ops = [];
      const incomingIds = new Set(incoming.map((d) => d.id));
      for (const d of current) {
        if (d.type === 'person' || d.type === 'prefs') continue;
        if (!incomingIds.has(d.id)) ops.push({ id: d.id, type: d.type, del: true });
      }
      for (const d of incoming) {
        if (!d || typeof d.id !== 'string' || !d.type || typeof d.data !== 'object') continue;
        if (d.type === 'person') {
          const cur = curPersons.find((p) => p.id === d.id);
          if (!cur) continue;
          const { userId, ...rest } = d.data;
          ops.push({ id: d.id, type: 'person', set: rest });
        } else ops.push({ id: d.id, type: d.type, create: true, set: d.data });
      }
      let applied = 0; let lastSeq = 0;
      for (let i = 0; i < ops.length; i += 300) {
        const chunk = ops.slice(i, i + 300);
        try {
          const r = await ctx.db.applyMutation(hid, user.person_id || user.id, { mid: null, ops: chunk, note: i === 0 ? 'restaurou um backup' : null });
          applied += chunk.length; lastSeq = r.seq;
        } catch (e) {
          if (e instanceof MutationError) throw new HttpError(400, `Backup com dados inválidos: ${e.message}`);
          throw e;
        }
      }
      if (hub && lastSeq) hub.publish(hid, lastSeq);
      return json({ ok: true, applied });
    },
  };

  const dynamic = [
    [/^\/api\/invite\/([A-Za-z0-9_-]{20,100})$/, 'GET', 'GET /api/invite/:token'],
    [/^\/api\/invite\/([A-Za-z0-9_-]{20,100})\/accept$/, 'POST', 'POST /api/invite/:token/accept'],
  ];

  return async function handle(request) {
    const url = new URL(request.url);
    const viaRewrite = url.searchParams.get('__p');
    if (viaRewrite != null && (url.pathname === '/api' || url.pathname === '/api/')) {
      url.pathname = `/api/${viaRewrite}`;
      url.searchParams.delete('__p');
    } else url.searchParams.delete('__p');
    const ctx = { request, url, env, ip: clientIp(request), secure: isSecure(request, url), setCookie: null };
    let res;
    try {
      const method = request.method === 'HEAD' ? 'GET' : request.method;
      let fn = routes[`${method} ${url.pathname}`];
      let arg;
      if (!fn) {
        for (const [re, m, key] of dynamic) {
          const mm = url.pathname.match(re);
          if (mm && m === method) { fn = routes[key]; arg = mm[1]; break; }
        }
      }
      if (!fn) throw new HttpError(url.pathname.startsWith('/api/') ? 404 : 404, 'Rota não encontrada');
      if (method !== 'GET') {
        // proteção contra CSRF: exige cabeçalho próprio do app e origem igual
        if (request.headers.get('x-df-client') !== '1') throw new HttpError(403, 'Requisição recusada');
        const origin = request.headers.get('origin');
        if (origin) {
          const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').split(',')[0].trim();
          let ok = false;
          try { ok = new URL(origin).host === host || (env.PUBLIC_URL && new URL(origin).origin === new URL(env.PUBLIC_URL).origin); } catch { ok = false; }
          if (!ok) throw new HttpError(403, 'Origem não permitida');
        }
      }
      ctx.db = await openDb(env);
      res = await fn(ctx, arg);
    } catch (e) {
      if (e instanceof HttpError) res = json({ error: e.message, ...e.extra }, e.status);
      else if (e instanceof MutationError) res = json({ error: e.message }, 400);
      else {
        console.error('[api]', e);
        res = json({ error: env.VERCEL && /DATABASE_URL|Postgres/.test(e.message) ? e.message : 'Erro interno no servidor' }, 500);
      }
    }
    if (ctx.setCookie) {
      const h = new Headers(res.headers);
      h.append('set-cookie', ctx.setCookie);
      res = new Response(res.body, { status: res.status, headers: h });
    }
    return res;
  };
}
