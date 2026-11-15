// Nossa renda (ajustes): salários e rendas de cada um, perfis, convite, backup e dados
import { html, useState, useRef } from '../vendor/preact-htm.js';
import { Icon, Avatar, openModal, confirmDialog, toast } from '../ui/core.js';
import { useModel, useUI, useStore, viewMonth, setUI } from '../app/state.js';
import { store, api } from '../data/store.js';
import { brl } from '../lib/money.js';
import { monthTiny, monthNameLower } from '../lib/dates.js';
import { IncomeForm, PersonForm, InviteModal, PasswordModal } from '../app/forms.js';
import { occurs, valueAt } from '../data/model.js';

export function RendaPage() {
  const m = useModel();
  const s = useStore();
  const u = useUI();
  const M = viewMonth(m);
  if (!m.me) return null;
  const partner = m.partner;
  const shared = !!partner?.userId;
  const totalCasal = m.persons.reduce((acc, p) => acc + m.month(M).renda(p.id), 0);
  return html`<div>
    <div class="page-head">
      <div><h1>Nossa renda</h1><p>Salários e outras rendas de cada um em ${monthNameLower(M)} — base do saldo previsto e da divisão pela renda.</p></div>
      <div class="actions"><button class="btn primary" onClick=${() => openModal(IncomeForm, { month: M })}><${Icon} name="plus" />Nova renda</button></div>
    </div>
    <div class="grid-2">
      ${m.persons.map((p) => html`<${PersonIncome} key=${p.id} m=${m} p=${p} M=${M} />`)}
    </div>
    <div class="card mt16 stat" style="display:flex;align-items:center;gap:16px;flex-wrap:wrap">
      <div><div class="label">Renda do casal em ${monthNameLower(M)}</div><div class="big">${brl(totalCasal)}</div></div>
      ${m.persons.length > 1 && totalCasal ? html`<div class="grow" style="min-width:200px"><div class="split-bar" style="margin:0">
        ${m.persons.map((p, i) => { const v = m.month(M).renda(p.id); const w = (v / totalCasal) * 100; return html`<i class=${i ? 'b' : 'a'} style=${`width:${w}%;background:var(--c-${p.color})`}>${w >= 12 ? `${Math.round(w)}%` : ''}</i>`; })}
      </div></div>` : null}
    </div>
    <div class="grid-2 mt16">
      <div class="card">
        <div class="card-head"><h3>Acesso compartilhado</h3></div>
        ${s.state.demo ? html`<div class="note-box warn">Você está no modo demonstração: os dados ficam só neste navegador. Para usar de verdade, rode o servidor (Raspberry Pi) ou publique na Vercel — veja o README.</div>`
        : shared ? html`<div class="person-card"><${Avatar} person=${partner} size="lg" /><div><b>${partner.name}</b><div class="muted" style="font-size:12px">tem login próprio · edições aparecem em tempo real para os dois</div></div></div>`
        : html`<p class="muted" style="margin:0 0 12px;font-size:12.5px;line-height:1.5">${partner?.name || 'A outra pessoa'} ainda não tem acesso. Gere um convite e mande pelo WhatsApp — ela cria a própria senha e vocês editam juntos, cada um no seu celular.</p>
          <button class="btn primary" onClick=${() => openModal(InviteModal)}><${Icon} name="user-plus" />Convidar ${partner?.name || ''}</button>`}
        ${!s.state.demo ? html`<div class="flex mt16 wrap">
          <button class="btn" onClick=${() => openModal(PasswordModal)}><${Icon} name="lock" />Alterar senha</button>
          <button class="btn ghost" onClick=${() => store.logout()}><${Icon} name="logout" />Sair</button></div>` : null}
      </div>
      <${DataCard} m=${m} demo=${s.state.demo} me=${s.state.me} />
    </div>
  </div>`;
}

function PersonIncome({ m, p, M }) {
  const incs = m.incomes.filter((i) => i.personId === p.id).sort((a, b) => (a.kind === 'salario' ? -1 : 1) - (b.kind === 'salario' ? -1 : 1));
  const md = m.month(M);
  const extras = m.entries.filter((e) => e.kind === 'receita' && e.personId === p.id && e.date.slice(0, 7) === M);
  const isMe = p.id === m.me.id;
  return html`<div class="card">
    <div class="card-head">
      <${Avatar} person=${p} size="lg" />
      <div><h3>${isMe ? `${p.name} (você)` : p.name}</h3><div class="muted" style="font-size:11.5px">${p.userId ? 'com login' : 'sem login ainda'}</div></div>
      <div class="right"><button class="btn sm" onClick=${() => openModal(PersonForm, { person: p, month: M })}><${Icon} name="pencil" />Perfil</button></div>
    </div>
    ${incs.map((inc) => {
      const on = occurs(inc, M);
      return html`<button class="list-row" style="width:100%;text-align:left" key=${inc.id} onClick=${() => openModal(IncomeForm, { income: inc, month: M })}>
        <span class=${`li ${on ? 'green' : 'gray'}`}><${Icon} name=${inc.kind === 'salario' ? 'briefcase' : 'cash'} /></span>
        <div class="lt"><div class="t">${inc.name}</div><div class="s">dia ${inc.day || 5} · desde ${monthTiny(inc.startMonth)}${inc.endMonth ? ` até ${monthTiny(inc.endMonth)}` : ''}${(inc.amounts || []).length > 1 ? html`<span class="tag">${inc.amounts.length} reajustes</span>` : null}</div></div>
        <div class="amt green">${on ? brl(valueAt(inc, M)) : html`<span class="muted">—</span>`}</div></button>`;
    })}
    ${extras.map((e) => html`<div class="list-row" key=${e.id}><span class="li green"><${Icon} name="sparkles" /></span>
      <div class="lt"><div class="t">${e.description}</div><div class="s">receita extra · ${e.date.slice(8)}/${e.date.slice(5, 7)}</div></div><div class="amt green">${brl(e.amount)}</div></div>`)}
    ${!incs.length ? html`<div class="empty" style="padding:14px">Sem renda cadastrada.</div>` : null}
    <div class="flex mt12" style="justify-content:space-between">
      <button class="btn sm" onClick=${() => openModal(IncomeForm, { personId: p.id, month: M })}><${Icon} name="plus" />Adicionar renda</button>
      <span class="v" style="font-size:13px">${brl(md.renda(p.id))}<span class="muted" style="font-weight:400"> no mês</span></span>
    </div>
    <div class="kv mt12" style="border-top:1px solid var(--hairline);padding-top:12px"><span class="k">Dia a dia previsto</span>
      <button class="vv linklike" onClick=${() => openModal(PersonForm, { person: p, month: M })}>${brl(md.diaADiaBudget(p.id))}/mês</button></div>
  </div>`;
}

function DataCard({ m, demo, me }) {
  const fileRef = useRef();
  const [busy, setBusy] = useState(false);
  const onImport = async (e) => {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!f) return;
    if (!(await confirmDialog({ title: 'Restaurar backup?', text: 'Os lançamentos atuais serão substituídos pelos do arquivo. As pessoas e os logins continuam os mesmos.', confirm: 'Restaurar', danger: true }))) return;
    setBusy(true);
    try {
      const data = JSON.parse(await f.text());
      const r = await api('POST', '/api/import', data);
      await store.pull();
      toast(`Backup restaurado (${r.applied} itens)`);
    } catch (err) { toast(err.message || 'Arquivo inválido', { tone: 'error' }); } finally { setBusy(false); }
  };
  const hasData = m.bills.length + m.cards.length + m.incomes.length > 0;
  return html`<div class="card">
    <div class="card-head"><h3>Dados</h3></div>
    <div class="flex wrap">
      ${!demo ? html`<a class="btn" href="/api/export" download><${Icon} name="download" />Baixar backup</a>
        <button class="btn" disabled=${busy} onClick=${() => fileRef.current?.click()}><${Icon} name="upload" />Restaurar backup</button>
        <input type="file" accept="application/json,.json" ref=${fileRef} style="display:none" onChange=${onImport} />` : null}
      ${!hasData ? html`<button class="btn" onClick=${() => { store.loadExample(); toast('Dados de exemplo carregados'); }}><${Icon} name="sparkles" />Carregar exemplo</button>` : null}
      <button class="btn danger" onClick=${async () => {
        if (await confirmDialog({ title: 'Apagar todos os lançamentos?', text: 'Remove contas, cartões, compras, rendas, gastos e a reserva — dos dois. As pessoas e os logins continuam. Faça um backup antes, se quiser.', confirm: 'Apagar tudo', danger: true })) {
          store.clearData(); toast('Tudo apagado — comece cadastrando os salários');
        }
      }}><${Icon} name="trash" />Apagar tudo</button>
    </div>
    <div class="muted mt16" style="font-size:11.5px;line-height:1.6">
      ${demo ? 'Modo demonstração · dados salvos neste navegador.' : html`Servidor: ${me?.server?.db === 'postgres' ? 'Postgres' : 'SQLite'} · tempo real ${me?.realtime === 'sse' ? 'instantâneo (SSE)' : 'por consulta a cada poucos segundos'} · v${me?.server?.version || ''}`}
    </div>
  </div>`;
}
