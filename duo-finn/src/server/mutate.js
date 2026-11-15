// Aplica as operações de uma mutação sobre os documentos atuais (puro, sem I/O)
import { applyOp, validateOpShape, OpError } from '../../public/js/shared/ops.js';
import { validateDoc } from './schema.js';

export class MutationError extends Error {
  constructor(message, code = 'invalid') { super(message); this.code = code; }
}

const FRIENDLY = {
  gone: 'Este item foi apagado pela outra pessoa enquanto você editava.',
  type: 'Conflito de tipo de documento.',
};

// existing: Map(id -> {type, data, deleted}); retorna lista de documentos alterados
export function computeChanges(existing, ops, { protectUserId = true } = {}) {
  if (!Array.isArray(ops) || ops.length === 0) throw new MutationError('Mutação vazia');
  if (ops.length > 400) throw new MutationError('Operações demais numa mutação');
  const work = new Map();
  for (const op of ops) {
    try {
      validateOpShape(op);
    } catch (e) {
      throw new MutationError(e.message);
    }
    if (protectUserId && op.type === 'person') {
      // o vínculo pessoa ↔ login só é feito pelo servidor (convite)
      const touches = Object.keys(op.set || {}).some((k) => k === 'userId' || k.startsWith('userId.')) || (op.unset || []).some((k) => k === 'userId');
      if (touches || (op.create && op.set && 'userId' in op.set) || op.del) throw new MutationError('Pessoas não podem ser alteradas desse jeito');
    }
    const cur = work.has(op.id) ? work.get(op.id) : existing.get(op.id);
    let next;
    try {
      next = applyOp(cur ? { id: op.id, ...cur } : undefined, op);
    } catch (e) {
      if (e instanceof OpError) throw new MutationError(FRIENDLY[e.code] || e.message, e.code);
      throw e;
    }
    // criação por cima de pessoa existente preserva o vínculo de login
    if (protectUserId && op.type === 'person' && cur && !cur.deleted && cur.data && 'userId' in cur.data) {
      next.data.userId = cur.data.userId;
    }
    work.set(op.id, { type: next.type, data: next.data, deleted: next.deleted });
  }
  const changed = [];
  for (const [id, d] of work) {
    if (!d.deleted) {
      const errs = validateDoc(d.type, d.data);
      if (errs.length) throw new MutationError(`Dados inválidos (${errs.slice(0, 3).join('; ')})`);
    }
    changed.push({ id, type: d.type, data: d.deleted ? {} : d.data, deleted: !!d.deleted });
  }
  return changed;
}
