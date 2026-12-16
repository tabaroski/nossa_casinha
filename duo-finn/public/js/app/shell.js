// Moldura do app: barra lateral, topo (mês, notificações, adicionar)
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { Icon, Avatar, togglePopover, closePopover, openModal } from '../ui/core.js';
import { ui, setUI, go, useUI, useModel, useStore, viewMonth } from './state.js';
import { store } from '../data/store.js';
import { addMonths, monthLabel, parseYM, MONTHS_SHORT, currentMonth, ym, relTime } from '../lib/dates.js';
import { markNotificationsRead, notifKey } from './actions.js';
import { BillForm, PurchaseForm, EntryForm, MovementForm, CardForm, InviteModal, PasswordModal, ObraActualForm } from './forms.js';
import { APP_VERSION } from '../lib/version.js';

const NAV = [
  { group: 'Menu', items: [
    { page: 'visao', label: 'Visão geral', icon: 'layout-dashboard', iconOn: 'layout-dashboard-filled' },
    { page: 'fluxo', label: 'Fluxo de caixa', icon: 'arrows-exchange' },
    { page: 'cartoes', label: 'Cartões', icon: 'card-simple' },
    { page: 'casa', label: 'Nossa casa', icon: 'building' },
    { page: 'reserva', label: 'Nossa reserva', icon: 'safe' },
  ] },
  { group: 'Ajustes', items: [
    { page: 'renda', label: 'Nossa renda', icon: 'cash-banknote' },
    { page: 'contas', label: 'Contas da casa', icon: 'home-garage' },
    { page: 'integracoes', label: 'Integrações', icon: 'plug-connected' },
  ] },
];

export function Sidebar() {
  const u = useUI();
  const m = useModel();
  const page = u.route.page;
  const me = m.me; const partner = m.partner;
  const shared = !!(partner && partner.userId);
  return html`<aside class="sidebar" aria-label="Navegação">
    <div class="brand">
      <span class="duo"><${Avatar} person=${me} /><${Avatar} person=${partner} /></span>
      <div class="brand-text"><div class="brand-name">Duo Finn</div><div class="brand-sub">Finanças em casal</div></div>
    </div>
    ${NAV.map((g, gi) => html`
      <div class=${`nav-label ${gi === 0 ? 'menu' : 'ajustes'}`}>${g.group}</div>
      <nav class=${`nav ${gi ? 'g2' : ''}`}>
        ${g.items.map((it) => {
          const on = page === it.page;
          return html`<a href=${`#/${it.page === 'visao' ? '' : it.page}`} class=${`nav-item ${on ? 'active' : ''}`} aria-current=${on ? 'page' : undefined}>
            <${Icon} name=${on && it.iconOn ? it.iconOn : it.icon} />${it.label}</a>`;
        })}
      </nav>`)}
    <div class="sidebar-bottom">
      <div class="theme-row"><${Icon} name="sun" />Tema
        <div class="theme-toggle" role="radiogroup" aria-label="Tema">
          <button role="radio" aria-checked=${u.theme === 'light'} class=${u.theme === 'light' ? 'on' : ''} onClick=${() => setUI({ theme: 'light' })} aria-label="Claro"><${Icon} name="sun" /></button>
          <button role="radio" aria-checked=${u.theme === 'dark'} class=${u.theme === 'dark' ? 'on' : ''} onClick=${() => setUI({ theme: 'dark' })} aria-label="Escuro"><${Icon} name="moon" /></button>
        </div>
      </div>
      <div class="sidebar-sep"></div>
      <button class="user-row" onClick=${(e) => togglePopover(e.currentTarget, UserMenu, {}, { align: 'start', offset: 10 })}>
        <${Avatar} person=${me} size="lg" />
        <div class="user-text">
          <div class="user-name">${me?.name || 'Você'}</div>
          <div class=${`user-status ${shared ? 'shared' : ''}`}>${store.state.demo ? 'Modo demonstração' : shared ? `Compartilhado com ${partner.name}` : 'Não compartilhado'}</div>
        </div>
        <${Icon} name="chevron-up" class="chev" />
      </button>
    </div>
  </aside>`;
}

function UserMenu({ close }) {
  const m = useModel();
  const s = useStore();
  const partner = m.partner;
  const shared = !!(partner && partner.userId);
  const email = s.state.me?.user?.email;
  return html`<div style="width:248px">
    <div class="menu-head">${email || ''}</div>
    ${!s.state.demo && !shared ? html`<button class="menu-item" onClick=${() => { close(); openModal(InviteModal); }}><${Icon} name="user-plus" />
      <span>Convidar ${partner?.name || 'parceiro(a)'}<small>Gerar link para compartilhar a conta</small></span></button>` : null}
    ${shared ? html`<div class="menu-item" style="cursor:default"><${Icon} name="users" /><span>Compartilhado com ${partner.name}<small>Vocês editam juntos em tempo real</small></span></div>` : null}
    <button class="menu-item" onClick=${() => { close(); go('renda'); }}><${Icon} name="user" />Perfil e ajustes</button>
    ${!s.state.demo ? html`<button class="menu-item" onClick=${() => { close(); openModal(PasswordModal); }}><${Icon} name="lock" />Alterar senha</button>` : null}
    <div class="menu-sep"></div>
    ${s.state.demo ? html`<button class="menu-item" onClick=${() => { close(); store.resetDemo(); }}><${Icon} name="refresh" />Recomeçar demonstração</button>` : null}
    <button class="menu-item danger" onClick=${() => { close(); store.logout(); }}><${Icon} name="logout" />${s.state.demo ? 'Sair da demonstração' : 'Sair'}</button>
    <div class="menu-version">Duo Finn ${APP_VERSION}${s.state.me?.server?.version && s.state.me.server.version !== APP_VERSION ? ` · servidor ${s.state.me.server.version}` : ''}</div>
  </div>`;
}

function MonthPicker({ close, month, start }) {
  const [year, setYear] = useState(parseYM(month).y);
  const cur = currentMonth();
  return html`<div class="month-picker">
    <div class="mp-head">
      <button class="icon-btn" onClick=${() => setYear(year - 1)} aria-label="Ano anterior" disabled=${start && year <= parseYM(start).y}><${Icon} name="chevron-left" /></button>
      <b>${year}</b>
      <button class="icon-btn" onClick=${() => setYear(year + 1)} aria-label="Próximo ano"><${Icon} name="chevron-right" /></button>
    </div>
    <div class="mp-grid">${MONTHS_SHORT.map((label, i) => {
      const mm = ym(year, i + 1);
      return html`<button class=${`${mm === month ? 'on' : ''} ${mm === cur ? 'today' : ''}`} disabled=${start && mm < start}
        onClick=${() => { setUI({ month: mm }); close(); }}>${label}</button>`;
    })}</div>
    <div class="mp-foot">
      <button class="btn sm ghost" onClick=${() => { setUI({ month: cur < start ? start : cur }); close(); }}>Ir para hoje</button>
    </div>
  </div>`;
}

const ADD_MENU = [
  { key: 'bill', icon: 'receipt', label: 'Nova conta', sub: 'Fixa, parcelada ou só deste mês' },
  { key: 'purchase', icon: 'credit-card', label: 'Compra no cartão', sub: 'À vista ou parcelada' },
  { key: 'subscription', icon: 'repeat', label: 'Assinatura no cartão', sub: 'Cobra todo mês, sem prazo para acabar' },
  { key: 'gasto', icon: 'shopping-bag', label: 'Gasto do dia a dia', sub: 'Mercado, transporte, lanche…' },
  { key: 'receita', icon: 'cash', label: 'Receita extra', sub: 'Bônus, freela, reembolso' },
  { key: 'reserva', icon: 'pig', label: 'Movimentar a reserva', sub: 'Aporte, resgate ou rendimento' },
  { key: 'card', icon: 'card-simple', label: 'Novo cartão' },
];

export function openAdd(key, month) {
  if (key === 'bill') openModal(BillForm, { month });
  if (key === 'purchase') openModal(PurchaseForm, { month });
  if (key === 'subscription') openModal(PurchaseForm, { month, mode: 'assinatura' });
  if (key === 'gasto') openModal(EntryForm, { kind: 'despesa', month });
  if (key === 'receita') openModal(EntryForm, { kind: 'receita', month });
  if (key === 'reserva') openModal(MovementForm, {});
  if (key === 'card') openModal(CardForm, {});
}

function AddMenu({ close, month }) {
  return html`<div style="width:270px">${ADD_MENU.map((it) => html`
    <button class="menu-item" onClick=${() => { close(); openAdd(it.key, month); }}><${Icon} name=${it.icon} />
      <span>${it.label}${it.sub ? html`<small>${it.sub}</small>` : null}</span></button>`)}</div>`;
}

function notifList(m, s) {
  const list = m.notifications();
  const partner = m.partner;
  for (const a of s.state.activity || []) {
    if (!a.note) continue;
    const age = Date.now() - new Date(a.at).getTime();
    if (age > 7 * 864e5) continue;
    if (a.via) {
      // feito por um agente de IA (Muse, Claude…): avisa os dois — aconteceu fora do app
      const who = m.personById(a.userId);
      const by = who ? (who.id === m.me?.id ? 'conectado por você' : `conectado por ${who.name}`) : '';
      list.push({ id: `act_${a.id}`, tone: 'agent', icon: 'sparkles', title: `${a.via} ${a.note}`, text: [relTime(a.at), by].filter(Boolean).join(' · '), date: a.at.slice(0, 10), action: { type: 'go', page: 'integracoes' } });
      continue;
    }
    if (!partner || a.userId !== partner.id) continue;
    list.push({ id: `act_${a.id}`, tone: 'person', person: partner, title: `${partner.name} ${a.note}`, text: relTime(a.at), date: a.at.slice(0, 10) });
  }
  return list;
}

export function useNotifications() {
  const m = useModel();
  const s = useStore();
  const list = notifList(m, s);
  const read = m.prefs?.read || {};
  const unread = list.filter((n) => !read[notifKey(n.id)]);
  return { list, unread };
}

function Notifications({ close }) {
  const { list, unread } = useNotifications();
  const unreadIds = new Set(unread.map((n) => n.id));
  useEffect(() => {
    if (!unread.length) return undefined;
    const t = setTimeout(() => markNotificationsRead(unread.map((n) => n.id), list.map((n) => n.id)), 900);
    return () => clearTimeout(t);
  }, []);
  const act = (n) => {
    close();
    if (!n.action) return;
    if (n.action.type === 'month') { setUI({ month: n.action.month }); go('visao'); }
    if (n.action.type === 'page') { setUI({ month: n.action.month }); go(n.action.page, n.action.card ? { card: n.action.card } : {}); }
    if (n.action.type === 'go') go(n.action.page);
    if (n.action.type === 'obra') {
      const bill = store.get(n.action.bill);
      if (bill) openModal(ObraActualForm, { bill, month: n.action.month });
    }
  };
  const sorted = [...list].sort((a, b) => (unreadIds.has(b.id) - unreadIds.has(a.id)) || (b.date || '').localeCompare(a.date || ''));
  return html`<div class="notif">
    <div class="notif-head"><b>Notificações</b><span class="muted" style="font-size:11.5px">${unread.length ? `${unread.length} nova${unread.length > 1 ? 's' : ''}` : ''}</span></div>
    ${sorted.length ? html`<div class="notif-list">${sorted.map((n) => html`
      <button class=${`notif-item ${unreadIds.has(n.id) ? 'unread' : ''}`} onClick=${() => act(n)}>
        <span class=${`ni ${n.tone || ''}`}>${n.person ? html`<${Avatar} person=${n.person} size="lg" />` : html`<${Icon} name=${n.icon || 'bell'} />`}</span>
        <span><div class="nt">${n.title}</div>${n.text ? html`<div class="nx">${n.text}</div>` : null}</span>
      </button>`)}</div>`
    : html`<div class="notif-empty"><${Icon} name="circle-check" />Tudo em dia por aqui.</div>`}
  </div>`;
}

function SyncPill() {
  const s = useStore();
  const st = s.state;
  if (st.demo) return null;
  if (st.sync === 'offline' || !st.online) {
    return html`<div class="sync-pill offline" title="Sem conexão — suas alterações ficam guardadas e sincronizam quando voltar">
      <${Icon} name="cloud-off" /><span>${st.pending ? `${st.pending} pendente${st.pending > 1 ? 's' : ''}` : 'Offline'}</span></div>`;
  }
  if (st.pending > 0) return html`<div class="sync-pill" title="Sincronizando"><${Icon} name="loader-2" class="spin" /><span>Salvando…</span></div>`;
  return null;
}

export function Topbar() {
  const u = useUI();
  const m = useModel();
  const month = viewMonth(m);
  const start = m.settings.startMonth;
  const { unread } = useNotifications();
  const [y] = month.split('-');
  return html`<header class="topbar">
    <button class="icon-btn menu-btn" aria-label="Abrir menu" onClick=${() => setUI({ navOpen: !ui.navOpen })}><${Icon} name="menu-2" /></button>
    <div class="month-nav">
      <button class="icon-btn" aria-label="Mês anterior" disabled=${start && month <= start} onClick=${() => setUI({ month: addMonths(month, -1) })}><${Icon} name="chevron-left" /></button>
      <button class="icon-btn" aria-label="Próximo mês" onClick=${() => setUI({ month: addMonths(month, 1) })}><${Icon} name="chevron-right" /></button>
    </div>
    <button class="month-title" onClick=${(e) => togglePopover(e.currentTarget, MonthPicker, { month, start }, { align: 'start' })} aria-label="Escolher mês">
      <b>${monthLabel(month).split(' ')[0]}</b><span>${y}</span><${Icon} name="chevron-down" />
    </button>
    <div class="topbar-right">
      <${SyncPill} />
      <button class="bell-btn" aria-label=${`Notificações${unread.length ? ` (${unread.length} novas)` : ''}`} onClick=${(e) => togglePopover(e.currentTarget, Notifications, {}, { align: 'end' })}>
        <${Icon} name="bell" />${unread.length ? html`<span class="badge">${unread.length > 99 ? '99+' : unread.length}</span>` : null}
      </button>
      <div class="split-btn">
        <button class="main-act" onClick=${() => openAdd('bill', month)}><b class="plus">+</b><span>Adicionar</span></button>
        <button class="more" aria-label="Mais opções de adicionar" onClick=${(e) => togglePopover(e.currentTarget.parentElement, AddMenu, { month }, { align: 'end' })}><${Icon} name="chevron-down" stroke="2.2" /></button>
      </div>
    </div>
  </header>`;
}

export function closeAllPopovers() { closePopover(); }
