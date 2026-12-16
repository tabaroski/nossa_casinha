// Dados de exemplo: reproduzem exatamente os números do layout original
// (Saldo previsto R$ 5.304,28, Divisão da casa R$ 15.332,44, etc.) no "mês seguinte" a hoje.

import { addMonths, monthOf, todayStr, dateIn, addDays } from '../lib/dates.js';

function closing(card, M) {
  const closeMonth = card.closingDay < card.dueDay ? M : addMonths(M, -1);
  return dateIn(closeMonth, card.closingDay);
}

const R = (reais) => Math.round(reais * 100);

export function exampleOps({ meId, partnerId, today = todayStr() }) {
  const B = addMonths(monthOf(today), 1); // mês mostrado no layout (ex.: hoje nov/26 → dez/26)
  const now = new Date().toISOString();
  const ops = [];
  const create = (id, type, data) => ops.push({ id, type, create: true, set: { ...data, createdAt: now } });

  // cardBasis 'fatura': no exemplo as faturas futuras têm só o total (sem as compras), então os gastos por categoria
  // seguem o mês da fatura — e fecham com o saldo previsto
  ops.push({ id: 'settings', type: 'settings', set: { startMonth: B, splitMode: 'igual', housingRef: 30, housingMax: 60, cardBasis: 'fatura' } });
  // planejado por categoria (card "Gastos por categoria")
  const plan = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { amounts: [{ from: B, value: R(v) }] }]));
  ops.push({ id: meId, type: 'person', set: { diaADia: { amounts: [{ from: B, value: R(500) }] }, payday: 5, budgets: plan({
    moradia: 4400, compras: 3600, familia: 3000, cartao: 2800, reserva: 2000, viagens: 1200, mercado: 1400, saude: 900,
    alimentacao: 600, transporte: 800, educacao: 450, assinaturas: 330, consumo: 250, academia: 180, lazer: 300, pessoal: 150,
  }) } });
  if (partnerId) {
    ops.push({ id: partnerId, type: 'person', set: { diaADia: { amounts: [{ from: B, value: R(600) }] }, payday: 5, budgets: plan({
      moradia: 4400, cartao: 3800, reserva: 2000, educacao: 1250, saude: 450, consumo: 300, pessoal: 300, lazer: 400,
    }) } });
  }

  // ---- renda ----
  create('ex-inc-me', 'income', { personId: meId, name: 'Salário', kind: 'salario', startMonth: B, endMonth: null, amounts: [{ from: B, value: R(28000) }], day: 5 });
  if (partnerId) create('ex-inc-partner', 'income', { personId: partnerId, name: 'Salário', kind: 'salario', startMonth: B, endMonth: null, amounts: [{ from: B, value: R(19500) }], day: 5 });

  // ---- contas da casa ----
  const casa = (id, name, value, payer, dueDay, category, extra = {}) => create(id, 'bill', {
    name, scope: 'casa', payerId: payer, category, dueDay, startMonth: B, endMonth: null,
    amounts: [{ from: B, value: R(value) }], ...extra,
  });
  const p2 = partnerId || meId;
  casa('ex-aluguel', 'Aluguel', 4800, p2, 10, 'moradia');
  casa('ex-reserva', 'Reserva', 4000, meId, 5, 'reserva', { housing: false });
  casa('ex-apto', 'Apartamento Vila Olímpia', 2332.54, p2, 1, 'moradia', {
    estimated: true,
    obra: {
      bank: 'Caixa', progress: 64, delivery: addMonths(B, 8), kind: 'juros de obra',
      history: {
        [addMonths(B, -6)]: R(2105.33), [addMonths(B, -5)]: R(2148.9), [addMonths(B, -4)]: R(2190.12),
        [addMonths(B, -3)]: R(2231.77), [addMonths(B, -2)]: R(2276.4), [addMonths(B, -1)]: R(2301.85),
      },
    },
  });
  casa('ex-cartao-casa', 'Cartão da casa', 2150, meId, 5, 'cartao');
  casa('ex-condominio', 'Condomínio', 1580, meId, 5, 'moradia');
  casa('ex-luz', 'Luz', 340, meId, 5, 'consumo');
  casa('ex-internet', 'Internet', 129.9, meId, 5, 'consumo');

  // ---- contas pessoais (você) ----
  const minha = (id, name, value, dueDay, category, owner = meId) => create(id, 'bill', {
    name, scope: 'pessoal', ownerId: owner, category, dueDay, startMonth: B, endMonth: null,
    amounts: [{ from: B, value: R(value) }],
  });
  minha('ex-familia', 'Ajuda pra família', 3000, 5, 'familia');
  minha('ex-academia', 'Academia', 179.9, 5, 'academia');
  minha('ex-saude', 'Plano de saúde', 689.9, 8, 'saude');
  minha('ex-seguro', 'Seguro do carro', 310, 10, 'transporte');
  minha('ex-ingles', 'Escola de inglês', 450, 10, 'educacao');
  minha('ex-streaming', 'Streaming e apps', 260, 15, 'assinaturas');
  if (partnerId) {
    minha('ex-p-pilates', 'Pilates', 390, 10, 'saude', partnerId);
    minha('ex-p-celular', 'Celular', 99.9, 15, 'consumo', partnerId);
    minha('ex-p-curso', 'Pós-graduação', 1250, 8, 'educacao', partnerId);
  }

  // ---- cartões ----
  const santander = { closingDay: 27, dueDay: 5 };
  create('ex-card-santander', 'card', {
    bank: 'Santander', name: 'Unique', theme: 'black', ownerId: meId, scope: 'pessoal', limit: R(21870),
    ...santander, order: 0,
    statements: { [addMonths(B, 1)]: { amount: R(9299.7) }, [addMonths(B, 2)]: { amount: R(10019.7) } },
  });
  create('ex-card-itau', 'card', {
    bank: 'Itaú', name: 'Uniclass', theme: 'orange', ownerId: meId, scope: 'pessoal', limit: R(12000),
    closingDay: 5, dueDay: 12, order: 1,
    statements: { [B]: { amount: R(1640) }, [addMonths(B, 1)]: { amount: R(1520.4) }, [addMonths(B, 2)]: { amount: R(1498.8) } },
  });
  if (partnerId) {
    create('ex-card-nu', 'card', {
      bank: 'Nubank', name: 'Ultravioleta', theme: 'purple', ownerId: partnerId, scope: 'pessoal', limit: R(15000),
      closingDay: 3, dueDay: 10, order: 2, statements: { [B]: { amount: R(2874.5) } },
    });
  }

  // compras da fatura de B no Santander (somam R$ 7.999,70)
  const cB = closing(santander, B);
  const buy = (id, description, value, daysBefore, category, installments = 1, firstStatement = B) => create(id, 'purchase', {
    cardId: 'ex-card-santander', description, amount: R(value), installments,
    date: installments > 1 ? addDays(closing(santander, firstStatement), -daysBefore) : addDays(cB, -daysBefore),
    firstStatement, category, personId: meId,
  });
  buy('ex-pc-mercado', 'Supermercado Pão de Açúcar', 1186.4, 19, 'mercado');
  buy('ex-pc-posto', 'Posto Shell', 289.9, 21, 'transporte');
  buy('ex-pc-ifood', 'iFood', 143.7, 18, 'alimentacao');
  buy('ex-pc-latam', 'Passagens LATAM', 3600, 12, 'viagens', 3, addMonths(B, -2));
  buy('ex-pc-notebook', 'Notebook', 8999.9, 17, 'compras', 10, addMonths(B, -9));
  buy('ex-pc-restaurante', 'Restaurante', 612.5, 26, 'alimentacao');
  buy('ex-pc-farmacia', 'Farmácia', 167.3, 28, 'saude');
  buy('ex-pc-amazon', 'Amazon', 459.9, 24, 'compras');
  buy('ex-pc-roupas', 'Roupas', 1240, 22, 'compras');
  buy('ex-pc-uber', 'Uber', 96.4, 20, 'transporte');
  buy('ex-pc-cinema', 'Cinema', 88, 19, 'lazer');
  buy('ex-pc-esporte', 'Artigos esportivos', 1546.81, 15, 'compras');
  // assinaturas: entram em todas as faturas, sem prazo (juntas somam R$ 68,80 — o total de dezembro continua R$ 7.999,70)
  const assinatura = (id, description, value, desde) => create(id, 'purchase', {
    cardId: 'ex-card-santander', description, amount: R(value), installments: 1, recurring: true,
    date: addDays(closing(santander, desde), -10), firstStatement: desde, category: 'assinaturas', personId: meId,
  });
  assinatura('ex-sub-netflix', 'Netflix', 44.9, addMonths(B, -14));
  assinatura('ex-sub-spotify', 'Spotify', 23.9, addMonths(B, -6));

  // ---- gastos do dia a dia (Pix/débito) ----
  create('ex-ent-padaria', 'entry', { kind: 'despesa', personId: meId, amount: R(23.5), date: dateIn(B, 3), description: 'Padaria', category: 'mercado' });
  create('ex-ent-uber', 'entry', { kind: 'despesa', personId: meId, amount: R(32), date: dateIn(B, 6), description: 'Uber', category: 'transporte' });
  if (partnerId) create('ex-ent-farmacia', 'entry', { kind: 'despesa', personId: partnerId, amount: R(58.9), date: dateIn(B, 4), description: 'Farmácia', category: 'saude' });

  // ---- reserva ----
  ops.push({ id: 'reserve', type: 'reserve', create: true, set: { name: 'Nossa reserva', goal: R(120000), initialBalance: R(86400), since: B } });

  return ops;
}

// ids criados pelo exemplo — usados para remover só o exemplo
export const EXAMPLE_PREFIX = 'ex-';
