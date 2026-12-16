// Componentes básicos de interface (Preact + htm, sem etapa de build)
import { html, useState, useEffect, useRef, useLayoutEffect, render } from '../vendor/preact-htm.js';
import { ICONS } from '../lib/icons.js';
import { parts, brl, maskTyping, parseBRL, toInput } from '../lib/money.js';

export { html };

export function Icon({ name, class: cls = '', size, stroke, title }) {
  const inner = ICONS[name] || ICONS.circle;
  const filled = name.endsWith('-filled');
  const style = size ? `width:${size}px;height:${size}px` : undefined;
  return html`<svg class=${`ico ${cls}`} style=${style} viewBox="0 0 24 24" fill=${filled ? 'currentColor' : 'none'}
    stroke=${filled ? 'none' : 'currentColor'} stroke-width=${stroke || 1.75} stroke-linecap="round" stroke-linejoin="round"
    aria-hidden=${title ? undefined : 'true'} role=${title ? 'img' : undefined} dangerouslySetInnerHTML=${{ __html: (title ? `<title>${title}</title>` : '') + inner }}></svg>`;
}

// "R$ 5.304,28" com tamanhos diferentes para moeda, inteiro e centavos
export function Money({ cents, size = 'lg', approx = false, class: cls = '' }) {
  const p = parts(cents);
  return html`<span class=${`money ${size} ${p.neg ? 'neg' : ''} ${cls}`}>
    ${approx ? html`<span class="approx">≈</span>` : null}
    <span class="cur">${p.neg ? '−' : ''}R$</span><span class="int">${p.int}</span><span class="dec">,${p.dec}</span>
  </span>`;
}

export function Avatar({ person, size = '', ring = false }) {
  if (!person) return null;
  const initial = (person.initial || person.name || '?').slice(0, 2);
  return html`<span class=${`avatar ${size} c-${person.color || 'blue'}`} title=${person.name}>${initial}</span>`;
}

export function Dot({ person, color }) {
  return html`<span class=${`dot c-${color || person?.color || 'blue'}`}></span>`;
}

// tema claro/escuro para ilustrações 3D
export function Illus({ name, class: cls = '', dark }) {
  return html`<img class=${`illus ${cls}`} src=${`/assets/img/${name}${dark ? '-dark' : ''}.png`} alt="" draggable="false" />`;
}

// ---------- camada global (popovers, modais, toasts) ----------
let layerRoot = null;
function ensureLayer() {
  if (!layerRoot) {
    layerRoot = document.createElement('div');
    layerRoot.id = 'layers';
    document.body.appendChild(layerRoot);
  }
  return layerRoot;
}

const layerState = { modals: [], toasts: [], popover: null };
const layerListeners = new Set();
function emitLayers() { for (const l of layerListeners) l(); }

export function Layers() {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((v) => v + 1);
    layerListeners.add(fn);
    return () => layerListeners.delete(fn);
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (layerState.popover) closePopover();
      else if (layerState.modals.length) closeModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const pop = layerState.popover;
  return html`
    ${layerState.modals.map((m, i) => html`<${ModalFrame} key=${m.id} m=${m} top=${i === layerState.modals.length - 1} />`)}
    ${pop ? html`<${PopoverFrame} key=${pop.id} p=${pop} />` : null}
    <div class="toasts" role="status" aria-live="polite">
      ${layerState.toasts.map((t) => html`<div key=${t.id} class=${`toast ${t.tone || ''}`}>
        ${t.icon ? html`<${Icon} name=${t.icon} />` : t.tone === 'error' ? html`<${Icon} name="alert-triangle" />` : null}
        <span>${t.text}</span>
        ${t.action ? html`<button onClick=${() => { t.action.run(); dismissToast(t.id); }}>${t.action.label}</button>` : null}
      </div>`)}
    </div>`;
}

let uid = 0;
export function toast(text, opts = {}) {
  const id = ++uid;
  layerState.toasts = [...layerState.toasts.slice(-2), { id, text, ...opts }];
  emitLayers();
  setTimeout(() => dismissToast(id), opts.ms || (opts.action ? 6500 : 3200));
  return id;
}
export function dismissToast(id) {
  layerState.toasts = layerState.toasts.filter((t) => t.id !== id);
  emitLayers();
}

// ---------- modal ----------
export function openModal(Component, props = {}) {
  ensureLayer();
  const id = ++uid;
  layerState.modals = [...layerState.modals, { id, Component, props }];
  emitLayers();
  return id;
}
export function closeModal(id) {
  if (id == null) layerState.modals = layerState.modals.slice(0, -1);
  else layerState.modals = layerState.modals.filter((m) => m.id !== id);
  emitLayers();
}

function ModalFrame({ m, top }) {
  const ref = useRef();
  useEffect(() => {
    if (!top) return;
    const el = ref.current?.querySelector('[autofocus], input, select, textarea, button.primary');
    if (el && window.matchMedia('(hover: hover)').matches) el.focus();
  }, [top]);
  const close = () => closeModal(m.id);
  return html`<div class="modal-wrap" ref=${ref} onMouseDown=${(e) => { if (e.target === e.currentTarget) close(); }}>
    <${m.Component} ...${m.props} close=${close} />
  </div>`;
}

export function Modal({ title, close, children, foot, wide = false, icon, cls = '' }) {
  return html`<div class=${`modal ${wide ? 'wide' : ''} ${cls}`} role="dialog" aria-modal="true" aria-label=${title}>
    <div class="modal-head">
      ${icon ? html`<${Icon} name=${icon} />` : null}
      <h2>${title}</h2>
      <button class="icon-btn" onClick=${close} aria-label="Fechar"><${Icon} name="x" /></button>
    </div>
    <div class="modal-body">${children}</div>
    ${foot ? html`<div class="modal-foot">${foot}</div>` : null}
  </div>`;
}

export function confirmDialog({ title, text, confirm = 'Confirmar', danger = false, options = null }) {
  return new Promise((resolve) => {
    openModal(({ close }) => {
      const [opt, setOpt] = useState(options ? options[0].value : null);
      const done = (v) => { close(); resolve(v); };
      return html`<${Modal} title=${title} close=${() => done(false)} foot=${html`
        <button class="btn" onClick=${() => done(false)}>Cancelar</button>
        <button class=${`btn ${danger ? 'danger solid' : 'primary'}`} onClick=${() => done(options ? opt : true)}>${confirm}</button>`}>
        ${text ? html`<p class="modal-desc">${text}</p>` : null}
        ${options ? html`<div class="radio-list">${options.map((o) => html`<label class=${opt === o.value ? 'on' : ''}>
          <input type="radio" checked=${opt === o.value} onChange=${() => setOpt(o.value)} />
          <span><b>${o.label}</b>${o.hint ? html`<br/><span class="muted">${o.hint}</span>` : null}</span></label>`)}</div>` : null}
      <//>`;
    });
  });
}

// ---------- popover ancorado ----------
export function openPopover(anchorEl, Component, props = {}, { align = 'start', offset = 8, width } = {}) {
  ensureLayer();
  const id = ++uid;
  layerState.popover = { id, anchorEl, Component, props, align, offset, width };
  emitLayers();
  return id;
}
export function closePopover() {
  if (!layerState.popover) return;
  layerState.popover = null;
  emitLayers();
}
export function togglePopover(anchorEl, Component, props, opts) {
  if (layerState.popover && layerState.popover.anchorEl === anchorEl) return closePopover();
  return openPopover(anchorEl, Component, props, opts);
}

function PopoverFrame({ p }) {
  const ref = useRef();
  const [pos, setPos] = useState({ left: -9999, top: -9999 });
  useLayoutEffect(() => {
    const place = () => {
      const a = p.anchorEl.getBoundingClientRect();
      const el = ref.current;
      if (!el) return;
      const w = el.offsetWidth; const h = el.offsetHeight;
      let left = p.align === 'end' ? a.right - w : p.align === 'center' ? a.left + a.width / 2 - w / 2 : a.left;
      left = Math.max(10, Math.min(left, window.innerWidth - w - 10));
      let top = a.bottom + p.offset;
      if (top + h > window.innerHeight - 10 && a.top - p.offset - h > 10) top = a.top - p.offset - h;
      top = Math.max(10, Math.min(top, window.innerHeight - h - 10));
      setPos({ left, top });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [p]);
  return html`<div class="pop-layer" onMouseDown=${(e) => { if (e.target === e.currentTarget) closePopover(); }}
      onTouchStart=${(e) => { if (e.target === e.currentTarget) closePopover(); }}></div>
    <div class="popover" ref=${ref} style=${`left:${pos.left}px;top:${pos.top}px;${p.width ? `width:${p.width}px` : ''}`}>
      <${p.Component} ...${p.props} close=${closePopover} />
    </div>`;
}

export function mountLayers() {
  render(html`<${Layers} />`, ensureLayer());
}

// ---------- campos de formulário ----------
// Campo de valor: aceita "2150", "2.150,00", "2150,5"; formata ao sair do campo
export function MoneyInput({ value, onChange, placeholder = '0,00', autofocus = false, id }) {
  const [text, setText] = useState(value != null ? toInput(value) : '');
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current && parseBRL(text) !== value) setText(value != null ? toInput(value) : '');
    // eslint-disable-next-line
  }, [value]);
  return html`<div class="input-wrap"><span class="prefix">R$</span>
    <input id=${id} class="input money-in" inputmode="decimal" autocomplete="off" placeholder=${placeholder} value=${text} autofocus=${autofocus}
      onFocus=${() => { focused.current = true; }}
      onBlur=${() => { focused.current = false; const v = parseBRL(text); if (v != null) setText(toInput(v)); }}
      onInput=${(e) => {
        const raw = e.currentTarget.value.replace(/[^\d.,]/g, '');
        setText(raw);
        onChange(parseBRL(raw));
      }} /></div>`;
}

export function Field({ label, hint, error, children, for: htmlFor }) {
  return html`<div class="field">
    ${label ? html`<label for=${htmlFor}>${label}</label>` : null}
    ${children}
    ${error ? html`<div class="err">${error}</div>` : hint ? html`<div class="hint">${hint}</div>` : null}
  </div>`;
}

export function Segmented({ value, onChange, options }) {
  return html`<div class="segmented" role="tablist">${options.map((o) => html`
    <button type="button" role="tab" aria-selected=${value === o.value} class=${value === o.value ? 'on' : ''} onClick=${() => onChange(o.value)}>
      ${o.icon || null}${o.label}</button>`)}</div>`;
}

export function Switch({ checked, onChange, label, hint }) {
  return html`<label class="switch"><input type="checkbox" checked=${checked} onChange=${(e) => onChange(e.currentTarget.checked)} />
    <span class="tr"></span><span class="sw-text">${label}${hint ? html`<small>${hint}</small>` : null}</span></label>`;
}

export function moneyText(c, opts) { return brl(c, opts); }
