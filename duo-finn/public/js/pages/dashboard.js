// Visão geral — o painel do layout original, calculado a partir dos dados do casal
import { html, useState, useRef, useLayoutEffect, useEffect } from '../vendor/preact-htm.js';
import { Icon, Money, Avatar, Dot, Illus, openModal, togglePopover, closePopover, toast, Modal } from '../ui/core.js';
import { useModel, useUI, setUI, go, viewMonth, ui, getModel } from '../app/state.js';
import { brl, pct, parseBRL, toInput } from '../lib/money.js';
import {
  addMonths, monthNameLower, monthShort, parseYM, relDays, fmtDM, monthTiny, todayStr, daysBetween, dateIn, monthOf,
} from '../lib/dates.js';
import { togglePaid, setPayer, markSettlement, unmarkSettlement, setSalary } from '../app/actions.js';
import { BillForm, CardForm, ObraActualForm, ObraForm, PurchaseForm, EntryForm, MovementForm, BudgetForm } from '../app/forms.js';
import { iconFor, valueAt, hasOverride, occurs, CATEGORY as CATEGORIES_BY_ID } from '../data/model.js';
import { CardVisual } from '../ui/card-visual.js';

const fmtPctBR = (v) => `${v.toFixed(1).replace('.', ',')}%`;

export function Dashboard() {
  const m = useModel();
  useUI();
  const M = viewMonth(m);
  const md = m.month(M);
  const dark = ui.theme === 'dark';
  if (!m.me) return html`<div class="card empty">Carregando…</div>`;
  const obras = m.bills.filter((b) => b.obra && occurs(b, M));
  return html`<div class="dash">
    <div class="dash-left">
      <${SaldoCard} m=${m} md=${md} M=${M} dark=${dark} />
      <div class="dash-pair">
        <${DivisaoCard} m=${m} md=${md} M=${M} dark=${dark} />
        <${CartoesCard} m=${m} M=${M} dark=${dark} />
      </div>
    </div>
    <div class="dash-right">
      <${ContasCard} m=${m} md=${md} M=${M} dark=${dark} />
      <${MoradiaCard} m=${m} md=${md} M=${M} dark=${dark} />
    </div>
    <div class="dash-full dash-cat"><${CategoriasCard} m=${m} M=${M} /></div>
    ${obras.map((b) => html`<div class="dash-full" key=${b.id}><${ObraCard} m=${m} bill=${b} M=${M} dark=${dark} /></div>`)}
  </div>`;
}

// ---------------- Saldo previsto ----------------
function SaldoCard({ m, md, M, dark }) {
  const me = m.me;
  const s = md.saldo(me.id);
  const [editing, setEditing] = useState(false);
  const total = Math.max(s.renda, s.casa + s.pessoais + s.dia);
  const w = (v) => (total > 0 ? `${(Math.max(0, v) / total) * 100}%` : '0%');
  const p = (v) => (s.renda > 0 ? `${pct(v, s.renda)}%` : '—');
  const free = s.renda > 0 ? Math.round((s.sobra / s.renda) * 100) : 0;
  const neg = s.sobra < 0;
  const sal = m.salary(me.id, M);
  const shareLabel = m.settings.splitMode === 'igual' ? 'Sua metade da casa' : 'Sua parte da casa';
  return html`<section class="card saldo">
    <div class="card-title">Saldo previsto</div>
    <${Illus} name="wallet" dark=${dark} />
    <div class="saldo-main">
      <${Money} cents=${s.sobra} size="xl" />
      <div class="saldo-div"></div>
      <div class="saldo-note">
        ${s.renda > 0 ? html`<div class=${`up ${neg ? 'neg' : ''}`}><${Icon} name=${neg ? 'trending-down' : 'arrow-up-right'} />
          ${neg ? `faltam ${brl(-s.sobra)} no mês` : `${free}% do salário livre`}</div>`
        : html`<div class="up neg"><${Icon} name="info-circle" />Defina seu salário</div>`}
        <div class="sub">valor estimado após pagar todas as contas</div>
      </div>
    </div>
    <div class="stack-bar" role="img" aria-label="Divisão do salário">
      <i class="s-navy" style=${`width:${w(s.casa)}`}></i>
      <i class="s-blue" style=${`width:${w(s.pessoais)}`}></i>
      <i class="s-gray" style=${`width:${w(s.dia)}`}></i>
      ${!neg ? html`<i class="s-green" style=${`width:${w(s.sobra)}`}></i>` : null}
    </div>
    <div class="legend">
      <div>
        <div class="lab">${s.hasExtras ? 'Renda do mês' : 'Salário'}</div>
        ${editing ? html`<${SalaryEditor} value=${sal?.amount ?? 0} onDone=${(v) => { setEditing(false); if (v != null && v !== (sal?.amount ?? 0)) setSalary(me.id, v, M); }} />`
        : html`<div class="val">${brl(s.renda)}<button class="edit" aria-label="Editar salário" onClick=${() => setEditing(true)}><${Icon} name="pencil" /></button></div>`}
      </div>
      <div>
        <div class="lab"><span class="dot navy"></span>${shareLabel}</div>
        <div class="val">${s.casa ? html`<span class="minus">–</span>` : ''}${brl(s.casa)}<small>· ${p(s.casa)}</small></div>
      </div>
      <div>
        <div class="lab"><span class="dot blue"></span>Contas pessoais</div>
        <div class="val">${s.pessoais ? html`<span class="minus">–</span>` : ''}${brl(s.pessoais)}<small>· ${p(s.pessoais)}</small></div>
      </div>
      <div>
        <div class="lab"><span class="dot gray"></span>Dia a dia</div>
        <div class="val" title=${s.diaSpent ? `Gasto até agora: ${brl(s.diaSpent)} de ${brl(s.diaBudget)}` : ''}>${s.dia ? html`<span class="minus">–</span>` : ''}${brl(s.dia)}<small>· ${p(s.dia)}</small></div>
      </div>
      <div>
        <div class="lab"><span class=${`dot ${neg ? 'red' : 'green'}`}></span><b><span class="eq">=</span>${neg ? 'Falta' : 'Sobra'}</b></div>
        <div class=${`val ${neg ? 'red' : 'green'}`}>${brl(Math.abs(s.sobra))}<small>· ${p(Math.abs(s.sobra))}</small></div>
      </div>
    </div>
  </section>`;
}

function SalaryEditor({ value, onDone }) {
  const [text, setText] = useState(toInput(value));
  const ref = useRef();
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const commit = () => onDone(parseBRL(text));
  return html`<div class="val inline-edit"><input ref=${ref} inputmode="decimal" value=${text} aria-label="Salário"
    onInput=${(e) => setText(e.currentTarget.value)}
    onKeyDown=${(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') onDone(null); }} onBlur=${commit} /></div>`;
}

// ---------------- Contas a pagar ----------------
function pickDefaultDay(items, today) {
  const days = [...new Set(items.map((i) => i.dueDay))].sort((a, b) => a - b);
  const unpaidFuture = items.filter((i) => !i.paid && i.dueDate >= today).sort((a, b) => a.dueDay - b.dueDay)[0];
  if (unpaidFuture) return unpaidFuture.dueDay;
  const unpaid = items.filter((i) => !i.paid).sort((a, b) => a.dueDay - b.dueDay)[0];
  if (unpaid) return unpaid.dueDay;
  return days[0];
}

function ContasCard({ m, md, M, dark }) {
  const items = md.payables(m.me.id);
  const days = [...new Set(items.map((i) => i.dueDay))].sort((a, b) => a - b);
  let sel = ui.selDay[M];
  if (!days.includes(sel)) sel = pickDefaultDay(items, m.today);
  const dayItems = items.filter((i) => i.dueDay === sel).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  const total = dayItems.reduce((s, i) => s + i.amount, 0);
  const paidCount = dayItems.filter((i) => i.paid).length;
  const due = dayItems[0]?.dueDate;
  const allPaid = dayItems.length && paidCount === dayItems.length;
  return html`<section class="card contas">
    <div class="card-title">Contas a pagar${sel ? html`<span class="sub"><i>•</i>dia ${String(sel).padStart(2, '0')}</span>` : null}</div>
    <${Illus} name="calendar" dark=${dark} />
    ${items.length ? html`
      <${Money} cents=${total} size="md" />
      <div class="meta">${allPaid ? html`<b class="green-t">tudo pago</b>` : due ? relDays(due, m.today) : ''} · <b>${paidCount} de ${dayItems.length} paga${dayItems.length > 1 ? 's' : ''}</b></div>
      <div class="days" role="tablist" aria-label="Dias de vencimento">
        ${days.map((d) => {
          const its = items.filter((i) => i.dueDay === d);
          const done = its.every((i) => i.paid);
          return html`<button role="tab" aria-selected=${d === sel} class=${`day-chip ${d === sel ? 'on' : ''} ${done && d !== sel ? 'done' : ''}`}
            onClick=${() => { ui.selDay[M] = d; setUI({}); }}>
            ${String(d).padStart(2, '0')}
            <span class="pips">${its.slice(0, 5).map(() => html`<i></i>`)}</span>
          </button>`;
        })}
      </div>
      <div class="pay-list">
        ${dayItems.map((it) => html`<div class=${`pay-row ${it.paid ? 'paid' : ''}`} key=${it.key}>
          <button class=${`check ${it.paid ? 'on' : ''}`} role="checkbox" aria-checked=${it.paid} aria-label=${`${it.paid ? 'Desmarcar' : 'Marcar'} ${it.payName} como paga`} onClick=${() => togglePaid(it, M)}><${Icon} name="check" /></button>
          <button class="name" onClick=${() => openItem(it, M)}>${it.payName}${it.installment ? html`<small>${it.installment.n}/${it.installment.total}</small>` : null}</button>
          <span class="v">${it.estimated ? html`<span class="est">≈</span>` : null}${brl(it.amount)}</span>
        </div>`)}
      </div>`
    : html`<div class="empty" style="margin-top:40px"><${Icon} name="calendar" />Nenhuma conta neste mês.<br/>
        <button class="linklike" onClick=${() => openModal(BillForm, { month: M })}>Adicionar conta</button></div>`}
  </section>`;
}

export function openItem(it, M) {
  if (it.kind === 'bill') openModal(BillForm, { bill: it.ref, month: M });
  else if (it.kind === 'statement') go('cartoes', { card: it.id });
}

// ---------------- Divisão da casa ----------------
function DivisaoCard({ m, md, M, dark }) {
  const me = m.me; const partner = m.partner;
  const total = md.houseTotal;
  const mine = md.paidBy[me.id] || 0;
  const theirs = partner ? md.paidBy[partner.id] || 0 : 0;
  const aPct = total ? (mine / total) * 100 : 50;
  const marker = total && partner ? (md.fair[me.id] / total) * 100 : 50;
  const st = md.settlement;
  return html`<section class="card divisao">
    <div class="card-title">Divisão da casa</div>
    <${Illus} name="scale" dark=${dark} />
    <div class="label first">Total das contas</div>
    <${Money} cents=${total} size="lg" />
    <div class="split-head">
      <div><div class="who"><${Dot} person=${me} />Você paga</div><div class="amt">${brl(mine)}</div></div>
      ${partner ? html`<div class="right"><div class="who">${partner.name} paga<${Dot} person=${partner} /></div><div class="amt">${brl(theirs)}</div></div>` : null}
    </div>
    <div class="split-bar" title=${partner ? `A linha marca a parte justa de cada um (${fmtPctBR(marker)} / ${fmtPctBR(100 - marker)})` : ''}>
      ${total ? html`
        ${mine > 0 ? html`<i class=${`a c-${me.color} ${theirs === 0 ? 'full' : ''}`} style=${`width:${aPct}%;background:var(--c-${me.color})`}>${aPct >= 12 ? fmtPctBR(aPct) : ''}</i>` : null}
        ${theirs > 0 ? html`<i class=${`b ${mine === 0 ? 'full' : ''}`} style=${`width:${100 - aPct}%;background:var(--c-${partner.color})`}>${100 - aPct >= 12 ? fmtPctBR(100 - aPct) : ''}</i>` : null}
        ${partner ? html`<span class="marker" style=${`left:${marker}%`}></span>` : null}`
      : html`<i class="a full" style="width:100%;background:var(--surface-2)"></i>`}
    </div>
    <div class="sub-title">Quem paga cada conta</div>
    <div class="who-list">
      ${md.houseItems.length ? md.houseItems.map((it) => {
        const payer = m.personById(it.payerId);
        return html`<button class="who-row" key=${it.key} onClick=${(e) => togglePopover(e.currentTarget, PayerMenu, { it, M }, { align: 'end', offset: -4 })}>
          <${Dot} person=${payer} /><span class="name">${it.name}</span><span class="v">${brl(it.amount)}</span></button>`;
      }) : html`<div class="empty"><${Icon} name="home" />Nenhuma conta da casa neste mês.<br/><button class="linklike" onClick=${() => openModal(BillForm, { month: M, scope: 'casa' })}>Adicionar conta da casa</button></div>`}
    </div>
    ${partner ? html`<div class="card-foot"><${SettlementFoot} m=${m} st=${st} M=${M} /></div>` : null}
  </section>`;
}

function PayerMenu({ it, M, close }) {
  const m = useModel();
  return html`<div style="width:230px">
    <div class="menu-head">Quem paga “${it.name}”?</div>
    ${m.persons.map((p) => html`<button class="menu-item" onClick=${() => { close(); if (p.id !== it.payerId) setPayer(it, p.id); }}>
      <${Avatar} person=${p} size="sm" /><span style="flex:1">${p.id === m.me.id ? 'Você' : p.name}</span>${p.id === it.payerId ? html`<${Icon} name="check" />` : null}</button>`)}
    <div class="menu-sep"></div>
    <button class="menu-item" onClick=${() => { close(); openItem(it, M); }}><${Icon} name="pencil" />${it.kind === 'statement' ? 'Ver fatura' : 'Editar conta'}</button>
  </div>`;
}

function SettlementFoot({ m, st, M }) {
  const me = m.me;
  if (!st) return null;
  if (st.done) {
    const d = st.done;
    return html`<span class="done-tag"><${Icon} name="circle-check" />Acerto de ${monthNameLower(M)} feito</span>
      <span class="txt muted">${brl(d.amount)}${d.amount !== st.amount && st.amount ? ` · mudou para ${brl(st.amount)}` : ''}</span>
      <button class="btn sm ghost" onClick=${() => unmarkSettlement(M)}>Desfazer</button>`;
  }
  if (!st.amount) {
    return html`<span class="done-tag"><${Icon} name="circle-check" />Tudo certo</span><span class="txt muted">cada um já paga a sua parte</span>`;
  }
  const from = m.personById(st.fromId); const to = m.personById(st.toId);
  const text = st.fromId === me.id
    ? html`Você devolve <b>${brl(st.amount)}</b> pra ${to.name} <span class="muted">no Pix</span>`
    : html`${from.name} te devolve <b>${brl(st.amount)}</b> <span class="muted">no Pix</span>`;
  return html`<span class="flow"><${Avatar} person=${from} size="sm" /><${Icon} name="arrow-right" /><${Avatar} person=${to} size="sm" /></span>
    <span class="txt">${text}</span>
    <button class="btn" onClick=${() => markSettlement(M, st)}>Marcar feito</button>`;
}

// ---------------- Cartões ----------------
function CartoesCard({ m, M, dark }) {
  const cards = m.visibleCards();
  const idx = Math.min(ui.cardIndex, Math.max(0, cards.length - 1));
  const card = cards[idx];
  const scroller = useRef();
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const child = el.children[idx];
    if (child) el.scrollTo({ left: child.offsetLeft - el.children[0].offsetLeft, behavior: 'smooth' });
  }, [idx, cards.length]);
  const amount = card ? m.statementAmount(card, M) : 0;
  const select = (i) => setUI({ cardIndex: Math.max(0, Math.min(cards.length - 1, i)) });
  return html`<section class="card cartoes">
    <div class="card-title">Cartões</div>
    <${Illus} name="card" dark=${dark} />
    <div class="label first">Fatura de ${monthNameLower(M)}</div>
    <${Money} cents=${amount} size="lg" />
    <div class="cartoes-actions">
      <button class="btn" onClick=${() => (card ? go('cartoes', { card: card.id }) : openModal(CardForm, {}))}>${card ? 'Ver fatura' : 'Adicionar cartão'}</button>
      <div class="round-nav">
        <button class="round-btn" aria-label="Cartão anterior" disabled=${idx <= 0} onClick=${() => select(idx - 1)}><${Icon} name="chevron-left" /></button>
        <button class="round-btn" aria-label="Próximo cartão" disabled=${idx >= cards.length - 1} onClick=${() => select(idx + 1)}><${Icon} name="chevron-right" /></button>
      </div>
    </div>
    <div class="carousel" ref=${scroller}>
      ${cards.map((c, i) => html`<${CardVisual} key=${c.id} card=${c} m=${m} M=${M} onClick=${() => (i === idx ? go('cartoes', { card: c.id }) : select(i))} />`)}
      ${!cards.length ? html`<button class="cc add" onClick=${() => openModal(CardForm, {})}><${Icon} name="plus" />Adicionar cartão</button>` : null}
    </div>
    <div class="section-k">Próximas faturas</div>
    <${InvoiceStrip} m=${m} card=${card} M=${M} />
  </section>`;
}

function InvoiceStrip({ m, card, M }) {
  const ref = useRef();
  const [size, setSize] = useState({ w: 0, h: 169 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight || 169 });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const W = size.w;
  const months = [M, addMonths(M, 1), addMonths(M, 2), addMonths(M, 3)];
  const vals = months.map((mm) => (card ? m.statementAmount(card, mm) : 0));
  const status = card ? m.statementStatus(card, M) : null;
  const H = size.h; const gap = 6;
  const bw = W ? (W - gap * 2) / 3 : 0;
  const cx = (i) => i * (bw + gap) + bw / 2;
  const vmax = Math.max(...vals.slice(0, 3), 1);
  const y = (v) => H * 0.802 - (v / vmax) * H * 0.453;
  const pts = vals.slice(0, 3).map((v, i) => [cx(i), y(v)]);
  // curva monotônica (como d3.curveMonotoneX): plana nos extremos, sem "barriga"
  const ext = [[-bw / 2, pts[0][1]], pts[0], pts[1], pts[2], [cx(3), pts[2][1]]];
  const monotone = (P) => {
    const n = P.length; const dx = []; const m = []; const t = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) { dx[i] = P[i + 1][0] - P[i][0]; m[i] = (P[i + 1][1] - P[i][1]) / dx[i]; }
    for (let i = 1; i < n - 1; i++) {
      if (m[i - 1] * m[i] <= 0) t[i] = 0;
      else { const w1 = 2 * dx[i] + dx[i - 1]; const w2 = dx[i] + 2 * dx[i - 1]; t[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i]); }
    }
    t[0] = m[0]; t[n - 1] = m[n - 2];
    const segs = [];
    for (let i = 0; i < n - 1; i++) {
      const h = dx[i] / 3;
      segs.push({ from: P[i], c1: [P[i][0] + h, P[i][1] + h * t[i]], c2: [P[i + 1][0] - h, P[i + 1][1] - h * t[i + 1]], to: P[i + 1] });
    }
    return segs;
  };
  const segs = monotone(ext);
  const f = (v) => v.toFixed(2);
  const pathOf = (list) => `M${f(list[0].from[0])},${f(list[0].from[1])}` + list.map((g) => `C${f(g.c1[0])},${f(g.c1[1])} ${f(g.c2[0])},${f(g.c2[1])} ${f(g.to[0])},${f(g.to[1])}`).join('');
  const d = pathOf(segs);
  const dSolid = pathOf(segs.slice(0, 1));
  const dDash = pathOf(segs.slice(1));
  const area = `${d} L${cx(3)},${H} L${-bw},${H} Z`;
  const labelOf = (mm) => monthShort(mm, parseYM(M).y);
  const pill = { aberta: 'Aberta', fechada: 'Fechada', paga: 'Paga', vencida: 'Vencida' }[status];
  return html`<div class="inv-strip" ref=${ref}>
    ${months.slice(0, 3).map((mm, i) => html`<button class=${`inv-box ${i === 0 ? 'sel' : ''}`} key=${mm}
        onClick=${() => card && go('cartoes', { card: card.id, m: mm })}>
      <span class="m">${labelOf(mm)}</span>
      ${i === 0 && pill ? html`<span class=${`pill ${status}`}>${pill}</span>` : null}
      <span class="val">${brl(vals[i])}</span>
    </button>`)}
    ${W ? html`<svg class="inv-chart" viewBox=${`0 0 ${W} ${H}`} width=${W} height=${H}>
      <defs>
        <linearGradient id="invfill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#3b6fe6" stop-opacity="0.26" />
          <stop offset="1" stop-color="#3b6fe6" stop-opacity="0.04" />
        </linearGradient>
        <clipPath id="invsel"><rect x="2" y="2" width=${bw - 4} height=${H - 4} rx="10" /></clipPath>
        <clipPath id="invall"><rect x="0" y="0" width=${W} height=${H} /></clipPath>
        <clipPath id="invrest"><rect x=${bw} y="0" width=${W - bw} height=${H} /></clipPath>
      </defs>
      <path d=${area} fill="url(#invfill)" clip-path="url(#invsel)" />
      <g clip-path="url(#invall)"><path d=${dDash} fill="none" stroke="#5b5b60" stroke-width="1.6" stroke-dasharray="4 3.2" /></g>
      <g clip-path="url(#invsel)"><path d=${dSolid} fill="none" stroke="#3567e0" stroke-width="2" /></g>
      ${pts.slice(0, 3).map((p, i) => html`<circle cx=${p[0]} cy=${p[1]} r=${i === 0 ? 5.6 : 5} fill="var(--surface)" stroke=${i === 0 ? '#3567e0' : '#5b5b60'} stroke-width=${i === 0 ? 2.4 : 2} />`)}
    </svg>` : null}
  </div>`;
}

// ---------------- Moradia ----------------
function MoradiaCard({ m, md, M, dark }) {
  const mode = ui.moradiaMode === 'casal' && m.partner ? 'casal' : 'meu';
  const data = md.moradia(m.me.id, mode);
  const ref = m.settings.housingRef || 30;
  const max = m.settings.housingMax || 60;
  const p = Math.round(data.pct);
  const tone = data.pct <= ref ? '' : data.pct <= ref + 10 ? 'warn' : 'bad';
  return html`<section class="card moradia">
    <div class="card-title">Moradia</div>
    <${Illus} name="house" dark=${dark} />
    <div class="label first">${mode === 'casal' ? 'Quanto vocês gastam pra morar' : 'Quanto você gasta pra morar'}</div>
    <${Money} cents=${data.total} size="lg" />
    <div class="status">
      <span class=${`ok ${tone}`}><${Icon} name=${tone ? 'alert-triangle' : 'check'} />${data.income ? `${p}% ${mode === 'casal' ? 'da renda do casal' : 'do salário'}` : 'sem renda definida'}</span>
      <span class="ref">referência: até ${ref}%</span>
    </div>
    ${m.partner ? html`<div class="seg" role="tablist">
      <button role="tab" class=${mode === 'meu' ? 'on' : ''} onClick=${() => setUI({ moradiaMode: 'meu' })}>Só meu salário</button>
      <button role="tab" class=${mode === 'casal' ? 'on' : ''} onClick=${() => setUI({ moradiaMode: 'casal' })}>Salário do casal</button>
    </div>` : null}
    <div class="gauge" role="img" aria-label=${`${p}% de ${max}%`}>
      <div class=${`fill ${tone}`} style=${`width:${Math.min(100, (data.pct / max) * 100)}%`}></div>
      <span class="mk" style=${`left:${(ref / max) * 100}%`}><span>${ref}%</span></span>
    </div>
    <div class="gauge-scale"><span>0%</span><span>${max}% ${mode === 'casal' ? 'da renda' : 'do salário'}</span></div>
    <div class="sub-title">O que entra na conta</div>
    <div class="tiles">
      ${data.items.map((it) => html`<button class="tile" key=${it.key} onClick=${() => openItem(it, M)}>
        <span class="ti"><${Icon} name=${it.icon} /></span>
        <div><div class="tl">${it.name}</div><div class="tv">${it.estimated ? html`<span class="est">≈</span>` : null}${brl(it.value)}</div></div>
      </button>`)}
    </div>
    ${!data.items.length ? html`<div class="empty">Nenhuma conta de moradia neste mês.</div>` : null}
  </section>`;
}

// ---------------- Gastos por categoria (planejado × real) ----------------
const diffText = (d) => (d < 0 ? `− ${brl(-d)}` : brl(d));

function CategoriasCard({ m, M }) {
  const mode = ui.catMode === 'casal' && m.partner ? 'casal' : 'meu';
  const rep = m.categoryReport(M, { pid: m.me.id, mode });
  const t = rep.totals;
  const has = rep.hasBudgets;
  const over = has && t.diff < 0;
  const top = Math.max(1, ...rep.rows.map((r) => r.real));
  const edit = () => openModal(BudgetForm, { month: M });
  const fill = has ? Math.min(100, t.planned ? (t.real / t.planned) * 100 : 100) : 0;
  const overs = has ? rep.rows.filter((r) => r.diff < 0).sort((a, b) => a.diff - b.diff) : [];
  return html`<section class="card categorias">
    <div class="cat-side">
      <div class="card-title">Gastos por categoria</div>
      <div class="label first">${mode === 'casal' ? 'O que vocês gastaram' : 'O que você gastou'} em ${monthNameLower(M)}</div>
      <${Money} cents=${t.real} size="lg" />
      ${has ? html`<div class="status">
          <span class=${`ok ${over ? 'bad' : ''}`}><${Icon} name=${over ? 'alert-triangle' : 'check'} />${over ? `${brl(-t.diff)} acima do planejado` : `sobram ${brl(t.diff)}`}</span>
          <span class="ref">de ${brl(t.planned)} planejados</span>
        </div>
        <div class="gauge cat-gauge" role="img" aria-label=${`${Math.round((t.real / (t.planned || 1)) * 100)}% do planejado`}>
          <div class=${`fill ${over ? 'bad' : ''}`} style=${`width:${fill}%`}></div>
        </div>`
      : html`<div class="status"><span class="ref">Defina quanto planeja gastar em cada categoria para comparar.</span></div>`}
      ${m.partner ? html`<div class="seg" role="tablist">
        <button role="tab" class=${mode === 'meu' ? 'on' : ''} onClick=${() => setUI({ catMode: 'meu' })}>Meus gastos</button>
        <button role="tab" class=${mode === 'casal' ? 'on' : ''} onClick=${() => setUI({ catMode: 'casal' })}>Do casal</button>
      </div>` : null}
      <button class="btn cat-edit" onClick=${edit}><${Icon} name="target" />${has ? 'Editar planejado' : 'Definir planejado'}</button>
      ${has ? html`<div class="cat-alerts">
        <div class="sub-title">${overs.length ? 'Acima do planejado' : 'Dentro do planejado'}</div>
        ${overs.length ? html`<div class="who-list">${overs.slice(0, 5).map((r) => html`<button class="who-row" key=${r.id} onClick=${() => openModal(CategoryDetail, { id: r.id, M, mode })}>
            <${Icon} name=${r.icon} class="ci-sm" /><span class="name">${r.label}</span><span class="v red-t">${diffText(r.diff)}</span></button>`)}</div>`
        : html`<div class="cat-ok"><${Icon} name="circle-check" />Nenhuma categoria passou do planejado em ${monthNameLower(M)}.</div>`}
      </div>` : null}
      <p class="cat-note">${mode === 'meu' ? 'Contas e cartões da casa entram pela sua parte. ' : ''}Compras no cartão contam no mês ${rep.basis === 'fatura' ? 'da fatura' : 'em que foram feitas (parceladas: uma parcela por mês)'}.</p>
    </div>
    <div class="cat-main">
      ${rep.rows.length ? html`<div class="cat-table" role="table">
        <div class="cat-row cat-th" role="row">
          <span></span><span>Categoria</span><span class="num pl">Planejado</span><span class="num">Real</span><span class="num">Diferença</span>
        </div>
        ${rep.rows.map((r) => {
          const pctUsed = r.planned ? (r.real / r.planned) * 100 : has ? 100 : (r.real / top) * 100;
          const bad = has && r.diff < 0;
          return html`<button class="cat-row" role="row" key=${r.id} onClick=${() => openModal(CategoryDetail, { id: r.id, M, mode })}>
            <span class="ci"><${Icon} name=${r.icon} /></span>
            <span class="cn"><span class="t">${r.label}</span><span class="bar"><i class=${bad ? 'bad' : has ? '' : 'plain'} style=${`width:${Math.max(r.real ? 2 : 0, Math.min(100, pctUsed))}%`}></i></span></span>
            <span class="num pl">${r.planned ? brl(r.planned) : html`<span class="muted">—</span>`}</span>
            <span class="num re">${brl(r.real)}${r.planned ? html`<small>de ${brl(r.planned)}</small>` : null}</span>
            <span class=${`num df ${bad ? 'neg' : ''}`}>${has ? diffText(r.diff) : html`<span class="muted">—</span>`}</span>
          </button>`;
        })}
        <div class="cat-row cat-tf" role="row">
          <span></span><span>Total</span><span class="num pl">${has ? brl(t.planned) : '—'}</span><span class="num re">${brl(t.real)}</span>
          <span class=${`num df ${over ? 'neg' : has ? 'pos' : ''}`}>${has ? diffText(t.diff) : '—'}</span>
        </div>
      </div>` : html`<div class="empty"><${Icon} name="chart-pie" />Nenhum gasto em ${monthNameLower(M)} ainda.<br/>Contas, compras no cartão e gastos lançados aparecem aqui por categoria.</div>`}
      ${has && rep.missing.length ? html`<div class="note-box mt12">${rep.missing.map((p) => p.name).join(' e ')} ainda não definiu o planejado — o total planejado do casal conta só o de quem definiu.</div>` : null}
    </div>
  </section>`;
}

const KIND_ICON = { conta: 'receipt', cartao: 'credit-card', fatura: 'credit-card', gasto: 'shopping-bag', aporte: 'pig' };

function CategoryDetail({ id, M, mode, close }) {
  const m = useModel();
  const rep = m.categoryReport(M, { pid: m.me.id, mode });
  const r = rep.rows.find((x) => x.id === id) || { id, label: '', items: [], planned: 0, real: 0, diff: 0 };
  const who = (pid) => (mode === 'casal' && pid ? ` · ${pid === m.me.id ? 'você' : m.personById(pid)?.name || ''}` : '');
  const sub = (it) => {
    if (it.kind === 'conta') return `${it.ref.scope === 'casa' ? (it.part ? `conta da casa · sua parte de ${brl(it.full)}` : 'conta da casa') : 'conta pessoal'}${who(it.personId)}`;
    if (it.kind === 'cartao') return `${it.card} · ${fmtDM(it.date)}${it.inst ? ` · ${it.inst === 'assinatura' ? 'assinatura' : `parcela ${it.inst}`}` : ''}${it.part ? ' · sua parte' : ''}`;
    if (it.kind === 'fatura') return `${it.card} · valor da fatura sem as compras detalhadas`;
    if (it.kind === 'gasto') return `gasto avulso · ${fmtDM(it.date)}${who(it.personId)}${it.ref.via ? ` · via ${it.ref.via}` : ''}`;
    return `aporte na reserva · ${fmtDM(it.date)}${who(it.personId)}`;
  };
  const open = (it) => {
    if (it.kind === 'conta') openModal(BillForm, { bill: it.ref, month: M });
    else if (it.kind === 'cartao') openModal(PurchaseForm, { purchase: it.ref, month: M });
    else if (it.kind === 'gasto') openModal(EntryForm, { entry: it.ref });
    else if (it.kind === 'aporte') openModal(MovementForm, { movement: it.ref });
    else { close(); go('cartoes', { card: it.ref.id }); }
  };
  const c = (CATEGORIES_BY_ID[id] || {});
  return html`<${Modal} title=${`${c.label || r.label} em ${monthNameLower(M)}`} icon=${c.icon || 'dots'} close=${close}
      foot=${html`<button class="btn left" onClick=${() => openModal(BudgetForm, { month: M })}><${Icon} name="target" />Editar planejado</button><button class="btn primary" onClick=${close}>Fechar</button>`}>
    <div class="cat-kpis">
      <div><div class="label">Planejado</div><div class="v">${r.planned ? brl(r.planned) : '—'}</div></div>
      <div><div class="label">Real</div><div class="v">${brl(r.real)}</div></div>
      <div><div class="label">Diferença</div><div class=${`v ${rep.hasBudgets && r.diff < 0 ? 'red-t' : ''}`}>${rep.hasBudgets ? diffText(r.diff) : '—'}</div></div>
    </div>
    ${r.items.length ? html`<div class="cat-items">${r.items.map((it, i) => html`<button class="list-row" key=${i} onClick=${() => open(it)}>
        <span class="li gray"><${Icon} name=${KIND_ICON[it.kind] || 'dots'} /></span>
        <div class="lt"><div class="t">${it.name}</div><div class="s">${sub(it)}</div></div>
        <div class="amt">${brl(it.amount)}</div>
      </button>`)}</div>`
    : html`<div class="empty">Nada lançado nesta categoria em ${monthNameLower(M)}.</div>`}
    <p class="hint muted" style="font-size:11px;margin:10px 0 0">Toque num item para editar ou trocar a categoria.</p>
  <//>`;
}

// ---------------- Obra ----------------
function ObraCard({ m, bill, M, dark }) {
  const value = valueAt(bill, M);
  const real = hasOverride(bill, M);
  const est = !!bill.estimated && !real;
  const o = bill.obra || {};
  const due = dateIn(M, bill.dueDay || 1);
  // histórico: últimos meses (antes do controle vem de obra.history)
  const months = [];
  for (let k = 6; k >= 0; k--) months.push(addMonths(M, -k));
  const series = months.map((mm) => {
    let v = null; let kind = 'real';
    if (o.history?.[mm] != null) v = o.history[mm];
    if (occurs(bill, mm)) { v = valueAt(bill, mm); kind = hasOverride(bill, mm) || !bill.estimated ? 'real' : 'est'; }
    return { mm, v, kind };
  }).filter((x) => x.v != null);
  const vmax = Math.max(...series.map((x) => x.v), 1);
  const prog = Math.max(0, Math.min(100, o.progress ?? 0));
  return html`<section class="card obra">
    <div class="card-title">Obra (${bill.name})</div>
    <${Illus} name="hardhat" dark=${dark} />
    <div class="obra-amount">
      <${Money} cents=${value} size="sm" approx=${est} />
      ${est ? html`<span class="pill-est">estimado</span>` : html`<span class="pill-real">valor real</span>`}
    </div>
    <div class="sub">${o.kind || 'juros de obra'} de ${monthNameLower(M)}, débito ${o.bank ? `na ${o.bank} ` : ''}dia ${String(bill.dueDay || 1).padStart(2, '0')}</div>
    <div class="obra-body">
      <div class="obra-chart" role="img" aria-label="Histórico dos juros de obra">
        ${series.map((x) => html`<div class="col" key=${x.mm}>
          <div class=${`bar ${x.mm === M ? (x.kind === 'est' ? 'cur' : 'real') : 'past'}`} style=${`height:${Math.max(8, (x.v / vmax) * 84)}px`}>
            ${x.mm === M || x === series[0] ? html`<span>${brl(x.v)}</span>` : null}
          </div>
          <span class="mo">${monthShort(x.mm, parseYM(M).y)}</span>
        </div>`)}
      </div>
      <div class="obra-side">
        <div>
          <div class="kv"><span class="k">Andamento da obra</span><span class="vv">${prog}%</span></div>
          <div class="progress"><i style=${`width:${prog}%`}></i></div>
        </div>
        ${o.delivery ? html`<div class="kv"><span class="k">Entrega prevista</span><span class="vv">${monthTiny(o.delivery)}</span></div>` : null}
        <div class="kv"><span class="k">Quem paga</span><span class="vv">${bill.payerId === m.me.id ? 'Você' : m.personById(bill.payerId)?.name || '—'} · ${fmtDM(due)}</span></div>
        <div class="obra-actions">
          <button class="btn" onClick=${() => openModal(ObraActualForm, { bill, month: M })}><${Icon} name="pencil" />${real ? 'Corrigir valor real' : 'Lançar valor real'}</button>
          <button class="btn ghost" onClick=${() => openModal(ObraForm, { bill })}>Editar obra</button>
        </div>
      </div>
    </div>
  </section>`;
}
