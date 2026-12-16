// Validação dos documentos no servidor: tipos, limites e campos permitidos.
// O cliente é otimista, mas o servidor é quem decide o que é gravado.

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const YMD = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const MAX_MONEY = 1e13; // R$ 100 bilhões em centavos

const v = {
  str: (max = 200, min = 0) => (x) => typeof x === 'string' && x.length <= max && x.length >= min,
  id: () => (x) => typeof x === 'string' && ID.test(x),
  idOrNull: () => (x) => x === null || (typeof x === 'string' && ID.test(x)),
  strOrNull: (max = 200) => (x) => x === null || (typeof x === 'string' && x.length <= max),
  int: (min, max) => (x) => Number.isInteger(x) && x >= min && x <= max,
  num: (min, max) => (x) => typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max,
  money: () => (x) => Number.isInteger(x) && Math.abs(x) <= MAX_MONEY,
  pos: () => (x) => Number.isInteger(x) && x >= 0 && x <= MAX_MONEY,
  bool: () => (x) => typeof x === 'boolean',
  ym: () => (x) => typeof x === 'string' && YM.test(x),
  ymOrNull: () => (x) => x === null || (typeof x === 'string' && YM.test(x)),
  ymd: () => (x) => typeof x === 'string' && YMD.test(x),
  iso: () => (x) => typeof x === 'string' && (ISO.test(x) || YMD.test(x)),
  oneOf: (...vals) => (x) => vals.includes(x),
  one: () => (x) => x === 1 || x === true,
};

function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }

// objeto com chaves conhecidas; req = obrigatórias
function obj(shape, req = []) {
  return (x, path, errs) => {
    if (!isObj(x)) { errs.push(`${path}: deve ser objeto`); return false; }
    for (const k of req) if (x[k] === undefined) errs.push(`${path}.${k}: obrigatório`);
    for (const [k, val] of Object.entries(x)) {
      const f = shape[k];
      if (!f) { errs.push(`${path}.${k}: campo desconhecido`); continue; }
      check(f, val, `${path}.${k}`, errs);
    }
    return true;
  };
}

function mapOf(keyRe, valFn, max = 2000) {
  return (x, path, errs) => {
    if (!isObj(x)) { errs.push(`${path}: deve ser objeto`); return false; }
    const keys = Object.keys(x);
    if (keys.length > max) errs.push(`${path}: itens demais`);
    for (const k of keys) {
      if (!keyRe.test(k)) { errs.push(`${path}: chave inválida ${k}`); continue; }
      check(valFn, x[k], `${path}.${k}`, errs);
    }
    return true;
  };
}

function arrOf(itemFn, max = 500) {
  return (x, path, errs) => {
    if (!Array.isArray(x)) { errs.push(`${path}: deve ser lista`); return false; }
    if (x.length > max) errs.push(`${path}: itens demais`);
    x.forEach((it, i) => check(itemFn, it, `${path}[${i}]`, errs));
    return true;
  };
}

function check(fn, val, path, errs) {
  if (fn.length >= 3) return fn(val, path, errs);
  if (!fn(val)) errs.push(`${path}: valor inválido`);
  return true;
}

const steps = arrOf(obj({ from: v.ym(), value: v.money() }, ['from', 'value']), 600);
const monthMoney = mapOf(YM, v.money(), 1200);
const monthTrue = mapOf(YM, v.bool(), 1200);
const paidInfo = obj({ at: v.iso(), by: v.idOrNull() }, ['at']);
const CATS = [
  'moradia', 'consumo', 'mercado', 'alimentacao', 'transporte', 'saude', 'academia', 'educacao', 'pessoal', 'compras',
  'lazer', 'viagens', 'assinaturas', 'familia', 'impostos', 'investimento', 'reserva', 'cartao', 'dia-a-dia', 'outros',
];
const CAT_KEY = new RegExp(`^(${CATS.join('|')})$`);
// planejado por categoria: { mercado: { amounts: [{ from: '2026-12', value: 70000 }] }, ... }
const budgets = mapOf(CAT_KEY, obj({ amounts: steps }, ['amounts']), CATS.length);
const COLORS = ['blue', 'pink', 'green', 'purple', 'orange', 'teal'];
const THEMES = ['black', 'graphite', 'orange', 'purple', 'blue', 'red', 'green', 'gold', 'silver'];
// via = nome do agente de IA que criou o item (ex.: "Claude", "Muse"), quando não foi lançado pelo app
const meta = { createdAt: v.iso(), createdBy: v.idOrNull(), via: v.str(40) };

const SCHEMAS = {
  settings: obj({
    splitMode: v.oneOf('igual', 'proporcional', 'personalizado'),
    shares: mapOf(ID, v.num(0, 100), 10),
    housingRef: v.int(1, 100), housingMax: v.int(10, 100),
    startMonth: v.ym(), householdName: v.str(60),
    cardBasis: v.oneOf('compra', 'fatura'), // gastos por categoria: compras no cartão contam no mês da compra ou da fatura
    ...meta,
  }),
  person: obj({
    name: v.str(40, 1), initial: v.str(2), color: v.oneOf(...COLORS), userId: v.idOrNull(), order: v.int(0, 100),
    diaADia: obj({ amounts: steps }), payday: v.int(1, 31), budgets, ...meta,
  }, ['name']),
  income: obj({
    personId: v.id(), name: v.str(60, 1), kind: v.oneOf('salario', 'outra'), startMonth: v.ym(), endMonth: v.ymOrNull(),
    amounts: steps, overrides: monthMoney, skips: monthTrue, day: v.int(1, 31), ...meta,
  }, ['personId', 'name', 'startMonth', 'amounts']),
  bill: obj({
    name: v.str(80, 1), scope: v.oneOf('casa', 'pessoal'), ownerId: v.id(), payerId: v.id(), category: v.oneOf(...CATS), icon: v.str(40),
    dueDay: v.int(1, 31), startMonth: v.ym(), endMonth: v.ymOrNull(), installments: v.int(2, 240), amounts: steps, overrides: monthMoney, skips: monthTrue,
    estimated: v.bool(), housing: v.bool(), paid: mapOf(YM, paidInfo, 1200), notes: v.str(500),
    obra: obj({ bank: v.str(40), progress: v.num(0, 100), delivery: v.ym(), kind: v.str(40), history: monthMoney, note: v.str(300) }),
    ...meta,
  }, ['name', 'scope', 'dueDay', 'startMonth', 'amounts']),
  card: obj({
    bank: v.str(40), name: v.str(40), theme: v.oneOf(...THEMES), ownerId: v.id(), scope: v.oneOf('pessoal', 'casa'), payerId: v.id(),
    limit: v.pos(), closingDay: v.int(1, 31), dueDay: v.int(1, 31), housing: v.bool(),
    statements: mapOf(YM, obj({ amount: v.pos(), paid: paidInfo }), 1200), order: v.int(0, 1000), archived: v.bool(), ...meta,
  }, ['ownerId', 'closingDay', 'dueDay']),
  purchase: obj({
    cardId: v.id(), description: v.str(80, 1), amount: v.pos(), installments: v.int(1, 48), date: v.ymd(), firstStatement: v.ym(),
    category: v.oneOf(...CATS), personId: v.id(),
    // assinatura: cobra todo mês a partir de firstStatement, até endStatement (ou para sempre); reajustes em amounts
    recurring: v.bool(), endStatement: v.ymOrNull(), amounts: steps, ...meta,
  }, ['cardId', 'description', 'amount', 'installments', 'date', 'firstStatement']),
  entry: obj({
    kind: v.oneOf('despesa', 'receita'), personId: v.id(), amount: v.pos(), date: v.ymd(), description: v.str(80, 1), category: v.oneOf(...CATS), ...meta,
  }, ['kind', 'personId', 'amount', 'date', 'description']),
  reserve: obj({ name: v.str(60), goal: v.pos(), initialBalance: v.money(), since: v.ym(), ...meta }),
  movement: obj({
    kind: v.oneOf('aporte', 'resgate', 'rendimento'), amount: v.pos(), date: v.ymd(), personId: v.id(), note: v.str(120), ...meta,
  }, ['kind', 'amount', 'date']),
  settlement: obj({ month: v.ym(), fromId: v.id(), toId: v.id(), amount: v.pos(), at: v.iso(), by: v.idOrNull() }, ['month', 'amount']),
  prefs: obj({ read: mapOf(/^[A-Za-z0-9_-]{1,96}$/, v.one(), 3000), moradiaMode: v.oneOf('meu', 'casal') }),
};

export function validateDoc(type, data) {
  const schema = SCHEMAS[type];
  if (!schema) return [`tipo desconhecido: ${type}`];
  const errs = [];
  schema(data, type, errs);
  const size = JSON.stringify(data).length;
  if (size > 96 * 1024) errs.push(`${type}: documento grande demais`);
  return errs;
}

export const DOC_LIMIT_PER_HOUSEHOLD = 20000;
