// Visual de cartão de crédito (sem logotipos de bancos — só o nome que vocês cadastram)
import { html } from '../vendor/preact-htm.js';
import { Icon } from './core.js';
import { brl } from '../lib/money.js';
import { fmtDM } from '../lib/dates.js';

export function Chip() {
  return html`<svg class="chip-svg" viewBox="0 0 35 27" aria-hidden="true">
    <defs>
      <linearGradient id="chipg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#f7f7f8" /><stop offset=".45" stop-color="#d4d4d8" /><stop offset=".7" stop-color="#ececee" /><stop offset="1" stop-color="#c8c8cc" />
      </linearGradient>
    </defs>
    <rect x=".5" y=".5" width="34" height="26" rx="5.5" fill="url(#chipg)" stroke="rgba(0,0,0,.18)" />
    <path d="M12.5 .8v7.4c0 1.3-.9 2.3-2.2 2.3H.8M12.5 26.2v-7.4c0-1.3-.9-2.3-2.2-2.3H.8M22.5 .8v7.4c0 1.3.9 2.3 2.2 2.3h9.5M22.5 26.2v-7.4c0-1.3.9-2.3 2.2-2.3h9.5M12.5 13.5h10M.8 13.5h3M31.2 13.5h3"
      fill="none" stroke="rgba(30,30,35,.55)" stroke-width="1.15" stroke-linecap="round" />
  </svg>`;
}

const STATUS = { aberta: 'Aberta', fechada: 'Fechada', paga: 'Paga', vencida: 'Vencida' };

export function CardVisual({ card, m, M, onClick, selected = false, dim = false }) {
  const status = m.statementStatus(card, M);
  const lim = m.cardLimit(card);
  const due = m.dueDate(card, M);
  return html`<button type="button" class=${`cc t-${card.theme || 'black'} ${selected ? 'sel' : ''} ${dim ? 'dim' : ''}`} onClick=${onClick}
      aria-label=${`Cartão ${card.bank} ${card.name}`}>
    <div class="cc-top">
      <span class="cc-bank">${card.bank ? html`<${Icon} name="building-bank" />` : null}${card.bank || ''}</span>
      ${status ? html`<span class="cc-pill">${STATUS[status]}</span>` : null}
    </div>
    <div class="cc-mid">
      <${Chip} />
      <span class="cc-name">${card.name || ''}</span>
      <${Icon} name="nfc" class="cc-contactless" stroke="1.6" />
    </div>
    <div class="cc-bottom">
      <div><div class="cc-k">Vence</div><div class="cc-v">${fmtDM(due)}</div></div>
      ${card.limit ? html`<div class="r"><div class="cc-k">Limite livre</div><div class="cc-v">${brl(lim.available)}</div></div>` : null}
    </div>
  </button>`;
}
