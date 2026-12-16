// Formulários (modais) de criação e edição
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import {
  Modal, Icon, Avatar, MoneyInput, Field, Segmented, Switch, confirmDialog, toast, closeModal, openModal,
} from '../ui/core.js';
import { getModel } from './state.js';
import { store, api } from '../data/store.js';
import {
  saveBill, deleteBill, saveCard, archiveCard, deleteCard, savePurchase, deletePurchase, saveEntry, deleteEntry,
  saveMovement, deleteMovement, setBillActual, clearBillActual, saveIncome, deleteIncome, savePerson, setDiaADia,
  saveSubscription, endSubscription, reactivateSubscription, saveBudgets,
} from './actions.js';
import { CATEGORIES, CARD_THEMES, PERSON_COLORS, valueAt, hasOverride, statementFor, installmentsOf, iconFor, subscriptionValueAt } from '../data/model.js';
import { brl } from '../lib/money.js';
import { addMonths, monthLabel, monthTiny, todayStr, monthOf, isYMD, monthNameLower, currentMonth, monthRange } from '../lib/dates.js';

function monthOptions(center, before = 12, after = 30, min) {
  const out = [];
  for (let k = -before; k <= after; k++) {
    const mm = addMonths(center, k);
    if (min && mm < min) continue;
    out.push(mm);
  }
  return out;
}

function PersonPicker({ value, onChange, labelMe = 'Você' }) {
  const m = getModel();
  return html`<${Segmented} value=${value} onChange=${onChange}
    options=${m.persons.map((p) => ({ value: p.id, label: p.id === m.me?.id ? labelMe : p.name, icon: html`<${Avatar} person=${p} size="xs" />` }))} />`;
}

function CategoryGrid({ value, onChange, list = CATEGORIES }) {
  return html`<div class="cat-grid">${list.map((c) => html`<button type="button" class=${value === c.id ? 'on' : ''} onClick=${() => onChange(c.id)}>
    <${Icon} name=${c.icon} />${c.label}</button>`)}</div>`;
}

const DAY_OPTIONS = Array.from({ length: 31 }, (_, i) => i + 1);

// ---------------- Conta ----------------
export function BillForm({ bill, month, scope: scopeDefault, close }) {
  const m = getModel();
  const M = month || currentMonth();
  const editing = !!bill;
  const [name, setName] = useState(bill?.name || '');
  const [amount, setAmount] = useState(bill ? valueAt(bill, M) : null);
  const [estimated, setEstimated] = useState(!!bill?.estimated);
  const [scope, setScope] = useState(bill?.scope || scopeDefault || 'casa');
  const [payerId, setPayerId] = useState(bill?.payerId || m.me?.id);
  const [ownerId, setOwnerId] = useState(bill?.ownerId || m.me?.id);
  const [dueDay, setDueDay] = useState(bill?.dueDay || 5);
  const initialRep = bill ? (bill.installments ? 'parcelada' : bill.endMonth && bill.endMonth === bill.startMonth ? 'unica' : 'fixa') : 'fixa';
  const [rep, setRep] = useState(initialRep);
  const [installments, setInstallments] = useState(bill?.installments || 10);
  const [startMonth, setStartMonth] = useState(bill?.startMonth || M);
  const [category, setCategory] = useState(bill?.category || (scopeDefault === 'casa' ? 'moradia' : 'outros'));
  const [housing, setHousing] = useState(bill ? bill.housing !== false : true);
  const [notes, setNotes] = useState(bill?.notes || '');
  const [isObra, setIsObra] = useState(!!bill?.obra);
  const [obra, setObra] = useState(bill?.obra || { bank: '', progress: 0, delivery: addMonths(M, 12), kind: 'juros de obra' });
  const [changeScope, setChangeScope] = useState('forward');
  const [err, setErr] = useState(null);
  const amountChanged = editing && amount !== valueAt(bill, M);

  const submit = (e) => {
    e?.preventDefault();
    if (!name.trim()) return setErr('Dê um nome para a conta');
    if (amount == null || amount < 0) return setErr('Informe o valor');
    const data = {
      name, amount, estimated, scope, payerId, ownerId, dueDay: Number(dueDay), category,
      housing: scope === 'casa' ? housing && category !== 'reserva' : undefined,
      startMonth: rep === 'unica' && !editing ? M : startMonth,
      endMonth: rep === 'unica' ? (editing ? startMonth : M) : null,
      installments: rep === 'parcelada' ? Math.max(2, Math.min(240, Number(installments) || 2)) : null,
      notes: notes.trim() || null,
      obra: isObra && scope === 'casa' ? { ...obra, progress: Math.max(0, Math.min(100, Number(obra.progress) || 0)) } : null,
    };
    if (rep === 'unica' && !editing) data.startMonth = M;
    saveBill({ existing: bill, data, M, scopeOfChange: changeScope });
    close();
    if (!editing) toast(`Conta “${name.trim()}” adicionada`);
  };

  const remove = async () => {
    const recurring = !bill.installments && !(bill.endMonth && bill.endMonth === bill.startMonth);
    const options = recurring && M > bill.startMonth
      ? [
        { value: 'once', label: `Só em ${monthTiny(M)}`, hint: 'Pula este mês; continua nos outros' },
        { value: 'forward', label: `De ${monthTiny(M)} em diante`, hint: 'Mantém o histórico dos meses anteriores' },
        { value: 'all', label: 'Apagar de todos os meses', hint: 'Remove a conta e o histórico' },
      ]
      : recurring ? [
        { value: 'once', label: `Só em ${monthTiny(M)}`, hint: 'Pula este mês; continua nos outros' },
        { value: 'all', label: 'Apagar de todos os meses' },
      ] : null;
    const res = await confirmDialog({ title: `Excluir “${bill.name}”?`, text: options ? null : 'A conta será removida de todos os meses.', confirm: 'Excluir', danger: true, options });
    if (!res) return;
    deleteBill(bill, M, res === true ? 'all' : res);
    close();
  };

  const months = monthOptions(M, 12, 36);
  return html`<form onSubmit=${submit}><${Modal} title=${editing ? 'Editar conta' : 'Nova conta'} close=${close} foot=${html`
      ${editing ? html`<button type="button" class="btn danger left" onClick=${remove}><${Icon} name="trash" />Excluir</button>` : null}
      <button type="button" class="btn" onClick=${close}>Cancelar</button>
      <button type="submit" class="btn primary">${editing ? 'Salvar' : 'Adicionar'}</button>`}>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <${Field} label="Nome"><input class="input" value=${name} onInput=${(e) => setName(e.currentTarget.value)} placeholder="Ex.: Aluguel, Luz, Academia" autofocus maxlength="80" /><//>
    <div class="row2">
      <${Field} label=${editing ? `Valor em ${monthTiny(M)}` : 'Valor'}><${MoneyInput} value=${amount} onChange=${setAmount} /><//>
      <${Field} label="Vence todo dia">
        <select class="select" value=${dueDay} onChange=${(e) => setDueDay(Number(e.currentTarget.value))}>${DAY_OPTIONS.map((d) => html`<option value=${d}>${String(d).padStart(2, '0')}</option>`)}</select>
      <//>
    </div>
    ${amountChanged && rep !== 'unica' ? html`<div class="field"><div class="radio-list">
      <label class=${changeScope === 'forward' ? 'on' : ''}><input type="radio" checked=${changeScope === 'forward'} onChange=${() => setChangeScope('forward')} />Mudar de ${monthTiny(M)} em diante</label>
      <label class=${changeScope === 'once' ? 'on' : ''}><input type="radio" checked=${changeScope === 'once'} onChange=${() => setChangeScope('once')} />Só em ${monthTiny(M)}</label>
    </div></div>` : null}
    <div class="field"><${Switch} checked=${estimated} onChange=${setEstimated} label="Valor estimado" hint="Para contas que variam (luz, juros de obra). Aparece com ≈ até você lançar o valor real." /></div>
    <${Field} label="Essa conta é"><${Segmented} value=${scope} onChange=${setScope} options=${[{ value: 'casa', label: 'Da casa (dividida)' }, { value: 'pessoal', label: 'Pessoal' }]} /><//>
    ${scope === 'casa'
      ? html`<${Field} label="Quem paga (o outro devolve a parte dele no acerto)"><${PersonPicker} value=${payerId} onChange=${setPayerId} /><//>`
      : html`<${Field} label="De quem é"><${PersonPicker} value=${ownerId} onChange=${setOwnerId} /><//>`}
    <${Field} label="Repetição"><${Segmented} value=${rep} onChange=${setRep} options=${[{ value: 'fixa', label: 'Todo mês' }, { value: 'parcelada', label: 'Parcelada' }, { value: 'unica', label: 'Só este mês' }]} /><//>
    ${rep === 'fixa' ? html`<${Field} label="A partir de"><select class="select" value=${startMonth} onChange=${(e) => setStartMonth(e.currentTarget.value)}>${months.map((mm) => html`<option value=${mm}>${monthLabel(mm)}</option>`)}</select><//>` : null}
    ${rep === 'parcelada' ? html`<div class="row2">
      <${Field} label="Parcelas"><input class="input" type="number" min="2" max="240" value=${installments} onInput=${(e) => setInstallments(e.currentTarget.value)} /><//>
      <${Field} label="1ª parcela em"><select class="select" value=${startMonth} onChange=${(e) => setStartMonth(e.currentTarget.value)}>${months.map((mm) => html`<option value=${mm}>${monthLabel(mm)}</option>`)}</select><//>
    </div>` : null}
    <${Field} label="Categoria"><${CategoryGrid} value=${category} onChange=${(c) => { setCategory(c); if (c === 'reserva') setHousing(false); }} list=${CATEGORIES.filter((c) => c.id !== 'dia-a-dia')} /><//>
    <details class="details" open=${!!(bill?.obra || bill?.notes)}>
      <summary><${Icon} name="chevron-right" />Mais opções</summary>
      ${scope === 'casa' ? html`<div class="field"><${Switch} checked=${housing && category !== 'reserva'} onChange=${setHousing} label="Conta como moradia" hint="Entra no cálculo de quanto vocês gastam pra morar" /></div>` : null}
      ${scope === 'casa' ? html`<div class="field"><${Switch} checked=${isObra} onChange=${(v) => { setIsObra(v); if (v) { setEstimated(true); setCategory('moradia'); } }} label="É uma obra ou financiamento" hint="Mostra o card de obra com histórico e andamento" /></div>` : null}
      ${isObra && scope === 'casa' ? html`<div class="row3">
        <${Field} label="Banco"><input class="input" value=${obra.bank} onInput=${(e) => setObra({ ...obra, bank: e.currentTarget.value })} placeholder="Caixa" /><//>
        <${Field} label="Andamento (%)"><input class="input" type="number" min="0" max="100" value=${obra.progress} onInput=${(e) => setObra({ ...obra, progress: e.currentTarget.value })} /><//>
        <${Field} label="Entrega"><select class="select" value=${obra.delivery} onChange=${(e) => setObra({ ...obra, delivery: e.currentTarget.value })}>${monthOptions(M, 0, 72).map((mm) => html`<option value=${mm}>${monthTiny(mm)}</option>`)}</select><//>
      </div>` : null}
      <${Field} label="Observações"><textarea class="textarea" value=${notes} onInput=${(e) => setNotes(e.currentTarget.value)} placeholder="Opcional" maxlength="500"></textarea><//>
    </details>
  <//></form>`;
}

// ---------------- Valor real da obra ----------------
export function ObraActualForm({ bill, month, close }) {
  const [v, setV] = useState(valueAt(bill, month));
  const has = hasOverride(bill, month);
  return html`<${Modal} title=${`Valor real de ${monthNameLower(month)}`} close=${close} foot=${html`
    ${has ? html`<button class="btn left" onClick=${() => { clearBillActual(bill, month); close(); }}>Voltar ao estimado</button>` : null}
    <button class="btn" onClick=${close}>Cancelar</button>
    <button class="btn primary" onClick=${() => { if (v != null) { setBillActual(bill, month, v); close(); } }}>Salvar</button>`}>
    <p class="modal-desc">Quanto foi debitado de “${bill.name}” em ${monthNameLower(month)}? O valor estimado continua valendo para os próximos meses.</p>
    <${Field} label="Valor debitado"><${MoneyInput} value=${v} onChange=${setV} autofocus /><//>
  <//>`;
}

export function ObraForm({ bill, close }) {
  const o = bill.obra || {};
  const [bank, setBank] = useState(o.bank || '');
  const [progress, setProgress] = useState(o.progress ?? 0);
  const [delivery, setDelivery] = useState(o.delivery || addMonths(currentMonth(), 12));
  const [kind, setKind] = useState(o.kind || 'juros de obra');
  const save = () => {
    store.mutate([{ id: bill.id, type: 'bill', set: { obra: { ...o, bank: bank.trim(), progress: Math.max(0, Math.min(100, Number(progress) || 0)), delivery, kind } } }], `atualizou a obra “${bill.name}” (${progress}%)`);
    close();
  };
  return html`<${Modal} title=${`Obra: ${bill.name}`} close=${close} foot=${html`<button class="btn" onClick=${close}>Cancelar</button><button class="btn primary" onClick=${save}>Salvar</button>`}>
    <div class="row2">
      <${Field} label="Banco do débito"><input class="input" value=${bank} onInput=${(e) => setBank(e.currentTarget.value)} placeholder="Caixa" /><//>
      <${Field} label="Tipo"><select class="select" value=${kind} onChange=${(e) => setKind(e.currentTarget.value)}><option value="juros de obra">Juros de obra</option><option value="parcela do financiamento">Financiamento</option></select><//>
    </div>
    <div class="row2">
      <${Field} label="Andamento da obra (%)"><input class="input" type="number" min="0" max="100" value=${progress} onInput=${(e) => setProgress(e.currentTarget.value)} /><//>
      <${Field} label="Entrega prevista"><select class="select" value=${delivery} onChange=${(e) => setDelivery(e.currentTarget.value)}>${monthOptions(currentMonth(), 0, 96).map((mm) => html`<option value=${mm}>${monthLabel(mm)}</option>`)}</select><//>
    </div>
  <//>`;
}

// ---------------- Compra no cartão (à vista, parcelada ou assinatura) ----------------
export function PurchaseForm({ purchase, cardId, month, mode, close }) {
  const m = getModel();
  const cards = m.cards.filter((c) => !c.archived);
  const [kind, setKind] = useState(purchase ? (purchase.recurring ? 'assinatura' : 'compra') : (mode || 'compra'));
  const sub = kind === 'assinatura';
  const [card, setCard] = useState(purchase?.cardId || cardId || m.visibleCards()[0]?.id || cards[0]?.id);
  const [description, setDescription] = useState(purchase?.description || '');
  const c = cards.find((x) => x.id === card) || m.cards.find((x) => x.id === card);
  // mês de referência para reajuste de assinatura: a fatura que está na tela (ou a aberta hoje)
  const refMonth = month || (c ? statementFor(c, todayStr()) : currentMonth());
  const [amount, setAmount] = useState(purchase ? (purchase.recurring ? subscriptionValueAt(purchase, refMonth) : purchase.amount) : null);
  const [installments, setInstallments] = useState(purchase?.installments || 1);
  const [date, setDate] = useState(purchase?.date || todayStr());
  const [category, setCategory] = useState(purchase?.category || (mode === 'assinatura' ? 'assinaturas' : 'outros'));
  const [personId, setPersonId] = useState(purchase?.personId || m.me?.id);
  const [priceScope, setPriceScope] = useState('forward');
  const [err, setErr] = useState(null);
  if (!cards.length) {
    return html`<${Modal} title=${sub ? 'Assinatura no cartão' : 'Compra no cartão'} close=${close} foot=${html`<button class="btn" onClick=${close}>Fechar</button><button class="btn primary" onClick=${() => { close(); import('./forms.js').then((f) => f.openCardForm()); }}>Adicionar cartão</button>`}>
      <p class="modal-desc">Cadastre um cartão primeiro para lançar compras e assinaturas nele.</p><//>`;
  }
  const switchKind = (k) => {
    setKind(k);
    if (!purchase) setCategory(k === 'assinatura' ? 'assinaturas' : (category === 'assinaturas' ? 'outros' : category));
  };
  const first = c && isYMD(date) ? statementFor(c, date) : null;
  const preview = !sub && c && amount && first ? installmentsOf({ amount, installments: Number(installments), firstStatement: first }) : [];
  const ended = sub && purchase?.endStatement;
  const priceChanged = sub && purchase && amount != null && amount !== subscriptionValueAt(purchase, refMonth);
  const canForward = priceChanged && first && refMonth > first;
  const submit = (e) => {
    e?.preventDefault();
    if (!description.trim()) return setErr(sub ? 'Dê um nome para a assinatura' : 'Descreva a compra');
    if (!amount || amount <= 0) return setErr(sub ? 'Informe o valor por mês' : 'Informe o valor');
    if (!isYMD(date)) return setErr('Data inválida');
    const data = { cardId: card, description: description.trim(), amount, date, category, personId };
    if (sub) saveSubscription({ existing: purchase, card: c, data, fromMonth: refMonth, priceScope: canForward ? priceScope : 'all' });
    else savePurchase({ existing: purchase, card: c, data: { ...data, installments: Number(installments) } });
    close();
    if (!purchase) toast(sub ? 'Assinatura adicionada — entra em todas as faturas' : 'Compra lançada');
  };
  const remove = async () => {
    const text = sub ? `“${purchase.description}” sai de todas as faturas, inclusive das passadas. Para só parar de cobrar daqui pra frente, use “Encerrar”.` : `“${purchase.description}” sai de todas as faturas.`;
    if (await confirmDialog({ title: sub ? 'Apagar assinatura?' : 'Apagar compra?', text, confirm: 'Apagar', danger: true })) { deletePurchase(purchase); close(); }
  };
  const title = purchase ? (sub ? 'Editar assinatura' : 'Editar compra') : (sub ? 'Assinatura no cartão' : 'Compra no cartão');
  return html`<form onSubmit=${submit}><${Modal} title=${title} close=${close} foot=${html`
      ${purchase ? html`<button type="button" class="btn danger left" onClick=${remove}><${Icon} name="trash" />Apagar</button>` : null}
      ${purchase && sub ? (ended
        ? html`<button type="button" class="btn" onClick=${() => { reactivateSubscription(purchase); close(); }}><${Icon} name="refresh" />Reativar</button>`
        : html`<button type="button" class="btn" onClick=${() => { close(); openModal(EndSubscriptionForm, { purchase, card: c }); }}><${Icon} name="player-stop" />Encerrar</button>`) : null}
      <button type="button" class="btn" onClick=${close}>Cancelar</button><button type="submit" class="btn primary">${purchase ? 'Salvar' : sub ? 'Adicionar' : 'Lançar'}</button>`}>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    ${!purchase ? html`<${Field}><${Segmented} value=${kind} onChange=${switchKind} options=${[
      { value: 'compra', label: 'Compra' },
      { value: 'assinatura', label: 'Assinatura (todo mês)', icon: html`<${Icon} name="repeat" size="14" />` },
    ]} /><//>` : null}
    <${Field} label="Cartão"><select class="select" value=${card} onChange=${(e) => setCard(e.currentTarget.value)}>${cards.map((x) => html`<option value=${x.id}>${m.cardLabel(x)}${x.scope === 'casa' ? ' (da casa)' : x.ownerId !== m.me?.id ? ` (${m.personById(x.ownerId)?.name})` : ''}</option>`)}</select><//>
    <${Field} label=${sub ? 'Nome' : 'Descrição'}><input class="input" value=${description} onInput=${(e) => setDescription(e.currentTarget.value)} placeholder=${sub ? 'Ex.: Netflix, Spotify, iCloud' : 'Ex.: Mercado, Passagens'} autofocus maxlength="80" /><//>
    ${sub ? html`<div class="row2">
        <${Field} label=${purchase && refMonth > (first || '') ? `Valor por mês (fatura de ${monthTiny(refMonth)})` : 'Valor por mês'}><${MoneyInput} value=${amount} onChange=${setAmount} /><//>
        <${Field} label="Primeira cobrança"><input class="input" type="date" value=${date} onInput=${(e) => setDate(e.currentTarget.value)} /><//>
      </div>
      ${canForward ? html`<div class="field"><div class="radio-list">
        <label class=${priceScope === 'forward' ? 'on' : ''}><input type="radio" checked=${priceScope === 'forward'} onChange=${() => setPriceScope('forward')} />Reajuste: mudar a partir da fatura de ${monthTiny(refMonth)}</label>
        <label class=${priceScope === 'all' ? 'on' : ''}><input type="radio" checked=${priceScope === 'all'} onChange=${() => setPriceScope('all')} />Corrigir o valor em todas as faturas</label>
      </div></div>` : null}
      ${first ? html`<div class=${`note-box ${ended ? 'warn' : ''}`} style="margin-bottom:14px">${ended
        ? html`Encerrada: a última cobrança foi na fatura de <b>${monthNameLower(purchase.endStatement)}</b> (${monthTiny(purchase.endStatement)}).`
        : html`Entra em <b>todas as faturas</b> a partir de <b>${monthNameLower(first)}</b> (${monthTiny(first)}), sem data para acabar — até você encerrar.`}</div>` : null}`
    : html`<div class="row3">
        <${Field} label="Valor total"><${MoneyInput} value=${amount} onChange=${setAmount} /><//>
        <${Field} label="Parcelas"><select class="select" value=${installments} onChange=${(e) => setInstallments(Number(e.currentTarget.value))}>${Array.from({ length: 24 }, (_, i) => i + 1).map((n) => html`<option value=${n}>${n === 1 ? 'À vista' : `${n}x`}</option>`)}</select><//>
        <${Field} label="Data"><input class="input" type="date" value=${date} onInput=${(e) => setDate(e.currentTarget.value)} /><//>
      </div>
      ${preview.length ? html`<div class="note-box mt8" style="margin-bottom:14px">Cai na fatura de <b>${monthNameLower(first)}</b>${preview.length > 1 ? html` · ${preview.length}x de <b>${brl(preview[preview.length - 1].amount)}</b> (até ${monthTiny(preview[preview.length - 1].month)})` : null}.</div>` : null}`}
    <${Field} label=${sub ? 'De quem é' : 'Quem comprou'}><${PersonPicker} value=${personId} onChange=${setPersonId} /><//>
    <${Field} label="Categoria"><select class="select" value=${category} onChange=${(e) => setCategory(e.currentTarget.value)}>${CATEGORIES.filter((x) => !['reserva', 'cartao'].includes(x.id)).map((x) => html`<option value=${x.id}>${x.label}</option>`)}</select><//>
  <//></form>`;
}

// Encerrar assinatura: escolhe a última fatura que ainda tem a cobrança
export function EndSubscriptionForm({ purchase, card, close }) {
  const open = card ? statementFor(card, todayStr()) : currentMonth();
  const min = purchase.firstStatement;
  const options = [];
  for (let k = -3; k <= 12; k++) {
    const mm = addMonths(open, k);
    if (mm >= min) options.push(mm);
  }
  if (!options.length) options.push(min);
  const [last, setLast] = useState(options.includes(open) ? open : options[0]);
  return html`<${Modal} title=${`Encerrar “${purchase.description}”`} close=${close} icon="player-stop" foot=${html`
    <button class="btn" onClick=${close}>Cancelar</button>
    <button class="btn primary" onClick=${() => { endSubscription(purchase, last); close(); }}>Encerrar</button>`}>
    <p class="modal-desc">A assinatura continua nas faturas até a escolhida abaixo e some das seguintes. As faturas anteriores não mudam.</p>
    <${Field} label="Última fatura com cobrança" hint=${`Fatura aberta agora: ${monthTiny(open)}. Se a cobrança deste mês não vai mais acontecer, escolha a anterior.`}>
      <select class="select" value=${last} onChange=${(e) => setLast(e.currentTarget.value)}>${options.map((mm) => html`<option value=${mm}>${monthLabel(mm)}${mm === open ? ' (aberta)' : ''}</option>`)}</select>
    <//>
  <//>`;
}

// ---------------- Gasto / Receita avulsa ----------------
export function EntryForm({ entry, kind: kindDefault = 'despesa', month, close }) {
  const m = getModel();
  const M = month || currentMonth();
  const defDate = monthOf(todayStr()) === M ? todayStr() : `${M}-01`;
  const [kind, setKind] = useState(entry?.kind || kindDefault);
  const [description, setDescription] = useState(entry?.description || '');
  const [amount, setAmount] = useState(entry?.amount ?? null);
  const [date, setDate] = useState(entry?.date || defDate);
  const [category, setCategory] = useState(entry?.category || (kindDefault === 'despesa' ? 'dia-a-dia' : 'outros'));
  const [personId, setPersonId] = useState(entry?.personId || m.me?.id);
  const [err, setErr] = useState(null);
  const submit = (e) => {
    e?.preventDefault();
    if (!description.trim()) return setErr('Descreva o lançamento');
    if (!amount || amount <= 0) return setErr('Informe o valor');
    if (!isYMD(date)) return setErr('Data inválida');
    saveEntry({ existing: entry, data: { kind, description: description.trim(), amount, date, category, personId } });
    close();
    if (!entry) toast(kind === 'despesa' ? 'Gasto lançado' : 'Receita lançada');
  };
  const remove = async () => {
    if (await confirmDialog({ title: 'Apagar lançamento?', confirm: 'Apagar', danger: true })) { deleteEntry(entry); close(); }
  };
  return html`<form onSubmit=${submit}><${Modal} title=${entry ? 'Editar lançamento' : kind === 'despesa' ? 'Gasto do dia a dia' : 'Receita extra'} close=${close} foot=${html`
      ${entry ? html`<button type="button" class="btn danger left" onClick=${remove}><${Icon} name="trash" />Apagar</button>` : null}
      <button type="button" class="btn" onClick=${close}>Cancelar</button><button type="submit" class="btn primary">${entry ? 'Salvar' : 'Lançar'}</button>`}>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <${Field}><${Segmented} value=${kind} onChange=${(k) => { setKind(k); setCategory(k === 'despesa' ? 'dia-a-dia' : 'outros'); }} options=${[{ value: 'despesa', label: 'Gasto' }, { value: 'receita', label: 'Receita' }]} /><//>
    <${Field} label="Descrição"><input class="input" value=${description} onInput=${(e) => setDescription(e.currentTarget.value)} placeholder=${kind === 'despesa' ? 'Ex.: Feira, Uber, Farmácia' : 'Ex.: Bônus, Freela, Reembolso'} autofocus maxlength="80" /><//>
    <div class="row2">
      <${Field} label="Valor"><${MoneyInput} value=${amount} onChange=${setAmount} /><//>
      <${Field} label="Data"><input class="input" type="date" value=${date} onInput=${(e) => setDate(e.currentTarget.value)} /><//>
    </div>
    <${Field} label=${kind === 'despesa' ? 'Quem gastou' : 'Quem recebeu'}><${PersonPicker} value=${personId} onChange=${setPersonId} /><//>
    ${kind === 'despesa' ? html`<${Field} label="Categoria" hint="Gastos avulsos saem do seu “dia a dia” no saldo previsto."><select class="select" value=${category} onChange=${(e) => setCategory(e.currentTarget.value)}>${CATEGORIES.filter((x) => !['reserva', 'cartao'].includes(x.id)).map((x) => html`<option value=${x.id}>${x.label}</option>`)}</select><//>` : null}
  <//></form>`;
}

// ---------------- Reserva ----------------
export function MovementForm({ movement, close }) {
  const m = getModel();
  const [kind, setKind] = useState(movement?.kind || 'aporte');
  const [amount, setAmount] = useState(movement?.amount ?? null);
  const [date, setDate] = useState(movement?.date || todayStr());
  const [note, setNote] = useState(movement?.note || '');
  const [personId, setPersonId] = useState(movement?.personId || m.me?.id);
  const [err, setErr] = useState(null);
  const submit = (e) => {
    e?.preventDefault();
    if (!amount || amount <= 0) return setErr('Informe o valor');
    saveMovement({ existing: movement, data: { kind, amount, date, note: note.trim(), personId } });
    close();
  };
  const remove = async () => { if (await confirmDialog({ title: 'Apagar movimentação?', confirm: 'Apagar', danger: true })) { deleteMovement(movement); close(); } };
  return html`<form onSubmit=${submit}><${Modal} title=${movement ? 'Editar movimentação' : 'Movimentar a reserva'} close=${close} foot=${html`
      ${movement ? html`<button type="button" class="btn danger left" onClick=${remove}><${Icon} name="trash" />Apagar</button>` : null}
      <button type="button" class="btn" onClick=${close}>Cancelar</button><button type="submit" class="btn primary">Salvar</button>`}>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <${Field}><${Segmented} value=${kind} onChange=${setKind} options=${[{ value: 'aporte', label: 'Aporte' }, { value: 'resgate', label: 'Resgate' }, { value: 'rendimento', label: 'Rendimento' }]} /><//>
    <div class="row2">
      <${Field} label="Valor"><${MoneyInput} value=${amount} onChange=${setAmount} autofocus /><//>
      <${Field} label="Data"><input class="input" type="date" value=${date} onInput=${(e) => setDate(e.currentTarget.value)} /><//>
    </div>
    <${Field} label="Quem"><${PersonPicker} value=${personId} onChange=${setPersonId} /><//>
    <${Field} label="Observação"><input class="input" value=${note} onInput=${(e) => setNote(e.currentTarget.value)} placeholder="Opcional" maxlength="120" /><//>
    ${!movement ? html`<p class="hint muted" style="font-size:11px;margin-top:-6px">Os aportes mensais da conta “Reserva” entram sozinhos quando ela é marcada como paga.</p>` : null}
  <//></form>`;
}

// ---------------- Cartão ----------------
export function CardForm({ card, close }) {
  const m = getModel();
  const [bank, setBank] = useState(card?.bank || '');
  const [name, setName] = useState(card?.name || '');
  const [theme, setTheme] = useState(card?.theme || 'black');
  const [ownerId, setOwnerId] = useState(card?.ownerId || m.me?.id);
  const [isCasa, setIsCasa] = useState(card?.scope === 'casa');
  const [payerId, setPayerId] = useState(card?.payerId || card?.ownerId || m.me?.id);
  const [limit, setLimit] = useState(card?.limit ?? null);
  const [closingDay, setClosingDay] = useState(card?.closingDay || 27);
  const [dueDay, setDueDay] = useState(card?.dueDay || 5);
  const [err, setErr] = useState(null);
  const submit = (e) => {
    e?.preventDefault();
    if (!bank.trim() && !name.trim()) return setErr('Informe o banco ou o nome do cartão');
    const data = { bank: bank.trim(), name: name.trim(), theme, ownerId, scope: isCasa ? 'casa' : 'pessoal', limit: limit || 0, closingDay: Number(closingDay), dueDay: Number(dueDay) };
    if (isCasa) data.payerId = payerId;
    saveCard({ existing: card, data });
    close();
  };
  const remove = async () => {
    const res = await confirmDialog({ title: `Remover ${m.cardLabel(card)}?`, confirm: 'Continuar', danger: true, options: [
      { value: 'archive', label: 'Arquivar', hint: 'Some das telas, mas o histórico fica guardado' },
      { value: 'delete', label: 'Apagar de vez', hint: 'Apaga o cartão e todas as compras lançadas nele' },
    ] });
    if (res === 'archive') archiveCard(card, true);
    if (res === 'delete') deleteCard(card);
    if (res) close();
  };
  return html`<form onSubmit=${submit}><${Modal} title=${card ? 'Editar cartão' : 'Novo cartão'} close=${close} foot=${html`
      ${card ? html`<button type="button" class="btn danger left" onClick=${remove}><${Icon} name="trash" />Remover</button>` : null}
      <button type="button" class="btn" onClick=${close}>Cancelar</button><button type="submit" class="btn primary">Salvar</button>`}>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <div class="row2">
      <${Field} label="Banco"><input class="input" value=${bank} onInput=${(e) => setBank(e.currentTarget.value)} placeholder="Ex.: Santander" autofocus maxlength="40" /><//>
      <${Field} label="Nome do cartão"><input class="input" value=${name} onInput=${(e) => setName(e.currentTarget.value)} placeholder="Ex.: Unique" maxlength="40" /><//>
    </div>
    <${Field} label="Cor"><div class="theme-swatches">${CARD_THEMES.map((t) => html`<button type="button" class=${`cc t-${t.id} ${theme === t.id ? 'on' : ''}`} style="width:auto;height:44px;padding:5px 7px;border-radius:8px" onClick=${() => setTheme(t.id)}>${t.label}</button>`)}</div><//>
    <div class="row3">
      <${Field} label="Limite"><${MoneyInput} value=${limit} onChange=${setLimit} /><//>
      <${Field} label="Fecha dia"><select class="select" value=${closingDay} onChange=${(e) => setClosingDay(e.currentTarget.value)}>${DAY_OPTIONS.map((d) => html`<option value=${d}>${d}</option>`)}</select><//>
      <${Field} label="Vence dia"><select class="select" value=${dueDay} onChange=${(e) => setDueDay(e.currentTarget.value)}>${DAY_OPTIONS.map((d) => html`<option value=${d}>${d}</option>`)}</select><//>
    </div>
    <${Field} label="Titular"><${PersonPicker} value=${ownerId} onChange=${setOwnerId} /><//>
    <div class="field"><${Switch} checked=${isCasa} onChange=${setIsCasa} label="É o cartão da casa" hint="A fatura vira uma conta da casa, dividida entre vocês" /></div>
    ${isCasa ? html`<${Field} label="Quem paga a fatura"><${PersonPicker} value=${payerId} onChange=${setPayerId} /><//>` : null}
  <//></form>`;
}

// ---------------- Renda ----------------
export function IncomeForm({ income, personId, month, close }) {
  const m = getModel();
  const M = month || currentMonth();
  const [name, setName] = useState(income?.name || 'Salário');
  const [amount, setAmount] = useState(income ? valueAt(income, M) : null);
  const [pid, setPid] = useState(income?.personId || personId || m.me?.id);
  const [day, setDay] = useState(income?.day || 5);
  const [startMonth, setStartMonth] = useState(income?.startMonth || M);
  const [kind, setKind] = useState(income?.kind || 'salario');
  const [err, setErr] = useState(null);
  const submit = (e) => {
    e?.preventDefault();
    if (!name.trim()) return setErr('Dê um nome');
    if (amount == null) return setErr('Informe o valor');
    if (income) {
      const steps = (income.amounts || []).filter((s) => s.from !== M);
      if (valueAt(income, M) !== amount) steps.push({ from: M < startMonth ? startMonth : M, value: amount });
      steps.sort((a, b) => a.from.localeCompare(b.from));
      saveIncome({ existing: income, data: { name: name.trim(), personId: pid, day: Number(day), startMonth, kind, amounts: steps.length ? steps : [{ from: startMonth, value: amount }] } });
    } else {
      saveIncome({ data: { name: name.trim(), personId: pid, day: Number(day), startMonth, endMonth: null, kind, amounts: [{ from: startMonth, value: amount }] } });
    }
    close();
  };
  const remove = async () => { if (await confirmDialog({ title: `Apagar “${income.name}”?`, confirm: 'Apagar', danger: true })) { deleteIncome(income); close(); } };
  return html`<form onSubmit=${submit}><${Modal} title=${income ? 'Editar renda' : 'Nova renda'} close=${close} foot=${html`
      ${income ? html`<button type="button" class="btn danger left" onClick=${remove}><${Icon} name="trash" />Apagar</button>` : null}
      <button type="button" class="btn" onClick=${close}>Cancelar</button><button type="submit" class="btn primary">Salvar</button>`}>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <${Field} label="Nome"><input class="input" value=${name} onInput=${(e) => setName(e.currentTarget.value)} maxlength="60" /><//>
    <div class="row2">
      <${Field} label=${income ? `Valor a partir de ${monthTiny(M)}` : 'Valor mensal (líquido)'}><${MoneyInput} value=${amount} onChange=${setAmount} autofocus /><//>
      <${Field} label="Cai todo dia"><select class="select" value=${day} onChange=${(e) => setDay(e.currentTarget.value)}>${DAY_OPTIONS.map((d) => html`<option value=${d}>${d}</option>`)}</select><//>
    </div>
    <div class="row2">
      <${Field} label="Tipo"><select class="select" value=${kind} onChange=${(e) => setKind(e.currentTarget.value)}><option value="salario">Salário</option><option value="outra">Outra renda fixa</option></select><//>
      <${Field} label="Desde"><select class="select" value=${startMonth} onChange=${(e) => setStartMonth(e.currentTarget.value)}>${monthOptions(M, 24, 24).map((mm) => html`<option value=${mm}>${monthTiny(mm)}</option>`)}</select><//>
    </div>
    <${Field} label="De quem"><${PersonPicker} value=${pid} onChange=${setPid} /><//>
  <//></form>`;
}

export function PersonForm({ person, month, close }) {
  const m = getModel();
  const M = month || currentMonth();
  const [name, setName] = useState(person.name || '');
  const [initial, setInitial] = useState(person.initial || (person.name || '?').slice(0, 1).toUpperCase());
  const [color, setColor] = useState(person.color || 'blue');
  const [dia, setDia] = useState(valueAt(person.diaADia, M));
  const submit = (e) => {
    e?.preventDefault();
    if (!name.trim()) return;
    savePerson(person, { name: name.trim(), initial: (initial || name.trim()[0]).slice(0, 2), color });
    if (dia !== valueAt(person.diaADia, M) && dia != null) setDiaADia(person.id, dia, M);
    close();
  };
  return html`<form onSubmit=${submit}><${Modal} title=${person.id === m.me?.id ? 'Seu perfil' : `Perfil de ${person.name}`} close=${close}
      foot=${html`<button type="button" class="btn" onClick=${close}>Cancelar</button><button type="submit" class="btn primary">Salvar</button>`}>
    <div class="row2">
      <${Field} label="Nome"><input class="input" value=${name} onInput=${(e) => setName(e.currentTarget.value)} maxlength="40" autofocus /><//>
      <${Field} label="Inicial no avatar"><input class="input" value=${initial} onInput=${(e) => setInitial(e.currentTarget.value.slice(0, 2))} maxlength="2" /><//>
    </div>
    <${Field} label="Cor"><div class="color-dots">${PERSON_COLORS.map((c) => html`<button type="button" class=${color === c ? 'on' : ''} style=${`background:var(--c-${c})`} aria-label=${c} onClick=${() => setColor(c)}></button>`)}</div><//>
    <${Field} label=${`Dia a dia (por mês, a partir de ${monthTiny(M)})`} hint="Quanto separar para gastos variáveis: mercado, transporte, lanches."><${MoneyInput} value=${dia} onChange=${setDia} /><//>
  <//></form>`;
}

// ---------------- Convite, senha ----------------
export function InviteModal({ close }) {
  const m = getModel();
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    api('POST', '/api/invite', {}).then((res) => setState({ url: res.url, expiresAt: res.expiresAt })).catch((e) => setState({ error: e.message }));
  }, []);
  const name = m.partner?.name || 'sua parceira';
  const msg = state.url ? `Vamos organizar nossas finanças juntos no Duo Finn? Crie seu acesso por aqui: ${state.url}` : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(state.url); toast('Link copiado'); } catch { toast('Copie o link manualmente'); }
  };
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: 'Duo Finn', text: msg }); } catch { /* cancelado */ } } else copy();
  };
  return html`<${Modal} title=${`Convidar ${name}`} close=${close} icon="user-plus" foot=${html`<button class="btn" onClick=${close}>Fechar</button>`}>
    <p class="modal-desc">Mande este link para ${name}. Ao abrir, ela cria a própria senha e vocês passam a editar juntos, cada um no seu celular, em tempo real.</p>
    ${state.loading ? html`<div class="empty"><${Icon} name="loader-2" class="spin" />Gerando link…</div>` : null}
    ${state.error ? html`<div class="form-error">${state.error}</div>` : null}
    ${state.url ? html`
      <div class="invite-box"><input class="input" readonly value=${state.url} onFocus=${(e) => e.currentTarget.select()} /><button class="btn" onClick=${copy}><${Icon} name="copy" />Copiar</button></div>
      <div class="flex mt12 wrap">
        <a class="btn" href=${`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener"><${Icon} name="message-circle" />Enviar pelo WhatsApp</a>
        ${navigator.share ? html`<button class="btn" onClick=${share}><${Icon} name="share" />Compartilhar</button>` : null}
      </div>
      <p class="hint muted mt12" style="font-size:11px">O link vale por 7 dias e só pode ser usado uma vez. Gerar um novo invalida o anterior.</p>` : null}
  <//>`;
}

export function PasswordModal({ close }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (next.length < 8) return setErr('A nova senha precisa ter pelo menos 8 caracteres');
    setBusy(true);
    try { await api('POST', '/api/password', { current, next }); toast('Senha alterada'); close(); } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  };
  return html`<form onSubmit=${submit}><${Modal} title="Alterar senha" close=${close} foot=${html`<button type="button" class="btn" onClick=${close}>Cancelar</button><button class="btn primary" disabled=${busy}>Salvar</button>`}>
    ${err ? html`<div class="form-error">${err}</div>` : null}
    <${Field} label="Senha atual"><input class="input" type="password" autocomplete="current-password" value=${current} onInput=${(e) => setCurrent(e.currentTarget.value)} autofocus /><//>
    <${Field} label="Nova senha" hint="Mínimo de 8 caracteres"><input class="input" type="password" autocomplete="new-password" value=${next} onInput=${(e) => setNext(e.currentTarget.value)} /><//>
  <//></form>`;
}

export function openCardForm() {
  import('../ui/core.js').then(({ openModal }) => openModal(CardForm, {}));
}

export { iconFor };

// ---------------- Planejado por categoria ----------------
export function BudgetForm({ month, personId, close }) {
  const m = getModel();
  const M = month || currentMonth();
  const [pid, setPid] = useState(personId || m.me?.id);
  const initial = (id) => Object.fromEntries(CATEGORIES.map((c) => [c.id, m.budgetOf(id, c.id, M) || null]));
  const [vals, setVals] = useState(() => initial(personId || m.me?.id));
  const [basis, setBasis] = useState(m.settings.cardBasis || 'compra');
  const rep = m.categoryReport(M, { pid, mode: 'meu', basis });
  const realOf = Object.fromEntries(rep.rows.map((r) => [r.id, r.real]));
  const person = m.personById(pid);
  const isMe = pid === m.me?.id;
  const total = Object.values(vals).reduce((acc, v) => acc + (v || 0), 0);
  // categorias com gasto ou planejado primeiro (mais usadas), depois as demais na ordem de sempre
  const order = [...CATEGORIES].sort((a, b) => ((vals[b.id] || realOf[b.id]) ? 1 : 0) - ((vals[a.id] || realOf[a.id]) ? 1 : 0));
  const submit = (e) => {
    e?.preventDefault();
    saveBudgets(pid, Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v || 0])), M, basis);
    close();
    toast('Planejado salvo');
  };
  return html`<form onSubmit=${submit}><${Modal} title="Planejado por categoria" icon="target" close=${close} wide=${true} cls="scroll-body"
      foot=${html`<span class="muted budget-total left">Total: <b>${brl(total)}</b>/mês</span>
        <button type="button" class="btn" onClick=${close}>Cancelar</button><button type="submit" class="btn primary">Salvar</button>`}>
    <p class="modal-desc">Quanto ${isMe ? 'você quer' : `${person?.name} quer`} gastar por mês em cada categoria. Vale a partir de ${monthLabel(M).toLowerCase()} — os meses anteriores não mudam. Deixe em branco o que não quiser planejar. Ao lado, o real de ${monthNameLower(M)}.</p>
    ${m.persons.length > 1 ? html`<${Field}><${PersonPicker} value=${pid} onChange=${(id) => { setPid(id); setVals(initial(id)); }} labelMe="Meu planejado" /><//>` : null}
    <div class="budget-list">
      ${order.map((c) => html`<label class="budget-row" key=${c.id}>
        <span class="ci"><${Icon} name=${c.icon} /></span>
        <span class="bt"><span class="t">${c.label}</span><small>${realOf[c.id] ? `real: ${brl(realOf[c.id])}` : c.hint || ''}</small></span>
        <${MoneyInput} value=${vals[c.id]} onChange=${(v) => setVals({ ...vals, [c.id]: v })} placeholder="—" />
      </label>`)}
    </div>
    <${Field} label="Compras no cartão contam no mês">
      <div class="radio-list">
        <label class=${basis === 'compra' ? 'on' : ''}><input type="radio" checked=${basis === 'compra'} onChange=${() => setBasis('compra')} />
          <span><b>Em que a compra foi feita</b><br/><span class="muted">Como numa planilha. Parceladas: uma parcela em cada mês, a partir do mês da compra.</span></span></label>
        <label class=${basis === 'fatura' ? 'on' : ''}><input type="radio" checked=${basis === 'fatura'} onChange=${() => setBasis('fatura')} />
          <span><b>Da fatura (vencimento)</b><br/><span class="muted">Igual ao saldo previsto: o mês em que o dinheiro sai.</span></span></label>
      </div>
    <//>
  <//></form>`;
}

