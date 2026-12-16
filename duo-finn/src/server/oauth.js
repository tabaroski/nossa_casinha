// Login dos agentes de IA (OAuth 2.1). O Duo Finn é ao mesmo tempo o servidor de autorização e o
// recurso protegido (o endpoint MCP em /api/mcp), seguindo a especificação de autorização do MCP:
//  - descoberta: /.well-known/oauth-protected-resource (RFC 9728) e /.well-known/oauth-authorization-server (RFC 8414)
//  - registro dinâmico de cliente (RFC 7591) e "Client ID Metadata Document" (client_id = URL https)
//  - código de autorização com PKCE S256 obrigatório e indicador de recurso (RFC 8707)
//  - refresh token com rotação e revogação (RFC 7009)
// A tela de permissão é do próprio app (#/conectar/<id>): login normal, proteção CSRF e o pedido
// preso ao navegador que o iniciou (cookie df_oa), para um link repassado por outra pessoa não funcionar.
import crypto from 'node:crypto';
import * as A from './auth.js';
import { HttpError, json, readJson, readText, originOf, nowISO, plusSeconds, plusDays, escapeHtml } from './http.js';

export const SCOPE_READ = 'duofinn:read';
export const SCOPE_WRITE = 'duofinn:write';
export const ALL_SCOPES = [SCOPE_READ, SCOPE_WRITE];
export const ACCESS_TTL = 3600; // 1 hora; o agente renova sozinho com o refresh token
const REFRESH_TTL_DAYS = 90; // sem uso por 90 dias, a conexão expira
const CODE_TTL = 300;
const REQUEST_TTL = 900;
export const OAUTH_COOKIE = 'df_oa';
const MAX_GRANTS = 30;

// Rotas usadas por agentes (sem cookie; autenticadas por token ou credencial do cliente):
// CORS aberto e sem a exigência do cabeçalho X-DF-Client do app.
export const AGENT_PATHS = [
  /^\/\.well-known\/oauth-(protected-resource|authorization-server)(\/.*)?$/,
  /^\/api\/oauth\/(register|token|revoke)$/,
  /^\/api\/mcp\/?$/,
];
export const isAgentPath = (p) => AGENT_PATHS.some((re) => re.test(p));
export const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'access-control-expose-headers': 'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version',
  'access-control-max-age': '86400',
};

export class OAuthError extends Error {
  constructor(status, code, description, headers = {}) { super(description); this.status = status; this.code = code; this.description = description; this.headers = headers; }
}
export function oauthErrorResponse(e) {
  return json({ error: e.code, error_description: e.description }, e.status, { pragma: 'no-cache', ...e.headers });
}

// erro 401 do endpoint MCP (o cabeçalho WWW-Authenticate é montado em createOAuth)
export class AgentAuthError extends Error {
  constructor(code = null, description = null) { super(description || 'Autenticação necessária'); this.code = code; this.description = description; }
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const BAD_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'blob:', 'about:', 'vbscript:', 'filesystem:', 'ws:', 'wss:', 'ftp:', 'mailto:', 'tel:']);
const KNOWN_HOSTS = [
  ['claude.ai', 'Claude'], ['claude.com', 'Claude'], ['anthropic.com', 'Anthropic'], ['chatgpt.com', 'ChatGPT'], ['openai.com', 'OpenAI'],
  ['meta.ai', 'Meta'], ['meta.com', 'Meta'], ['facebook.com', 'Meta'], ['google.com', 'Google'], ['cursor.com', 'Cursor'],
  ['github.com', 'GitHub'], ['microsoft.com', 'Microsoft'], ['vscode.dev', 'VS Code'],
];

function checkRedirectUri(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 500) return false;
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') return LOOPBACK.has(u.hostname); // apps no computador (RFC 8252)
  if (BAD_SCHEMES.has(u.protocol)) return false;
  return /^[a-z][a-z0-9+.-]*:$/i.test(u.protocol); // esquema próprio de app (ex.: cursor://)
}

function redirectMatches(registered, given) {
  if (registered === given) return true;
  try {
    const a = new URL(registered); const b = new URL(given);
    // loopback: a porta pode variar a cada vez (RFC 8252 §7.3)
    return a.protocol === 'http:' && b.protocol === 'http:' && LOOPBACK.has(a.hostname) && a.hostname === b.hostname
      && a.pathname === b.pathname && a.search === b.search;
  } catch { return false; }
}

function hostLabel(uri) {
  try {
    const u = new URL(uri);
    if (u.protocol === 'https:' || u.protocol === 'http:') return LOOPBACK.has(u.hostname) ? `${u.hostname} (este computador)` : u.hostname;
    return `${u.protocol}//${u.host || u.pathname.split('/')[0]}`;
  } catch { return '?'; }
}

export function knownHost(host) {
  const h = String(host || '').toLowerCase();
  for (const [d, label] of KNOWN_HOSTS) if (h === d || h.endsWith(`.${d}`)) return label;
  return null;
}

function cleanName(s, max = 60) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function withParams(uri, params) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v);
  return u.toString();
}

function parseScopes(s) {
  const list = String(s || '').split(/\s+/).filter((x) => ALL_SCOPES.includes(x));
  return list.length ? [...new Set(list)] : [...ALL_SCOPES];
}

const pkceS256 = (verifier) => crypto.createHash('sha256').update(verifier).digest('base64url');
function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function redirect(location) {
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

function errorPage(status, title, text) {
  const body = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Duo Finn</title>
<style>body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f4f4f5;color:#18181b;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}main{background:#fff;border-radius:16px;padding:28px;max-width:420px;box-shadow:0 1px 3px rgba(0,0,0,.08)}h1{font-size:20px;margin:0 0 8px}p{color:#52525b;line-height:1.55;font-size:14px;margin:8px 0}a{color:#2563eb}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p><p><a href="/">Ir para o Duo Finn</a></p></main></body></html>`;
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}

function cookie(value, { secure, maxAge }) {
  const attrs = [`${OAUTH_COOKIE}=${value}`, 'Path=/api/oauth', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

async function readParams(request) {
  const text = await readText(request, 16384);
  const ct = request.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    try {
      const o = JSON.parse(text || '{}');
      return Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
    } catch { throw new OAuthError(400, 'invalid_request', 'JSON inválido'); }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

// Client ID Metadata Document: o client_id é uma URL https com um JSON que descreve o app
async function fetchClientMetadata(clientId, fetchImpl) {
  let u;
  try { u = new URL(clientId); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.port || u.pathname === '/') return null;
  const host = u.hostname.toLowerCase();
  if (/^[\d.]+$/.test(host) || host.includes(':') || host === 'localhost' || /\.(local|localhost|internal|lan|home|arpa|test)$/.test(host)) return null;
  const res = await fetchImpl(clientId, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(4000) });
  if (!res.ok) return null;
  const text = await res.text();
  if (text.length > 20000) return null;
  let doc;
  try { doc = JSON.parse(text); } catch { return null; }
  if (!doc || doc.client_id !== clientId) return null;
  const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter(checkRedirectUri).slice(0, 10) : [];
  if (!uris.length) return null;
  const method = doc.token_endpoint_auth_method || 'none';
  if (method !== 'none') return null; // só clientes públicos (PKCE) neste modo
  return {
    clientId, secretHash: null, name: cleanName(doc.client_name) || host, redirectUris: uris, authMethod: 'none', kind: 'cimd',
    meta: { fetchedAt: nowISO(), clientUri: typeof doc.client_uri === 'string' ? doc.client_uri.slice(0, 200) : null },
  };
}

export function createOAuth({ env, requireAuth, fetchImpl = globalThis.fetch }) {
  const origin = (ctx) => originOf(ctx.request, ctx.url, env);
  const mcpUrl = (ctx) => `${origin(ctx)}/api/mcp`;
  const touched = new Map();

  function resourceOk(resource, iss) {
    try {
      const r = new URL(resource); const o = new URL(iss);
      return r.host === o.host && ['', '/', '/api/mcp', '/api/mcp/'].includes(r.pathname);
    } catch { return false; }
  }

  async function resolveClient(db, clientId) {
    if (!clientId || typeof clientId !== 'string' || clientId.length > 500) return null;
    if (clientId.startsWith('https://')) {
      const cached = await db.getOAuthClient(clientId);
      if (cached && Date.now() - Date.parse(cached.meta?.fetchedAt || 0) < 3600e3) return cached;
      try {
        const fresh = await fetchClientMetadata(clientId, fetchImpl);
        if (fresh) { await db.upsertOAuthClient(fresh); return fresh; }
      } catch { /* falha temporária: usa o que já conhecia */ }
      return cached || null;
    }
    return db.getOAuthClient(clientId);
  }

  async function authenticateClient(ctx, params) {
    const fail = (msg) => new OAuthError(401, 'invalid_client', msg, { 'www-authenticate': 'Basic realm="Duo Finn"' });
    let id = params.client_id || null;
    let secret = params.client_secret || null;
    const m = /^Basic\s+([A-Za-z0-9+/=._~-]+)\s*$/i.exec(ctx.request.headers.get('authorization') || '');
    if (m) {
      let bid; let bsec;
      try {
        const dec = Buffer.from(m[1], 'base64').toString('utf8');
        const i = dec.indexOf(':');
        if (i < 0) throw new Error('formato');
        bid = decodeURIComponent(dec.slice(0, i)); bsec = decodeURIComponent(dec.slice(i + 1));
      } catch { throw fail('Credenciais do cliente mal formatadas'); }
      if (id && id !== bid) throw fail('client_id diferente nas credenciais');
      id = bid; secret = bsec;
    }
    if (!id) throw fail('Informe o client_id');
    const client = await ctx.db.getOAuthClient(id);
    if (!client) throw fail('Cliente desconhecido — registre o app de novo');
    if (client.authMethod !== 'none' && !(secret && client.secretHash && safeEqual(A.sha256(secret), client.secretHash))) {
      throw fail('Credenciais do cliente inválidas');
    }
    return client;
  }

  async function issueTokens(grant) {
    const access = `dfa_${A.newToken()}`;
    const refresh = `dfr_${A.newToken()}`;
    return {
      list: [
        { tokenHash: A.sha256(access), grantId: grant.id, kind: 'access', expiresAt: plusSeconds(ACCESS_TTL) },
        { tokenHash: A.sha256(refresh), grantId: grant.id, kind: 'refresh', expiresAt: plusDays(REFRESH_TTL_DAYS) },
      ],
      body: { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: grant.scope },
    };
  }

  function wwwAuthenticate(ctx, err) {
    const parts = ['Bearer realm="Duo Finn"', `resource_metadata="${origin(ctx)}/.well-known/oauth-protected-resource/api/mcp"`, `scope="${ALL_SCOPES.join(' ')}"`];
    if (err?.code) parts.push(`error="${err.code}"`);
    if (err?.description) parts.push(`error_description="${String(err.description).replace(/["\\]/g, "'")}"`);
    return parts.join(', ');
  }

  // Token de um agente (Authorization: Bearer ...) → quem é e o que pode
  async function bearer(ctx) {
    const m = /^Bearer\s+([A-Za-z0-9._~+/-]+=*)\s*$/i.exec(ctx.request.headers.get('authorization') || '');
    if (!m) throw new AgentAuthError();
    const row = await ctx.db.getAgentToken(A.sha256(m[1]));
    const now = nowISO();
    if (!row || row.kind === 'refresh' || row.revoked_at || (row.expires_at && row.expires_at <= now)) {
      throw new AgentAuthError('invalid_token', 'Token inválido, expirado ou desconectado');
    }
    const user = await ctx.db.getUserById(row.user_id);
    if (!user || user.household_id !== row.household_id) throw new AgentAuthError('invalid_token', 'Conta não encontrada');
    const last = Math.max(touched.get(row.grant_id) || 0, row.last_used_at ? Date.parse(row.last_used_at) : 0);
    if (Date.now() - last > 5 * 60e3) {
      touched.set(row.grant_id, Date.now());
      await ctx.db.touchGrant(row.grant_id, now);
    }
    const scopes = String(row.scope || '').split(/\s+/).filter(Boolean);
    return {
      grantId: row.grant_id, name: row.grant_name, kind: row.grant_kind, scopes, canWrite: scopes.includes(SCOPE_WRITE),
      user, personId: user.person_id || user.id, householdId: row.household_id,
    };
  }

  const metaHeaders = { 'cache-control': 'public, max-age=300' };

  const routes = {
    // ---------- descoberta ----------
    'GET /.well-known/oauth-protected-resource': async (ctx) => json({
      resource: mcpUrl(ctx),
      authorization_servers: [origin(ctx)],
      scopes_supported: ALL_SCOPES,
      bearer_methods_supported: ['header'],
      resource_name: 'Duo Finn',
      resource_documentation: `${origin(ctx)}/#/integracoes`,
    }, 200, metaHeaders),

    'GET /.well-known/oauth-authorization-server': async (ctx) => {
      const o = origin(ctx);
      return json({
        issuer: o,
        authorization_endpoint: `${o}/api/oauth/authorize`,
        token_endpoint: `${o}/api/oauth/token`,
        registration_endpoint: `${o}/api/oauth/register`,
        revocation_endpoint: `${o}/api/oauth/revoke`,
        scopes_supported: ALL_SCOPES,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
        revocation_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
        code_challenge_methods_supported: ['S256'],
        client_id_metadata_document_supported: true,
        authorization_response_iss_parameter_supported: true,
        service_documentation: `${o}/#/integracoes`,
      }, 200, metaHeaders);
    },

    // ---------- registro dinâmico (RFC 7591) ----------
    'POST /api/oauth/register': async (ctx) => {
      const key = `dcr:${ctx.ip}`;
      if ((await ctx.db.loginFailures(key, new Date(Date.now() - 3600e3).toISOString())) >= 30) {
        throw new OAuthError(429, 'invalid_client_metadata', 'Registros demais deste endereço. Tente de novo mais tarde.');
      }
      await ctx.db.addLoginFailure(key);
      let body;
      try { body = JSON.parse((await readText(ctx.request, 16384)) || '{}'); } catch { throw new OAuthError(400, 'invalid_client_metadata', 'JSON inválido'); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new OAuthError(400, 'invalid_client_metadata', 'Envie um objeto JSON');
      const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
      if (!uris.length || uris.length > 10) throw new OAuthError(400, 'invalid_redirect_uri', 'Informe de 1 a 10 redirect_uris');
      for (const u of uris) if (!checkRedirectUri(u)) throw new OAuthError(400, 'invalid_redirect_uri', `redirect_uri não permitido: ${String(u).slice(0, 120)}`);
      const method = body.token_endpoint_auth_method || 'client_secret_basic'; // padrão da RFC 7591
      if (!['none', 'client_secret_basic', 'client_secret_post'].includes(method)) throw new OAuthError(400, 'invalid_client_metadata', 'token_endpoint_auth_method não suportado');
      const grantTypes = body.grant_types || ['authorization_code', 'refresh_token'];
      if (!Array.isArray(grantTypes) || !grantTypes.includes('authorization_code') || grantTypes.some((g) => !['authorization_code', 'refresh_token'].includes(g))) {
        throw new OAuthError(400, 'invalid_client_metadata', 'grant_types suportados: authorization_code e refresh_token');
      }
      const responseTypes = body.response_types || ['code'];
      if (!Array.isArray(responseTypes) || responseTypes.some((r) => r !== 'code')) throw new OAuthError(400, 'invalid_client_metadata', 'response_types suportado: code');
      const name = cleanName(body.client_name) || 'Agente de IA';
      const clientId = `dfc_${crypto.randomBytes(16).toString('base64url')}`;
      const secret = method === 'none' ? null : `dfs_${A.newToken()}`;
      await ctx.db.createOAuthClient({
        clientId, secretHash: secret ? A.sha256(secret) : null, name, redirectUris: uris, authMethod: method, kind: 'dcr',
        meta: { clientUri: typeof body.client_uri === 'string' ? body.client_uri.slice(0, 200) : null, software: cleanName(body.software_id, 80) || null },
      });
      return json({
        client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000),
        ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
        client_name: name, redirect_uris: uris, token_endpoint_auth_method: method,
        grant_types: grantTypes, response_types: ['code'], scope: ALL_SCOPES.join(' '),
      }, 201);
    },

    // ---------- autorização: valida e manda para a tela de permissão do app ----------
    'GET /api/oauth/authorize': async (ctx) => {
      const q = ctx.url.searchParams;
      // cada visita cria um pedido pendente: limita por endereço para ninguém encher o banco
      const rl = `az:${ctx.ip}`;
      if ((await ctx.db.loginFailures(rl, new Date(Date.now() - 15 * 60e3).toISOString())) >= 60) {
        return errorPage(429, 'Muitas tentativas', 'Foram muitos pedidos de conexão em pouco tempo. Espere alguns minutos e tente de novo.');
      }
      await ctx.db.addLoginFailure(rl);
      const client = await resolveClient(ctx.db, q.get('client_id'));
      if (!client) {
        return errorPage(400, 'App não reconhecido', 'O app que pediu a conexão não está registrado neste Duo Finn. Volte a ele e tente conectar de novo.');
      }
      let redirectUri = q.get('redirect_uri');
      if (!redirectUri && client.redirectUris.length === 1) [redirectUri] = client.redirectUris;
      if (!redirectUri || !checkRedirectUri(redirectUri) || !client.redirectUris.some((r) => redirectMatches(r, redirectUri))) {
        return errorPage(400, 'Endereço de retorno inválido', 'O endereço para onde o app queria voltar não é o que ele registrou. Por segurança, a conexão foi interrompida.');
      }
      const state = q.get('state');
      const iss = origin(ctx);
      const fail = (error, desc) => redirect(withParams(redirectUri, { error, error_description: desc, state, iss }));
      if (q.get('response_type') !== 'code') return fail('unsupported_response_type', 'Use response_type=code');
      const challenge = q.get('code_challenge') || '';
      if ((q.get('code_challenge_method') || 'plain') !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) {
        return fail('invalid_request', 'PKCE com S256 é obrigatório');
      }
      const resource = q.get('resource');
      if (resource && !resourceOk(resource, iss)) return fail('invalid_target', 'Este servidor só autoriza o acesso ao próprio endpoint MCP');
      const id = A.newToken();
      await ctx.db.createOAuthRequest({
        idHash: A.sha256(id), clientId: client.clientId, expiresAt: plusSeconds(REQUEST_TTL),
        params: { redirectUri, state, challenge, resource: resource || mcpUrl(ctx), scopes: parseScopes(q.get('scope')), clientName: client.name, host: hostLabel(redirectUri), kind: client.kind },
      });
      ctx.setCookie = cookie(id, { secure: ctx.secure, maxAge: REQUEST_TTL });
      return redirect(`/#/conectar/${id}`);
    },

    // detalhes do pedido para a tela de permissão (pessoa logada)
    'GET /api/oauth/request/:id': async (ctx, id) => {
      const user = await requireAuth(ctx);
      const req = await ctx.db.getOAuthRequest(A.sha256(id));
      if (!req || req.expires_at < nowISO()) throw new HttpError(404, 'Este pedido de conexão expirou ou já foi usado. Volte ao app do agente e tente conectar de novo.');
      const p = req.params;
      const cookies = A.parseCookies(ctx.request.headers.get('cookie'));
      return json({
        client: { name: p.clientName, host: p.host, known: knownHost(p.host) },
        canWrite: p.scopes.includes(SCOPE_WRITE), sameBrowser: cookies[OAUTH_COOKIE] === id,
        expiresAt: req.expires_at, user: { name: user.name },
      });
    },

    'POST /api/oauth/request/:id/approve': (ctx, id) => decide(ctx, id, true),
    'POST /api/oauth/request/:id/deny': (ctx, id) => decide(ctx, id, false),

    // ---------- token ----------
    'POST /api/oauth/token': async (ctx) => {
      const params = await readParams(ctx.request);
      const client = await authenticateClient(ctx, params);
      const invalid = (msg) => new OAuthError(400, 'invalid_grant', msg);
      if (params.grant_type === 'authorization_code') {
        const code = params.code || ''; const verifier = params.code_verifier || '';
        if (!code || !verifier) throw new OAuthError(400, 'invalid_request', 'code e code_verifier são obrigatórios');
        const { row, reused } = await ctx.db.useOAuthCode(A.sha256(code));
        if (!row) throw invalid('Código de autorização inválido');
        if (reused) {
          // código usado duas vezes: pode ter vazado — derruba a conexão inteira
          if (row.client_id === client.clientId) await ctx.db.revokeGrant(row.grant_id);
          throw invalid('Código de autorização já usado');
        }
        if (row.client_id !== client.clientId) throw invalid('Código emitido para outro app');
        if (row.expires_at < nowISO()) throw invalid('Código de autorização expirado');
        if (params.redirect_uri && params.redirect_uri !== row.redirect_uri) throw invalid('redirect_uri diferente do usado na autorização');
        if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !safeEqual(pkceS256(verifier), row.code_challenge)) throw invalid('code_verifier não confere (PKCE)');
        if (params.resource && !resourceOk(params.resource, origin(ctx))) throw new OAuthError(400, 'invalid_target', 'Recurso desconhecido');
        const grant = await ctx.db.getGrant(row.grant_id);
        if (!grant || grant.revoked_at) throw invalid('Conexão desfeita');
        const t = await issueTokens(grant);
        await ctx.db.createAgentTokens(t.list);
        await ctx.db.touchOAuthClient(client.clientId);
        return json(t.body, 200, { pragma: 'no-cache' });
      }
      if (params.grant_type === 'refresh_token') {
        const rt = params.refresh_token || '';
        const hash = A.sha256(rt);
        const row = rt ? await ctx.db.getAgentToken(hash) : null;
        if (!row || row.kind !== 'refresh' || row.revoked_at || row.used_at || row.client_id !== client.clientId || (row.expires_at && row.expires_at < nowISO())) {
          throw invalid('Refresh token inválido ou expirado — conecte de novo');
        }
        if (!(await ctx.db.useRefreshToken(hash))) throw invalid('Refresh token já usado');
        const grant = await ctx.db.getGrant(row.grant_id);
        if (!grant || grant.revoked_at) throw invalid('Conexão desfeita');
        const t = await issueTokens(grant);
        await ctx.db.createAgentTokens(t.list);
        return json(t.body, 200, { pragma: 'no-cache' });
      }
      throw new OAuthError(400, 'unsupported_grant_type', 'Use authorization_code ou refresh_token');
    },

    // ---------- revogação (RFC 7009) ----------
    'POST /api/oauth/revoke': async (ctx) => {
      const params = await readParams(ctx.request);
      const client = await authenticateClient(ctx, params);
      const tok = params.token || '';
      if (tok) {
        const hash = A.sha256(tok);
        const row = await ctx.db.getAgentToken(hash);
        if (row && row.client_id === client.clientId) {
          if (row.kind === 'refresh') await ctx.db.revokeGrant(row.grant_id);
          else await ctx.db.deleteAgentToken(hash);
        }
      }
      return new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } });
    },

    // ---------- tela Integrações (pessoa logada) ----------
    'GET /api/agents': async (ctx) => {
      const user = await requireAuth(ctx);
      const rows = await ctx.db.listGrants(user.household_id);
      return json({
        mcpUrl: mcpUrl(ctx),
        items: rows.map((r) => ({
          id: r.id, name: r.name, detail: r.detail, kind: r.kind, access: String(r.scope).includes(SCOPE_WRITE) ? 'write' : 'read',
          personId: r.person_id, userName: r.user_name, mine: r.user_id === user.id, createdAt: r.created_at, lastUsedAt: r.last_used_at, alive: r.alive,
          known: r.kind === 'oauth' ? knownHost(r.detail) : null,
        })),
      });
    },

    'POST /api/agents/token': async (ctx) => {
      const user = await requireAuth(ctx);
      const body = await readJson(ctx.request, 4096);
      const name = cleanName(body.name, 40);
      if (!name) throw new HttpError(400, 'Dê um nome para o token (ex.: n8n, Muse, script)');
      if ((await ctx.db.listGrants(user.household_id)).length >= MAX_GRANTS) throw new HttpError(409, 'Muitas conexões ativas. Desconecte alguma antes de criar outra.');
      const access = body.access === 'read' ? 'read' : 'write';
      const grantId = A.newId('ag');
      await ctx.db.createGrant({
        id: grantId, householdId: user.household_id, userId: user.id, personId: user.person_id, clientId: null, name,
        detail: 'token pessoal', kind: 'token', scope: access === 'write' ? `${SCOPE_READ} ${SCOPE_WRITE}` : SCOPE_READ,
      });
      const token = `dfp_${A.newToken()}`;
      await ctx.db.createAgentTokens([{ tokenHash: A.sha256(token), grantId, kind: 'personal', expiresAt: null }]);
      await ctx.db.addActivity(user.household_id, user.person_id || user.id, `criou um token de acesso para “${name}” (${access === 'write' ? 'pode ver e lançar' : 'só pode ver'})`);
      return json({ id: grantId, token, mcpUrl: mcpUrl(ctx) }, 201);
    },

    'DELETE /api/agents/:id': async (ctx, id) => {
      const user = await requireAuth(ctx);
      const g = await ctx.db.getGrant(id);
      if (!g || g.household_id !== user.household_id || g.revoked_at) throw new HttpError(404, 'Conexão não encontrada');
      await ctx.db.revokeGrant(id);
      await ctx.db.addActivity(user.household_id, user.person_id || user.id, `desconectou “${g.name}” do Duo Finn`);
      return json({ ok: true });
    },
  };

  async function decide(ctx, id, approve) {
    const user = await requireAuth(ctx);
    const body = approve ? await readJson(ctx.request, 4096) : {};
    const idHash = A.sha256(id);
    const req = await ctx.db.getOAuthRequest(idHash);
    if (!req || req.expires_at < nowISO()) throw new HttpError(404, 'Este pedido de conexão expirou ou já foi usado. Volte ao app do agente e tente conectar de novo.');
    const cookies = A.parseCookies(ctx.request.headers.get('cookie'));
    if (cookies[OAUTH_COOKIE] !== id) {
      throw new HttpError(403, 'Por segurança, a conexão precisa ser aprovada no mesmo navegador em que foi pedida. Volte ao app do agente e toque em conectar de novo.');
    }
    if (!(await ctx.db.deleteOAuthRequest(idHash))) throw new HttpError(404, 'Este pedido de conexão já foi usado.');
    ctx.setCookie = cookie('', { secure: ctx.secure, maxAge: 0 });
    const p = req.params;
    const iss = origin(ctx);
    if (!approve) {
      return json({ redirect: withParams(p.redirectUri, { error: 'access_denied', error_description: 'A pessoa não autorizou a conexão', state: p.state, iss }) });
    }
    const write = body.access !== 'read' && p.scopes.includes(SCOPE_WRITE);
    if ((await ctx.db.listGrants(user.household_id)).length >= MAX_GRANTS) throw new HttpError(409, 'Muitas conexões ativas. Desconecte alguma em Integrações antes de conectar outra.');
    // conectar o mesmo app de novo substitui a conexão anterior dele
    for (const gid of await ctx.db.grantsForClient(user.id, req.client_id)) await ctx.db.revokeGrant(gid);
    const grantId = A.newId('ag');
    await ctx.db.createGrant({
      id: grantId, householdId: user.household_id, userId: user.id, personId: user.person_id, clientId: req.client_id,
      name: p.clientName, detail: p.host, kind: 'oauth', scope: write ? `${SCOPE_READ} ${SCOPE_WRITE}` : SCOPE_READ,
    });
    const code = A.newToken();
    await ctx.db.createOAuthCode({
      codeHash: A.sha256(code), clientId: req.client_id, grantId, redirectUri: p.redirectUri, codeChallenge: p.challenge,
      resource: p.resource, expiresAt: plusSeconds(CODE_TTL),
    });
    await ctx.db.addActivity(user.household_id, user.person_id || user.id, `conectou “${p.clientName}” ao Duo Finn (${write ? 'pode ver e lançar' : 'só pode ver'})`);
    return json({ redirect: withParams(p.redirectUri, { code, state: p.state, iss }), name: p.clientName });
  }

  const dynamic = [
    [/^\/\.well-known\/oauth-protected-resource\/.+$/, 'GET', 'GET /.well-known/oauth-protected-resource', false],
    [/^\/\.well-known\/oauth-authorization-server\/.+$/, 'GET', 'GET /.well-known/oauth-authorization-server', false],
    [/^\/api\/oauth\/request\/([A-Za-z0-9_-]{20,100})$/, 'GET', 'GET /api/oauth/request/:id'],
    [/^\/api\/oauth\/request\/([A-Za-z0-9_-]{20,100})\/approve$/, 'POST', 'POST /api/oauth/request/:id/approve'],
    [/^\/api\/oauth\/request\/([A-Za-z0-9_-]{20,100})\/deny$/, 'POST', 'POST /api/oauth/request/:id/deny'],
    [/^\/api\/agents\/([A-Za-z0-9_-]{3,64})$/, 'DELETE', 'DELETE /api/agents/:id'],
  ];

  return { routes, dynamic, bearer, wwwAuthenticate };
}
