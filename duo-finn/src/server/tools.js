// Ferramentas que os agentes de IA (Muse, Claude, ChatGPT…) usam pelo MCP.
// Leitura: calculada com o mesmo modelo do app (public/js/data/model.js), então os números batem com a tela.
// Escrita: vira uma mutação igual às do app — validada pelo servidor, sincronizada em tempo real para
// os dois e registrada no histórico com o nome do agente ("Claude lançou um gasto: …").
import crypto from 'node:crypto';
import * as A from './auth.js';
import { buildModel, CATEGORIES, CATEGORY, statementFor } from '../../public/js/data/model.js';
import { addMonths, monthOf, isYMD, addDays, monthLabel, monthTiny, daysInMonth, daysBetween } from '../../public/js/lib/dates.js';
import { brl, parseBRL } from '../../public/js/lib/money.js';
import { nowISO } from './http.js';

export class ToolError extends Error {}

const R = (c) => Math.round(c || 0) / 100;
const pad2 = (n) => String(n).padStart(2, '0');
const fmtDate = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const extKeyOf = (id) => `x:${crypto.createHash('sha256').update(String(id).trim()).digest('hex').slice(0, 40)}`;
const STOP = new Set(['de', 'do', 'da', 'dos', 'das', 'a', 'o', 'e', 'no', 'na', 'em', 'pra', 'para', 'meu', 'minha', 'nosso', 'nossa']);

// ---------- leitura dos argumentos (tolerante com o jeito que cada IA manda) ----------
function money(v, field = 'valor') {
  let c = null;
  if (typeof v === 'number' && Number.isFinite(v)) c = Math.round(v * 100);
  else if (typeof v === 'string') c = parseBRL(v);
  if (!Number.isInteger(c) || c <= 0) throw new ToolError(`${field}: informe um valor maior que zero, em reais (ex.: 87.30)`);
  if (c > 1e11) throw new ToolError(`${field}: valor alto demais`);
  return c;
}

function validDay(d) {
  if (!isYMD(d)) return false;
  const y = Number(d.slice(0, 4));
  return y >= 2000 && y <= 2100 && Number(d.slice(8, 10)) <= daysInMonth(d.slice(0, 7));
}

function parseDate(v, today, field = 'data') {
  if (v == null || v === '') return today;
  const s = norm(v);
  if (s === 'hoje') return today;
  if (s === 'ontem') return addDays(today, -1);
  if (s === 'anteontem') return addDays(today, -2);
  let d = null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) d = `${m[1]}-${m[2]}-${m[3]}`;
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(s))) {
    const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : today.slice(0, 4);
    d = `${y}-${pad2(m[2])}-${pad2(m[1])}`;
  }
  if (!d || !validDay(d)) throw new ToolError(`${field}: use o formato AAAA-MM-DD (ex.: ${today})`);
  return d;
}

function parseMonth(v, today, field = 'mes') {
  if (v == null || v === '') return monthOf(today);
  const s = norm(v);
  let m = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/.exec(s);
  let M = null;
  if (m) M = `${m[1]}-${pad2(m[2])}`;
  else if ((m = /^(\d{1,2})[/.-](\d{4})$/.exec(s))) M = `${m[2]}-${pad2(m[1])}`;
  if (!M || !/^\d{4}-(0[1-9]|1[0-2])$/.test(M)) throw new ToolError(`${field}: use o formato AAAA-MM (ex.: ${monthOf(today)})`);
  return M;
}

function text(v, field, max = 80) {
  const s = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) throw new ToolError(`${field}: obrigatório`);
  return s.slice(0, max);
}

function intIn(v, min, max, field, def) {
  if (v == null || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ToolError(`${field}: use um número inteiro de ${min} a ${max}`);
  return n;
}

// ---------- quem, qual cartão, qual categoria ----------
function resolvePerson(m, v, fallbackId) {
  if (v == null || v === '') return m.personById(fallbackId) || m.me;
  const s = norm(v);
  if (['eu', 'mim', 'me', 'voce', 'você'].includes(s)) return m.personById(fallbackId) || m.me;
  const byId = m.persons.find((p) => p.id === String(v));
  if (byId) return byId;
  let hits = m.persons.filter((p) => norm(p.name) === s);
  if (!hits.length) hits = m.persons.filter((p) => norm(p.name).startsWith(s) || norm(p.name).split(' ')[0] === s.split(' ')[0]);
  if (hits.length === 1) return hits[0];
  throw new ToolError(`pessoa: não identifiquei "${v}". Pessoas da casa: ${m.persons.map((p) => `${p.name} (id ${p.id})`).join(', ')}`);
}

function cardList(m) { return m.cards.filter((c) => !c.archived).map((c) => `${m.cardLabel(c)} (id ${c.id})`).join(', ') || 'nenhum cartão cadastrado'; }

function resolveCard(m, v) {
  const cards = m.cards.filter((c) => !c.archived);
  if (v == null || v === '') {
    if (cards.length === 1) return cards[0];
    throw new ToolError(`cartao: diga qual cartão. Cartões: ${cardList(m)}`);
  }
  const byId = m.cards.find((c) => c.id === String(v));
  if (byId) return byId;
  const s = norm(v).replace(/^cartao (do |da |de )?/, '');
  const label = (c) => norm(m.cardLabel(c));
  let hits = cards.filter((c) => label(c) === s);
  if (!hits.length) hits = cards.filter((c) => label(c).includes(s) || norm(c.bank) === s || norm(c.name) === s);
  if (!hits.length) {
    const words = s.split(' ').filter((w) => w.length > 1 && !STOP.has(w));
    if (words.length) hits = cards.filter((c) => words.every((w) => label(c).includes(w)));
  }
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new ToolError(`cartao: não achei "${v}". Cartões: ${cardList(m)}`);
  throw new ToolError(`cartao: mais de um cartão combina com "${v}": ${hits.map((c) => `${m.cardLabel(c)} (id ${c.id})`).join(', ')}. Use o id.`);
}

const GUESS = [
  [/ifood|rappi|ze delivery|restaurante|lanchonete|pizzaria|hamburg|burger|mcdonald|\bbk\b|subway|sushi|churrasc|cafeteria|starbucks|delivery/, 'alimentacao'],
  [/mercado|supermerc|atacad|hortifruti|sacolao|feira|acougue|padaria|assai|carrefour|pao de acucar|angeloni|giassi|zaffari|condor|savegnago/, 'mercado'],
  [/uber|\b99\b|taxi|onibus|metro|combust|gasolina|etanol|posto|shell|ipiranga|petrobras|estacionamento|pedagio|sem parar|conectcar/, 'transporte'],
  [/academia|smart ?fit|bluefit|crossfit|pilates|gympass|wellhub|\bgym\b/, 'academia'],
  [/farmacia|drogaria|droga ?raia|pacheco|panvel|medic|consulta|exame|hospital|dentista|clinica|laborat/, 'saude'],
  [/netflix|spotify|disney|prime video|amazon prime|hbo|\bmax\b|youtube|globoplay|deezer|icloud|apple\.com|google one|chatgpt|openai|claude|anthropic/, 'assinaturas'],
  [/hotel|airbnb|booking|passage|latam|\bgol\b|\bazul\b|viagem|decolar|123 ?milhas|hostel|pousada/, 'viagens'],
  [/cinema|teatro|\bshow\b|ingresso|sympla|\bbar\b|balada|parque/, 'lazer'],
  [/amazon|mercado ?livre|shopee|shein|aliexpress|magalu|magazine|americanas|renner|riachuelo|zara|c ?& ?a\b|netshoes|centauro|kabum|roupa|calcado|sapato|eletron/, 'compras'],
  [/barbearia|barbeiro|cabeleireir|salao|manicure|estetica|boticario|natura|sephora|cosmetic|perfum/, 'pessoal'],
  [/escola|curso|faculdade|livraria|livro|udemy|alura|coursera/, 'educacao'],
  [/\bluz\b|energia|celesc|copel|cemig|enel|\bagua\b|saneamento|internet|telefone|celular|\bvivo\b|\bclaro\b|\btim\b|\bgas\b/, 'consumo'],
  [/aluguel|condominio|iptu/, 'moradia'],
  [/investiment|corretora|tesouro|\bcdb\b|\blci\b|\blca\b|acoes|\betf\b|interactive brokers|ibkr|\bxp\b|nuinvest|rico\b/, 'investimento'],
  [/imposto|\btaxa\b|tarifa|\biof\b|anuidade|multa|darf/, 'impostos'],
  [/pet ?shop|petz|cobasi|veterin|racao/, 'outros'],
];
const guessCategory = (desc) => { const d = norm(desc); for (const [re, c] of GUESS) if (re.test(d)) return c; return null; };

function resolveCategory(v, fallback, desc, { allow } = {}) {
  if (v != null && v !== '') {
    const s = norm(v);
    const c = CATEGORIES.find((x) => x.id === s || norm(x.label) === s) || CATEGORIES.find((x) => norm(x.label).startsWith(s) || s.startsWith(x.id));
    if (!c || (allow && !allow.includes(c.id))) {
      const opts = CATEGORIES.filter((x) => !allow || allow.includes(x.id)).map((x) => x.id).join(', ');
      throw new ToolError(`categoria: "${v}" não existe. Use uma destas: ${opts}`);
    }
    return c.id;
  }
  const g = desc ? guessCategory(desc) : null;
  return g && (!allow || allow.includes(g)) ? g : fallback;
}

// ---------- pedaços de resposta ----------
const personName = (m, id) => m.personById(id)?.name || null;
const allItems = (m, md) => [...md.houseItems, ...m.persons.flatMap((p) => md.personalItems(p.id))];

function itemInfo(m, it, today) {
  return {
    id: it.id, tipo: it.kind === 'statement' ? 'fatura' : 'conta', nome: it.payName || it.name, valor: R(it.amount),
    vencimento: it.dueDate, paga: it.paid, atrasada: !it.paid && it.dueDate < today,
    quem_paga: personName(m, it.scope === 'casa' ? it.payerId : it.ownerId), da_casa: it.scope === 'casa',
    ...(it.estimated ? { valor_estimado: true } : {}),
    ...(it.installment ? { parcela: `${it.installment.n}/${it.installment.total}` } : {}),
  };
}

function cardInfo(m, c, today) {
  const lim = m.cardLimit(c);
  return {
    id: c.id, nome: m.cardLabel(c), dono: personName(m, c.ownerId), da_casa: c.scope === 'casa',
    fecha_dia: c.closingDay, vence_dia: c.dueDay, fatura_aberta: statementFor(c, today),
    limite: R(lim.limit), limite_disponivel: R(lim.available),
  };
}

function purchaseInfo(m, p) {
  return {
    id: p.id, cartao: m.cardLabel(m.byId.get(p.cardId) || {}), descricao: p.description, data: p.date,
    valor_total: R(p.amount), parcelas: p.recurring ? null : (p.installments || 1), assinatura: !!p.recurring,
    primeira_fatura: p.firstStatement, categoria: p.category || 'outros', quem: personName(m, p.personId), ...(p.via ? { via: p.via } : {}),
  };
}

function entryInfo(m, e) {
  return {
    id: e.id, tipo: e.kind === 'receita' ? 'receita' : 'gasto', descricao: e.description, valor: R(e.amount), data: e.date,
    categoria: e.category || (e.kind === 'receita' ? 'outros' : 'dia-a-dia'), pessoa: personName(m, e.personId), ...(e.via ? { via: e.via } : {}),
  };
}

// meses antes do início do controle ficam escondidos no app; avisa o agente
function beforeStart(m, M) {
  const start = m.settings.startMonth;
  return start && M < start ? { aviso: `O controle no Duo Finn começa em ${monthLabel(start)}; meses anteriores ficam incompletos.` } : {};
}

function findBill(m, md, M, query) {
  const items = allItems(m, md);
  const q = String(query ?? '').trim();
  if (!q) throw new ToolError('conta: informe o nome ou o id da conta (veja listar_contas)');
  const byId = items.filter((i) => i.id === q);
  if (byId.length === 1) return byId[0];
  const nq = norm(q);
  const names = (i) => [norm(i.payName), norm(i.name)];
  let hits = items.filter((i) => names(i).includes(nq));
  if (!hits.length) hits = items.filter((i) => names(i).some((n) => n.includes(nq)));
  if (!hits.length) {
    const words = nq.split(' ').filter((w) => w.length > 1 && !STOP.has(w));
    const loose = words.filter((w) => !['conta', 'fatura', 'cartao', 'boleto'].includes(w));
    for (const ws of [words, loose]) {
      if (!ws.length || hits.length) continue;
      hits = items.filter((i) => ws.every((w) => names(i).some((n) => n.includes(w))));
    }
  }
  if (hits.length === 1) return hits[0];
  const list = (arr) => arr.map((i) => `${i.payName} — ${brl(i.amount)} (id ${i.id})`).join('; ');
  if (!hits.length) throw new ToolError(`Não achei "${q}" nas contas de ${monthLabel(M)}. Contas do mês: ${list(items) || 'nenhuma'}`);
  throw new ToolError(`Mais de uma conta combina com "${q}": ${list(hits)}. Use o id.`);
}

// ---------- definição das ferramentas ----------
const MES = { type: 'string', description: 'Mês no formato AAAA-MM. Se omitido, o mês atual.' };
const PESSOA = { type: 'string', description: 'Nome ou id da pessoa (veja ver_contexto). Se omitido, quem conectou o agente.' };
const ID_EXT = { type: 'string', description: 'Opcional. Identificador estável do lançamento na origem (ex.: id da transação no banco ou da mensagem). Se repetir, nada é duplicado.' };
const CAT = { type: 'string', description: `Opcional. Uma destas: ${CATEGORIES.map((c) => c.id).join(', ')}. Se omitida, é deduzida da descrição.` };

export const TOOLS = [
  {
    name: 'ver_contexto',
    title: 'Ver pessoas, cartões e categorias',
    description: 'Mostra quem são as pessoas da casa, os cartões de crédito (com dia de fechamento, fatura aberta e limite), as categorias e a data de hoje. Chame antes de lançar para usar pessoa, cartão e categoria certos.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, t) {
      const m = await t.model();
      return {
        resumo: `Conectado como ${m.me?.name || '?'} (${t.agent.canWrite ? 'pode ver e lançar' : 'só pode ver'}). Hoje é ${fmtDate(t.today)}.`,
        hoje: t.today,
        mes_atual: monthOf(t.today),
        voce: m.me ? { id: m.me.id, nome: m.me.name } : null,
        pessoas: m.persons.map((p) => ({ id: p.id, nome: p.name, e_voce: p.id === m.me?.id, tem_login: !!p.userId })),
        cartoes: m.cards.filter((c) => !c.archived).map((c) => cardInfo(m, c, t.today)),
        categorias: CATEGORIES.map((c) => ({ id: c.id, nome: c.label })),
        divisao_das_contas_da_casa: { igual: 'meio a meio', proporcional: 'proporcional à renda', personalizado: 'percentual combinado' }[m.settings.splitMode] || m.settings.splitMode,
        acesso: t.agent.canWrite ? 'ver e lançar' : 'só ver',
      };
    },
  },
  {
    name: 'resumo_do_mes',
    title: 'Resumo do mês',
    description: 'Resumo financeiro de um mês: renda, sobra prevista de cada pessoa, contas pagas e pendentes (e atrasadas), faturas dos cartões, acerto entre o casal e saldo da reserva.',
    inputSchema: { type: 'object', properties: { mes: MES } },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, t) {
      const m = await t.model();
      const M = parseMonth(a.mes, t.today);
      const md = m.month(M);
      const pessoas = m.persons.map((p) => {
        const s = md.saldo(p.id);
        return {
          id: p.id, nome: p.name, renda: R(s.renda), parte_nas_contas_da_casa: R(s.casa), contas_pessoais: R(s.pessoais),
          dia_a_dia: { previsto: R(s.diaBudget), gasto: R(s.diaSpent) }, sobra_prevista: R(s.sobra),
        };
      });
      const items = allItems(m, md);
      const pagas = items.filter((i) => i.paid);
      const pend = items.filter((i) => !i.paid);
      const atrasadas = pend.filter((i) => i.dueDate < t.today);
      const sum = (arr) => arr.reduce((acc, i) => acc + i.amount, 0);
      const st = md.settlement;
      const acerto = st && st.amount > 0 ? { de: personName(m, st.fromId), para: personName(m, st.toId), valor: R(st.amount), feito: !!st.done } : null;
      const faturas = m.cards.filter((c) => !c.archived)
        .map((c) => ({ id: c.id, cartao: m.cardLabel(c), valor: R(m.statementAmount(c, M)), vence_em: m.dueDate(c, M), status: m.statementStatus(c, M) }))
        .filter((f) => f.valor > 0);
      const r = m.reserveInfo(M);
      const parts = [`${monthLabel(M)} — sobra prevista: ${pessoas.map((p) => `${p.nome} ${brl(Math.round(p.sobra_prevista * 100))}`).join('; ')}.`];
      parts.push(`Contas: ${pagas.length} de ${items.length} pagas${pend.length ? ` (faltam ${brl(sum(pend))}${atrasadas.length ? `; ${atrasadas.length} atrasada${atrasadas.length > 1 ? 's' : ''}` : ''})` : ''}.`);
      if (acerto) parts.push(`Acerto: ${acerto.de} devolve ${brl(st.amount)} para ${acerto.para}${acerto.feito ? ' (já feito)' : ''}.`);
      return {
        resumo: parts.join(' '),
        mes: M,
        ...beforeStart(m, M),
        pessoas,
        casa: {
          total_das_contas: R(md.houseTotal),
          pago_por: Object.fromEntries(m.persons.map((p) => [p.name, R(md.paidBy[p.id])])),
          parte_justa: Object.fromEntries(m.persons.map((p) => [p.name, R(md.fair[p.id])])),
          acerto,
        },
        contas: {
          total: items.length, pagas: pagas.length, valor_pago: R(sum(pagas)), pendentes: pend.length, valor_pendente: R(sum(pend)),
          atrasadas: atrasadas.map((i) => ({ id: i.id, nome: i.payName, valor: R(i.amount), venceu_em: i.dueDate })),
        },
        faturas,
        reserva: { saldo: R(r.balance), meta: R(r.goal || 0), aporte_previsto_no_mes: R(r.planned) },
      };
    },
  },
  {
    name: 'listar_contas',
    title: 'Listar contas do mês',
    description: 'Lista as contas e faturas de cartão de um mês com valor, vencimento, quem paga e se já foram pagas. Use o id retornado em marcar_conta_paga.',
    inputSchema: {
      type: 'object',
      properties: {
        mes: MES,
        situacao: { type: 'string', enum: ['todas', 'pendentes', 'pagas'], description: 'Filtro. Padrão: todas.' },
        pessoa: { type: 'string', description: 'Opcional: só o que esta pessoa paga (nome ou id).' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, t) {
      const m = await t.model();
      const M = parseMonth(a.mes, t.today);
      const md = m.month(M);
      const person = a.pessoa ? resolvePerson(m, a.pessoa, t.personId) : null;
      let items = person ? md.payables(person.id) : allItems(m, md);
      const filter = a.situacao || 'todas';
      if (filter === 'pendentes') items = items.filter((i) => !i.paid);
      else if (filter === 'pagas') items = items.filter((i) => i.paid);
      items = [...items].sort((x, y) => x.dueDate.localeCompare(y.dueDate) || y.amount - x.amount);
      const total = items.reduce((acc, i) => acc + i.amount, 0);
      const pend = items.filter((i) => !i.paid).reduce((acc, i) => acc + i.amount, 0);
      return {
        resumo: `${items.length} conta${items.length === 1 ? '' : 's'} em ${monthLabel(M)}${person ? ` pagas por ${person.name}` : ''}: total ${brl(total)}, pendente ${brl(pend)}.`,
        mes: M, ...beforeStart(m, M), total: R(total), pendente: R(pend),
        contas: items.map((i) => itemInfo(m, i, t.today)),
      };
    },
  },
  {
    name: 'ver_fatura',
    title: 'Ver fatura do cartão',
    description: 'Mostra a fatura de um cartão em um mês (mês de vencimento): compras, parcelas, assinaturas, total, status e limite disponível. Sem mês, mostra a fatura aberta agora.',
    inputSchema: {
      type: 'object',
      properties: {
        cartao: { type: 'string', description: 'Nome (ex.: "Nubank") ou id do cartão.' },
        mes: { type: 'string', description: 'Mês de vencimento da fatura, AAAA-MM. Se omitido, a fatura aberta.' },
      },
      required: ['cartao'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, t) {
      const m = await t.model();
      const card = resolveCard(m, a.cartao);
      const M = a.mes ? parseMonth(a.mes, t.today) : statementFor(card, t.today);
      const lines = m.statementLines(card, M);
      const total = m.statementAmount(card, M);
      const soma = lines.reduce((acc, l) => acc + l.amount, 0);
      const lim = m.cardLimit(card);
      const manual = card.statements?.[M]?.amount != null;
      return {
        resumo: `Fatura ${m.cardLabel(card)} de ${monthLabel(M)}: ${brl(total)} (${m.statementStatus(card, M)}), vence em ${fmtDate(m.dueDate(card, M))}. ${lines.length} lançamento${lines.length === 1 ? '' : 's'}.`,
        cartao: { id: card.id, nome: m.cardLabel(card) },
        mes: M, total: R(total), soma_das_compras: R(soma), ...(manual ? { total_informado_manualmente: true } : {}),
        status: m.statementStatus(card, M), paga: !!card.statements?.[M]?.paid,
        fecha_em: m.closingDate(card, M), vence_em: m.dueDate(card, M),
        compras: lines.map((l) => ({
          id: l.purchase.id, descricao: l.purchase.description, data: l.purchase.date, valor_nesta_fatura: R(l.amount),
          parcela: l.recurring ? 'assinatura (todo mês)' : l.n > 1 ? `${l.i}/${l.n}` : 'à vista',
          ...(l.recurring ? {} : { valor_total: R(l.purchase.amount) }),
          categoria: l.purchase.category || 'outros', quem: personName(m, l.purchase.personId), ...(l.purchase.via ? { via: l.purchase.via } : {}),
        })),
        limite: { total: R(lim.limit), usado: R(lim.used), disponivel: R(lim.available) },
      };
    },
  },
  {
    name: 'listar_lancamentos',
    title: 'Listar lançamentos',
    description: 'Lista gastos e receitas avulsos e compras no cartão (pela data da compra) de um mês ou período, com busca por texto. Assinaturas aparecem em ver_fatura.',
    inputSchema: {
      type: 'object',
      properties: {
        mes: MES,
        de: { type: 'string', description: 'Opcional: data inicial AAAA-MM-DD (usa no lugar do mês).' },
        ate: { type: 'string', description: 'Opcional: data final AAAA-MM-DD.' },
        tipo: { type: 'string', enum: ['todos', 'gastos', 'receitas', 'cartao'], description: 'Padrão: todos.' },
        busca: { type: 'string', description: 'Opcional: texto para procurar na descrição (ex.: "ifood").' },
        pessoa: { type: 'string', description: 'Opcional: só desta pessoa (nome ou id).' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, t) {
      const m = await t.model();
      let de; let ate;
      if (a.de || a.ate) {
        de = a.de ? parseDate(a.de, t.today, 'de') : '2000-01-01';
        ate = a.ate ? parseDate(a.ate, t.today, 'ate') : t.today;
      } else {
        const M = parseMonth(a.mes, t.today);
        de = `${M}-01`; ate = `${M}-${pad2(daysInMonth(M))}`;
      }
      if (de > ate) throw new ToolError('de: a data inicial é depois da final');
      const tipo = a.tipo || 'todos';
      const person = a.pessoa ? resolvePerson(m, a.pessoa, t.personId) : null;
      const q = a.busca ? norm(a.busca) : null;
      const inRange = (d) => d >= de && d <= ate;
      const ok = (desc, pid) => (!q || norm(desc).includes(q)) && (!person || pid === person.id);
      const out = [];
      if (tipo !== 'cartao') {
        for (const e of m.entries) {
          if (!inRange(e.date) || !ok(e.description, e.personId)) continue;
          if (tipo === 'gastos' && e.kind !== 'despesa') continue;
          if (tipo === 'receitas' && e.kind !== 'receita') continue;
          out.push({ ...entryInfo(m, e), _d: e.date });
        }
      }
      if (tipo === 'todos' || tipo === 'cartao') {
        for (const p of m.purchases) {
          if (p.recurring || !inRange(p.date) || !ok(p.description, p.personId)) continue;
          out.push({ tipo: 'cartao', ...purchaseInfo(m, p), _d: p.date });
        }
      }
      out.sort((x, y) => y._d.localeCompare(x._d));
      const totals = { gastos: 0, receitas: 0, cartao: 0 };
      for (const i of out) {
        if (i.tipo === 'gasto') totals.gastos += i.valor; else if (i.tipo === 'receita') totals.receitas += i.valor; else totals.cartao += i.valor_total;
      }
      const shown = out.slice(0, 200).map(({ _d, ...rest }) => rest);
      return {
        resumo: `${out.length} lançamento${out.length === 1 ? '' : 's'} de ${fmtDate(de)} a ${fmtDate(ate)}${q ? ` com "${a.busca}"` : ''}.`,
        periodo: { de, ate },
        totais: { gastos: Math.round(totals.gastos * 100) / 100, receitas: Math.round(totals.receitas * 100) / 100, compras_no_cartao: Math.round(totals.cartao * 100) / 100 },
        ...(out.length > 200 ? { aviso: `Mostrando os 200 mais recentes de ${out.length}.` } : {}),
        itens: shown,
      };
    },
  },
  {
    name: 'gastos_por_categoria',
    title: 'Gastos por categoria (planejado × real)',
    description: 'Mostra, por categoria, quanto foi planejado, quanto já foi gasto (real) e a diferença no mês — o mesmo quadro da página inicial do app. Use para responder "quanto ainda posso gastar de mercado?" ou "onde estourei o orçamento?".',
    inputSchema: {
      type: 'object',
      properties: {
        mes: MES,
        visao: { type: 'string', enum: ['meus', 'casal'], description: 'meus (padrão): os gastos de quem conectou, com as contas da casa pela parte dele; casal: os dois juntos.' },
        categoria: { type: 'string', description: 'Opcional: só uma categoria (id ou nome), com os itens que entraram nela.' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, t) {
      const m = await t.model();
      const M = parseMonth(a.mes, t.today);
      const casal = norm(a.visao) === 'casal';
      const rep = m.categoryReport(M, { pid: t.personId, mode: casal ? 'casal' : 'meu' });
      const cat = a.categoria ? resolveCategory(a.categoria, null, null) : null;
      const rows = cat ? rep.rows.filter((r) => r.id === cat) : rep.rows;
      const has = rep.hasBudgets;
      const overs = rep.rows.filter((r) => has && r.diff < 0);
      const parts = [`${monthLabel(M)}${casal ? ' (casal)' : ''}: gasto real ${brl(rep.totals.real)}`];
      if (has) parts.push(`de ${brl(rep.totals.planned)} planejados (${rep.totals.diff < 0 ? `${brl(-rep.totals.diff)} acima` : `sobram ${brl(rep.totals.diff)}`})`);
      else parts.push('(nenhum planejado definido — dá para definir no app, card Gastos por categoria)');
      const resumo = `${parts.join(' ')}.${overs.length ? ` Acima do planejado: ${overs.map((r) => `${r.label} (${brl(-r.diff)})`).join(', ')}.` : ''}`;
      const kindName = { conta: 'conta', cartao: 'cartão', fatura: 'fatura sem detalhe', gasto: 'gasto avulso', aporte: 'aporte na reserva' };
      return {
        resumo: cat && rows[0] ? `${rows[0].label} em ${monthLabel(M)}: real ${brl(rows[0].real)}${rows[0].planned ? ` de ${brl(rows[0].planned)} planejados (${rows[0].diff < 0 ? `${brl(-rows[0].diff)} acima` : `ainda dá ${brl(rows[0].diff)}`})` : ''}.` : cat ? `Nada em ${CATEGORY[cat]?.label || cat} em ${monthLabel(M)}.` : resumo,
        mes: M, ...beforeStart(m, M), visao: casal ? 'casal' : 'meus',
        compras_no_cartao_contam_no_mes: rep.basis === 'fatura' ? 'da fatura' : 'da compra',
        total: { planejado: R(rep.totals.planned), real: R(rep.totals.real), diferenca: R(rep.totals.diff) },
        categorias: rows.map((r) => ({
          id: r.id, nome: r.label, planejado: R(r.planned), real: R(r.real), diferenca: has ? R(r.diff) : null,
          ...(cat ? { itens: r.items.map((it) => ({ descricao: it.name, valor: R(it.amount), tipo: kindName[it.kind] || it.kind, ...(it.date ? { data: it.date } : {}), ...(it.card ? { cartao: it.card } : {}), ...(it.inst ? { parcela: it.inst } : {}) })) } : {}),
        })),
      };
    },
  },
  {
    name: 'lancar_gasto',
    title: 'Lançar gasto',
    description: 'Lança um gasto pago no Pix, débito ou dinheiro (sai do "dia a dia" da pessoa). Se foi no cartão de crédito, use lancar_compra_cartao. Devolve o id, que serve para desfazer.',
    inputSchema: {
      type: 'object',
      properties: {
        descricao: { type: 'string', description: 'O que foi (ex.: "Mercado", "Uber", "Farmácia").' },
        valor: { type: 'number', description: 'Valor em reais (ex.: 87.30).' },
        data: { type: 'string', description: 'Data AAAA-MM-DD. Se omitida, hoje.' },
        categoria: CAT,
        pessoa: { type: 'string', description: 'Quem gastou (nome ou id). Se omitido, quem conectou o agente.' },
        id_externo: ID_EXT,
      },
      required: ['descricao', 'valor'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    write: true,
    async run(a, t) {
      const m = await t.model();
      const description = text(a.descricao, 'descricao');
      const amount = money(a.valor);
      const date = parseDate(a.data, t.today);
      const person = resolvePerson(m, a.pessoa, t.personId);
      const category = resolveCategory(a.categoria, 'dia-a-dia', description, { allow: CATEGORIES.map((c) => c.id).filter((c) => !['reserva', 'cartao'].includes(c)) });
      const r = await createOne(t, {
        type: 'entry', prefix: 'ent', extId: a.id_externo,
        data: { kind: 'despesa', description, amount, date, category, personId: person.id },
        note: `lançou um gasto: ${description} (${brl(amount)})`,
      });
      if (r.duplicate) return duplicateResult(r);
      return {
        resumo: `Gasto lançado: ${description}, ${brl(amount)} em ${fmtDate(date)} (${person.name}, ${CATEGORY[category]?.label || category}).`,
        id: r.id, lancamento: { tipo: 'gasto', descricao: description, valor: R(amount), data: date, categoria: category, pessoa: person.name },
      };
    },
  },
  {
    name: 'lancar_receita',
    title: 'Lançar receita extra',
    description: 'Lança uma receita avulsa (bônus, freela, reembolso, venda). Salário fixo é cadastrado no app. Devolve o id, que serve para desfazer.',
    inputSchema: {
      type: 'object',
      properties: {
        descricao: { type: 'string', description: 'De onde veio (ex.: "Freela", "Reembolso").' },
        valor: { type: 'number', description: 'Valor em reais.' },
        data: { type: 'string', description: 'Data AAAA-MM-DD. Se omitida, hoje.' },
        pessoa: { type: 'string', description: 'Quem recebeu (nome ou id). Se omitido, quem conectou o agente.' },
        id_externo: ID_EXT,
      },
      required: ['descricao', 'valor'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    write: true,
    async run(a, t) {
      const m = await t.model();
      const description = text(a.descricao, 'descricao');
      const amount = money(a.valor);
      const date = parseDate(a.data, t.today);
      const person = resolvePerson(m, a.pessoa, t.personId);
      const r = await createOne(t, {
        type: 'entry', prefix: 'ent', extId: a.id_externo,
        data: { kind: 'receita', description, amount, date, category: 'outros', personId: person.id },
        note: `lançou a receita “${description}” (${brl(amount)})`,
      });
      if (r.duplicate) return duplicateResult(r);
      return {
        resumo: `Receita lançada: ${description}, ${brl(amount)} em ${fmtDate(date)} (${person.name}).`,
        id: r.id, lancamento: { tipo: 'receita', descricao: description, valor: R(amount), data: date, pessoa: person.name },
      };
    },
  },
  {
    name: 'lancar_compra_cartao',
    title: 'Lançar compra no cartão',
    description: 'Lança uma compra no cartão de crédito, à vista ou parcelada. A fatura certa é calculada pela data e pelo dia de fechamento do cartão. Informe o valor total (ou o valor da parcela + parcelas). Devolve o id, que serve para desfazer.',
    inputSchema: {
      type: 'object',
      properties: {
        cartao: { type: 'string', description: 'Nome (ex.: "Nubank") ou id do cartão (veja ver_contexto).' },
        descricao: { type: 'string', description: 'O que foi comprado / loja.' },
        valor: { type: 'number', description: 'Valor TOTAL da compra em reais.' },
        valor_parcela: { type: 'number', description: 'Alternativa a valor: valor de cada parcela (o total vira parcela × parcelas).' },
        parcelas: { type: 'integer', minimum: 1, maximum: 48, description: 'Número de parcelas. Padrão: 1 (à vista).' },
        data: { type: 'string', description: 'Data da compra AAAA-MM-DD. Se omitida, hoje.' },
        categoria: CAT,
        pessoa: { type: 'string', description: 'Quem comprou (nome ou id). Se omitido, quem conectou o agente.' },
        id_externo: ID_EXT,
      },
      required: ['cartao', 'descricao'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    write: true,
    async run(a, t) {
      const m = await t.model();
      const card = resolveCard(m, a.cartao);
      const description = text(a.descricao, 'descricao');
      const n = intIn(a.parcelas, 1, 48, 'parcelas', 1);
      let amount;
      if (a.valor != null && a.valor !== '') amount = money(a.valor);
      else if (a.valor_parcela != null && a.valor_parcela !== '') amount = money(a.valor_parcela, 'valor_parcela') * n;
      else throw new ToolError('valor: informe o valor total da compra (ou valor_parcela)');
      const date = parseDate(a.data, t.today);
      const person = resolvePerson(m, a.pessoa, t.personId);
      const category = resolveCategory(a.categoria, 'outros', description);
      const firstStatement = statementFor(card, date);
      const label = m.cardLabel(card);
      const r = await createOne(t, {
        type: 'purchase', prefix: 'buy', extId: a.id_externo,
        data: { cardId: card.id, description, amount, installments: n, date, firstStatement, category, personId: person.id },
        note: `lançou ${description} no ${label} (${brl(amount)}${n > 1 ? ` em ${n}x` : ''})`,
      });
      if (r.duplicate) return duplicateResult(r);
      const base = Math.floor(amount / n);
      const first = base + (amount - base * n);
      return {
        resumo: `Compra lançada no ${label}: ${description}, ${brl(amount)}${n > 1 ? ` em ${n}x de ${brl(base)}` : ''}. Entra na fatura de ${monthLabel(firstStatement)} (vence ${fmtDate(m.dueDate(card, firstStatement))}).`,
        id: r.id,
        compra: { cartao: label, descricao: description, valor_total: R(amount), parcelas: n, valor_primeira_parcela: R(first), data: date, primeira_fatura: firstStatement, ...(n > 1 ? { ultima_fatura: addMonths(firstStatement, n - 1) } : {}), categoria: category, quem: person.name },
      };
    },
  },
  {
    name: 'adicionar_assinatura',
    title: 'Adicionar assinatura no cartão',
    description: 'Cadastra uma assinatura que cobra todo mês no cartão, sem prazo para acabar (streaming, apps, academia). Ela entra em todas as faturas a partir da primeira cobrança. Devolve o id, que serve para desfazer.',
    inputSchema: {
      type: 'object',
      properties: {
        cartao: { type: 'string', description: 'Nome ou id do cartão.' },
        descricao: { type: 'string', description: 'Nome da assinatura (ex.: "Netflix").' },
        valor_mensal: { type: 'number', description: 'Valor cobrado por mês, em reais.' },
        inicio: { type: 'string', description: 'Data da primeira cobrança AAAA-MM-DD. Se omitida, hoje.' },
        categoria: { type: 'string', description: 'Opcional. Padrão: assinaturas.' },
        pessoa: { type: 'string', description: 'De quem é (nome ou id). Se omitido, quem conectou o agente.' },
        id_externo: ID_EXT,
      },
      required: ['cartao', 'descricao', 'valor_mensal'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    write: true,
    async run(a, t) {
      const m = await t.model();
      const card = resolveCard(m, a.cartao);
      const description = text(a.descricao, 'descricao');
      const amount = money(a.valor_mensal, 'valor_mensal');
      const date = parseDate(a.inicio, t.today, 'inicio');
      const person = resolvePerson(m, a.pessoa, t.personId);
      const category = a.categoria ? resolveCategory(a.categoria, 'assinaturas', null) : 'assinaturas';
      const firstStatement = statementFor(card, date);
      const label = m.cardLabel(card);
      const r = await createOne(t, {
        type: 'purchase', prefix: 'sub', extId: a.id_externo,
        data: { cardId: card.id, description, amount, installments: 1, date, firstStatement, category, personId: person.id, recurring: true },
        note: `adicionou a assinatura “${description}” no ${label} (${brl(amount)}/mês)`,
      });
      if (r.duplicate) return duplicateResult(r);
      return {
        resumo: `Assinatura cadastrada no ${label}: ${description}, ${brl(amount)}/mês a partir da fatura de ${monthLabel(firstStatement)}.`,
        id: r.id, assinatura: { cartao: label, descricao: description, valor_mensal: R(amount), primeira_fatura: firstStatement, categoria: category, quem: person.name },
      };
    },
  },
  {
    name: 'marcar_conta_paga',
    title: 'Marcar conta como paga',
    description: 'Marca (ou desmarca) uma conta ou fatura de cartão como paga em um mês. Aceita o nome (ex.: "luz", "fatura nubank") ou o id de listar_contas.',
    inputSchema: {
      type: 'object',
      properties: {
        conta: { type: 'string', description: 'Nome ou id da conta/fatura.' },
        mes: MES,
        paga: { type: 'boolean', description: 'true = paga (padrão); false = desmarcar.' },
      },
      required: ['conta'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    write: true,
    async run(a, t) {
      const m = await t.model();
      const M = parseMonth(a.mes, t.today);
      const md = m.month(M);
      const it = findBill(m, md, M, a.conta);
      const paga = a.paga !== false && a.paga !== 'false';
      if (it.paid === paga) {
        return { resumo: `“${it.payName}” já estava ${paga ? 'paga' : 'em aberto'} em ${monthTiny(M)} — nada mudou.`, conta: itemInfo(m, it, t.today), mudou: false };
      }
      const info = { at: nowISO(), by: t.personId };
      let ops;
      if (it.kind === 'statement') {
        const path = `statements.${M}.paid`;
        ops = [paga ? { id: it.id, type: 'card', set: { [path]: info } } : { id: it.id, type: 'card', unset: [path] }];
      } else {
        const path = `paid.${M}`;
        ops = [paga ? { id: it.id, type: 'bill', set: { [path]: info } } : { id: it.id, type: 'bill', unset: [path] }];
      }
      await t.mutate({ ops, note: paga ? `marcou “${it.payName}” como paga (${monthTiny(M)})` : `desmarcou “${it.payName}” (${monthTiny(M)})` });
      return {
        resumo: paga ? `“${it.payName}” (${brl(it.amount)}) marcada como paga em ${monthTiny(M)}.` : `“${it.payName}” voltou a ficar em aberto em ${monthTiny(M)}.`,
        conta: { ...itemInfo(m, it, t.today), paga }, mudou: true,
      };
    },
  },
  {
    name: 'desfazer_lancamento',
    title: 'Desfazer lançamento de agente',
    description: 'Apaga um lançamento feito por um agente de IA (gasto, receita, compra ou assinatura), pelo id devolvido quando foi lançado. Lançamentos feitos no app não podem ser apagados por aqui.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'O id devolvido por lancar_gasto, lancar_receita, lancar_compra_cartao, adicionar_assinatura ou importar_compras_cartao.' } }, required: ['id'] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    write: true,
    async run(a, t) {
      const id = text(a.id, 'id', 64);
      const row = await t.db.agentItemByDoc(t.hid, id);
      if (!row) throw new ToolError('Só dá para desfazer lançamentos feitos por agentes de IA. Esse foi lançado no app — apague por lá, se precisar.');
      const m = await t.model();
      const doc = m.byId.get(id);
      if (!doc || !['entry', 'purchase'].includes(doc.type)) return { resumo: 'Esse lançamento já tinha sido apagado.', mudou: false };
      const desc = doc.description || 'lançamento';
      const amount = doc.amount || 0;
      await t.mutate({ ops: [{ id, type: doc.type, del: true }], note: `desfez “${desc}” (${brl(amount)}${doc.recurring ? '/mês' : ''})` });
      return { resumo: `Pronto: “${desc}” (${brl(amount)}) foi apagado.`, mudou: true, id };
    },
  },
  {
    name: 'importar_compras_cartao',
    title: 'Importar compras do cartão',
    description: 'Importa várias compras de um cartão de uma vez (ex.: da fatura ou do extrato do banco), sem duplicar: cada compra precisa de um id_externo estável — o que já foi importado é pulado. Compras que parecem já ter sido lançadas à mão (mesmo valor, parcelas e data próxima) também são puladas e devolvidas em "parecidas" para você confirmar com a pessoa. Para compras parceladas, use o mesmo id_externo em todas as parcelas (o da compra original) e informe parcela_atual + fatura, ou a data original da compra.',
    inputSchema: {
      type: 'object',
      properties: {
        cartao: { type: 'string', description: 'Nome ou id do cartão.' },
        compras: {
          type: 'array',
          maxItems: 100,
          items: {
            type: 'object',
            properties: {
              id_externo: { type: 'string', description: 'Identificador estável da compra na origem.' },
              descricao: { type: 'string' },
              data: { type: 'string', description: 'Data da compra AAAA-MM-DD.' },
              valor: { type: 'number', description: 'Valor total da compra em reais.' },
              valor_parcela: { type: 'number', description: 'Alternativa a valor: valor de cada parcela.' },
              parcelas: { type: 'integer', minimum: 1, maximum: 48, description: 'Total de parcelas (padrão 1).' },
              parcela_atual: { type: 'integer', minimum: 1, maximum: 48, description: 'Qual parcela aparece na fatura informada.' },
              fatura: { type: 'string', description: 'Opcional: mês de vencimento (AAAA-MM) da fatura onde a compra/parcela aparece.' },
              categoria: { type: 'string' },
              pessoa: { type: 'string' },
            },
            required: ['id_externo', 'descricao', 'data'],
          },
        },
        pular_parecidas: { type: 'boolean', description: 'Padrão true: não importa compras que parecem já lançadas à mão. Use false só depois de confirmar com a pessoa.' },
      },
      required: ['cartao', 'compras'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    write: true,
    async run(a, t) {
      const m = await t.model();
      const card = resolveCard(m, a.cartao);
      const label = m.cardLabel(card);
      if (!Array.isArray(a.compras) || !a.compras.length) throw new ToolError('compras: envie uma lista com pelo menos uma compra');
      if (a.compras.length > 100) throw new ToolError('compras: no máximo 100 por vez');
      const skipSimilar = a.pular_parecidas !== false && a.pular_parecidas !== 'false';
      const erros = []; const candidatos = []; const parecidas = []; const repetidas = [];
      const seen = new Set();
      // compras já no cartão que podem ter sido lançadas à mão (cada uma "absorve" no máximo uma importada)
      const pool = m.purchases.filter((p) => p.cardId === card.id && !p.recurring);
      const used = new Set();
      a.compras.forEach((c, i) => {
        try {
          if (!c || typeof c !== 'object') throw new ToolError('item inválido');
          const ext = text(c.id_externo, 'id_externo', 200);
          const extKey = extKeyOf(ext);
          if (seen.has(extKey)) { repetidas.push({ indice: i, id_externo: ext }); return; }
          seen.add(extKey);
          const description = text(c.descricao, 'descricao');
          const n = intIn(c.parcelas, 1, 48, 'parcelas', 1);
          let amount;
          if (c.valor != null && c.valor !== '') amount = money(c.valor);
          else if (c.valor_parcela != null && c.valor_parcela !== '') amount = money(c.valor_parcela, 'valor_parcela') * n;
          else throw new ToolError('valor: informe valor (total) ou valor_parcela');
          const date = parseDate(c.data, t.today);
          const cur = intIn(c.parcela_atual, 1, n, 'parcela_atual', null);
          let firstStatement;
          if (c.fatura) firstStatement = addMonths(parseMonth(c.fatura, t.today, 'fatura'), -((cur || 1) - 1));
          else firstStatement = statementFor(card, date);
          const category = resolveCategory(c.categoria, 'outros', description);
          const person = resolvePerson(m, c.pessoa, t.personId);
          const item = { indice: i, ext, extKey, description, amount, n, date, firstStatement, category, personId: person.id };
          if (skipSimilar) {
            const twin = pool.find((p) => !used.has(p.id) && p.amount === amount && (p.installments || 1) === n
              && (p.date ? Math.abs(daysBetween(p.date, date)) <= 3 : p.firstStatement === firstStatement));
            if (twin) { used.add(twin.id); item.twin = twin; }
          }
          candidatos.push(item);
        } catch (e) {
          if (e instanceof ToolError) erros.push({ indice: i, id_externo: c?.id_externo ?? null, erro: e.message });
          else throw e;
        }
      });
      const novos = [];
      const res = await t.agentMutate({
        extKeys: candidatos.map((c) => c.extKey),
        build: (taken) => {
          const ops = []; const items = [];
          novos.length = 0; parecidas.length = 0;
          for (const c of candidatos) {
            if (taken.has(c.extKey)) continue;
            // parecida com algo lançado à mão: só pula se não foi o próprio agente que lançou antes
            if (c.twin) { parecidas.push(c); continue; }
            const id = A.newId('buy');
            ops.push({ id, type: 'purchase', create: true, set: { cardId: card.id, description: c.description, amount: c.amount, installments: c.n, date: c.date, firstStatement: c.firstStatement, category: c.category, personId: c.personId, createdAt: nowISO(), createdBy: t.personId, via: t.agent.name.slice(0, 40) } });
            items.push({ docId: id, extKey: c.extKey });
            novos.push({ ...c, id });
          }
          if (!ops.length) return null;
          const total = novos.reduce((acc, c) => acc + c.amount, 0);
          return { ops, items, note: `importou ${novos.length} compra${novos.length > 1 ? 's' : ''} no ${label} (${brl(total)})` };
        },
      });
      const taken = res.taken || new Map();
      const ja = candidatos.filter((c) => taken.has(c.extKey)).map((c) => ({ id_externo: c.ext, id: taken.get(c.extKey).docId, ...(taken.get(c.extKey).deleted ? { foi_apagada: true } : {}) }));
      const total = novos.reduce((acc, c) => acc + c.amount, 0);
      const resumo = [`${novos.length} compra${novos.length === 1 ? '' : 's'} importada${novos.length === 1 ? '' : 's'} no ${label}${novos.length ? ` (${brl(total)})` : ''}.`];
      if (ja.length) resumo.push(`${ja.length} já tinha${ja.length === 1 ? '' : 'm'} sido importada${ja.length === 1 ? '' : 's'} antes.`);
      if (parecidas.length) resumo.push(`${parecidas.length} parece${parecidas.length === 1 ? '' : 'm'} já ter sido lançada${parecidas.length === 1 ? '' : 's'} à mão — confirme com a pessoa antes de importar de novo com pular_parecidas=false.`);
      if (erros.length) resumo.push(`${erros.length} com erro.`);
      return {
        resumo: resumo.join(' '),
        importadas: novos.map((c) => ({ id_externo: c.ext, id: c.id, descricao: c.description, valor_total: R(c.amount), parcelas: c.n, primeira_fatura: c.firstStatement })),
        ja_importadas: ja,
        parecidas: parecidas.map((c) => ({ id_externo: c.ext, descricao: c.description, valor_total: R(c.amount), data: c.date, parecida_com: { id: c.twin.id, descricao: c.twin.description, valor_total: R(c.twin.amount), data: c.twin.date } })),
        ...(repetidas.length ? { repetidas_no_pedido: repetidas } : {}),
        erros,
      };
    },
  },
];

export const TOOL_BY_NAME = Object.fromEntries(TOOLS.map((tl) => [tl.name, tl]));

function duplicateResult(r) {
  return {
    resumo: r.deleted
      ? 'Esse lançamento (mesmo id_externo) já tinha sido feito e depois apagado — não lancei de novo. Se for mesmo para lançar, use outro id_externo.'
      : 'Esse lançamento já tinha sido feito antes (mesmo id_externo) — nada foi duplicado.',
    duplicado: true, id: r.id,
  };
}

async function createOne(t, { type, prefix, data, note, extId }) {
  const id = A.newId(prefix);
  const extKey = extId != null && String(extId).trim() !== '' ? extKeyOf(String(extId).slice(0, 200)) : null;
  const res = await t.agentMutate({
    extKeys: extKey ? [extKey] : [],
    build: (taken) => {
      if (extKey && taken.has(extKey)) return null;
      return {
        ops: [{ id, type, create: true, set: { ...data, createdAt: nowISO(), createdBy: t.personId, via: t.agent.name.slice(0, 40) } }],
        items: [{ docId: id, extKey }],
        note,
      };
    },
  });
  if (res.noop) {
    const prev = res.taken?.get(extKey);
    return { duplicate: true, id: prev?.docId || null, deleted: !!prev?.deleted };
  }
  return { duplicate: false, id };
}

// contexto de uma chamada de ferramenta: dados da casa, data de hoje e como gravar
export function toolContext({ db, hub, agent, today }) {
  let cached = null;
  const hid = agent.householdId;
  const via = agent.name;
  const publish = (seq) => { if (hub && seq) hub.publish(hid, seq); };
  return {
    db, hid, today, agent, personId: agent.personId, user: agent.user,
    async model() {
      if (!cached) {
        const docs = await db.allDocs(hid);
        cached = buildModel(docs.map((d) => ({ ...d.data, id: d.id, type: d.type, $by: d.by, $at: d.at })), { userId: agent.user.id, today });
      }
      return cached;
    },
    async mutate({ ops, note }) {
      const r = await db.applyMutation(hid, agent.personId, { mid: null, ops, note, via });
      publish(r.seq);
      return r;
    },
    async agentMutate({ extKeys, build }) {
      const r = await db.applyAgentMutation(hid, agent.personId, { grantId: agent.grantId, via, extKeys, build });
      if (!r.noop) publish(r.seq);
      return r;
    },
  };
}
