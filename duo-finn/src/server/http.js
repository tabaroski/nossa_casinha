// Utilitários HTTP compartilhados pela API, pelo login dos agentes (OAuth) e pelo endpoint MCP
export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

export const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

export async function readText(request, max) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > max) throw new HttpError(413, 'Requisição grande demais');
  const text = await request.text();
  if (text.length > max) throw new HttpError(413, 'Requisição grande demais');
  return text;
}

export async function readJson(request, max = 4 * 1024 * 1024) {
  const text = await readText(request, max);
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'JSON inválido'); }
}

export function clientIp(request) {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return request.headers.get('x-real-ip') || request.headers.get('cf-connecting-ip') || 'local';
}

export function isSecure(request, url) {
  const proto = request.headers.get('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim() === 'https';
  return url.protocol === 'https:';
}

// endereço público do app (PUBLIC_URL, ou o que o proxy/Vercel informam)
export function originOf(request, url, env) {
  if (env.PUBLIC_URL) return env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = (request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '')).split(',')[0].trim();
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host).split(',')[0].trim();
  return `${proto}://${host}`;
}

export const nowISO = () => new Date().toISOString();
export const plusDays = (d) => new Date(Date.now() + d * 864e5).toISOString();
export const plusSeconds = (s) => new Date(Date.now() + s * 1000).toISOString();

// "hoje" no fuso da casa (a Vercel roda em UTC; o padrão é o horário de Brasília)
export function todayIn(tz) {
  try {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const g = (t) => p.find((x) => x.type === t)?.value;
    return `${g('year')}-${g('month')}-${g('day')}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
