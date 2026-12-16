// Telas de acesso: entrar, primeira configuração, aceitar convite, erros
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { Icon } from '../ui/core.js';
import { store, api } from '../data/store.js';
import { useStore, go, ui } from '../app/state.js';

export function Brand() {
  return html`<div class="auth-brand">
    <span class="duo"><span class="avatar c-blue">D</span><span class="avatar c-pink" style="margin-left:-6px;box-shadow:0 0 0 2px var(--surface)">F</span></span>
    <div><div class="brand-name">Duo Finn</div><div class="brand-sub">Finanças em casal</div></div>
  </div>`;
}

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    // vindo de um pedido de conexão de agente (#/conectar/...), continua nele depois de entrar
    try { await store.login(email.trim(), password); if (ui.route.page !== 'conectar') go('visao'); } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  };
  const connecting = ui.route.page === 'conectar';
  return html`<form class="auth-card" onSubmit=${submit}>
    <${Brand} />
    <h1>Entrar</h1>
    <p class="lead">${connecting ? 'Entre com sua conta do Duo Finn para autorizar a conexão do agente de IA.' : 'Acesse as finanças da casa.'}</p>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <div class="field"><label for="em">E-mail</label><input id="em" class="input" type="email" autocomplete="username" value=${email} onInput=${(e) => setEmail(e.currentTarget.value)} required autofocus /></div>
    <div class="field"><label for="pw">Senha</label><input id="pw" class="input" type="password" autocomplete="current-password" value=${password} onInput=${(e) => setPassword(e.currentTarget.value)} required /></div>
    <button class="btn lg primary" disabled=${busy}>${busy ? 'Entrando…' : 'Entrar'}</button>
    <div class="alt">Esqueceu a senha? Quem administra o servidor pode redefinir com <code>npm run reset-password</code>.</div>
  </form>`;
}

function Setup({ needsToken }) {
  const [name, setName] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [example, setExample] = useState(true);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (password.length < 8) return setErr('A senha precisa ter pelo menos 8 caracteres');
    setBusy(true); setErr(null);
    try {
      await store.setup({ name: name.trim(), partnerName: partnerName.trim(), email: email.trim(), password, setupToken: setupToken.trim() || undefined, example });
      go('visao');
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  };
  return html`<form class="auth-card" onSubmit=${submit}>
    <${Brand} />
    <h1>Vamos começar</h1>
    <p class="lead">Crie o acesso de vocês. Depois você manda um convite para a outra pessoa entrar com o próprio login.</p>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <div class="row2">
      <div class="field"><label for="nm">Seu nome</label><input id="nm" class="input" value=${name} onInput=${(e) => setName(e.currentTarget.value)} required maxlength="40" autofocus /></div>
      <div class="field"><label for="pn">Nome dela/dele</label><input id="pn" class="input" value=${partnerName} onInput=${(e) => setPartnerName(e.currentTarget.value)} placeholder="Ex.: Esposa" required maxlength="40" /></div>
    </div>
    <div class="field"><label for="em">Seu e-mail (usado para entrar)</label><input id="em" class="input" type="email" autocomplete="username" value=${email} onInput=${(e) => setEmail(e.currentTarget.value)} required /></div>
    <div class="field"><label for="pw">Senha</label><input id="pw" class="input" type="password" autocomplete="new-password" value=${password} onInput=${(e) => setPassword(e.currentTarget.value)} required minlength="8" /><div class="hint">Mínimo de 8 caracteres</div></div>
    ${needsToken ? html`<div class="field"><label for="tk">Código de instalação</label><input id="tk" class="input" value=${setupToken} onInput=${(e) => setSetupToken(e.currentTarget.value)} required /><div class="hint">É o valor de SETUP_TOKEN configurado no servidor.</div></div>` : null}
    <div class="radio-list" style="margin-bottom:16px">
      <label class=${example ? 'on' : ''}><input type="radio" checked=${example} onChange=${() => setExample(true)} /><span><b>Começar com dados de exemplo</b><br/><span class="muted">Para explorar. Dá para apagar tudo depois em Nossa renda → Dados.</span></span></label>
      <label class=${!example ? 'on' : ''}><input type="radio" checked=${!example} onChange=${() => setExample(false)} /><span><b>Começar do zero</b><br/><span class="muted">Vocês cadastram salários, contas e cartões.</span></span></label>
    </div>
    <button class="btn lg primary" disabled=${busy}>${busy ? 'Criando…' : 'Criar acesso'}</button>
  </form>`;
}

function AcceptInvite({ token }) {
  const [info, setInfo] = useState(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api('GET', `/api/invite/${encodeURIComponent(token)}`).then((r) => { setInfo(r); setName(r.partnerName || ''); }).catch((e) => setInfo({ valid: false, error: e.message }));
  }, [token]);
  const submit = async (e) => {
    e.preventDefault();
    if (password.length < 8) return setErr('A senha precisa ter pelo menos 8 caracteres');
    setBusy(true); setErr(null);
    try { await store.acceptInvite(token, { name: name.trim(), email: email.trim(), password }); location.hash = '#/'; } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  };
  if (!info) return html`<div class="auth-card"><${Brand} /><div class="empty"><${Icon} name="loader-2" class="spin" />Abrindo convite…</div></div>`;
  if (!info.valid) {
    return html`<div class="auth-card"><${Brand} /><h1>Convite inválido</h1>
      <p class="lead">${info.error || 'Este link expirou ou já foi usado. Peça um novo convite.'}</p>
      <button class="btn lg" onClick=${() => { location.hash = '#/'; }}>Ir para o início</button></div>`;
  }
  return html`<form class="auth-card" onSubmit=${submit}>
    <${Brand} />
    <h1>${info.inviterName} te convidou</h1>
    <p class="lead">Crie seu acesso para organizar as finanças da casa juntos. Cada um usa o próprio login e tudo sincroniza na hora.</p>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <div class="field"><label for="nm">Seu nome</label><input id="nm" class="input" value=${name} onInput=${(e) => setName(e.currentTarget.value)} required maxlength="40" /></div>
    <div class="field"><label for="em">Seu e-mail</label><input id="em" class="input" type="email" autocomplete="username" value=${email} onInput=${(e) => setEmail(e.currentTarget.value)} required autofocus /></div>
    <div class="field"><label for="pw">Crie uma senha</label><input id="pw" class="input" type="password" autocomplete="new-password" value=${password} onInput=${(e) => setPassword(e.currentTarget.value)} required minlength="8" /><div class="hint">Mínimo de 8 caracteres</div></div>
    <button class="btn lg primary" disabled=${busy}>${busy ? 'Criando…' : 'Entrar na conta da casa'}</button>
  </form>`;
}

export function AuthScreen({ mode, token }) {
  const s = useStore();
  let body;
  if (mode === 'invite') body = html`<${AcceptInvite} token=${token} />`;
  else if (mode === 'setup') body = html`<${Setup} needsToken=${s.state.setupNeedsToken} />`;
  else if (mode === 'error') {
    const noapi = s.state.error === 'noapi';
    body = html`<div class="auth-card"><${Brand} />
      <h1>${noapi ? 'Servidor não encontrado' : 'Não deu para conectar'}</h1>
      <p class="lead">${noapi ? 'Esta cópia está sem o backend (API). Veja o README para rodar no Raspberry Pi ou publicar na Vercel. Enquanto isso, dá para abrir a demonstração local.' : 'Verifique sua internet e tente de novo.'}</p>
      <div class="flex wrap">
        <button class="btn lg primary" onClick=${() => store.boot()}>Tentar de novo</button>
        <button class="btn lg" onClick=${() => store.startDemo()}>Abrir demonstração</button>
      </div></div>`;
  } else body = html`<${Login} />`;
  return html`<div class="auth">${body}</div>`;
}
