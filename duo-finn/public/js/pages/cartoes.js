// Cartões: faturas mês a mês, compras parceladas, limite, fechar/pagar fatura
import { html, useState } from '../vendor/preact-htm.js';
import { Icon, Avatar, openModal, confirmDialog, Modal, MoneyInput, Field } from '../ui/core.js';
import { useModel, useUI, setUI, go, viewMonth, ui } from '../app/state.js';
import { brl } from '../lib/money.js';
import { addMonths, monthNameLower, monthShort, parseYM, fmtDM, fmtDMY, monthLabel, monthTiny } from '../lib/dates.js';
import { togglePaid, setStatementManual, archiveCard } from '../app/actions.js';
import { CardForm, PurchaseForm } from '../app/forms.js';
import { CardVisual } from '../ui/card-visual.js';
import { CATEGORY, subscriptionActive, subscriptionValueAt } from '../data/model.js';

const STATUS = { aberta: ['Aberta', 'blue'], fechada: ['Fechada', 'amber'], paga: ['Paga', 'green'], vencida: ['Vencida', 'red'] };

export function CartoesPage() {
  const m = useModel();
  const u = useUI();
  const M0 = viewMonth(m);
  const all = m.cards.filter((c) => !c.archived).sort((a, b) => (a.ownerId !== m.me?.id) - (b.ownerId !== m.me?.id) || (a.order ?? 0) - (b.order ?? 0));
  const archived = m.cards.filter((c) => c.archived);
  const sel = all.find((c) => c.id === u.route.q.card) || all[0];
  const M = u.route.q.m && /^\d{4}-\d{2}$/.test(u.route.q.m) ? u.route.q.m : M0;
  const pick = (id, mm = M) => go('cartoes', { card: id, ...(mm !== M0 ? { m: mm } : {}) });
  return html`<div>
    <div class="page-head">
      <div><h1>Cartões</h1><p>Faturas, compras parceladas e limite de cada cartão.</p></div>
      <div class="actions">
        <button class="btn" onClick=${() => openModal(CardForm, {})}><${Icon} name="plus" />Novo cartão</button>
        ${all.length ? html`<button class="btn primary" onClick=${() => openModal(PurchaseForm, { cardId: sel?.id, month: M })}><${Icon} name="plus" />Nova compra</button>` : null}
      </div>
    </div>
    ${all.length ? html`<div class="cards-row">${all.map((c) => html`<div key=${c.id} style="flex:none">
        <${CardVisual} card=${c} m=${m} M=${M} selected=${c.id === sel?.id} onClick=${() => pick(c.id)} />
        <div class="flex mt8" style="font-size:11.5px;color:var(--muted);padding-left:4px">
          <${Avatar} person=${m.personById(c.ownerId)} size="xs" />${c.ownerId === m.me?.id ? 'Seu' : `De ${m.personById(c.ownerId)?.name}`}${c.scope === 'casa' ? ' · cartão da casa' : ''}
        </div></div>`)}</div>`
    : html`<div class="card empty"><${Icon} name="credit-card" />Nenhum cartão cadastrado.<br/><button class="btn primary mt12" onClick=${() => openModal(CardForm, {})}>Adicionar cartão</button></div>`}
    ${sel ? html`<${CardDetail} key=${sel.id} m=${m} card=${sel} M=${M} pick=${pick} />` : null}
    ${archived.length ? html`<div class="card mt16"><div class="card-head"><h3>Arquivados</h3></div>
      ${archived.map((c) => html`<div class="list-row"><span class="li gray"><${Icon} name="archive" /></span><div class="lt"><div class="t">${m.cardLabel(c)}</div></div>
        <button class="btn sm" onClick=${() => archiveCard(c, false)}>Reativar</button></div>`)}</div>` : null}
  </div>`;
}

function CardDetail({ m, card, M, pick }) {
  const [showAll, setShowAll] = useState(false); // no celular a lista começa recolhida (6 itens)
  const amount = m.statementAmount(card, M);
  const lines = m.statementLines(card, M);
  const manual = card.statements?.[M]?.amount;
  const status = m.statementStatus(card, M);
  const [label, tone] = STATUS[status];
  const close = m.closingDate(card, M);
  const due = m.dueDate(card, M);
  const lim = m.cardLimit(card);
  const paidInfo = card.statements?.[M]?.paid;
  const months = Array.from({ length: 7 }, (_, i) => addMonths(M, i - 2));
  const md = m.month(M);
  const item = [...md.houseItems, ...m.persons.flatMap((p) => md.personalItems(p.id))].find((i) => i.kind === 'statement' && i.id === card.id)
    || { kind: 'statement', id: card.id, payName: `Fatura ${m.cardLabel(card)}`, paid: !!paidInfo, ref: card };
  const usedPct = lim.limit ? Math.min(100, (lim.used / lim.limit) * 100) : 0;
  const upcoming = Array.from({ length: 6 }, (_, i) => addMonths(lim.open, i)).map((mm) => ({ mm, v: m.statementAmount(card, mm) }));
  const vmax = Math.max(1, ...upcoming.map((x) => x.v));
  return html`<div class="grid-21 mt16">
    <div class="card">
      <div class="card-head" style="flex-wrap:wrap">
        <h3>Fatura de ${monthNameLower(M)} · ${m.cardLabel(card)}</h3>
        <div class="right"><span class=${`tag ${tone}`}>${label}</span></div>
      </div>
      <div class="tabs" style="margin-bottom:14px">${months.map((mm) => html`<button class=${mm === M ? 'on' : ''} onClick=${() => pick(card.id, mm)}>${monthShort(mm, parseYM(M).y)}</button>`)}</div>
      <div class="flex wrap" style="gap:24px;align-items:flex-end">
        <div><div class="label">Total da fatura</div><div class="stat"><div class="big">${brl(amount)}</div></div>
          ${manual != null ? html`<div class="foot muted" style="font-size:11px;margin-top:4px">valor informado manualmente · compras somam ${brl(lines.reduce((s, l) => s + l.amount, 0))}</div>` : null}</div>
        <div><div class="label">Fecha</div><div class="v" style="font-size:14px;margin-top:6px">${fmtDM(close)}</div></div>
        <div><div class="label">Vence</div><div class="v" style="font-size:14px;margin-top:6px">${fmtDM(due)}</div></div>
        <div class="flex" style="margin-left:auto;gap:8px">
          <button class="btn" onClick=${() => openModal(ManualAmount, { card, M, amount, manual })}><${Icon} name="pencil" />Ajustar valor</button>
          <button class=${`btn ${paidInfo ? '' : 'primary'}`} onClick=${() => togglePaid(item, M)}><${Icon} name=${paidInfo ? 'arrow-back-up' : 'check'} />${paidInfo ? 'Desmarcar pagamento' : 'Marcar como paga'}</button>
        </div>
      </div>
      ${paidInfo ? html`<div class="note-box ok mt12">Paga em ${fmtDMY(paidInfo.at.slice(0, 10))}${paidInfo.by ? ` por ${paidInfo.by === m.me?.id ? 'você' : m.personById(paidInfo.by)?.name || ''}` : ''}.</div>` : null}
      <div class="sub-title mt20" style="margin-bottom:4px">Compras nesta fatura</div>
      <div class=${`purchases ${showAll ? '' : 'collapsible'}`}>
      ${lines.length ? lines.map((l) => html`<div class="list-row" key=${l.purchase.id + l.i}>
          <span class=${`li ${l.recurring ? '' : 'gray'}`}><${Icon} name=${l.recurring ? 'repeat' : CATEGORY[l.purchase.category]?.icon || 'shopping-bag'} /></span>
          <button class="lt" style="text-align:left" onClick=${() => openModal(PurchaseForm, { purchase: l.purchase, month: M })}>
            <div class="t">${l.purchase.description}</div>
            <div class="s">${l.recurring
              ? html`<span class="tag blue">assinatura</span><span>${l.purchase.endStatement ? `até ${monthTiny(l.purchase.endStatement)}` : 'todo mês'}</span>`
              : html`<span>${fmtDM(l.purchase.date)}</span>${l.n > 1 ? html`<span class="tag">${l.i}/${l.n}</span>` : null}`}
              ${m.partner ? html`<${Avatar} person=${m.personById(l.purchase.personId)} size="xs" />` : null}</div>
          </button>
          <div class="amt">${brl(l.amount)}${l.recurring ? html`<small>por mês</small>` : l.n > 1 ? html`<small>total ${brl(l.purchase.amount)}</small>` : null}</div>
        </div>`)
      : html`<div class="empty">Nenhuma compra lançada nesta fatura.<br/><button class="linklike" onClick=${() => openModal(PurchaseForm, { cardId: card.id, month: M })}>Lançar compra</button></div>`}
      </div>
      ${!showAll && lines.length > 6 ? html`<button class="btn purchases-more" onClick=${() => setShowAll(true)}>Ver todas as ${lines.length} compras<${Icon} name="chevron-down" /></button>` : null}
    </div>
    <div class="stack">
      <div class="card">
        <div class="card-head"><h3>Limite</h3><div class="right"><button class="btn sm" onClick=${() => openModal(CardForm, { card })}><${Icon} name="settings" />Editar cartão</button></div></div>
        ${lim.limit ? html`
          <div class="kv"><span class="k">Disponível</span><span class="vv green-t">${brl(lim.available)}</span></div>
          <div class="big-progress mt8"><i style=${`width:${usedPct}%;background:${usedPct > 85 ? 'var(--red)' : 'var(--blue)'}`}></i></div>
          <div class="kv mt8"><span class="k">Usado (faturas em aberto + parcelas futuras)</span><span class="vv">${brl(lim.used)}</span></div>
          <div class="kv mt8"><span class="k">Limite total</span><span class="vv">${brl(lim.limit)}</span></div>`
        : html`<p class="muted" style="margin:0;font-size:12px">Sem limite cadastrado.</p>`}
        <div class="kv mt12"><span class="k">Fecha / vence</span><span class="vv">dia ${card.closingDay} / dia ${card.dueDay}</span></div>
        <div class="kv mt8"><span class="k">Titular</span><span class="vv">${card.ownerId === m.me?.id ? 'Você' : m.personById(card.ownerId)?.name}</span></div>
        ${card.scope === 'casa' ? html`<div class="kv mt8"><span class="k">Fatura</span><span class="vv">dividida como conta da casa</span></div>` : null}
      </div>
      <${Subscriptions} m=${m} card=${card} M=${M} />
      <div class="card">
        <div class="card-head"><h3>Próximas faturas</h3></div>
        ${upcoming.map((x) => html`<button class="kv" style="width:100%;padding:6px 0;align-items:center" onClick=${() => pick(card.id, x.mm)}>
          <span class="k" style="width:64px;text-align:left">${monthTiny(x.mm)}</span>
          <span style="flex:1;margin:0 10px"><span class="big-progress" style="height:6px;display:block"><i style=${`width:${(x.v / vmax) * 100}%;background:${x.mm === M ? 'var(--blue)' : 'var(--disabled)'}`}></i></span></span>
          <span class="vv">${brl(x.v)}</span></button>`)}
      </div>
    </div>
  </div>`;
}

// Assinaturas do cartão: cobram todo mês, sem prazo, até serem encerradas
function Subscriptions({ m, card, M }) {
  const subs = m.subscriptionsOf(card);
  const active = subs.filter((p) => subscriptionActive(p, M));
  const later = subs.filter((p) => !p.endStatement && p.firstStatement > M);
  const ended = subs.filter((p) => p.endStatement && p.endStatement < M);
  const total = active.reduce((s, p) => s + subscriptionValueAt(p, M), 0);
  const row = (p, state) => html`<button class="list-row" style="width:100%;text-align:left;min-height:46px" key=${p.id}
      onClick=${() => openModal(PurchaseForm, { purchase: p, month: M })}>
    <span class=${`li ${state === 'active' ? '' : 'gray'}`} style="width:30px;height:30px;border-radius:9px"><${Icon} name="repeat" size="15" /></span>
    <div class="lt"><div class="t">${p.description}</div>
      <div class="s">${state === 'ended' ? `encerrada em ${monthTiny(p.endStatement)}` : state === 'later' ? `começa em ${monthTiny(p.firstStatement)}`
        : p.endStatement ? `até ${monthTiny(p.endStatement)}` : `desde ${monthTiny(p.firstStatement)}`}</div></div>
    <div class="amt" style=${state === 'active' ? '' : 'color:var(--muted)'}>${brl(subscriptionValueAt(p, state === 'later' ? p.firstStatement : state === 'ended' ? p.endStatement : M))}<small>/mês</small></div>
  </button>`;
  return html`<div class="card">
    <div class="card-head"><h3>Assinaturas</h3>
      <div class="right"><button class="btn sm" onClick=${() => openModal(PurchaseForm, { cardId: card.id, month: M, mode: 'assinatura' })}><${Icon} name="plus" />Nova</button></div></div>
    ${subs.length ? html`
      ${active.map((p) => row(p, 'active'))}
      ${later.map((p) => row(p, 'later'))}
      ${active.length ? html`<div class="kv mt8"><span class="k">Total por mês em ${monthTiny(M)}</span><span class="vv">${brl(total)}</span></div>` : null}
      ${ended.length ? html`<details class="details" style="margin-top:12px"><summary><${Icon} name="chevron-right" />Encerradas (${ended.length})</summary>${ended.map((p) => row(p, 'ended'))}</details>` : null}`
    : html`<p class="muted" style="margin:0;font-size:12px;line-height:1.5">Streaming, apps, academia… Cadastre uma vez e ela entra em todas as faturas, sem prazo para acabar.</p>`}
  </div>`;
}

function ManualAmount({ card, M, amount, manual, close }) {
  const [v, setV] = useState(manual ?? amount);
  return html`<${Modal} title=${`Valor da fatura de ${monthNameLower(M)}`} close=${close} foot=${html`
    ${manual != null ? html`<button class="btn left" onClick=${() => { setStatementManual(card, M, null); close(); }}>Usar soma das compras</button>` : null}
    <button class="btn" onClick=${close}>Cancelar</button>
    <button class="btn primary" onClick=${() => { if (v != null) { setStatementManual(card, M, v); close(); } }}>Salvar</button>`}>
    <p class="modal-desc">Use quando vocês não lançam cada compra: informe o total que veio na fatura (ou uma previsão). As compras lançadas continuam aparecendo na lista.</p>
    <${Field} label="Total da fatura"><${MoneyInput} value=${v} onChange=${setV} autofocus /><//>
  <//>`;
}
