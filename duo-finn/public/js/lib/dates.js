// Datas como strings: mês = 'YYYY-MM', dia = 'YYYY-MM-DD' (comparáveis lexicograficamente)

export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const MONTHS_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
export const WEEKDAYS_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

export const pad2 = (n) => String(n).padStart(2, '0');
export const ym = (y, m) => `${y}-${pad2(m)}`; // m = 1..12

export function parseYM(s) {
  const [y, m] = s.split('-').map(Number);
  return { y, m };
}

export function isYM(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

export function isYMD(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s);
}

export function addMonths(s, n) {
  const { y, m } = parseYM(s);
  const t = y * 12 + (m - 1) + n;
  return ym(Math.floor(t / 12), (t % 12) + 1);
}

// b - a, em meses
export function monthDiff(a, b) {
  const A = parseYM(a);
  const B = parseYM(b);
  return (B.y - A.y) * 12 + (B.m - A.m);
}

export function daysInMonth(s) {
  const { y, m } = parseYM(s);
  return new Date(y, m, 0).getDate();
}

// dia do mês limitado ao tamanho do mês (dia 31 em fevereiro -> 28/29)
export function dateIn(month, day) {
  return `${month}-${pad2(Math.max(1, Math.min(day, daysInMonth(month))))}`;
}

export const monthOf = (d) => d.slice(0, 7);
export const dayOf = (d) => Number(d.slice(8, 10));

let todayOverride = null;
try {
  const q = new URLSearchParams(globalThis.location?.search || '');
  const t = q.get('today');
  if (t && isYMD(t)) todayOverride = t;
} catch { /* fora do navegador */ }

export function setTodayOverride(d) { todayOverride = d; }

export function todayStr() {
  if (todayOverride) return todayOverride;
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export const currentMonth = () => monthOf(todayStr());

function toUTC(d) {
  const [y, m, dd] = d.split('-').map(Number);
  return Date.UTC(y, m - 1, dd);
}

// b - a, em dias
export function daysBetween(a, b) {
  return Math.round((toUTC(b) - toUTC(a)) / 864e5);
}

export function addDays(d, n) {
  const t = new Date(toUTC(d) + n * 864e5);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

export function weekday(d) {
  return new Date(toUTC(d)).getUTCDay();
}

export function monthName(s) {
  return MONTHS[parseYM(s).m - 1];
}

export function monthNameLower(s) {
  return monthName(s).toLowerCase();
}

export function monthLabel(s) {
  const { y, m } = parseYM(s);
  return `${MONTHS[m - 1]} ${y}`;
}

// 'Dez' no ano de referência, 'Jan 27' em outro ano
export function monthShort(s, refYear) {
  const { y, m } = parseYM(s);
  return y === refYear ? MONTHS_SHORT[m - 1] : `${MONTHS_SHORT[m - 1]} ${String(y).slice(2)}`;
}

// 'dez/26'
export function monthTiny(s) {
  const { y, m } = parseYM(s);
  return `${MONTHS_SHORT[m - 1].toLowerCase()}/${String(y).slice(2)}`;
}

export function fmtDM(d) {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

export function fmtDMY(d) {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

// "hoje", "amanhã", "em 25 dias", "ontem", "há 3 dias"
export function relDays(d, today = todayStr()) {
  const n = daysBetween(today, d);
  if (n === 0) return 'hoje';
  if (n === 1) return 'amanhã';
  if (n === -1) return 'ontem';
  if (n > 1) return `em ${n} dias`;
  return `há ${-n} dias`;
}

export function relTime(iso) {
  const t = new Date(iso).getTime();
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  const days = Math.floor(s / 86400);
  if (days === 1) return 'ontem';
  if (days < 30) return `há ${days} dias`;
  const d = new Date(t);
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
}

export function monthRange(from, to) {
  const out = [];
  if (!from || !to || from > to) return out;
  let m = from;
  while (m <= to && out.length < 600) {
    out.push(m);
    m = addMonths(m, 1);
  }
  return out;
}
