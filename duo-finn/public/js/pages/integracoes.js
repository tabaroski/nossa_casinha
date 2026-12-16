// Integrações: conectar agentes de IA (Muse no WhatsApp, Claude, ChatGPT…) pelo MCP,
// ver quem está conectado, gerar token pessoal e desconectar.
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { Icon, Modal, openModal, confirmDialog, toast, Field } from '../ui/core.js';
import { useModel, useStore } from '../app/state.js';
import { api } from '../data/store.js';
import { relTime } from '../lib/dates.js';

const isPrivateHost = (h) => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|.*\.local$)/.test(h) || /^[\d.]+(:\d+)?$/.test(h);

async function copy(text, label = 'Copiado') {
  try { await navigator.clipboard.writeText(text); toast(label); } catch { toast('Selecione e copie manualmente'); }
}

export function IntegracoesPage() {
  const m = useModel();
  const s = useStore();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const demo = s.state.demo;
  const load = () => api('GET', '/api/agents').then((r) => { setData(r); setErr(null); }).catch((e) => setErr(e.message));
  // recarrega quando o histórico muda (alguém conectou/desconectou, ou um agente usou o app)
  useEffect(() => { if (!demo) load(); }, [s.state.activitySeq]);

  const url = data?.mcpUrl || `${location.origin}/api/mcp`;
  const host = (() => { try { return new URL(url).host; } catch { return location.host; } })();
  const local = isPrivateHost(host) || !url.startsWith('https://');
  const items = data?.items || [];
  const who = (it) => (it.mine ? 'você' : m.personById(it.personId)?.name || it.userName || 'alguém');

  const disconnect = async (it) => {
    if (!(await confirmDialog({ title: `Desconectar ${it.name}?`, text: `${it.name} perde o acesso na hora. O que ele já lançou continua no app. Para usar de novo, é só conectar outra vez.`, confirm: 'Desconectar', danger: true }))) return;
    try { await api('DELETE', `/api/agents/${encodeURIComponent(it.id)}`); toast(`${it.name} desconectado`); load(); } catch (e) { toast(e.message, { tone: 'error' }); }
  };

  return html`<div>
    <div class="page-head">
      <div><h1>Integrações</h1><p>Conecte agentes de IA — como o Muse no WhatsApp ou o Claude — para lançar e consultar as finanças conversando.</p></div>
    </div>
    ${demo ? html`<div class="note-box warn" style="margin-bottom:16px">No modo demonstração não há servidor para os agentes acessarem. Publique o Duo Finn (Vercel ou Raspberry Pi) para conectar.</div>` : null}
    <div class="grid-2">
      <div class="card">
        <div class="card-head"><span class="int-ic"><${Icon} name="plug-connected" /></span><div><h3>Endereço do conector (MCP)</h3><div class="muted" style="font-size:11.5px">Cole este endereço no app do agente</div></div></div>
        <div class="invite-box"><input class="input" readonly value=${url} onFocus=${(e) => e.currentTarget.select()} aria-label="Endereço do conector MCP" />
          <button class="btn" onClick=${() => copy(url, 'Endereço copiado')}><${Icon} name="copy" />Copiar</button></div>
        ${local && !demo ? html`<div class="note-box warn mt12">Este endereço só funciona dentro da sua rede. Os agentes acessam pela internet: publique o Duo Finn com HTTPS (Vercel ou Cloudflare Tunnel no Pi) e use o endereço público.</div>` : null}
        <div class="howto mt16">
          <div class="howto-t"><${Icon} name="brand-whatsapp" />Muse (WhatsApp)</div>
          <ol>
            <li>No app do Muse: <b>Configurações → Conectores → Conectores personalizados</b>.</li>
            <li>Cole o endereço acima e confirme.</li>
            <li>Entre com seu e-mail e senha do Duo Finn e toque em <b>Permitir</b>.</li>
          </ol>
          <p class="muted">Depois é só mandar no WhatsApp: “lança 87,30 de mercado no Duo Finn”.</p>
        </div>
        <div class="howto">
          <div class="howto-t"><${Icon} name="sparkles" />Claude</div>
          <ol>
            <li><b>Personalizar → Conectores → Adicionar conector personalizado</b>.</li>
            <li>Cole o endereço e toque em <b>Conectar</b>.</li>
            <li>Entre com sua conta do Duo Finn e toque em <b>Permitir</b>.</li>
          </ol>
        </div>
        <p class="muted" style="font-size:11.5px;line-height:1.55;margin:10px 0 0">Funciona com qualquer agente compatível com MCP (com login OAuth ou token pessoal). Cada pessoa conecta com o próprio login; tudo o que o agente lançar aparece na hora para os dois, com o nome dele no histórico.</p>
      </div>

      <div class="card">
        <div class="card-head"><h3>Conexões</h3>${items.length ? html`<span class="tag">${items.length}</span>` : null}
          ${!demo ? html`<div class="right"><button class="btn sm" onClick=${() => openModal(TokenModal, { url, onDone: load })}><${Icon} name="key" />Token pessoal</button></div>` : null}</div>
        ${err ? html`<div class="form-error">${err}</div>` : null}
        ${!data && !err && !demo ? html`<div class="empty"><${Icon} name="loader-2" class="spin" />Carregando…</div>` : null}
        ${data && !items.length ? html`<div class="empty"><${Icon} name="plug-connected" />Nenhum agente conectado ainda.<br/>Siga o passo a passo ao lado.</div>` : null}
        ${items.map((it) => html`<div class="list-row" key=${it.id}>
          <span class=${`li ${it.alive ? (it.kind === 'token' ? 'amber' : '') : 'gray'}`}><${Icon} name=${it.kind === 'token' ? 'key' : 'sparkles'} /></span>
          <div class="lt">
            <div class="t">${it.name}${it.known && it.known !== it.name ? html` <span class="muted" style="font-weight:400">· ${it.known}</span>` : null}</div>
            <div class="s">
              <span class=${`tag ${it.access === 'write' ? 'blue' : ''}`}>${it.access === 'write' ? 'Ver e lançar' : 'Só ver'}</span>
              ${!it.alive ? html`<span class="tag amber">expirada — conecte de novo</span>` : null}
              <span>por ${who(it)}</span>
              <span>· ${it.lastUsedAt ? `usado ${relTime(it.lastUsedAt)}` : `conectado ${relTime(it.createdAt)}`}</span>
              ${it.kind === 'token' ? html`<span>· token pessoal</span>` : it.detail ? html`<span>· ${it.detail}</span>` : null}
            </div>
          </div>
          <button class="btn sm" onClick=${() => disconnect(it)}>Desconectar</button>
        </div>`)}
        <div class="note-box mt16">
          <b>Token pessoal</b> é para agentes que pedem uma chave em vez de login (n8n, scripts, automações). Use o endereço do conector com o cabeçalho:
          <code class="block">${'Authorization: Bearer <token>'}</code>
        </div>
      </div>
    </div>
  </div>`;
}

function TokenModal({ close, url, onDone }) {
  const [name, setName] = useState('');
  const [access, setAccess] = useState('write');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [token, setToken] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return setErr('Dê um nome (ex.: n8n, Muse, script)');
    setBusy(true); setErr(null);
    try {
      const r = await api('POST', '/api/agents/token', { name: name.trim(), access });
      setToken(r.token); onDone?.();
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  };
  if (token) {
    return html`<${Modal} title="Token criado" close=${close} icon="key" foot=${html`<button class="btn primary" onClick=${close}>Pronto, já copiei</button>`}>
      <p class="modal-desc">Copie agora: por segurança, ele não aparece de novo. Quem tiver este token acessa as finanças da casa — guarde como uma senha.</p>
      <div class="invite-box"><input class="input" readonly value=${token} onFocus=${(e) => e.currentTarget.select()} aria-label="Token" />
        <button class="btn" onClick=${() => copy(token, 'Token copiado')}><${Icon} name="copy" />Copiar</button></div>
      <div class="note-box mt12" style="line-height:1.6">Endereço:<code class="block">${url}</code>Cabeçalho:<code class="block">${`Authorization: Bearer ${token.slice(0, 12)}…`}</code></div>
    <//>`;
  }
  return html`<form onSubmit=${submit}><${Modal} title="Novo token pessoal" close=${close} icon="key"
      foot=${html`<button type="button" class="btn" onClick=${close}>Cancelar</button><button class="btn primary" disabled=${busy}>${busy ? 'Gerando…' : 'Gerar token'}</button>`}>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <${Field} label="Nome (para lembrar onde vai usar)"><input class="input" value=${name} onInput=${(e) => setName(e.currentTarget.value)} placeholder="Ex.: n8n, Muse, planilha" maxlength="40" autofocus /><//>
    <${Field} label="Acesso">
      <div class="radio-list">
        <label class=${access === 'write' ? 'on' : ''}><input type="radio" checked=${access === 'write'} onChange=${() => setAccess('write')} /><span><b>Ver e lançar</b></span></label>
        <label class=${access === 'read' ? 'on' : ''}><input type="radio" checked=${access === 'read'} onChange=${() => setAccess('read')} /><span><b>Só ver</b></span></label>
      </div>
    <//>
  <//></form>`;
}
