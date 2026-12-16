// Estado de interface (rota, mês visível, tema) + hooks de acesso ao store/modelo
import { useState, useEffect } from '../vendor/preact-htm.js';
import { store } from '../data/store.js';
import { buildModel } from '../data/model.js';
import { todayStr, currentMonth, isYM } from '../lib/dates.js';

const listeners = new Set();
const ss = (k, v) => { try { if (v === undefined) return sessionStorage.getItem('duofinn:' + k); sessionStorage.setItem('duofinn:' + k, v); } catch { return null; } return null; };
const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem('duofinn:' + k); if (v === null) localStorage.removeItem('duofinn:' + k); else localStorage.setItem('duofinn:' + k, v); } catch { return null; } return null; };

function parseHash() {
  const h = (location.hash || '#/').replace(/^#\/?/, '');
  const [path, query = ''] = h.split('?');
  const segs = path.split('/').filter(Boolean);
  const q = Object.fromEntries(new URLSearchParams(query));
  return { page: segs[0] || 'visao', arg: segs[1] || null, q };
}

const sysDark = () => window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

export const ui = {
  route: parseHash(),
  month: (() => { const m = ss('month'); return isYM(m) ? m : null; })(),
  theme: ls('theme') || (sysDark() ? 'dark' : 'light'),
  navOpen: false,
  moradiaMode: ls('moradia') || 'meu',
  catMode: ls('categorias') || 'meu',
  cardIndex: 0,
  selDay: {},
};

export function setUI(patch) {
  Object.assign(ui, patch);
  if ('month' in patch && patch.month) ss('month', patch.month);
  if ('theme' in patch) { ls('theme', patch.theme); applyTheme(); }
  if ('moradiaMode' in patch) ls('moradia', patch.moradiaMode);
  if ('catMode' in patch) ls('categorias', patch.catMode);
  for (const l of listeners) l();
}

export function applyTheme() {
  document.documentElement.setAttribute('data-theme', ui.theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', ui.theme === 'dark' ? '#0c0c0e' : '#f4f4f5');
}

window.addEventListener('hashchange', () => {
  ui.route = parseHash();
  ui.navOpen = false;
  for (const l of listeners) l();
  window.scrollTo({ top: 0 });
});

export function go(page, q = {}) {
  const qs = new URLSearchParams(q).toString();
  location.hash = `#/${page === 'visao' ? '' : page}${qs ? `?${qs}` : ''}`;
}

let uiVersion = 0;
listeners.add(() => { uiVersion++; });
export function useUI() {
  const [, force] = useState(0);
  const seen = uiVersion;
  useEffect(() => {
    const fn = () => force((v) => v + 1);
    listeners.add(fn);
    if (uiVersion !== seen) force((v) => v + 1);
    return () => listeners.delete(fn);
  }, []);
  return ui;
}

// assina o store; se algo mudou entre a renderização e a assinatura, renderiza de novo
export function useStore() {
  const [, force] = useState(0);
  const seen = store.version;
  useEffect(() => {
    const un = store.subscribe(() => force((v) => v + 1));
    if (store.version !== seen) force((v) => v + 1);
    return un;
  }, []);
  return store;
}

let cached = { key: null, model: null };
export function getModel() {
  const userId = store.state.me?.user?.id || null;
  const today = todayStr();
  const key = `${store.version}|${userId}|${today}`;
  if (cached.key !== key) cached = { key, model: buildModel(store.docs(), { userId, today }) };
  return cached.model;
}

export function useModel() {
  useStore();
  return getModel();
}

// mês visível: o escolhido pelo usuário, ou o mês atual (nunca antes do início do controle)
export function viewMonth(model) {
  const start = model.settings.startMonth;
  let m = ui.month || currentMonth();
  if (start && m < start) m = start;
  return m;
}
