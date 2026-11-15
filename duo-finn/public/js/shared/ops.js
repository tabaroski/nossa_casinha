// Operações sobre documentos — usado no navegador (otimista) e no servidor (fonte da verdade).
//
// Um documento: { id, type, data: {...}, deleted }
// Uma operação:
//   { id, type, create: true, set: { campo: valor } }        → cria/substitui
//   { id, type, set: { 'paid.2026-12': {...} }, unset: [...] } → altera campos (merge por caminho)
//   { id, type, del: true }                                  → apaga (lápide)
//
// O merge é por caminho (ex.: 'paid.2026-12'), então duas pessoas editando campos
// diferentes do mesmo documento ao mesmo tempo não se atrapalham. No mesmo campo,
// vale a última gravação que chegou ao servidor.

export const DOC_TYPES = [
  'settings', 'person', 'income', 'bill', 'card', 'purchase', 'entry',
  'reserve', 'movement', 'settlement', 'prefs',
];

const BAD_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const SEG_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export class OpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function clone(v) {
  if (v === undefined) return undefined;
  if (typeof structuredClone === 'function') return structuredClone(v);
  return JSON.parse(JSON.stringify(v));
}

export function splitPath(path) {
  if (typeof path !== 'string' || !path) throw new OpError('path', 'Caminho inválido');
  const segs = path.split('.');
  if (segs.length > 5) throw new OpError('path', 'Caminho muito profundo');
  for (const s of segs) {
    if (!SEG_RE.test(s) || BAD_SEGMENTS.has(s)) throw new OpError('path', `Campo inválido: ${path}`);
  }
  return segs;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function setPath(obj, path, value) {
  const segs = splitPath(path);
  let cur = obj;
  for (let i = 0; i < segs.length - 1; i++) {
    const k = segs[i];
    if (!isPlainObject(cur[k])) cur[k] = {};
    cur = cur[k];
  }
  cur[segs[segs.length - 1]] = clone(value);
}

export function unsetPath(obj, path) {
  const segs = splitPath(path);
  const stack = [];
  let cur = obj;
  for (let i = 0; i < segs.length - 1; i++) {
    if (!isPlainObject(cur[segs[i]])) return;
    stack.push([cur, segs[i]]);
    cur = cur[segs[i]];
  }
  delete cur[segs[segs.length - 1]];
  // remove objetos que ficaram vazios
  for (let i = stack.length - 1; i >= 0; i--) {
    const [parent, key] = stack[i];
    if (isPlainObject(parent[key]) && Object.keys(parent[key]).length === 0) delete parent[key];
    else break;
  }
}

export function getPath(obj, path) {
  let cur = obj;
  for (const s of path.split('.')) {
    if (cur == null) return undefined;
    cur = cur[s];
  }
  return cur;
}

export function validateOpShape(op) {
  if (!op || typeof op !== 'object') throw new OpError('shape', 'Operação inválida');
  if (typeof op.id !== 'string' || !ID_RE.test(op.id)) throw new OpError('shape', 'id inválido');
  if (!DOC_TYPES.includes(op.type)) throw new OpError('shape', 'tipo inválido');
  if (op.set != null && !isPlainObject(op.set)) throw new OpError('shape', 'set inválido');
  if (op.unset != null && !Array.isArray(op.unset)) throw new OpError('shape', 'unset inválido');
  const n = Object.keys(op.set || {}).length + (op.unset || []).length;
  if (n > 400) throw new OpError('shape', 'Operação grande demais');
  for (const p of Object.keys(op.set || {})) splitPath(p);
  for (const p of op.unset || []) splitPath(p);
}

// Aplica uma operação a um documento existente (ou undefined). Retorna o novo documento.
export function applyOp(doc, op) {
  validateOpShape(op);
  if (op.del) return { id: op.id, type: op.type, data: {}, deleted: true };
  const exists = doc && !doc.deleted;
  if (exists && doc.type !== op.type) throw new OpError('type', 'Tipo do documento não confere');
  if (!exists && !op.create) throw new OpError('gone', 'Este item foi apagado');
  const data = op.create ? {} : clone(doc.data || {});
  for (const [path, value] of Object.entries(op.set || {})) {
    if (value === undefined) continue;
    setPath(data, path, value);
  }
  for (const path of op.unset || []) unsetPath(data, path);
  return { id: op.id, type: op.type, data, deleted: false };
}

let idCounter = 0;
export function newId(prefix = 'x') {
  const rnd = Math.random().toString(36).slice(2, 8);
  const t = Date.now().toString(36).slice(-5);
  idCounter = (idCounter + 1) % 1296;
  return `${prefix}_${t}${idCounter.toString(36).padStart(2, '0')}${rnd}`;
}
