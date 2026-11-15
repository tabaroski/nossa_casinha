// Nossa casa: regra de divisão, contas do mês, acertos e referência de moradia
import { html, useState } from '../vendor/preact-htm.js';
import { Icon, Avatar, Dot, openModal, togglePopover, Segmented, toast } from '../ui/core.js';
import { useModel, useUI, viewMonth, go } from '../app/state.js';
import { brl } from '../lib/money.js';
import { addMonths, monthNameLower, monthLabel, monthRange } from '../lib/dates.js';
import { saveSettings, setPayer, markSettlement, unmarkSettlement, togglePaid } from '../app/actions.js';
import { BillForm } from '../app/forms.js';
import { openItem } from './dashboard.js';

export function CasaPage() {
  const m = useModel();
  useUI();
  const M = viewMonth(m);
  if (!m.me) return null;
  const md = m.month(M);
  const s = m.settings;
  const me = m.me; const partner = m.partner;
  const [share, setShare] = useState(s.shares?.[me.id] ?? 50);
  const mine = md.share[me.id] ?? 1;
  const setMode = (mode) => {
    const data = { splitMode: mode };
    if (mode === 'personalizado') data[`shares.${me.id}`] = Number(share);
    saveSettings(data, `mudou a divisão da casa para “${{ igual: 'meio a meio', proporcional: 'proporcional à renda', personalizado: 'personalizada' }[mode]}”`);
  };
  const commitShare = (v) => {
    setShare(v);
    saveSettings({ [`shares.${me.id}`]: Number(v) }, `ajustou a divisão para ${v}% / ${100 - v}%`);
  };
  const pastMonths = monthRange(s.startMonth, M).slice(-6).reverse();
  return html`<div>
    <div class="page-head">
      <div><h1>Nossa casa</h1><p>Como vocês dividem as contas da casa e quem precisa devolver o quê.</p></div>
      <div class="actions"><button class="btn primary" onClick=${() => openModal(BillForm, { month: M, scope: 'casa' })}><${Icon} name="plus" />Conta da casa</button></div>
    </div>
    <div class="grid-21">
      <div class="stack">
        <div class="card">
          <div class="card-head"><h3>Contas da casa em ${monthNameLower(M)}</h3><div class="right"><button class="btn sm ghost" onClick=${() => go('contas')}>Gerenciar contas</button></div></div>
          ${md.houseItems.map((it) => {
            const payer = m.personById(it.payerId);
            return html`<div class="list-row" key=${it.key}>
              <button class=${`check ${it.paid ? 'on' : ''}`} style="margin:0 8.5px" role="checkbox" aria-checked=${it.paid} aria-label="Marcar como paga" onClick=${() => togglePaid(it, M)}><${Icon} name="check" /></button>
              <button class="lt" style="text-align:left" onClick=${() => openItem(it, M)}><div class="t">${it.name}</div>
                <div class="s"><span>vence dia ${String(it.dueDay).padStart(2, '0')}</span>${it.housing ? html`<span class="tag">moradia</span>` : null}${it.estimated ? html`<span class="tag amber">estimado</span>` : null}</div></button>
              ${partner ? html`<button class="btn sm" title="Trocar quem paga" onClick=${(e) => togglePopover(e.currentTarget, PayerPick, { it }, { align: 'end' })}>
                <${Avatar} person=${payer} size="xs" />${payer?.id === me.id ? 'Você' : payer?.name}<${Icon} name="chevron-down" size="12" /></button>` : null}
              <div class="amt">${it.estimated ? '≈ ' : ''}${brl(it.amount)}</div>
            </div>`;
          })}
          ${!md.houseItems.length ? html`<div class="empty"><${Icon} name="home" />Nenhuma conta da casa neste mês.</div>` : null}
          <div class="kv mt12" style="font-size:13px"><span class="k">Total</span><span class="vv">${brl(md.houseTotal)}</span></div>
        </div>
        ${partner ? html`<div class="card">
          <div class="card-head"><h3>Acertos</h3><div class="right muted" style="font-size:11.5px">quem pagou a mais recebe a diferença</div></div>
          ${pastMonths.map((mm) => {
            const st = m.month(mm).settlement;
            if (!st) return null;
            const from = m.personById(st.fromId); const to = m.personById(st.toId);
            return html`<div class="list-row" key=${mm}>
              <span class=${`li ${st.done || !st.amount ? 'green' : 'amber'}`}><${Icon} name=${st.done || !st.amount ? 'circle-check' : 'arrows-exchange'} /></span>
              <div class="lt"><div class="t">${monthLabel(mm)}</div>
                <div class="s">${st.amount ? html`${from?.id === me.id ? 'Você' : from?.name} → ${to?.id === me.id ? 'você' : to?.name}` : 'cada um pagou a sua parte'}${st.done ? html`<span class="tag green">feito</span>` : st.amount ? html`<span class="tag amber">pendente</span>` : null}</div></div>
              ${st.amount ? (st.done ? html`<button class="btn sm ghost row-act" onClick=${() => unmarkSettlement(mm)}>Desfazer</button>` : html`<button class="btn sm" onClick=${() => markSettlement(mm, st)}>Marcar feito</button>`) : null}
              <div class="amt">${brl(st.amount)}</div>
            </div>`;
          })}
        </div>` : null}
      </div>
      <div class="stack">
        <div class="card">
          <div class="card-head"><h3>Como dividimos</h3></div>
          ${partner ? html`
            <${Segmented} value=${s.splitMode} onChange=${setMode} options=${[{ value: 'igual', label: 'Meio a meio' }, { value: 'proporcional', label: 'Pela renda' }, { value: 'personalizado', label: 'Personalizado' }]} />
            ${s.splitMode === 'proporcional' ? html`<p class="hint muted" style="font-size:11.5px;margin:10px 0 0">Cada um paga na proporção do que ganha no mês.</p>` : null}
            ${s.splitMode === 'personalizado' ? html`<div class="mt12">
              <input type="range" min="0" max="100" step="1" value=${share} style="width:100%;accent-color:var(--blue)" onInput=${(e) => setShare(Number(e.currentTarget.value))} onChange=${(e) => commitShare(Number(e.currentTarget.value))} aria-label="Sua parte" />
              <div class="kv"><span class="k">Você ${share}%</span><span class="k">${partner.name} ${100 - share}%</span></div></div>` : null}
            <div class="split-bar mt16" style="margin-top:16px">
              <i class="a" style=${`width:${mine * 100}%;background:var(--c-${me.color})`}>${Math.round(mine * 1000) / 10}%</i>
              <i class="b" style=${`width:${(1 - mine) * 100}%;background:var(--c-${partner.color})`}>${Math.round((1 - mine) * 1000) / 10}%</i>
            </div>
            <div class="kv mt12"><span class="k flex" style="gap:6px"><${Dot} person=${me} />Sua parte em ${monthNameLower(M)}</span><span class="vv">${brl(md.fair[me.id])}</span></div>
            <div class="kv mt8"><span class="k flex" style="gap:6px"><${Dot} person=${partner} />Parte de ${partner.name}</span><span class="vv">${brl(md.fair[partner.id])}</span></div>
            <div class="kv mt8"><span class="k">Você paga de fato</span><span class="vv">${brl(md.paidBy[me.id])}</span></div>
            <div class="kv mt8"><span class="k">${partner.name} paga de fato</span><span class="vv">${brl(md.paidBy[partner.id])}</span></div>`
          : html`<p class="muted" style="margin:0;font-size:12.5px">Quando a outra pessoa entrar, as contas da casa são divididas entre vocês.</p>`}
        </div>
        <div class="card">
          <div class="card-head"><h3>Referência de moradia</h3></div>
          <p class="muted" style="margin:0 0 12px;font-size:12px;line-height:1.5">Quanto da renda vocês aceitam gastar para morar. O card “Moradia” fica verde até esse limite.</p>
          <div class="row2">
            <div class="field"><label>Referência (%)</label><input class="input" type="number" min="5" max="90" value=${s.housingRef} onChange=${(e) => { const v = Math.max(1, Math.min(100, Number(e.currentTarget.value) || 30)); saveSettings({ housingRef: v }, `ajustou a referência de moradia para ${v}%`); }} /></div>
            <div class="field"><label>Escala até (%)</label><input class="input" type="number" min="20" max="100" value=${s.housingMax} onChange=${(e) => { const v = Math.max(10, Math.min(100, Number(e.currentTarget.value) || 60)); saveSettings({ housingMax: v }); }} /></div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function PayerPick({ it, close }) {
  const m = useModel();
  return html`<div style="width:210px">${m.persons.map((p) => html`<button class="menu-item" onClick=${() => { close(); if (p.id !== it.payerId) setPayer(it, p.id); }}>
    <${Avatar} person=${p} size="sm" /><span style="flex:1">${p.id === m.me.id ? 'Você' : p.name}</span>${p.id === it.payerId ? html`<${Icon} name="check" />` : null}</button>`)}</div>`;
}
