// Store de sincronização: guarda os documentos do casal, aplica mudanças de forma
// otimista (aparecem na hora) e sincroniza com o servidor em segundo plano.
//
// - Push: fila de mutações enviada em ordem; se cair a internet, fica guardada e reenvia.
// - Pull: busca só o que mudou desde o último "seq" do servidor.
// - Tempo real: SSE quando o servidor oferece (Raspberry Pi / Node), senão polling adaptativo (Vercel).

import { applyOp, newId, clone } from '../shared/ops.js';
import { exampleOps } from '../shared/seed.js';
import { todayStr, monthOf } from '../lib/dates.js';

const LS = 'duofinn:v1:';
const lsGet = (k, fallback = null) => {
  try { const v = localStorage.getItem(LS + k); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
};
const lsSet = (k, v) => { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch { /* cheio ou bloqueado */ } };
const lsDel = (k) => { try { localStorage.removeItem(LS + k); } catch { /* ignora */ } };

export class ApiError extends Error {
  constructor(message, status, data) { super(message); this.status = status; this.data = data; }
}

export async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body !== undefined ? { 'Content-Type': 'application/json', 'X-DF-Client': '1' } : { 'X-DF-Client': '1' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new ApiError('Sem conexão com o servidor', 0, null);
  }
  let data = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new ApiError((data && data.error) || `Erro ${res.status}`, res.status, data);
  return data;
}

function flatten(d) {
  return { ...d.data, id: d.id, type: d.type, $by: d.by || null, $at: d.at || null, $pending: !!d.pending };
}

class Store {
  constructor() {
    this.listeners = new Set();
    this.eventListeners = new Set();
    this.version = 0;
    this.state = {
      phase: 'boot', // boot | auth | setup | invite | ready | error
      me: null, demo: false, sync: 'idle', online: typeof navigator === 'undefined' ? true : navigator.onLine,
      pending: 0, error: null, activity: [], activitySeq: 0,
    };
    this.server = new Map();
    this.seq = 0;
    this.pending = [];
    this.view = new Map();
    this.list = null;
    this.inflight = false;
    this.pulling = false;
    this.pullAgain = false;
    this.retryMs = 1500;
    this.lastInteraction = Date.now();
  }

  // ---------- assinatura ----------
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  onEvent(fn) { this.eventListeners.add(fn); return () => this.eventListeners.delete(fn); }
  event(type, payload) { for (const l of this.eventListeners) l(type, payload); }
  emit() { this.version++; this.list = null; for (const l of this.listeners) l(); }
  setState(patch) { Object.assign(this.state, patch); this.emit(); }

  docs() {
    if (!this.list) this.list = [...this.view.values()].map(flatten);
    return this.list;
  }
  get(id) { const d = this.view.get(id); return d ? flatten(d) : null; }

  key(k) {
    const hid = this.state.me?.household?.id || 'none';
    return `${hid}:${k}`;
  }

  // ---------- estado local ----------
  rebuild() {
    const view = new Map();
    for (const [id, d] of this.server) if (!d.deleted) view.set(id, d);
    const touched = new Map();
    for (const m of this.pending) {
      for (const op of m.ops) {
        const cur = touched.has(op.id) ? touched.get(op.id) : (view.get(op.id) || this.server.get(op.id));
        try {
          const next = applyOp(cur, op);
          touched.set(op.id, { ...(cur || {}), ...next, pending: true });
        } catch { /* operação inválida localmente: o servidor vai rejeitar */ }
      }
    }
    for (const [id, d] of touched) {
      if (d.deleted) view.delete(id);
      else view.set(id, d);
    }
    this.view = view;
    this.state.pending = this.pending.length;
    this.emit();
  }

  persist() {
    if (this.state.demo) {
      lsSet('demo:docs', [...this.server.values()]);
      return;
    }
    if (!this.state.me) return;
    clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      lsSet(this.key('snap'), { seq: this.seq, docs: [...this.server.values()] });
      lsSet(this.key('pending'), this.pending);
    }, 250);
  }

  ingest(docs, seq) {
    for (const d of docs || []) {
      const cur = this.server.get(d.id);
      // respostas podem chegar fora de ordem: nunca troca uma versão nova por uma antiga
      if (cur && cur.seq != null && d.seq != null && d.seq < cur.seq) continue;
      this.server.set(d.id, d);
    }
    if (seq != null && seq > this.seq) this.seq = seq;
    this.persist();
    this.rebuild();
  }

  // ---------- inicialização ----------
  async boot() {
    const params = new URLSearchParams(location.search);
    if (params.has('demo') || lsGet('demo:on')) return this.startDemo();
    this.setState({ phase: 'boot' });
    try {
      const me = await api('GET', '/api/me');
      lsSet('me', me);
      await this.start(me);
    } catch (e) {
      if (e.status === 401) {
        lsDel('me');
        this.setState({ phase: e.data?.needsSetup ? 'setup' : 'auth', setupNeedsToken: !!e.data?.setupNeedsToken });
        return;
      }
      if (e.status === 404 || e.status === 405) {
        // sem API (ex.: hospedagem estática): oferece a demonstração
        this.setState({ phase: 'error', error: 'noapi' });
        return;
      }
      const cached = lsGet('me');
      if (cached) {
        await this.start(cached, { offline: true });
        return;
      }
      this.setState({ phase: 'error', error: e.status ? e.message : 'offline' });
    }
  }

  async start(me, { offline = false } = {}) {
    this.state.me = me;
    this.state.demo = false;
    const snap = lsGet(this.key('snap'));
    this.server = new Map();
    this.seq = 0;
    if (snap && Array.isArray(snap.docs)) {
      for (const d of snap.docs) this.server.set(d.id, d);
      this.seq = snap.seq || 0;
    }
    this.pending = lsGet(this.key('pending'), []) || [];
    this.rebuild();
    this.setState({ phase: 'ready', sync: offline ? 'offline' : 'syncing' });
    this.installListeners();
    if (!offline) {
      await this.pull();
      this.flush();
      this.loadActivity();
    }
    this.connectRealtime();
  }

  installListeners() {
    if (this.listenersInstalled) return;
    this.listenersInstalled = true;
    window.addEventListener('online', () => { this.setState({ online: true }); this.pull(); this.flush(); });
    window.addEventListener('offline', () => this.setState({ online: false, sync: 'offline' }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { this.pull(); this.flush(); this.schedulePoll(); }
    });
    window.addEventListener('focus', () => this.pull());
    const touch = () => { this.lastInteraction = Date.now(); };
    for (const ev of ['pointerdown', 'keydown', 'scroll']) window.addEventListener(ev, touch, { passive: true });
  }

  // ---------- servidor ----------
  async pull() {
    if (this.state.demo || !this.state.me) return;
    if (this.pulling) { this.pullAgain = true; return; }
    this.pulling = true;
    try {
      let more = true;
      let guard = 0;
      while (more && guard++ < 50) {
        const res = await api('GET', `/api/sync?since=${this.seq}`);
        this.ingest(res.docs, res.seq);
        more = !!res.more;
        if (res.activitySeq && res.activitySeq > (this.state.activitySeq || 0)) this.loadActivity();
      }
      this.setState({ sync: this.pending.length ? 'syncing' : 'idle', online: true });
    } catch (e) {
      this.handleNetError(e);
    } finally {
      this.pulling = false;
      if (this.pullAgain) { this.pullAgain = false; this.pull(); }
    }
  }

  async flush() {
    if (this.state.demo || this.inflight || !this.pending.length || !this.state.me) return;
    this.inflight = true;
    const batch = this.pending.slice(0, 25);
    this.setState({ sync: 'syncing' });
    let again = false;
    try {
      const res = await api('POST', '/api/sync', { since: this.seq, mutations: batch });
      const done = new Set((res.results || []).map((r) => r.mid));
      const failed = (res.results || []).filter((r) => !r.ok);
      this.pending = this.pending.filter((m) => !done.has(m.mid));
      this.ingest(res.docs, res.seq);
      for (const f of failed) this.event('error', f.error || 'Não foi possível salvar uma alteração');
      this.retryMs = 1500;
      again = this.pending.length > 0;
      this.setState({ sync: this.pending.length ? 'syncing' : 'idle', online: true });
      if (res.activitySeq && res.activitySeq > (this.state.activitySeq || 0)) this.loadActivity();
    } catch (e) {
      if (e.status && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)) {
        // lote rejeitado como um todo: descarta para não travar a fila
        const ids = new Set(batch.map((m) => m.mid));
        this.pending = this.pending.filter((m) => !ids.has(m.mid));
        this.persist();
        this.rebuild();
        this.event('error', e.message);
        again = this.pending.length > 0;
      } else {
        this.handleNetError(e);
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => this.flush(), this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, 30000);
      }
    } finally {
      this.inflight = false;
      this.persist();
      if (again) this.flush();
    }
  }

  handleNetError(e) {
    if (e.status === 401) {
      this.event('error', 'Sua sessão expirou. Entre novamente.');
      this.logoutLocal();
      this.setState({ phase: 'auth', me: null });
      return;
    }
    this.setState({ sync: 'offline', online: e.status !== 0 ? this.state.online : false });
  }

  async loadActivity() {
    if (this.state.demo || !this.state.me) return;
    try {
      const res = await api('GET', '/api/activity?limit=40');
      const items = res.items || [];
      // algo que um agente de IA (Muse, Claude…) acabou de lançar: avisa na tela também
      if (this.activityLoaded) {
        const seen = this.state.activity.reduce((mx, a) => (typeof a.id === 'number' && a.id > mx ? a.id : mx), 0);
        for (const a of items.slice(0, 5).reverse()) {
          if (a.via && a.id > seen && Date.now() - new Date(a.at).getTime() < 3 * 60e3) this.event('agent', `${a.via} ${a.note}`);
        }
      }
      this.activityLoaded = true;
      this.setState({ activity: items, activitySeq: res.seq || 0 });
    } catch { /* não é crítico */ }
  }

  connectRealtime() {
    if (this.state.demo) return;
    this.disconnectRealtime();
    const mode = this.state.me?.realtime || 'poll';
    if (mode === 'sse' && typeof EventSource !== 'undefined') {
      const es = new EventSource('/api/events');
      this.es = es;
      es.addEventListener('change', (ev) => {
        try {
          const { seq } = JSON.parse(ev.data);
          if (seq > this.seq) this.pull();
        } catch { this.pull(); }
      });
      es.addEventListener('open', () => { this.setState({ realtime: 'live' }); this.pull(); });
      es.addEventListener('error', () => this.setState({ realtime: 'reconnecting' }));
    }
    this.schedulePoll();
  }

  disconnectRealtime() {
    if (this.es) { this.es.close(); this.es = null; }
    clearTimeout(this.pollTimer);
  }

  // SSE: rede de segurança a cada 30s. Polling: 3s ativo, 10s parado, pausa com a aba escondida.
  schedulePoll() {
    clearTimeout(this.pollTimer);
    if (this.state.demo || !this.state.me) return;
    const visible = document.visibilityState === 'visible';
    let ms;
    if (this.es && this.es.readyState === 1) ms = 30000;
    else if (!visible) return; // aba escondida: não consulta (o banco pode dormir); volta ao reabrir
    else ms = Date.now() - this.lastInteraction < 120000 ? 3000 : 10000;
    this.pollTimer = setTimeout(async () => {
      if (document.visibilityState === 'visible') await this.pull();
      this.schedulePoll();
    }, ms);
  }

  // ---------- mutações ----------
  mutate(ops, note = null) {
    if (!ops || !ops.length) return null;
    const m = { mid: newId('m'), ops: clone(ops), note, at: Date.now() };
    if (this.state.demo) {
      for (const op of m.ops) {
        const next = applyOp(this.server.get(op.id), op);
        this.server.set(op.id, { ...next, by: this.personIds().meId, at: new Date().toISOString() });
      }
      this.persist();
      this.rebuild();
      if (note) this.state.activity = [{ id: m.mid, note, userId: this.personIds().meId, at: new Date().toISOString() }, ...this.state.activity].slice(0, 40);
      return m.mid;
    }
    // valida localmente antes de enfileirar (erro aparece na hora)
    for (const op of m.ops) {
      const cur = this.view.get(op.id) || this.server.get(op.id);
      applyOp(cur, op);
    }
    this.pending.push(m);
    this.persist();
    this.rebuild();
    this.flush();
    return m.mid;
  }

  // ---------- autenticação ----------
  async login(email, password) {
    const me = await api('POST', '/api/login', { email, password });
    lsSet('me', me);
    await this.start(me);
  }

  async setup(payload) {
    const me = await api('POST', '/api/setup', { ...payload, month: monthOf(todayStr()) });
    lsSet('me', me);
    await this.start(me);
    if (payload.example) this.loadExample();
  }

  async acceptInvite(token, payload) {
    const me = await api('POST', `/api/invite/${encodeURIComponent(token)}/accept`, payload);
    lsSet('me', me);
    await this.start(me);
  }

  logoutLocal() {
    const me = this.state.me;
    this.disconnectRealtime();
    if (me) { lsDel(this.key('snap')); lsDel(this.key('pending')); }
    lsDel('me');
    this.server = new Map(); this.pending = []; this.seq = 0;
    this.rebuild();
  }

  async logout() {
    if (this.state.demo) {
      lsDel('demo:on'); lsDel('demo:docs');
      location.href = location.pathname;
      return;
    }
    try { await api('POST', '/api/logout', {}); } catch { /* ignora */ }
    this.logoutLocal();
    this.setState({ phase: 'auth', me: null });
  }

  async refreshMe() {
    if (this.state.demo) return;
    try {
      const me = await api('GET', '/api/me');
      lsSet('me', me);
      this.setState({ me });
    } catch { /* ignora */ }
  }

  // ---------- dados de exemplo ----------
  personIds() {
    const persons = this.docs().filter((d) => d.type === 'person').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const meP = persons.find((p) => p.userId === this.state.me?.user?.id) || persons[0];
    const partner = persons.find((p) => p.id !== meP?.id);
    return { meId: meP?.id, partnerId: partner?.id };
  }

  loadExample() {
    const { meId, partnerId } = this.personIds();
    if (!meId) return;
    const ops = exampleOps({ meId, partnerId, today: todayStr() });
    // conta nova: começa no mês do exemplo; com dados já lançados, não esconde meses anteriores
    const cur = this.get('settings');
    const st = ops.find((o) => o.id === 'settings');
    const hasData = this.docs().some((d) => ['bill', 'card', 'income', 'purchase', 'entry', 'movement'].includes(d.type));
    if (hasData && cur && cur.startMonth && st && cur.startMonth < st.set.startMonth) st.set.startMonth = cur.startMonth;
    this.mutate(ops, 'carregou os dados de exemplo');
  }

  clearData({ keepPeople = true } = {}) {
    const ops = [];
    for (const d of this.docs()) {
      if (keepPeople && (d.type === 'person' || d.type === 'settings' || d.type === 'prefs')) continue;
      ops.push({ id: d.id, type: d.type, del: true });
    }
    ops.push({ id: 'settings', type: 'settings', set: { startMonth: monthOf(todayStr()) } });
    this.mutate(ops, 'apagou todos os lançamentos');
  }

  // ---------- modo demonstração (sem servidor) ----------
  startDemo() {
    lsSet('demo:on', true);
    const me = {
      user: { id: 'demo-user', name: 'Pessoa 1', email: 'demo@duofinn.local' },
      household: { id: 'demo', name: 'Duo Finn' },
      realtime: 'none', demo: true,
    };
    this.state.me = me;
    this.state.demo = true;
    this.server = new Map();
    const saved = lsGet('demo:docs');
    if (saved && saved.length) {
      for (const d of saved) this.server.set(d.id, d);
    } else {
      const base = [
        { id: 'settings', type: 'settings', create: true, set: { splitMode: 'igual', housingRef: 30, housingMax: 60, startMonth: monthOf(todayStr()) } },
        { id: 'p-1', type: 'person', create: true, set: { name: 'Pessoa 1', initial: '1', color: 'blue', userId: 'demo-user', order: 0 } },
        { id: 'p-2', type: 'person', create: true, set: { name: 'Esposa', initial: 'E', color: 'pink', userId: null, order: 1 } },
      ];
      for (const op of [...base, ...exampleOps({ meId: 'p-1', partnerId: 'p-2', today: todayStr() })]) {
        const next = applyOp(this.server.get(op.id), op);
        this.server.set(op.id, { ...next, by: 'demo-user', at: new Date().toISOString() });
      }
      this.persist();
    }
    this.pending = [];
    this.rebuild();
    this.setState({ phase: 'ready', demo: true, sync: 'idle' });
  }

  resetDemo() {
    lsDel('demo:docs');
    this.startDemo();
  }
}

export const store = new Store();
if (typeof window !== 'undefined') window.__store = store;
