// Ponto de entrada: inicializa tema, store e rotas
import { html, render, useState, useEffect } from './vendor/preact-htm.js';
import { store } from './data/store.js';
import { ui, useUI, useStore, applyTheme, setUI, go } from './app/state.js';
import { Sidebar, Topbar } from './app/shell.js';
import { mountLayers, toast, Icon } from './ui/core.js';
import { Dashboard } from './pages/dashboard.js';
import { AuthScreen } from './pages/auth.js';
import { ConnectScreen } from './pages/conectar.js';

const lazyPages = {
  fluxo: () => import('./pages/fluxo.js').then((m) => m.FluxoPage),
  cartoes: () => import('./pages/cartoes.js').then((m) => m.CartoesPage),
  casa: () => import('./pages/casa.js').then((m) => m.CasaPage),
  reserva: () => import('./pages/reserva.js').then((m) => m.ReservaPage),
  renda: () => import('./pages/renda.js').then((m) => m.RendaPage),
  contas: () => import('./pages/contas.js').then((m) => m.ContasPage),
  integracoes: () => import('./pages/integracoes.js').then((m) => m.IntegracoesPage),
};
const loaded = {};

function Page({ name }) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!loaded[name] && lazyPages[name]) lazyPages[name]().then((C) => { loaded[name] = C; force((v) => v + 1); });
  }, [name]);
  if (name === 'visao' || !lazyPages[name]) return html`<${Dashboard} />`;
  const C = loaded[name];
  return C ? html`<${C} />` : html`<div class="boot" style="min-height:40vh"><${Icon} name="loader-2" class="spin" /></div>`;
}

function App() {
  const u = useUI();
  const s = useStore();
  const phase = s.state.phase;
  if (u.route.page === 'convite' && u.route.arg && phase !== 'ready') return html`<${AuthScreen} mode="invite" token=${u.route.arg} />`;
  if (phase === 'boot') return html`<div class="boot"><${Icon} name="loader-2" class="spin" /></div>`;
  if (phase === 'auth' || phase === 'setup' || phase === 'error') return html`<${AuthScreen} mode=${phase} />`;
  // pedido de conexão de um agente de IA (Muse, Claude…): tela de permissão
  if (u.route.page === 'conectar') return html`<${ConnectScreen} id=${u.route.arg} />`;
  if (u.route.page === 'convite') {
    return html`<div class="auth"><div class="auth-card"><h1>Você já está conectado</h1>
      <p class="lead">Este link é para a outra pessoa criar o acesso dela. Se for você mesmo testando, saia da conta antes de abrir o convite.</p>
      <button class="btn lg primary" onClick=${() => go('visao')}>Ir para o painel</button></div></div>`;
  }
  return html`<div class=${`app ${u.navOpen ? 'nav-open' : ''}`}>
    <${Sidebar} />
    <div class="scrim" onClick=${() => setUI({ navOpen: false })}></div>
    <main class="main">
      <${Topbar} />
      <${Page} name=${u.route.page} />
    </main>
  </div>`;
}

applyTheme();
store.onEvent((type, payload) => {
  if (type === 'error') toast(payload, { tone: 'error' });
  if (type === 'agent') toast(payload, { icon: 'sparkles', ms: 5000 }); // algo lançado por um agente de IA
});
render(html`<${App} />`, document.getElementById('app'));
mountLayers();
store.boot();

if ('serviceWorker' in navigator && window.isSecureContext && !new URLSearchParams(location.search).has('nosw')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
