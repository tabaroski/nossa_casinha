// Tela de permissão: um agente de IA (Muse, Claude…) pediu para conectar ao Duo Finn.
// Chega aqui por /api/oauth/authorize → #/conectar/<id>. A pessoa entra (se precisar), escolhe o
// acesso e toca em Permitir; o app volta para o agente com o código de autorização.
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { Icon } from '../ui/core.js';
import { api, store } from '../data/store.js';
import { go } from '../app/state.js';
import { Brand } from './auth.js';

export function ConnectScreen({ id }) {
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState(null);
  const [access, setAccess] = useState('write');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const demo = store.state.demo;

  useEffect(() => {
    if (demo || !id) return;
    api('GET', `/api/oauth/request/${encodeURIComponent(id)}`)
      .then((r) => { setInfo(r); if (!r.canWrite) setAccess('read'); })
      .catch((e) => setErr(e.message));
  }, [id]);

  const decide = async (approve) => {
    setBusy(true); setErr(null);
    try {
      const r = await api('POST', `/api/oauth/request/${encodeURIComponent(id)}/${approve ? 'approve' : 'deny'}`, approve ? { access } : {});
      setDone({ approve, redirect: r.redirect });
      setTimeout(() => location.replace(r.redirect), approve ? 700 : 200);
    } catch (e) {
      setErr(e.message); setBusy(false);
    }
  };

  let body;
  if (demo) {
    body = html`<h1>Conectar um agente</h1>
      <p class="lead">Você está no modo demonstração. Saia da demonstração e entre na conta da casa para conectar um agente de IA.</p>
      <button class="btn lg" onClick=${() => store.logout()}>Sair da demonstração</button>`;
  } else if (done) {
    body = html`<div class="connect-done">
      <span class=${`connect-ic ${done.approve ? 'ok' : ''}`}><${Icon} name=${done.approve ? 'circle-check' : 'x'} /></span>
      <h1>${done.approve ? 'Conectado!' : 'Conexão cancelada'}</h1>
      <p class="lead">${done.approve ? `Voltando para ${info?.client?.name || 'o agente'}…` : 'Voltando para o app do agente…'}</p>
      <a class="btn lg" href=${done.redirect}>Se não voltar sozinho, toque aqui</a>
    </div>`;
  } else if (!info && err) {
    body = html`<h1>Não deu para conectar</h1>
      <p class="lead">${err}</p>
      <button class="btn lg" onClick=${() => go('visao')}>Ir para o painel</button>`;
  } else if (!info) {
    body = html`<div class="empty"><${Icon} name="loader-2" class="spin" />Abrindo pedido de conexão…</div>`;
  } else {
    const name = info.client.name;
    body = html`
      <div class="connect-head">
        <span class="connect-ic"><${Icon} name="plug-connected" /></span>
        <div><h1>Conectar ${name}?</h1>
          <div class="connect-host">Depois de permitir, você volta para <b>${info.client.host}</b>
            ${info.client.known ? html`<span class="tag green"><${Icon} name="check" />${info.client.known}</span>` : null}</div></div>
      </div>
      <p class="lead">${name} vai poder usar as finanças da casa em nome de <b>${info.user.name}</b>.</p>
      ${err ? html`<div class="form-error">${err}</div>` : null}
      ${!info.sameBrowser ? html`<div class="form-error">Este pedido foi aberto em outro navegador. Por segurança, volte ao app do agente e toque em conectar de novo — o link precisa abrir aqui mesmo.</div>` : null}
      <div class="radio-list">
        ${info.canWrite ? html`<label class=${access === 'write' ? 'on' : ''}><input type="radio" name="acc" checked=${access === 'write'} onChange=${() => setAccess('write')} />
          <span><b>Ver e lançar</b><br/><span class="muted">Consultar saldo, contas e faturas; lançar gastos, receitas, compras e assinaturas; marcar contas como pagas.</span></span></label>` : null}
        <label class=${access === 'read' ? 'on' : ''}><input type="radio" name="acc" checked=${access === 'read'} onChange=${() => setAccess('read')} />
          <span><b>Só ver</b><br/><span class="muted">Consultar, sem mudar nada.</span></span></label>
      </div>
      <p class="connect-note"><${Icon} name="info-circle" /><span>Tudo o que ${name} lançar aparece na hora para vocês dois, com o nome dele no histórico. Dá para desconectar quando quiser em <b>Integrações</b>.</span></p>
      ${!info.client.known ? html`<div class="note-box warn" style="margin-bottom:14px">Só permita se foi você que acabou de pedir esta conexão no app do agente.</div>` : null}
      <button class="btn lg primary" disabled=${busy || !info.sameBrowser} onClick=${() => decide(true)}>${busy ? 'Conectando…' : 'Permitir'}</button>
      <button class="btn lg ghost mt8" disabled=${busy} onClick=${() => decide(false)}>Cancelar</button>`;
  }
  return html`<div class="auth"><div class="auth-card connect"><${Brand} />${body}</div></div>`;
}
