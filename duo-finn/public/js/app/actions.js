// Ações de domínio: cada uma vira uma mutação sincronizada (com uma nota para o histórico da outra pessoa)
import { store } from '../data/store.js';
import { getModel } from './state.js';
import { newId } from '../shared/ops.js';
import { brl } from '../lib/money.js';
import { monthTiny, monthNameLower, addMonths, todayStr } from '../lib/dates.js';
import { toast } from '../ui/core.js';
import { valueAt, occurs, statementFor, subscriptionValueAt, CATEGORIES } from '../data/model.js';

const nowISO = () => new Date().toISOString();
const meId = () => getModel().me?.id;

function run(ops, note, undo) {
  try {
    store.mutate(ops, note);
    if (undo) toast(undo.text, { action: { label: 'Desfazer', run: () => store.mutate(undo.ops, undo.note || null) } });
    return true;
  } catch (e) {
    toast(e.message || 'Não foi possível salvar', { tone: 'error' });
    return false;
  }
}

export function togglePaid(item, M) {
  const by = meId();
  if (item.kind === 'bill') {
    const path = `paid.${M}`;
    if (item.paid) return run([{ id: item.id, type: 'bill', unset: [path] }], `desmarcou “${item.payName}” (${monthTiny(M)})`);
    return run([{ id: item.id, type: 'bill', set: { [path]: { at: nowISO(), by } } }], `pagou “${item.payName}” (${monthTiny(M)})`);
  }
  if (item.kind === 'statement') {
    const path = `statements.${M}.paid`;
    if (item.paid) return run([{ id: item.id, type: 'card', unset: [path] }], `desmarcou “${item.payName}” (${monthTiny(M)})`);
    return run([{ id: item.id, type: 'card', set: { [path]: { at: nowISO(), by } } }], `pagou “${item.payName}” (${monthTiny(M)})`);
  }
  return false;
}

export function setPayer(item, personId) {
  const m = getModel();
  const p = m.personById(personId);
  if (item.kind === 'statement') return run([{ id: item.id, type: 'card', set: { payerId: personId } }], `passou “${item.name}” para ${p?.name}`);
  return run([{ id: item.id, type: 'bill', set: { payerId: personId } }], `passou “${item.name}” para ${p?.name}`);
}

export function markSettlement(M, st) {
  const m = getModel();
  const from = m.personById(st.fromId);
  const to = m.personById(st.toId);
  return run([{ id: `acerto-${M}`, type: 'settlement', create: true, set: { month: M, fromId: st.fromId, toId: st.toId, amount: st.amount, at: nowISO(), by: meId() } }],
    `marcou o acerto de ${monthNameLower(M)} como feito (${from?.name} → ${to?.name}, ${brl(st.amount)})`);
}

export function unmarkSettlement(M) {
  return run([{ id: `acerto-${M}`, type: 'settlement', del: true }], `desfez o acerto de ${monthNameLower(M)}`);
}

// muda um valor recorrente a partir do mês M (mantém meses anteriores)
function stepAmounts(amounts = [], M, value) {
  const list = amounts.filter((s) => s.from !== M);
  list.push({ from: M, value });
  list.sort((a, b) => a.from.localeCompare(b.from));
  // remove degraus redundantes
  return list.filter((s, i) => i === 0 || s.value !== list[i - 1].value);
}

export function setSalary(personId, value, M) {
  const m = getModel();
  const sal = m.salary(personId, M);
  const p = m.personById(personId);
  if (!sal) {
    return run([{ id: newId('inc'), type: 'income', create: true, set: { personId, name: 'Salário', kind: 'salario', startMonth: M, endMonth: null, amounts: [{ from: M, value }], day: p?.payday || 5, createdAt: nowISO() } }],
      `definiu o salário de ${p?.name} em ${brl(value)}`);
  }
  const inc = sal.income;
  const amounts = stepAmounts(inc.amounts, M, value);
  const set = { amounts };
  if (inc.startMonth > M) set.startMonth = M;
  return run([{ id: inc.id, type: 'income', set, unset: inc.overrides?.[M] != null ? [`overrides.${M}`] : [] }],
    `alterou o salário de ${p?.name} para ${brl(value)} a partir de ${monthTiny(M)}`);
}

export function setDiaADia(personId, value, M) {
  const m = getModel();
  const p = m.personById(personId);
  const amounts = stepAmounts(p?.diaADia?.amounts || [], M, value);
  return run([{ id: personId, type: 'person', set: { 'diaADia.amounts': amounts } }], `ajustou o dia a dia de ${p?.name} para ${brl(value)}`);
}

// ---------- contas ----------
export function saveBill({ existing, data, M, scopeOfChange = 'forward' }) {
  const by = meId();
  if (!existing) {
    const id = newId('bill');
    const doc = {
      name: data.name.trim(), scope: data.scope, category: data.category, dueDay: data.dueDay,
      startMonth: data.startMonth, endMonth: data.endMonth ?? null,
      amounts: [{ from: data.startMonth, value: data.amount }], createdAt: nowISO(), createdBy: by,
    };
    if (data.scope === 'casa') { doc.payerId = data.payerId; doc.housing = data.housing; } else doc.ownerId = data.ownerId;
    if (data.installments) doc.installments = data.installments;
    if (data.estimated) doc.estimated = true;
    if (data.icon) doc.icon = data.icon;
    if (data.obra) doc.obra = data.obra;
    if (data.notes) doc.notes = data.notes;
    run([{ id, type: 'bill', create: true, set: doc }], `adicionou a conta “${doc.name}” (${brl(data.amount)})`);
    return id;
  }
  const b = existing;
  const set = {
    name: data.name.trim(), scope: data.scope, category: data.category, dueDay: data.dueDay,
    estimated: !!data.estimated,
  };
  const unset = [];
  if (data.scope === 'casa') { set.payerId = data.payerId; set.housing = data.housing; unset.push('ownerId'); } else { set.ownerId = data.ownerId; unset.push('payerId'); }
  if (data.icon) set.icon = data.icon; else if (b.icon) unset.push('icon');
  if (data.notes) set.notes = data.notes; else if (b.notes) unset.push('notes');
  if (data.obra) set.obra = data.obra; else if (b.obra) unset.push('obra');
  if (data.installments) { set.installments = data.installments; set.startMonth = data.startMonth; set.endMonth = addMonths(data.startMonth, data.installments - 1); } else {
    if (b.installments) unset.push('installments');
    set.startMonth = data.startMonth;
    set.endMonth = data.endMonth ?? null;
  }
  // valor
  const current = valueAt(b, M);
  if (data.amount !== current || (scopeOfChange === 'once' && b.overrides?.[M] == null && data.amount !== current)) {
    if (scopeOfChange === 'once') set[`overrides.${M}`] = data.amount;
    else {
      set.amounts = stepAmounts(b.amounts, M < set.startMonth ? set.startMonth : M, data.amount);
      if (b.overrides?.[M] != null) unset.push(`overrides.${M}`);
    }
  }
  return run([{ id: b.id, type: 'bill', set, unset: unset.filter((p) => p !== 'icon' || !data.icon) }], `editou a conta “${set.name}”`);
}

export function setBillActual(bill, M, value) {
  return run([{ id: bill.id, type: 'bill', set: { [`overrides.${M}`]: value } }], `lançou o valor real de “${bill.name}” em ${monthTiny(M)}: ${brl(value)}`);
}

export function clearBillActual(bill, M) {
  return run([{ id: bill.id, type: 'bill', unset: [`overrides.${M}`] }], `voltou “${bill.name}” para o valor estimado em ${monthTiny(M)}`);
}

export function deleteBill(bill, M, mode) {
  // mode: 'once' (pula este mês) | 'forward' (encerra antes deste mês) | 'all'
  if (mode === 'once') {
    return run([{ id: bill.id, type: 'bill', set: { [`skips.${M}`]: true } }], `tirou “${bill.name}” de ${monthTiny(M)}`,
      { text: `“${bill.name}” removida de ${monthTiny(M)}`, ops: [{ id: bill.id, type: 'bill', unset: [`skips.${M}`] }] });
  }
  if (mode === 'forward' && M > bill.startMonth) {
    const prevEnd = bill.endMonth ?? null;
    return run([{ id: bill.id, type: 'bill', set: { endMonth: addMonths(M, -1) } }], `encerrou “${bill.name}” a partir de ${monthTiny(M)}`,
      { text: `“${bill.name}” encerrada a partir de ${monthTiny(M)}`, ops: [{ id: bill.id, type: 'bill', set: { endMonth: prevEnd } }] });
  }
  const { id, type, $by, $at, $pending, ...data } = bill;
  return run([{ id: bill.id, type: 'bill', del: true }], `apagou a conta “${bill.name}”`,
    { text: `Conta “${bill.name}” apagada`, ops: [{ id, type: 'bill', create: true, set: data }], note: `restaurou a conta “${bill.name}”` });
}

// ---------- cartões ----------
export function saveCard({ existing, data }) {
  if (!existing) {
    const id = newId('card');
    const order = getModel().cards.length;
    run([{ id, type: 'card', create: true, set: { ...data, order, createdAt: nowISO() } }], `adicionou o cartão ${data.bank} ${data.name}`.trim());
    return id;
  }
  return run([{ id: existing.id, type: 'card', set: data }], `editou o cartão ${data.bank} ${data.name}`.trim());
}

export function archiveCard(card, archived = true) {
  return run([{ id: card.id, type: 'card', set: { archived } }], `${archived ? 'arquivou' : 'reativou'} o cartão ${card.bank} ${card.name}`,
    archived ? { text: 'Cartão arquivado', ops: [{ id: card.id, type: 'card', set: { archived: false } }] } : null);
}

export function deleteCard(card) {
  const m = getModel();
  const ops = [{ id: card.id, type: 'card', del: true }];
  for (const p of m.purchases.filter((x) => x.cardId === card.id)) ops.push({ id: p.id, type: 'purchase', del: true });
  return run(ops, `apagou o cartão ${card.bank} ${card.name}`);
}

export function setStatementManual(card, M, value) {
  if (value == null) return run([{ id: card.id, type: 'card', unset: [`statements.${M}.amount`] }], `voltou a fatura ${card.bank} ${card.name} de ${monthTiny(M)} para a soma das compras`);
  return run([{ id: card.id, type: 'card', set: { [`statements.${M}.amount`]: value } }], `definiu a fatura ${card.bank} ${card.name} de ${monthTiny(M)} em ${brl(value)}`);
}

export function savePurchase({ existing, data, card }) {
  const firstStatement = statementFor(card, data.date);
  const doc = { ...data, firstStatement };
  if (!existing) {
    const id = newId('buy');
    run([{ id, type: 'purchase', create: true, set: { ...doc, personId: data.personId || meId(), createdAt: nowISO() } }],
      `lançou ${data.description} no ${card.bank} ${card.name} (${brl(data.amount)}${data.installments > 1 ? ` em ${data.installments}x` : ''})`);
    return id;
  }
  return run([{ id: existing.id, type: 'purchase', set: doc }], `editou a compra “${data.description}”`);
}

// ---------- assinaturas no cartão (cobram todo mês, sem prazo) ----------
const cardName = (card) => [card.bank, card.name].filter(Boolean).join(' ').trim() || 'cartão';

export function saveSubscription({ existing, data, card, fromMonth, priceScope = 'forward' }) {
  const firstStatement = statementFor(card, data.date);
  const base = {
    cardId: data.cardId, description: data.description, date: data.date, firstStatement,
    category: data.category, personId: data.personId || meId(), installments: 1, recurring: true,
  };
  if (!existing) {
    const id = newId('sub');
    run([{ id, type: 'purchase', create: true, set: { ...base, amount: data.amount, createdAt: nowISO() } }],
      `adicionou a assinatura “${data.description}” no ${cardName(card)} (${brl(data.amount)}/mês)`);
    return id;
  }
  const set = { ...base };
  const unset = [];
  const oldValue = subscriptionValueAt(existing, fromMonth);
  let note = `editou a assinatura “${data.description}”`;
  if (data.amount !== oldValue) {
    if (priceScope === 'forward' && fromMonth > firstStatement) {
      // reajuste: faturas anteriores ficam como estavam
      const start = existing.amounts?.length ? existing.amounts : [{ from: firstStatement, value: existing.amount }];
      set.amounts = stepAmounts(start, fromMonth, data.amount);
      note = `mudou a assinatura “${data.description}” para ${brl(data.amount)}/mês a partir de ${monthTiny(fromMonth)}`;
    } else {
      set.amount = data.amount;
      if (existing.amounts) unset.push('amounts');
      note = `corrigiu o valor da assinatura “${data.description}” para ${brl(data.amount)}/mês`;
    }
  }
  if (existing.endStatement && existing.endStatement < firstStatement) unset.push('endStatement');
  return run([{ id: existing.id, type: 'purchase', set, unset }], note);
}

export function endSubscription(p, lastMonth) {
  return run([{ id: p.id, type: 'purchase', set: { endStatement: lastMonth } }],
    `encerrou a assinatura “${p.description}” (última cobrança em ${monthTiny(lastMonth)})`,
    { text: `Assinatura “${p.description}” encerrada`, ops: [{ id: p.id, type: 'purchase', unset: ['endStatement'] }], note: `reativou a assinatura “${p.description}”` });
}

export function reactivateSubscription(p) {
  return run([{ id: p.id, type: 'purchase', unset: ['endStatement'] }], `reativou a assinatura “${p.description}”`);
}

export function deletePurchase(p) {
  const { id, type, $by, $at, $pending, ...data } = p;
  return run([{ id: p.id, type: 'purchase', del: true }], `apagou a compra “${p.description}”`,
    { text: 'Compra apagada', ops: [{ id, type: 'purchase', create: true, set: data }] });
}

// ---------- lançamentos avulsos ----------
export function saveEntry({ existing, data }) {
  if (!existing) {
    const id = newId('ent');
    run([{ id, type: 'entry', create: true, set: { ...data, createdAt: nowISO() } }],
      data.kind === 'receita' ? `lançou a receita “${data.description}” (${brl(data.amount)})` : `lançou um gasto: ${data.description} (${brl(data.amount)})`);
    return id;
  }
  return run([{ id: existing.id, type: 'entry', set: data }], `editou “${data.description}”`);
}

export function deleteEntry(e) {
  const { id, type, $by, $at, $pending, ...data } = e;
  return run([{ id: e.id, type: 'entry', del: true }], `apagou “${e.description}”`, { text: 'Lançamento apagado', ops: [{ id, type: 'entry', create: true, set: data }] });
}

// ---------- renda ----------
export function saveIncome({ existing, data }) {
  if (!existing) {
    const id = newId('inc');
    run([{ id, type: 'income', create: true, set: { ...data, createdAt: nowISO() } }], `adicionou a renda “${data.name}” (${brl(data.amounts[0].value)})`);
    return id;
  }
  return run([{ id: existing.id, type: 'income', set: data }], `editou a renda “${data.name}”`);
}

export function deleteIncome(inc) {
  const { id, type, $by, $at, $pending, ...data } = inc;
  return run([{ id: inc.id, type: 'income', del: true }], `apagou a renda “${inc.name}”`, { text: 'Renda apagada', ops: [{ id, type: 'income', create: true, set: data }] });
}

// ---------- reserva ----------
export function saveMovement({ existing, data }) {
  if (!existing) {
    const id = newId('mov');
    const verb = data.kind === 'resgate' ? 'resgatou' : data.kind === 'rendimento' ? 'lançou rendimento de' : 'guardou';
    run([{ id, type: 'movement', create: true, set: { ...data, createdAt: nowISO() } }], `${verb} ${brl(data.amount)} na reserva`);
    return id;
  }
  return run([{ id: existing.id, type: 'movement', set: data }], 'editou uma movimentação da reserva');
}

export function deleteMovement(mv) {
  const { id, type, $by, $at, $pending, ...data } = mv;
  return run([{ id: mv.id, type: 'movement', del: true }], 'apagou uma movimentação da reserva', { text: 'Movimentação apagada', ops: [{ id, type: 'movement', create: true, set: data }] });
}

export function saveReserve(data) {
  const exists = !!getModel().reserveDoc;
  return run([{ id: 'reserve', type: 'reserve', create: !exists, set: data }], 'atualizou a meta da reserva');
}

// ---------- pessoas e ajustes ----------
export function savePerson(person, data) {
  return run([{ id: person.id, type: 'person', set: data }], `atualizou o perfil de ${data.name || person.name}`);
}

// ---------- planejado por categoria ----------
// values: { categoria: centavos } — vale a partir do mês M (meses anteriores ficam como estavam)
export function saveBudgets(personId, values, M, basis) {
  const m = getModel();
  const p = m.personById(personId);
  if (!p) return false;
  const set = {};
  for (const c of CATEGORIES) {
    if (!(c.id in values)) continue;
    const v = Math.max(0, values[c.id] || 0);
    if (v === m.budgetOf(personId, c.id, M)) continue;
    const prev = p.budgets?.[c.id]?.amounts || [];
    if (!prev.length && !v) continue;
    set[`budgets.${c.id}.amounts`] = stepAmounts(prev, M, v);
  }
  const ops = [];
  const notes = [];
  if (Object.keys(set).length) {
    ops.push({ id: personId, type: 'person', set });
    const total = CATEGORIES.reduce((acc, c) => acc + Math.max(0, c.id in values ? values[c.id] || 0 : m.budgetOf(personId, c.id, M)), 0);
    notes.push(`${personId === meId() ? 'atualizou o planejado por categoria' : `atualizou o planejado de ${p.name}`} (${brl(total)}/mês a partir de ${monthTiny(M)})`);
  }
  if (basis && basis !== (m.settings.cardBasis || 'compra')) {
    ops.push({ id: 'settings', type: 'settings', create: !m.byId.get('settings'), set: { cardBasis: basis } });
    notes.push(`passou a contar as compras no cartão pelo mês ${basis === 'fatura' ? 'da fatura' : 'da compra'}`);
  }
  if (!ops.length) return true;
  return run(ops, notes.join(' e '));
}

export function saveSettings(data, note = 'alterou os ajustes da casa') {
  const exists = !!getModel().byId.get('settings');
  return run([{ id: 'settings', type: 'settings', create: !exists, set: data }], note);
}

export function markNotificationsRead(ids, currentIds = []) {
  const userId = store.state.me?.user?.id;
  if (!userId || !ids.length) return;
  const docId = `prefs-${userId}`;
  const doc = getModel().byId.get(docId);
  const read = doc?.read || {};
  try {
    if (Object.keys(read).length > 400) {
      // mantém só o que ainda aparece, para o documento não crescer para sempre
      const keep = Object.fromEntries([...new Set([...currentIds, ...ids])].map((i) => [notifKey(i), 1]));
      store.mutate([{ id: docId, type: 'prefs', create: true, set: { read: keep } }]);
    } else {
      store.mutate([{ id: docId, type: 'prefs', create: !doc, set: Object.fromEntries(ids.map((i) => [`read.${notifKey(i)}`, 1])) }]);
    }
  } catch { /* não é crítico */ }
}

export function notifKey(id) { return id.replace(/[^A-Za-z0-9_-]/g, '_').slice(-60); }

export { todayStr, occurs };
