// Valores sempre em centavos (inteiros)

const NBSP = ' ';
const nf2 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const MINUS = '−';

// "R$ 5.304,28"
export function brl(cents, { sign = false } = {}) {
  const v = Math.abs(cents || 0) / 100;
  const s = `R$${NBSP}${nf2.format(v)}`;
  if (cents < 0) return `${MINUS}${NBSP}${s}`;
  if (sign && cents > 0) return `+${NBSP}${s}`;
  return s;
}

// número sem "R$": "5.304,28"
export function num(cents) {
  return nf2.format(Math.abs(cents || 0) / 100);
}

// partes para o número grande: { neg, int: '5.304', dec: '28' }
export function parts(cents) {
  const neg = (cents || 0) < 0;
  const s = nf2.format(Math.abs(cents || 0) / 100);
  const i = s.lastIndexOf(',');
  return { neg, int: s.slice(0, i), dec: s.slice(i + 1) };
}

export function pct(part, total, digits = 0) {
  if (!total) return 0;
  const v = (part / total) * 100;
  return digits ? Math.round(v * 10 ** digits) / 10 ** digits : Math.round(v);
}

export function fmtPct(v, digits = 0) {
  return (digits ? nf1.format(v) : nf0.format(v)) + '%';
}

// Aceita "1.234,56", "1234,56", "1234.56", "R$ 10", "10,5" → centavos (ou null se inválido)
export function parseBRL(input) {
  if (input == null) return null;
  if (typeof input === 'number') return Math.round(input * 100);
  let s = String(input).trim().replace(/R\$\s?/i, '').replace(/\s/g, '').replace(/ /g, '');
  if (!s) return null;
  let neg = false;
  if (s.startsWith('-') || s.startsWith(MINUS)) { neg = true; s = s.slice(1); }
  if (!/^[\d.,]+$/.test(s)) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let intPart; let decPart = '';
  if (lastComma > -1 && lastComma > lastDot) {
    intPart = s.slice(0, lastComma).replace(/[.,]/g, '');
    decPart = s.slice(lastComma + 1);
  } else if (lastDot > -1 && lastComma === -1 && s.length - lastDot - 1 <= 2 && (s.match(/\./g) || []).length === 1) {
    // "1234.5" ou "10.50" → ponto decimal
    intPart = s.slice(0, lastDot);
    decPart = s.slice(lastDot + 1);
  } else {
    intPart = s.replace(/[.,]/g, '');
  }
  if (decPart.length > 2) return null;
  const cents = Number(intPart || '0') * 100 + Number((decPart + '00').slice(0, 2));
  if (!Number.isFinite(cents)) return null;
  return neg ? -cents : cents;
}

// Para inputs: centavos → "1.234,56"
export function toInput(cents) {
  if (cents == null || cents === '') return '';
  return nf2.format(cents / 100);
}

// Máscara simples enquanto digita (centavos implícitos): "123456" → "1.234,56"
export function maskTyping(raw) {
  const digits = String(raw).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!digits) return '';
  const cents = Number(digits.slice(-13));
  return nf2.format(cents / 100);
}
