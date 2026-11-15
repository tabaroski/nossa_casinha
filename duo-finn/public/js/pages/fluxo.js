// Fluxo de caixa: tudo que entra e sai no mês, dia a dia, com saldo acumulado
import { html, useState } from '../vendor/preact-htm.js';
import { Icon, Avatar, openModal } from '../ui/core.js';
import { useModel, useUI, setUI, go, viewMonth, ui } from '../app/state.js';
import { brl } from '../lib/money.js';
import { addMonths, monthNameLower, monthShort, parseYM, dateIn, dayOf, WEEKDAYS_SHORT, weekday, monthLabel } from '../lib/dates.js';
import { togglePaid, markSettlement, unmarkSettlement } from '../app/actions.js';
import { EntryForm, BillForm } from '../app/forms.js';
import { openItem } from './dashboard.js';
import { CATEGORY } from '../data/model.js';

function buildFlow(m, M, who) {
  const md = m.month(M);
  const people = who === 'casal' ? m.persons : [m.me];
  const rows = [];
  for (const p of people) {
    for (const inc of md.incomeItems(p.id)) {
      rows.push({ key: `in:${inc.key}:${p.id}`, date: inc.date, kind: inc.kind === 'income' ? 'renda' : 'receita', name: inc.name, amount: inc.amount, sign: 1, person: p, ref: inc.ref });
    }
  }
  const items = who === 'casal'
    ? [...md.houseItems, ...m.persons.flatMap((p) => md.personalItems(p.id))]
    : md.payables(m.me.id);
  for (const it of items) {
    const person = m.personById(it.scope === 'casa' ? it.payerId : it.ownerId);
    rows.push({ key: `out:${it.key}`, date: it.dueDate, kind: 'conta', name: it.payName, amount: it.amount, sign: -1, item: it, person, estimated: it.estimated });
  }
  for (const e of m.entries) {
    if (e.kind !== 'despesa' || e.date.slice(0, 7) !== M) continue;
    if (who !== 'casal' && e.personId !== m.me.id) continue;
    rows.push({ key: `e:${e.id}`, date: e.date, kind: 'gasto', name: e.description, amount: e.amount, sign: -1, entry: e, person: m.personById(e.personId), category: e.category });
  }
  // acerto entre o casal (só na visão individual: na do casal o dinheiro só muda de mão)
  const st = md.settlement;
  if (who !== 'casal' && st && st.amount > 0) {
    const receive = st.toId === m.me.id;
    const other = m.personById(receive ? st.fromId : st.toId);
    rows.push({ key: 'acerto', date: st.done?.at ? st.done.at.slice(0, 10) : dateIn(M, 28), kind: 'acerto', name: receive ? `${other.name} te devolve (acerto da casa)` : `Você devolve pra ${other.name} (acerto da casa)`, amount: st.amount, sign: receive ? 1 : -1, settlement: st, person: other });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || b.sign - a.sign || b.amount - a.amount);
  // orçamento do dia a dia ainda não gasto
  let budget = 0; let spent = 0;
  for (const p of people) { budget += md.diaADiaBudget(p.id); spent += md.diaADiaSpent(p.id); }
  return { rows, budget, spent, md };
}

export function FluxoPage() {
  const m = useModel();
  useUI();
  const M = viewMonth(m);
  const [who, setWho] = useState(ui.fluxoWho || 'voce');
  if (!m.me) return null;
  const view = m.partner ? who : 'voce';
  const { rows, budget, spent } = buildFlow(m, M, view);
  const entradas = rows.filter((r) => r.sign > 0).reduce((s, r) => s + r.amount, 0);
  const contas = rows.filter((r) => r.sign < 0 && r.kind !== 'gasto').reduce((s, r) => s + r.amount, 0);
  const restante = Math.max(0, budget - spent);
  const saidas = contas + spent + restante;
  const saldo = entradas - saidas;
  const pagas = rows.filter((r) => r.kind === 'conta' && r.item.paid).reduce((s, r) => s + r.amount, 0);
  const totalContas = rows.filter((r) => r.kind === 'conta').reduce((s, r) => s + r.amount, 0);

  const groups = [];
  let running = 0;
  for (const r of rows) {
    running += r.sign * r.amount;
    const g = groups[groups.length - 1];
    if (g && g.date === r.date) { g.rows.push(r); g.balance = running; } else groups.push({ date: r.date, rows: [r], balance: running });
  }
  const setView = (v) => { ui.fluxoWho = v; setWho(v); };
  return html`<div>
    <div class="page-head">
      <div><h1>Fluxo de caixa</h1><p>Tudo que entra e sai em ${monthNameLower(M)}${view === 'casal' ? ', somando os dois' : ''}.</p></div>
      <div class="actions">
        ${m.partner ? html`<div class="tabs"><button class=${view === 'voce' ? 'on' : ''} onClick=${() => setView('voce')}>Você</button><button class=${view === 'casal' ? 'on' : ''} onClick=${() => setView('casal')}>Casal</button></div>` : null}
        <button class="btn" onClick=${() => openModal(EntryForm, { kind: 'receita', month: M })}><${Icon} name="plus" />Receita</button>
        <button class="btn primary" onClick=${() => openModal(EntryForm, { kind: 'despesa', month: M })}><${Icon} name="plus" />Gasto</button>
      </div>
    </div>
    <div class="grid-3">
      <div class="card stat"><div class="label">Entradas</div><div class="big green">${brl(entradas)}</div><div class="foot">${view === 'casal' ? 'renda dos dois' : 'salário, extras e acerto'}</div></div>
      <div class="card stat"><div class="label">Saídas previstas</div><div class="big">${brl(saidas)}</div><div class="foot">contas ${brl(contas)} · dia a dia ${brl(spent + restante)}</div></div>
      <div class="card stat"><div class="label">${saldo >= 0 ? 'Sobra prevista' : 'Falta prevista'}</div><div class=${`big ${saldo >= 0 ? 'green' : 'red'}`}>${brl(Math.abs(saldo))}</div>
        <div class="foot">${totalContas ? `${Math.round((pagas / totalContas) * 100)}% das contas já pagas` : 'sem contas no mês'}</div></div>
    </div>
    <div class="grid-21 mt16">
      <div class="card">
        <div class="card-head"><h3>Dia a dia de ${monthNameLower(M)}</h3><div class="right muted" style="font-size:11.5px">saldo acumulado</div></div>
        ${groups.length ? groups.map((g) => html`<div class="day-group" key=${g.date}>
          <h4><span>${String(dayOf(g.date)).padStart(2, '0')} · ${WEEKDAYS_SHORT[weekday(g.date)]}${g.date.slice(0, 7) !== M ? ` (${g.date.slice(8)}/${g.date.slice(5, 7)})` : ''}</span><span class=${g.balance < 0 ? 'red-t' : ''}>${brl(g.balance)}</span></h4>
          ${g.rows.map((r) => html`<${FlowRow} key=${r.key} r=${r} M=${M} m=${m} casal=${view === 'casal'} />`)}
        </div>`) : html`<div class="empty"><${Icon} name="list" />Nada lançado neste mês.</div>`}
        ${budget ? html`<div class="day-group"><h4><span>Ao longo do mês</span><span></span></h4>
          <div class="list-row"><span class="li gray"><${Icon} name="shopping-bag" /></span>
            <div class="lt"><div class="t">Dia a dia (orçamento)</div><div class="s">${brl(spent)} gastos de ${brl(budget)} · ${restante ? `${brl(restante)} ainda reservados` : spent > budget ? `${brl(spent - budget)} acima do previsto` : 'orçamento usado'}</div>
              <div class="big-progress mt8" style="height:6px"><i style=${`width:${Math.min(100, budget ? (spent / budget) * 100 : 0)}%;background:${spent > budget ? 'var(--red)' : 'var(--blue)'}`}></i></div></div>
            <div class="amt red">− ${brl(restante)}<small>restante</small></div>
          </div></div>` : null}
      </div>
      <div class="stack">
        <${Projection} m=${m} M=${M} view=${view} />
        <${Categories} m=${m} rows=${rows} />
      </div>
    </div>
  </div>`;
}

function FlowRow({ r, M, m, casal }) {
  const icon = r.kind === 'renda' ? 'cash' : r.kind === 'receita' ? 'sparkles' : r.kind === 'acerto' ? 'arrows-exchange' : r.kind === 'gasto' ? (CATEGORY[r.category]?.icon || 'shopping-bag') : r.item?.icon || 'receipt';
  const tone = r.sign > 0 ? 'green' : r.kind === 'gasto' ? 'gray' : '';
  const sub = [];
  if (r.kind === 'conta') {
    sub.push(r.item.scope === 'casa' ? html`<span class="tag blue">casa</span>` : html`<span class="tag">pessoal</span>`);
    if (r.item.installment) sub.push(html`<span>${r.item.installment.n}/${r.item.installment.total}</span>`);
    if (r.item.paid) sub.push(html`<span class="tag green"><${Icon} name="check" size="10" />paga</span>`);
  }
  if (r.kind === 'gasto') sub.push(html`<span>${CATEGORY[r.category]?.label || 'Gasto'}</span>`);
  if (r.kind === 'renda') sub.push(html`<span>renda fixa</span>`);
  if (r.kind === 'receita') sub.push(html`<span>receita extra</span>`);
  if (r.kind === 'acerto') sub.push(r.settlement.done ? html`<span class="tag green">feito</span>` : html`<span class="tag amber">pendente</span>`);
  if (casal && r.person) sub.unshift(html`<${Avatar} person=${r.person} size="xs" />`);
  const click = () => {
    if (r.kind === 'conta') openItem(r.item, M);
    else if (r.entry) openModal(EntryForm, { entry: r.entry });
    else if (r.kind === 'renda' || r.kind === 'receita') r.ref?.type === 'entry' ? openModal(EntryForm, { entry: r.ref }) : go('renda');
  };
  return html`<div class="list-row">
    ${r.kind === 'conta'
      ? html`<button class=${`check ${r.item.paid ? 'on' : ''}`} style="margin:0 8.5px" role="checkbox" aria-checked=${r.item.paid} aria-label="Marcar como paga" onClick=${() => togglePaid(r.item, M)}><${Icon} name="check" /></button>`
      : html`<span class=${`li ${tone}`}><${Icon} name=${icon} /></span>`}
    <button class="lt" style="text-align:left" onClick=${click}><div class="t">${r.name}</div><div class="s">${sub}</div></button>
    ${r.kind === 'acerto' ? (r.settlement.done
      ? html`<button class="btn sm ghost row-act" onClick=${() => unmarkSettlement(M)}>Desfazer</button>`
      : html`<button class="btn sm row-act" onClick=${() => markSettlement(M, r.settlement)}>Marcar feito</button>`) : null}
    <div class=${`amt ${r.sign > 0 ? 'green' : ''}`}>${r.sign > 0 ? '+ ' : '− '}${r.estimated ? '≈ ' : ''}${brl(r.amount)}</div>
  </div>`;
}

function Projection({ m, M, view }) {
  const start = m.settings.startMonth;
  let first = addMonths(M, -2);
  if (first < start) first = start;
  const months = Array.from({ length: 8 }, (_, i) => addMonths(first, i));
  const data = months.map((mm) => {
    const md = m.month(mm);
    if (view === 'casal') {
      const renda = m.persons.reduce((s, p) => s + md.renda(p.id), 0);
      const out = md.houseTotal + m.persons.reduce((s, p) => s + md.personalItems(p.id).reduce((a, i) => a + i.amount, 0) + Math.max(md.diaADiaSpent(p.id), md.diaADiaBudget(p.id)), 0);
      return { mm, renda, out, sobra: renda - out };
    }
    const s = md.saldo(m.me.id);
    return { mm, renda: s.renda, out: s.casa + s.pessoais + s.dia, sobra: s.sobra };
  });
  const max = Math.max(1, ...data.map((d) => Math.max(d.renda, d.out)));
  const W = 320; const H = 150; const bw = W / data.length;
  const y = (v) => H - (v / max) * (H - 18);
  return html`<div class="card">
    <div class="card-head"><h3>Próximos meses</h3><div class="right flex" style="font-size:10.5px;gap:10px"><span class="flex" style="gap:4px"><i class="dot" style="background:#86efac"></i>entra</span><span class="flex" style="gap:4px"><i class="dot"></i>sai</span></div></div>
    <svg class="chart" viewBox=${`0 0 ${W} ${H + 18}`} role="img" aria-label="Entradas e saídas por mês">
      ${data.map((d, i) => {
        const x = i * bw;
        const on = d.mm === M;
        return html`<g key=${d.mm} style="cursor:pointer" onClick=${() => setUI({ month: d.mm })}>
          <rect x=${x + 2} y="0" width=${bw - 4} height=${H + 18} fill=${on ? 'var(--surface-2)' : 'transparent'} rx="6" />
          <rect x=${x + bw / 2 - 11} y=${y(d.renda)} width="10" height=${H - y(d.renda)} rx="3" fill="#86efac" />
          <rect x=${x + bw / 2 + 1} y=${y(d.out)} width="10" height=${H - y(d.out)} rx="3" fill="var(--blue)" />
          <text x=${x + bw / 2} y=${H + 13} text-anchor="middle" style=${on ? 'font-weight:700;fill:var(--text)' : ''}>${monthShort(d.mm, parseYM(M).y)}</text>
        </g>`;
      })}
    </svg>
    <div class="mt12">${data.slice(0, 6).map((d) => html`<div class="kv" style="padding:4px 0"><span class="k">${monthLabel(d.mm)}</span><span class=${`vv ${d.sobra < 0 ? 'red-t' : 'green-t'}`}>${d.sobra < 0 ? '− ' : ''}${brl(Math.abs(d.sobra))}</span></div>`)}</div>
  </div>`;
}

function Categories({ m, rows }) {
  const by = new Map();
  for (const r of rows) {
    if (r.sign > 0 || r.kind === 'acerto') continue;
    const cat = r.kind === 'gasto' ? r.category : r.item?.category || 'outros';
    by.set(cat, (by.get(cat) || 0) + r.amount);
  }
  const list = [...by.entries()].sort((a, b) => b[1] - a[1]);
  const total = list.reduce((s, x) => s + x[1], 0);
  if (!list.length) return null;
  return html`<div class="card"><div class="card-head"><h3>Para onde vai</h3></div>
    ${list.map(([cat, v]) => html`<div style="margin-bottom:10px">
      <div class="kv"><span class="flex" style="gap:6px"><${Icon} name=${CATEGORY[cat]?.icon || 'dots'} size="14" />${CATEGORY[cat]?.label || cat}</span><span class="vv">${brl(v)}</span></div>
      <div class="big-progress mt8" style="height:6px"><i style=${`width:${(v / total) * 100}%;background:var(--blue)`}></i></div>
    </div>`)}
  </div>`;
}
