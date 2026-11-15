// Nossa reserva: saldo, meta, aportes automáticos (conta "Reserva" paga) e movimentações
import { html, useState } from '../vendor/preact-htm.js';
import { Icon, Avatar, openModal, Modal, MoneyInput, Field } from '../ui/core.js';
import { useModel, useUI, viewMonth } from '../app/state.js';
import { brl } from '../lib/money.js';
import { addMonths, monthTiny, fmtDMY, monthRange, currentMonth, monthLabel } from '../lib/dates.js';
import { saveReserve } from '../app/actions.js';
import { MovementForm, BillForm } from '../app/forms.js';

export function ReservaPage() {
  const m = useModel();
  useUI();
  const M = viewMonth(m);
  if (!m.me) return null;
  const r = m.reserveInfo(M);
  const goal = r.goal || 0;
  const pct = goal ? Math.min(100, (r.balance / goal) * 100) : 0;
  const falta = Math.max(0, goal - r.balance);
  const months = r.planned > 0 && falta > 0 ? Math.ceil(falta / r.planned) : null;
  const reserveBills = m.bills.filter((b) => b.category === 'reserva');
  // série dos últimos 12 meses
  const end = currentMonth() > M ? currentMonth() : M;
  const start = addMonths(end, -11) < (r.since || end) ? (r.since || end) : addMonths(end, -11);
  const series = monthRange(start, end).map((mm) => ({ mm, v: r.balanceAt(mm) }));
  return html`<div>
    <div class="page-head">
      <div><h1>${r.name || 'Nossa reserva'}</h1><p>Quanto vocês já guardaram e quanto falta para a meta.</p></div>
      <div class="actions">
        <button class="btn" onClick=${() => openModal(ReserveForm, { r })}><${Icon} name="target" />Meta e saldo inicial</button>
        <button class="btn primary" onClick=${() => openModal(MovementForm, {})}><${Icon} name="plus" />Movimentar</button>
      </div>
    </div>
    <div class="grid-3">
      <div class="card stat"><div class="label">Saldo atual</div><div class="big">${brl(r.balance)}</div><div class="foot">inclui o saldo inicial de ${brl(r.initialBalance || 0)}</div></div>
      <div class="card stat"><div class="label">Meta</div><div class="big">${goal ? brl(goal) : '—'}</div>
        <div class="big-progress mt8" style="height:8px"><i style=${`width:${pct}%`}></i></div>
        <div class="foot">${goal ? (falta ? `faltam ${brl(falta)} · ${Math.round(pct)}%` : 'meta atingida! 🎉') : 'defina uma meta'}</div></div>
      <div class="card stat"><div class="label">Aporte previsto em ${monthTiny(M)}</div><div class="big">${brl(r.planned)}</div>
        <div class="foot">${months ? `meta em ~${months} ${months === 1 ? 'mês' : 'meses'} (${monthLabel(addMonths(M, months))})` : r.planned ? '' : 'crie uma conta “Reserva” para aportar todo mês'}</div></div>
    </div>
    <div class="grid-21 mt16">
      <div class="card">
        <div class="card-head"><h3>Movimentações</h3></div>
        ${r.movements.length ? r.movements.map((x) => {
          const sign = x.kind === 'resgate' ? -1 : 1;
          const label = x.kind === 'resgate' ? 'Resgate' : x.kind === 'rendimento' ? 'Rendimento' : 'Aporte';
          return html`<div class="list-row" key=${x.key}>
            <span class=${`li ${sign > 0 ? 'green' : 'red'}`}><${Icon} name=${x.kind === 'rendimento' ? 'trending-up' : sign > 0 ? 'arrow-down-left' : 'arrow-up-right'} /></span>
            <button class="lt" style="text-align:left" disabled=${x.auto} onClick=${() => !x.auto && openModal(MovementForm, { movement: x.ref })}>
              <div class="t">${label}${x.note ? ` · ${x.note}` : ''}</div>
              <div class="s"><span>${fmtDMY(x.date)}</span>${x.auto ? html`<span class="tag blue">conta paga em ${monthTiny(x.month)}</span>` : null}
                ${m.partner && x.personId ? html`<${Avatar} person=${m.personById(x.personId)} size="xs" />` : null}</div>
            </button>
            <div class=${`amt ${sign > 0 ? 'green' : 'red'}`}>${sign > 0 ? '+ ' : '− '}${brl(x.amount)}</div>
          </div>`;
        }) : html`<div class="empty"><${Icon} name="pig" />Nenhuma movimentação ainda.<br/>Os aportes entram sozinhos quando a conta “Reserva” é marcada como paga.</div>`}
      </div>
      <div class="stack">
        <div class="card">
          <div class="card-head"><h3>Evolução</h3></div>
          <${Line} series=${series} goal=${goal} />
        </div>
        <div class="card">
          <div class="card-head"><h3>Aportes mensais</h3><div class="right"><button class="btn sm" onClick=${() => openModal(BillForm, { month: M, scope: 'casa' })}><${Icon} name="plus" />Nova</button></div></div>
          ${reserveBills.length ? reserveBills.map((b) => html`<button class="kv" style="width:100%;padding:7px 0" onClick=${() => openModal(BillForm, { bill: b, month: M })}>
            <span class="k">${b.name}</span><span class="vv">${brl(b.amounts?.[b.amounts.length - 1]?.value || 0)}/mês</span></button>`)
          : html`<p class="muted" style="margin:0;font-size:12px">Crie uma conta na categoria “Reserva” — quando ela for marcada como paga, o valor entra aqui.</p>`}
        </div>
      </div>
    </div>
  </div>`;
}

function Line({ series, goal }) {
  if (series.length < 2) return html`<p class="muted" style="margin:0;font-size:12px">O gráfico aparece a partir do segundo mês.</p>`;
  const W = 320; const H = 140;
  const max = Math.max(goal || 0, ...series.map((s) => s.v), 1);
  const min = Math.min(0, ...series.map((s) => s.v));
  const x = (i) => (i / (series.length - 1)) * (W - 10) + 5;
  const y = (v) => H - 6 - ((v - min) / (max - min)) * (H - 20);
  const d = series.map((s, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(s.v).toFixed(1)}`).join('');
  return html`<svg class="chart" viewBox=${`0 0 ${W} ${H + 16}`} role="img" aria-label="Evolução do saldo">
    <defs><linearGradient id="rfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16a34a" stop-opacity=".25" /><stop offset="1" stop-color="#16a34a" stop-opacity="0" /></linearGradient></defs>
    ${goal ? html`<line x1="0" x2=${W} y1=${y(goal)} y2=${y(goal)} stroke="var(--muted)" stroke-dasharray="4 4" /><text x=${W - 2} y=${y(goal) - 4} text-anchor="end">meta</text>` : null}
    <path d=${`${d}L${x(series.length - 1)},${H - 6}L${x(0)},${H - 6}Z`} fill="url(#rfill)" />
    <path d=${d} fill="none" stroke="#16a34a" stroke-width="2" />
    <circle cx=${x(series.length - 1)} cy=${y(series[series.length - 1].v)} r="4" fill="#16a34a" />
    <text x=${x(0)} y=${H + 13}>${monthTiny(series[0].mm)}</text>
    <text x=${x(series.length - 1)} y=${H + 13} text-anchor="end">${monthTiny(series[series.length - 1].mm)}</text>
  </svg>`;
}

function ReserveForm({ r, close }) {
  const [name, setName] = useState(r.name || 'Nossa reserva');
  const [goal, setGoal] = useState(r.goal || 0);
  const [initial, setInitial] = useState(r.initialBalance || 0);
  return html`<${Modal} title="Meta e saldo inicial" close=${close} foot=${html`<button class="btn" onClick=${close}>Cancelar</button>
      <button class="btn primary" onClick=${() => { saveReserve({ name: name.trim() || 'Nossa reserva', goal: goal || 0, initialBalance: initial || 0 }); close(); }}>Salvar</button>`}>
    <${Field} label="Nome"><input class="input" value=${name} onInput=${(e) => setName(e.currentTarget.value)} maxlength="60" /><//>
    <div class="row2">
      <${Field} label="Meta"><${MoneyInput} value=${goal} onChange=${setGoal} /><//>
      <${Field} label="Saldo que já existia" hint="Quanto havia guardado antes de começar a usar o app"><${MoneyInput} value=${initial} onChange=${setInitial} /><//>
    </div>
  <//>`;
}
