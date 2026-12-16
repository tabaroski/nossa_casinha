// Modelo de domínio: transforma os documentos sincronizados em tudo que a interface mostra.
// Nada aqui é guardado — tudo é calculado a partir dos documentos, para o mês pedido.

import {
  addMonths, monthDiff, dateIn, monthOf, daysBetween, todayStr, monthRange, monthTiny,
  monthNameLower, addDays,
} from '../lib/dates.js';

export const CATEGORIES = [
  { id: 'moradia', label: 'Moradia', icon: 'home' },
  { id: 'consumo', label: 'Contas de consumo', icon: 'bolt' },
  { id: 'mercado', label: 'Mercado', icon: 'cart' },
  { id: 'alimentacao', label: 'Alimentação', icon: 'tools-kitchen-2', hint: 'iFood, restaurantes, lanches' },
  { id: 'transporte', label: 'Transporte', icon: 'car' },
  { id: 'saude', label: 'Saúde', icon: 'heartbeat' },
  { id: 'academia', label: 'Academia', icon: 'barbell' },
  { id: 'educacao', label: 'Educação', icon: 'school' },
  { id: 'pessoal', label: 'Pessoal', icon: 'user', hint: 'cuidados pessoais, cabelo, presentes' },
  { id: 'compras', label: 'Compras', icon: 'tag', hint: 'roupas, eletrônicos, casa' },
  { id: 'lazer', label: 'Lazer', icon: 'confetti' },
  { id: 'viagens', label: 'Viagens', icon: 'plane' },
  { id: 'assinaturas', label: 'Assinaturas', icon: 'device-tv' },
  { id: 'familia', label: 'Família', icon: 'heart-handshake' },
  { id: 'impostos', label: 'Impostos e taxas', icon: 'receipt' },
  { id: 'investimento', label: 'Investimento', icon: 'trending-up' },
  { id: 'reserva', label: 'Reserva', icon: 'pig' },
  { id: 'cartao', label: 'Cartão', icon: 'credit-card', hint: 'fatura sem as compras detalhadas' },
  { id: 'dia-a-dia', label: 'Dia a dia', icon: 'shopping-bag' },
  { id: 'outros', label: 'Outros', icon: 'dots' },
];
export const CATEGORY = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export const CARD_THEMES = [
  { id: 'black', label: 'Preto' },
  { id: 'graphite', label: 'Grafite' },
  { id: 'orange', label: 'Laranja' },
  { id: 'purple', label: 'Roxo' },
  { id: 'blue', label: 'Azul' },
  { id: 'red', label: 'Vermelho' },
  { id: 'green', label: 'Verde' },
  { id: 'gold', label: 'Dourado' },
  { id: 'silver', label: 'Prata' },
];

export const PERSON_COLORS = ['blue', 'pink', 'green', 'purple', 'orange', 'teal'];

const ICON_RULES = [
  [/alug/i, 'key-ref'],
  [/condom/i, 'building'],
  [/\bluz\b|energia|el[eé]trica|celesc|copel|cemig|enel|light\b|coelba|cpfl/i, 'bolt'],
  [/internet|wi-?fi|fibra|banda larga/i, 'wifi'],
  [/[aá]gua|saneamento|sabesp|sanepar|casan|cedae/i, 'droplet'],
  [/\bg[aá]s\b|comg[aá]s/i, 'flame'],
  [/obra|apartamento|apto|financiamento|im[oó]vel|casa pr[oó]pria/i, 'dome'],
  [/cart[aã]o|fatura/i, 'credit-card'],
  [/reserva|poupan|invest|guardar/i, 'pig'],
  [/fam[ií]lia|m[aã]e|\bpai\b|ajuda/i, 'heart-handshake'],
  [/academia|gym|smart ?fit|crossfit|pilates/i, 'barbell'],
  [/sa[uú]de|plano|unimed|amil|hapvida|m[eé]dic|dentista|farm[aá]cia/i, 'heartbeat'],
  [/carro|seguro|ipva|combust|gasolina|uber|estacionamento|ped[aá]gio/i, 'car'],
  [/escola|curso|ingl[eê]s|faculdade|educa|mensalidade/i, 'school'],
  [/netflix|spotify|stream|assinatura|disney|prime|hbo|max\b|youtube|globoplay/i, 'device-tv'],
  [/celular|telefone|\btim\b|vivo|claro|\boi\b/i, 'device-mobile'],
  [/mercado|supermercado|feira|a[cç]ougue|padaria/i, 'cart'],
  [/\bpet\b|ra[cç][aã]o|veterin/i, 'paw'],
  [/iptu|imposto|taxa|darf|ir\b/i, 'receipt'],
  [/viagem|passagem|hotel/i, 'plane'],
  [/presente/i, 'gift'],
];

export function iconFor(item) {
  if (item.icon) return item.icon;
  const name = item.name || item.description || '';
  for (const [re, icon] of ICON_RULES) if (re.test(name)) return icon;
  return (CATEGORY[item.category] || CATEGORY.outros).icon;
}

// ---------- recorrência ----------

export function occurs(item, M) {
  if (!item || !item.startMonth || M < item.startMonth) return false;
  if (item.endMonth && M > item.endMonth) return false;
  if (item.skips && item.skips[M]) return false;
  return true;
}

export function valueAt(item, M) {
  if (!item) return 0;
  if (item.overrides && item.overrides[M] != null) return item.overrides[M];
  const steps = item.amounts || [];
  if (!steps.length) return 0;
  let v = steps[0].value;
  for (const s of steps) if (s.from <= M) v = s.value;
  return v;
}

export function hasOverride(item, M) {
  return !!(item.overrides && item.overrides[M] != null);
}

export function installmentAt(item, M) {
  if (!item.installments || !item.startMonth) return null;
  const n = monthDiff(item.startMonth, M) + 1;
  if (n < 1 || n > item.installments) return null;
  return { n, total: item.installments };
}

// Resumo da recorrência em texto: "Todo mês desde dez/26", "Parcela 3 de 10", "Só em dez/26"
export function recurrenceLabel(item, M) {
  if (item.installments) {
    const inst = installmentAt(item, M);
    return inst ? `Parcela ${inst.n} de ${inst.total}` : `${item.installments}x a partir de ${monthTiny(item.startMonth)}`;
  }
  if (item.endMonth && item.endMonth === item.startMonth) return `Só em ${monthTiny(item.startMonth)}`;
  if (item.endMonth) return `De ${monthTiny(item.startMonth)} a ${monthTiny(item.endMonth)}`;
  return `Todo mês desde ${monthTiny(item.startMonth)}`;
}

// ---------- cartões ----------

export function closingDate(card, M) {
  const closeMonth = card.closingDay < card.dueDay ? M : addMonths(M, -1);
  return dateIn(closeMonth, card.closingDay);
}

export function dueDate(card, M) {
  return dateIn(M, card.dueDay);
}

// Em qual fatura (mês de vencimento) cai uma compra feita na data d
export function statementFor(card, d) {
  const M = monthOf(d);
  for (let k = -1; k <= 3; k++) {
    const S = addMonths(M, k);
    if (closingDate(card, S) > d) return S;
  }
  return addMonths(M, 1);
}

export function installmentsOf(p) {
  if (p.recurring) return []; // assinatura não tem lista finita de parcelas — use chargeAt
  const n = Math.max(1, p.installments || 1);
  const base = Math.floor(p.amount / n);
  const rem = p.amount - base * n;
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ month: addMonths(p.firstStatement, i), i: i + 1, n, amount: base + (i === 0 ? rem : 0) });
  }
  return out;
}

// Assinatura: valor da mensalidade na fatura M (com reajustes em "amounts": [{ from, value }])
export function subscriptionValueAt(p, M) {
  let v = p.amount;
  for (const s of p.amounts || []) if (s.from <= M) v = s.value;
  return v;
}

export function subscriptionActive(p, M) {
  return !!p.recurring && !!p.firstStatement && M >= p.firstStatement && (!p.endStatement || M <= p.endStatement);
}

// Quanto uma compra cobra na fatura M: parcela (à vista/parcelada) ou mensalidade (assinatura, sem fim)
export function chargeAt(p, M) {
  if (!p.firstStatement || M < p.firstStatement) return null;
  if (p.recurring) {
    if (p.endStatement && M > p.endStatement) return null;
    return { month: M, i: monthDiff(p.firstStatement, M) + 1, n: null, recurring: true, amount: subscriptionValueAt(p, M) };
  }
  const n = Math.max(1, p.installments || 1);
  const i = monthDiff(p.firstStatement, M);
  if (i >= n) return null;
  const base = Math.floor(p.amount / n);
  const rem = p.amount - base * n;
  return { month: M, i: i + 1, n, amount: base + (i === 0 ? rem : 0) };
}

// ---------- modelo ----------

export function buildModel(docs, { userId, today = todayStr() } = {}) {
  const S = {
    settings: null, reserve: null, persons: [], incomes: [], bills: [], cards: [], purchases: [],
    entries: [], movements: [], settlements: new Map(), prefs: new Map(),
  };
  const byId = new Map();
  for (const d of docs) {
    byId.set(d.id, d);
    switch (d.type) {
      case 'settings': S.settings = d; break;
      case 'reserve': S.reserve = d; break;
      case 'person': S.persons.push(d); break;
      case 'income': S.incomes.push(d); break;
      case 'bill': S.bills.push(d); break;
      case 'card': S.cards.push(d); break;
      case 'purchase': S.purchases.push(d); break;
      case 'entry': S.entries.push(d); break;
      case 'movement': S.movements.push(d); break;
      case 'settlement': S.settlements.set(d.month, d); break;
      case 'prefs': S.prefs.set(d.id, d); break;
      default: break;
    }
  }
  S.persons.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));
  S.cards.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));

  const settings = {
    splitMode: 'igual', shares: {}, housingRef: 30, housingMax: 60,
    startMonth: monthOf(today), ...(S.settings || {}),
  };
  const me = S.persons.find((p) => userId && p.userId === userId) || S.persons[0] || null;
  const partner = S.persons.find((p) => me && p.id !== me.id) || null;
  const personById = (id) => S.persons.find((p) => p.id === id) || null;
  const purchasesByCard = new Map();
  for (const p of S.purchases) {
    if (!purchasesByCard.has(p.cardId)) purchasesByCard.set(p.cardId, []);
    purchasesByCard.get(p.cardId).push(p);
  }
  const prefs = (userId && S.prefs.get(`prefs-${userId}`)) || null;

  // ---- renda ----
  function incomeItems(pid, M) {
    const out = [];
    for (const inc of S.incomes) {
      if (inc.personId !== pid || !occurs(inc, M)) continue;
      out.push({ key: `i:${inc.id}`, kind: 'income', ref: inc, id: inc.id, name: inc.name || 'Salário', amount: valueAt(inc, M), day: inc.day || 5, date: dateIn(M, inc.day || 5) });
    }
    for (const e of S.entries) {
      if (e.kind !== 'receita' || e.personId !== pid || monthOf(e.date) !== M) continue;
      out.push({ key: `e:${e.id}`, kind: 'receita', ref: e, id: e.id, name: e.description || 'Receita', amount: e.amount, day: Number(e.date.slice(8)), date: e.date });
    }
    return out;
  }
  const renda = (pid, M) => incomeItems(pid, M).reduce((s, i) => s + i.amount, 0);
  const salary = (pid, M) => {
    const inc = S.incomes.find((i) => i.personId === pid && occurs(i, M) && (i.kind || 'salario') === 'salario');
    return inc ? { income: inc, amount: valueAt(inc, M) } : null;
  };

  // ---- cartões ----
  function statementAmount(card, M) {
    const manual = card.statements?.[M]?.amount;
    if (manual != null) return manual;
    let sum = 0;
    for (const p of purchasesByCard.get(card.id) || []) {
      const ch = chargeAt(p, M);
      if (ch) sum += ch.amount;
    }
    return sum;
  }
  function statementLines(card, M) {
    const out = [];
    for (const p of purchasesByCard.get(card.id) || []) {
      const ch = chargeAt(p, M);
      if (ch) out.push({ purchase: p, ...ch });
    }
    // compras mais recentes primeiro; assinaturas (fixas) no fim, por nome
    out.sort((a, b) => (!!a.recurring - !!b.recurring)
      || (a.recurring ? a.purchase.description.localeCompare(b.purchase.description) : (b.purchase.date || '').localeCompare(a.purchase.date || '')));
    return out;
  }
  function subscriptionsOf(card) {
    return (purchasesByCard.get(card.id) || []).filter((p) => p.recurring)
      .sort((a, b) => a.description.localeCompare(b.description));
  }
  function statementStatus(card, M) {
    if (card.statements?.[M]?.paid) return 'paga';
    if (today < closingDate(card, M)) return 'aberta';
    if (today <= dueDate(card, M)) return 'fechada';
    return 'vencida';
  }
  function cardLimit(card) {
    const open = statementFor(card, today);
    let used = 0;
    const from = addMonths(open, -12) > settings.startMonth ? addMonths(open, -12) : settings.startMonth;
    for (const M of monthRange(from, open)) {
      if (card.statements?.[M]?.paid) continue;
      used += statementAmount(card, M);
    }
    // parcelas futuras de compras já lançadas (assinaturas não: as próximas mensalidades ainda não foram cobradas)
    for (const p of purchasesByCard.get(card.id) || []) {
      if (p.recurring) continue;
      for (const ins of installmentsOf(p)) if (ins.month > open) used += ins.amount;
    }
    const limit = card.limit || 0;
    return { limit, used, available: limit - used, open };
  }
  const cardLabel = (card) => [card.bank, card.name].filter(Boolean).join(' ').trim() || 'Cartão';

  // ---- itens do mês ----
  function billItem(b, M) {
    const amount = valueAt(b, M);
    const due = dateIn(M, b.dueDay || 1);
    const paid = b.paid?.[M] || null;
    return {
      key: `b:${b.id}`, kind: 'bill', ref: b, id: b.id, name: b.name, amount,
      estimated: !!b.estimated && !hasOverride(b, M), dueDay: Number(due.slice(8)), dueDate: due,
      scope: b.scope, payerId: b.payerId, ownerId: b.ownerId, category: b.category || 'outros',
      icon: iconFor(b), housing: b.scope === 'casa' && b.housing !== false && b.category !== 'reserva',
      paid: !!paid, paidInfo: paid, installment: installmentAt(b, M), obra: b.obra || null,
      payName: b.category === 'reserva' ? (/^reserva$/i.test(b.name.trim()) ? 'Guardar na reserva' : `Guardar: ${b.name}`) : b.name,
    };
  }
  function statementItem(card, M) {
    const amount = statementAmount(card, M);
    const due = dueDate(card, M);
    const paid = card.statements?.[M]?.paid || null;
    const label = cardLabel(card);
    return {
      key: `c:${card.id}`, kind: 'statement', ref: card, id: card.id, name: `Fatura ${label}`, payName: `Fatura ${label}`,
      amount, estimated: false, dueDay: Number(due.slice(8)), dueDate: due, scope: card.scope || 'pessoal',
      payerId: card.scope === 'casa' ? (card.payerId || card.ownerId) : undefined, ownerId: card.ownerId,
      category: 'cartao', icon: 'credit-card', housing: card.scope === 'casa' && card.housing !== false,
      paid: !!paid, paidInfo: paid, installment: null, status: statementStatus(card, M),
    };
  }

  const cache = new Map();
  function month(M) {
    if (cache.has(M)) return cache.get(M);
    const houseItems = [];
    const personal = new Map(S.persons.map((p) => [p.id, []]));
    for (const b of S.bills) {
      if (!occurs(b, M)) continue;
      const it = billItem(b, M);
      if (b.scope === 'casa') houseItems.push(it);
      else if (personal.has(b.ownerId)) personal.get(b.ownerId).push(it);
    }
    for (const c of S.cards) {
      if (c.archived) continue;
      const it = statementItem(c, M);
      if (!it.amount) continue;
      if (c.scope === 'casa') houseItems.push(it);
      else if (personal.has(c.ownerId)) personal.get(c.ownerId).push(it);
    }
    const byAmount = (a, b) => b.amount - a.amount || a.name.localeCompare(b.name);
    houseItems.sort(byAmount);
    for (const list of personal.values()) list.sort(byAmount);

    const houseTotal = houseItems.reduce((s, i) => s + i.amount, 0);
    const paidBy = Object.fromEntries(S.persons.map((p) => [p.id, 0]));
    for (const it of houseItems) if (paidBy[it.payerId] != null) paidBy[it.payerId] += it.amount;

    // proporção de cada pessoa nas contas da casa
    const share = {};
    if (me && partner) {
      let mine = 0.5;
      if (settings.splitMode === 'proporcional') {
        const a = renda(me.id, M); const b = renda(partner.id, M);
        mine = a + b > 0 ? a / (a + b) : 0.5;
      } else if (settings.splitMode === 'personalizado') {
        const v = settings.shares?.[me.id];
        mine = v != null ? Math.min(100, Math.max(0, v)) / 100 : 0.5;
      }
      share[me.id] = mine; share[partner.id] = 1 - mine;
    } else if (me) share[me.id] = 1;
    const fair = {};
    if (me && partner) {
      fair[me.id] = Math.round(houseTotal * share[me.id]);
      fair[partner.id] = houseTotal - fair[me.id];
    } else if (me) fair[me.id] = houseTotal;

    let settlement = null;
    if (me && partner) {
      const diff = paidBy[me.id] - fair[me.id];
      const done = S.settlements.get(M) || null;
      if (diff !== 0) {
        settlement = diff > 0
          ? { fromId: partner.id, toId: me.id, amount: diff, done }
          : { fromId: me.id, toId: partner.id, amount: -diff, done };
      } else settlement = { fromId: null, toId: null, amount: 0, done };
    }

    const diaADiaSpent = (pid) => S.entries
      .filter((e) => e.kind === 'despesa' && e.personId === pid && monthOf(e.date) === M)
      .reduce((s, e) => s + e.amount, 0);
    const diaADiaBudget = (pid) => valueAt(personById(pid)?.diaADia, M);

    const data = {
      M, houseItems, houseTotal, paidBy, share, fair, settlement,
      personalItems: (pid) => personal.get(pid) || [],
      payables(pid) {
        const list = [
          ...houseItems.filter((i) => i.payerId === pid),
          ...(personal.get(pid) || []),
        ];
        list.sort((a, b) => a.dueDay - b.dueDay || b.amount - a.amount || a.name.localeCompare(b.name));
        return list;
      },
      renda: (pid) => renda(pid, M),
      incomeItems: (pid) => incomeItems(pid, M),
      diaADiaSpent, diaADiaBudget,
      saldo(pid) {
        const r = renda(pid, M);
        const casa = fair[pid] || 0;
        const pessoais = (personal.get(pid) || []).reduce((s, i) => s + i.amount, 0);
        const spent = diaADiaSpent(pid);
        const budget = diaADiaBudget(pid);
        const dia = Math.max(spent, budget);
        const sobra = r - casa - pessoais - dia;
        return { renda: r, casa, pessoais, dia, diaSpent: spent, diaBudget: budget, sobra, hasExtras: incomeItems(pid, M).length > 1 };
      },
      moradia(pid, mode = 'meu') {
        const items = houseItems.filter((i) => i.housing);
        if (mode === 'casal') {
          const total = items.reduce((s, i) => s + i.amount, 0);
          const income = S.persons.reduce((s, p) => s + renda(p.id, M), 0);
          return { items: items.map((i) => ({ ...i, value: i.amount })), total, income, pct: income ? (total / income) * 100 : 0 };
        }
        const sh = share[pid] ?? 1;
        const list = items.map((i) => ({ ...i, value: Math.round(i.amount * sh) }));
        const total = list.reduce((s, i) => s + i.value, 0);
        const income = renda(pid, M);
        return { items: list, total, income, pct: income ? (total / income) * 100 : 0 };
      },
    };
    cache.set(M, data);
    return data;
  }

  // ---- reserva ----
  function reserveInfo(M = monthOf(today)) {
    const r = { name: 'Nossa reserva', goal: 0, initialBalance: 0, since: settings.startMonth, ...(S.reserve || {}) };
    const contributions = [];
    for (const b of S.bills) {
      if (b.category !== 'reserva') continue;
      for (const [mm, info] of Object.entries(b.paid || {})) {
        if (!occurs(b, mm)) continue;
        contributions.push({ key: `rb:${b.id}:${mm}`, kind: 'aporte', auto: true, bill: b, month: mm, date: info.at ? info.at.slice(0, 10) : dateIn(mm, b.dueDay || 1), amount: valueAt(b, mm), personId: b.payerId || b.ownerId, note: b.name });
      }
    }
    const moves = S.movements.map((m) => ({ key: `mv:${m.id}`, kind: m.kind, auto: false, ref: m, id: m.id, date: m.date, month: monthOf(m.date), amount: m.amount, personId: m.personId, note: m.note }));
    const all = [...contributions, ...moves].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const signed = (x) => (x.kind === 'resgate' ? -x.amount : x.amount);
    const balanceAt = (mm) => r.initialBalance + all.filter((x) => x.month <= mm).reduce((s, x) => s + signed(x), 0);
    const balance = r.initialBalance + all.reduce((s, x) => s + signed(x), 0);
    // aporte mensal previsto (contas de reserva do mês)
    const planned = S.bills.filter((b) => b.category === 'reserva' && occurs(b, M)).reduce((s, b) => s + valueAt(b, M), 0);
    return { ...r, movements: all, balance, balanceAt, planned };
  }

  // ---- gastos por categoria (planejado × real) ----
  // Real = contas do mês + compras no cartão + gastos avulsos + aportes na reserva.
  //  basis 'compra': cada parcela conta no mês em que a compra foi feita (1ª parcela = mês da compra);
  //  basis 'fatura': conta no mês de vencimento da fatura, como o resto do app.
  //  mode 'meu': contas e cartões da casa pela sua parte; suas contas, seus cartões e seus gastos inteiros.
  //  mode 'casal': tudo, dos dois.
  // Planejado = o que cada pessoa definiu por categoria (person.budgets[cat].amounts, com "a partir de").
  function budgetOf(pid, cat, M) {
    const b = personById(pid)?.budgets?.[cat];
    return b?.amounts?.length ? valueAt(b, M) : 0;
  }

  function cardCharges(card, M, basis) {
    const list = purchasesByCard.get(card.id) || [];
    const out = [];
    if (basis === 'fatura') {
      let sum = 0;
      for (const p of list) {
        const ch = chargeAt(p, M);
        if (ch && ch.amount) { out.push({ p, ch, amount: ch.amount }); sum += ch.amount; }
      }
      const manual = card.statements?.[M]?.amount;
      if (manual != null) {
        if (manual > sum) out.push({ p: null, amount: manual - sum, stmt: M });
        else if (manual < sum && sum > 0) for (const o of out) o.amount *= manual / sum;
      }
      return out;
    }
    for (const p of list) {
      const lag = p.date && p.firstStatement ? Math.max(0, monthDiff(monthOf(p.date), p.firstStatement)) : 0;
      const ch = chargeAt(p, addMonths(M, lag));
      if (ch && ch.amount) out.push({ p, ch, amount: ch.amount });
    }
    // fatura com valor informado à mão (sem as compras detalhadas): a diferença conta no mês anterior ao vencimento
    const next = addMonths(M, 1);
    const manual = card.statements?.[next]?.amount;
    if (manual != null) {
      let sum = 0;
      for (const p of list) { const ch = chargeAt(p, next); if (ch) sum += ch.amount; }
      if (manual > sum) out.push({ p: null, amount: manual - sum, stmt: next });
    }
    return out;
  }

  function categoryReport(M, { pid = me?.id, mode = 'meu', basis = settings.cardBasis || 'compra' } = {}) {
    const md = month(M);
    const casal = mode === 'casal' || !pid;
    const houseW = casal ? 1 : (md.share[pid] ?? 1);
    const real = new Map();
    const add = (cat, amount, item) => {
      const v = Math.round(amount);
      if (!v) return;
      const id = CATEGORY[cat] ? cat : 'outros';
      if (!real.has(id)) real.set(id, { sum: 0, items: [] });
      const r = real.get(id);
      r.sum += v;
      r.items.push({ ...item, amount: v });
    };
    for (const b of S.bills) {
      if (!occurs(b, M)) continue;
      const full = valueAt(b, M);
      if (b.scope === 'casa') add(b.category, full * houseW, { kind: 'conta', name: b.name, full, part: houseW < 1, ref: b });
      else if (casal || b.ownerId === pid) add(b.category, full, { kind: 'conta', name: b.name, full, ref: b, personId: b.ownerId });
    }
    for (const c of S.cards) {
      if (c.archived) continue;
      const w = c.scope === 'casa' ? houseW : (casal || c.ownerId === pid ? 1 : 0);
      if (!w) continue;
      const label = cardLabel(c);
      for (const x of cardCharges(c, M, basis)) {
        if (x.p) {
          add(x.p.category || 'outros', x.amount * w, {
            kind: 'cartao', name: x.p.description, card: label, date: x.p.date, full: x.amount, part: w < 1, ref: x.p,
            inst: x.ch.recurring ? 'assinatura' : x.ch.n > 1 ? `${x.ch.i}/${x.ch.n}` : null,
          });
        } else {
          add('cartao', x.amount * w, { kind: 'fatura', name: `Fatura ${label} de ${monthTiny(x.stmt)}`, card: label, full: x.amount, part: w < 1, ref: c });
        }
      }
    }
    for (const e of S.entries) {
      if (e.kind !== 'despesa' || !e.date || monthOf(e.date) !== M) continue;
      if (!casal && e.personId !== pid) continue;
      add(e.category || 'dia-a-dia', e.amount, { kind: 'gasto', name: e.description, date: e.date, ref: e, personId: e.personId });
    }
    for (const mv of S.movements) {
      if (mv.kind !== 'aporte' || !mv.date || monthOf(mv.date) !== M) continue;
      if (!casal && mv.personId !== pid) continue;
      add('reserva', mv.amount, { kind: 'aporte', name: mv.note || 'Aporte na reserva', date: mv.date, ref: mv, personId: mv.personId });
    }
    const people = casal ? S.persons : S.persons.filter((p) => p.id === pid);
    const planned = new Map();
    for (const p of people) {
      for (const cat of Object.keys(p.budgets || {})) {
        const v = budgetOf(p.id, cat, M);
        if (v > 0) planned.set(cat, (planned.get(cat) || 0) + v);
      }
    }
    const rows = [...new Set([...real.keys(), ...planned.keys()])].map((id) => {
      const r = real.get(id);
      const c = CATEGORY[id] || CATEGORY.outros;
      const pl = planned.get(id) || 0;
      const re = r ? r.sum : 0;
      return { id, label: c.label, icon: c.icon, planned: pl, real: re, diff: pl - re, items: r ? r.items.sort((a, b) => b.amount - a.amount) : [] };
    }).filter((r) => r.planned || r.real)
      .sort((a, b) => Math.max(b.planned, b.real) - Math.max(a.planned, a.real) || a.label.localeCompare(b.label));
    const totals = rows.reduce((t, r) => ({ planned: t.planned + r.planned, real: t.real + r.real, diff: t.diff + r.diff }), { planned: 0, real: 0, diff: 0 });
    const hasAny = (p) => Object.values(p.budgets || {}).some((b) => (b?.amounts || []).some((x) => x.value > 0));
    return {
      M, mode: casal ? 'casal' : 'meu', basis, rows, totals, hasBudgets: totals.planned > 0,
      missing: casal ? people.filter((p) => !hasAny(p)) : [],
    };
  }

  // ---- notificações ----
  function notifications() {
    if (!me) return [];
    const out = [];
    const T = today;
    const curM = monthOf(T);
    const months = monthRange(addMonths(curM, -2) < settings.startMonth ? settings.startMonth : addMonths(curM, -2), addMonths(curM, 1));
    for (const M of months) {
      for (const it of month(M).payables(me.id)) {
        if (it.paid) continue;
        const dd = daysBetween(T, it.dueDate);
        if (dd < 0) {
          out.push({ id: `late:${it.key}:${M}`, tone: 'danger', icon: 'alert-triangle', title: `${it.payName} está atrasada`, text: `Venceu em ${it.dueDate.slice(8)}/${it.dueDate.slice(5, 7)} · ${fmtCents(it.amount)}`, month: M, date: it.dueDate, action: { type: 'month', month: M } });
        } else if (dd <= 3) {
          const when = dd === 0 ? 'vence hoje' : dd === 1 ? 'vence amanhã' : `vence em ${dd} dias`;
          out.push({ id: `due:${it.key}:${M}`, tone: dd <= 1 ? 'warning' : 'info', icon: 'calendar-due', title: `${it.payName} ${when}`, text: fmtCents(it.amount), month: M, date: it.dueDate, action: { type: 'month', month: M } });
        }
      }
    }
    for (const c of S.cards) {
      if (c.archived || (c.scope !== 'casa' && c.ownerId !== me.id)) continue;
      const open = statementFor(c, T);
      const cd = closingDate(c, open);
      const dd = daysBetween(T, cd);
      if (dd >= 0 && dd <= 3) {
        out.push({ id: `close:${c.id}:${open}`, tone: 'info', icon: 'credit-card', title: `Fatura ${cardLabel(c)} fecha ${dd === 0 ? 'hoje' : dd === 1 ? 'amanhã' : `em ${dd} dias`}`, text: `Parcial: ${fmtCents(statementAmount(c, open))}`, date: cd, action: { type: 'page', page: 'cartoes', card: c.id, month: open } });
      }
    }
    if (partner) {
      for (const M of monthRange(settings.startMonth, addMonths(curM, -1)).slice(-3)) {
        const st = month(M).settlement;
        if (st && st.amount > 0 && !st.done) {
          const who = st.fromId === me.id ? `Você devolve ${fmtCents(st.amount)} pra ${partner.name}` : `${partner.name} te devolve ${fmtCents(st.amount)}`;
          out.push({ id: `acerto:${M}`, tone: 'info', icon: 'arrows-exchange', title: `Acerto de ${monthNameLower(M)} pendente`, text: who, date: dateIn(M, 28), action: { type: 'month', month: M } });
        }
      }
    }
    for (const b of S.bills) {
      if (!b.obra || !occurs(b, curM) || hasOverride(b, curM) || !b.estimated) continue;
      const due = dateIn(curM, b.dueDay || 1);
      if (due <= T) {
        out.push({ id: `obra:${b.id}:${curM}`, tone: 'info', icon: 'helmet', title: `Lance o valor real da obra de ${monthNameLower(curM)}`, text: `${b.name}: estimado em ${fmtCents(valueAt(b, curM))}`, date: due, action: { type: 'obra', bill: b.id, month: curM } });
      }
    }
    out.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    return out;
  }

  const monthsWithData = () => {
    const start = settings.startMonth;
    return { start };
  };

  return {
    today, settings, me, partner, persons: S.persons, personById, prefs,
    bills: S.bills, cards: S.cards, purchases: S.purchases, incomes: S.incomes, entries: S.entries,
    movements: S.movements, settlementsByMonth: S.settlements, reserveDoc: S.reserve, byId,
    month, renda, salary, incomeItems,
    statementAmount, statementLines, subscriptionsOf, statementStatus, cardLimit, closingDate, dueDate, statementFor, cardLabel,
    reserveInfo, notifications, monthsWithData, categoryReport, budgetOf,
    visibleCards() {
      return S.cards.filter((c) => !c.archived && (c.scope === 'casa' || (me && c.ownerId === me.id)))
        .sort((a, b) => (a.scope === 'casa') - (b.scope === 'casa') || (a.order ?? 0) - (b.order ?? 0));
    },
    nextOpenDay(M) {
      return addDays(dateIn(M, 1), 0);
    },
  };
}

function fmtCents(c) {
  const v = (Math.abs(c) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `R$ ${v}`;
}
