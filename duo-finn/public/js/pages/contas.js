// Contas da casa (ajustes): cadastro de todas as contas fixas, parceladas e avulsas
import { html, useState } from '../vendor/preact-htm.js';
import { Icon, Avatar, openModal } from '../ui/core.js';
import { useModel, useUI, viewMonth, ui } from '../app/state.js';
import { brl } from '../lib/money.js';
import { monthNameLower } from '../lib/dates.js';
import { BillForm } from '../app/forms.js';
import { occurs, valueAt, recurrenceLabel, iconFor, CATEGORY, hasOverride } from '../data/model.js';

export function ContasPage() {
  const m = useModel();
  useUI();
  const M = viewMonth(m);
  const [tab, setTab] = useState(ui.contasTab || 'casa');
  const [q, setQ] = useState('');
  if (!m.me) return null;
  const set = (t) => { ui.contasTab = t; setTab(t); };
  const tabs = [
    { id: 'casa', label: 'Da casa', filter: (b) => b.scope === 'casa' && !ended(b) },
    { id: 'me', label: 'Minhas', filter: (b) => b.scope === 'pessoal' && b.ownerId === m.me.id && !ended(b) },
    ...(m.partner ? [{ id: 'partner', label: `De ${m.partner.name}`, filter: (b) => b.scope === 'pessoal' && b.ownerId === m.partner.id && !ended(b) }] : []),
    { id: 'ended', label: 'Encerradas', filter: (b) => ended(b) },
  ];
  function ended(b) { return b.endMonth && b.endMonth < M; }
  const cur = tabs.find((t) => t.id === tab) || tabs[0];
  const list = m.bills.filter(cur.filter).filter((b) => !q || b.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (occurs(b, M) - occurs(a, M)) || (a.dueDay || 0) - (b.dueDay || 0) || a.name.localeCompare(b.name));
  const total = list.filter((b) => occurs(b, M)).reduce((s, b) => s + valueAt(b, M), 0);
  return html`<div>
    <div class="page-head">
      <div><h1>Contas da casa</h1><p>Cadastre uma vez — as contas fixas e parceladas aparecem sozinhas em cada mês. Valores de ${monthNameLower(M)}.</p></div>
      <div class="actions"><button class="btn primary" onClick=${() => openModal(BillForm, { month: M, scope: tab === 'casa' ? 'casa' : 'pessoal' })}><${Icon} name="plus" />Nova conta</button></div>
    </div>
    <div class="card">
      <div class="flex wrap" style="justify-content:space-between;margin-bottom:10px">
        <div class="tabs">${tabs.map((t) => html`<button class=${t.id === cur.id ? 'on' : ''} onClick=${() => set(t.id)}>${t.label} <span class="muted">${m.bills.filter(t.filter).length}</span></button>`)}</div>
        <input class="input" style="max-width:220px;height:34px" placeholder="Buscar conta" value=${q} onInput=${(e) => setQ(e.currentTarget.value)} />
      </div>
      <div style="overflow-x:auto">
      <table class="table">
        <thead><tr><th>Conta</th><th>Vence</th><th>Repetição</th>${cur.id === 'casa' ? html`<th>Quem paga</th>` : null}<th class="num">${monthNameLower(M)}</th></tr></thead>
        <tbody>${list.map((b) => {
          const on = occurs(b, M);
          const payer = m.personById(b.payerId);
          return html`<tr class="click" key=${b.id} onClick=${() => openModal(BillForm, { bill: b, month: M })}>
            <td><div class="flex"><span class="li" style="width:30px;height:30px;border-radius:9px;background:var(--blue-tile);color:var(--blue);display:grid;place-items:center;flex:none"><${Icon} name=${iconFor(b)} size="15" /></span>
              <div><div style="font-weight:500">${b.name}</div><div class="muted" style="font-size:11px">${CATEGORY[b.category]?.label || ''}${b.estimated ? ' · estimado' : ''}${b.obra ? ' · obra' : ''}</div></div></div></td>
            <td>dia ${String(b.dueDay).padStart(2, '0')}</td>
            <td class="muted">${recurrenceLabel(b, M)}</td>
            ${cur.id === 'casa' ? html`<td><span class="flex" style="gap:6px"><${Avatar} person=${payer} size="xs" />${payer?.id === m.me.id ? 'Você' : payer?.name || '—'}</span></td>` : null}
            <td class="num">${on ? html`<b>${b.estimated && !hasOverride(b, M) ? '≈ ' : ''}${brl(valueAt(b, M))}</b>` : html`<span class="muted">${b.skips?.[M] ? 'pulada' : '—'}</span>`}</td>
          </tr>`;
        })}</tbody>
      </table>
      </div>
      ${!list.length ? html`<div class="empty"><${Icon} name="receipt" />Nenhuma conta aqui.</div>` : html`<div class="kv mt12" style="font-size:13px;padding:0 8px"><span class="k">Total em ${monthNameLower(M)}</span><span class="vv">${brl(total)}</span></div>`}
    </div>
  </div>`;
}
