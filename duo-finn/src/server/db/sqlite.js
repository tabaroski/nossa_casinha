// Banco SQLite embutido no Node (node:sqlite) — ideal para Raspberry Pi: sem dependências nativas.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeChanges, MutationError } from '../mutate.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS households (id TEXT PRIMARY KEY, name TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pass_hash TEXT NOT NULL, person_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, user_agent TEXT);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
CREATE TABLE IF NOT EXISTS invites (token_hash TEXT PRIMARY KEY, household_id TEXT NOT NULL, person_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, used_by TEXT);
CREATE TABLE IF NOT EXISTS docs (household_id TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (household_id, id));
CREATE INDEX IF NOT EXISTS docs_seq ON docs (household_id, seq);
CREATE TABLE IF NOT EXISTS mutations (household_id TEXT NOT NULL, mid TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (household_id, mid));
CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, household_id TEXT NOT NULL, user_id TEXT, note TEXT NOT NULL, seq INTEGER, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS activity_h ON activity (household_id, id);
CREATE TABLE IF NOT EXISTS login_attempts (key TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS login_attempts_k ON login_attempts (key, at);
-- agentes de IA (MCP): clientes OAuth, pedidos de autorização, códigos, conexões, tokens e itens lançados
CREATE TABLE IF NOT EXISTS oauth_clients (client_id TEXT PRIMARY KEY, secret_hash TEXT, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, auth_method TEXT NOT NULL, kind TEXT NOT NULL, meta TEXT, created_at TEXT NOT NULL, last_used_at TEXT);
CREATE TABLE IF NOT EXISTS oauth_requests (id_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, params TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_codes (code_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, grant_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, code_challenge TEXT NOT NULL, resource TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE IF NOT EXISTS agent_grants (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, user_id TEXT NOT NULL, person_id TEXT, client_id TEXT, name TEXT NOT NULL, detail TEXT, kind TEXT NOT NULL, scope TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT);
CREATE INDEX IF NOT EXISTS agent_grants_h ON agent_grants (household_id);
CREATE TABLE IF NOT EXISTS agent_tokens (token_hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT, used_at TEXT);
CREATE INDEX IF NOT EXISTS agent_tokens_g ON agent_tokens (grant_id);
CREATE TABLE IF NOT EXISTS agent_items (household_id TEXT NOT NULL, doc_id TEXT NOT NULL, grant_id TEXT NOT NULL, ext_key TEXT, created_at TEXT NOT NULL, PRIMARY KEY (household_id, doc_id));
CREATE UNIQUE INDEX IF NOT EXISTS agent_items_ext ON agent_items (household_id, ext_key);
`;

const rowDoc = (r) => ({
  id: r.id, type: r.type, data: JSON.parse(r.data), deleted: !!r.deleted, seq: Number(r.seq), at: r.updated_at, by: r.updated_by || null,
});

const rowClient = (r) => (r ? {
  clientId: r.client_id, secretHash: r.secret_hash || null, name: r.name, redirectUris: JSON.parse(r.redirect_uris),
  authMethod: r.auth_method, kind: r.kind, meta: r.meta ? JSON.parse(r.meta) : {}, createdAt: r.created_at, lastUsedAt: r.last_used_at || null,
} : null);

export function createSqlite(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'duofinn.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  // migração: coluna "via" no histórico (nome do agente de IA que fez a alteração)
  if (!db.prepare('PRAGMA table_info(activity)').all().some((c) => c.name === 'via')) db.exec('ALTER TABLE activity ADD COLUMN via TEXT');

  const st = {};
  const q = (name, sql) => { st[name] = db.prepare(sql); return st[name]; };
  q('countUsers', 'SELECT COUNT(*) AS n FROM users');
  q('countHouseUsers', 'SELECT COUNT(*) AS n FROM users WHERE household_id = ?');
  q('userByEmail', 'SELECT * FROM users WHERE email = ?');
  q('userById', 'SELECT * FROM users WHERE id = ?');
  q('insHousehold', 'INSERT INTO households (id, name, seq, created_at) VALUES (?, ?, 0, ?)');
  q('household', 'SELECT * FROM households WHERE id = ?');
  q('insUser', 'INSERT INTO users (id, household_id, email, name, pass_hash, person_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  q('updPass', 'UPDATE users SET pass_hash = ? WHERE id = ?');
  q('insSession', 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)');
  q('session', 'SELECT * FROM sessions WHERE token_hash = ?');
  q('delSession', 'DELETE FROM sessions WHERE token_hash = ?');
  q('extSession', 'UPDATE sessions SET expires_at = ? WHERE token_hash = ?');
  q('delUserSessions', 'DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?');
  q('insInvite', 'INSERT INTO invites (token_hash, household_id, person_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)');
  q('invite', 'SELECT * FROM invites WHERE token_hash = ?');
  q('delOpenInvites', 'DELETE FROM invites WHERE household_id = ? AND used_at IS NULL');
  q('useInvite', 'UPDATE invites SET used_at = ?, used_by = ? WHERE token_hash = ? AND used_at IS NULL');
  q('bumpSeq', 'UPDATE households SET seq = seq + 1 WHERE id = ? RETURNING seq');
  q('getSeq', 'SELECT seq FROM households WHERE id = ?');
  q('docGet', 'SELECT * FROM docs WHERE household_id = ? AND id = ?');
  q('docUpsert', `INSERT INTO docs (household_id, id, type, data, deleted, seq, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (household_id, id) DO UPDATE SET type = excluded.type, data = excluded.data, deleted = excluded.deleted, seq = excluded.seq, updated_at = excluded.updated_at, updated_by = excluded.updated_by`);
  q('pull', 'SELECT * FROM docs WHERE household_id = ? AND seq > ? ORDER BY seq LIMIT ?');
  q('countDocs', 'SELECT COUNT(*) AS n FROM docs WHERE household_id = ? AND deleted = 0');
  q('allDocs', 'SELECT * FROM docs WHERE household_id = ? AND deleted = 0 ORDER BY seq');
  q('midSeen', 'SELECT 1 AS x FROM mutations WHERE household_id = ? AND mid = ?');
  q('insMid', 'INSERT OR IGNORE INTO mutations (household_id, mid, applied_at) VALUES (?, ?, ?)');
  q('insActivity', 'INSERT INTO activity (household_id, user_id, note, seq, at, via) VALUES (?, ?, ?, ?, ?, ?)');
  q('listActivity', 'SELECT id, user_id, note, at, via FROM activity WHERE household_id = ? ORDER BY id DESC LIMIT ?');
  q('maxActivity', 'SELECT COALESCE(MAX(id), 0) AS n FROM activity WHERE household_id = ?');
  q('failCount', 'SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?');
  q('failAdd', 'INSERT INTO login_attempts (key, at) VALUES (?, ?)');
  q('failClear', 'DELETE FROM login_attempts WHERE key = ?');
  // agentes de IA
  q('insClient', 'INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, auth_method, kind, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  q('upsClient', `INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, auth_method, kind, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (client_id) DO UPDATE SET name = excluded.name, redirect_uris = excluded.redirect_uris, auth_method = excluded.auth_method, meta = excluded.meta`);
  q('client', 'SELECT * FROM oauth_clients WHERE client_id = ?');
  q('touchClient', 'UPDATE oauth_clients SET last_used_at = ? WHERE client_id = ?');
  q('insReq', 'INSERT INTO oauth_requests (id_hash, client_id, params, created_at, expires_at) VALUES (?, ?, ?, ?, ?)');
  q('req', 'SELECT * FROM oauth_requests WHERE id_hash = ?');
  q('delReq', 'DELETE FROM oauth_requests WHERE id_hash = ?');
  q('insCode', 'INSERT INTO oauth_codes (code_hash, client_id, grant_id, redirect_uri, code_challenge, resource, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  q('useCode', 'UPDATE oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL RETURNING *');
  q('code', 'SELECT * FROM oauth_codes WHERE code_hash = ?');
  q('insGrant', 'INSERT INTO agent_grants (id, household_id, user_id, person_id, client_id, name, detail, kind, scope, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  q('grant', 'SELECT * FROM agent_grants WHERE id = ?');
  q('listGrants', `SELECT g.*, u.name AS user_name,
      EXISTS (SELECT 1 FROM agent_tokens t WHERE t.grant_id = g.id AND (t.expires_at IS NULL OR t.expires_at > ?) AND (t.kind <> 'refresh' OR t.used_at IS NULL)) AS alive
    FROM agent_grants g LEFT JOIN users u ON u.id = g.user_id WHERE g.household_id = ? AND g.revoked_at IS NULL ORDER BY g.created_at DESC`);
  q('revokeGrant', 'UPDATE agent_grants SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL');
  q('delGrantTokens', 'DELETE FROM agent_tokens WHERE grant_id = ?');
  q('sameClientGrants', 'SELECT id FROM agent_grants WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL');
  q('touchGrant', 'UPDATE agent_grants SET last_used_at = ? WHERE id = ?');
  q('insToken', 'INSERT INTO agent_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)');
  q('token', `SELECT t.*, g.household_id, g.user_id, g.person_id, g.client_id, g.name AS grant_name, g.kind AS grant_kind, g.scope, g.revoked_at, g.last_used_at
    FROM agent_tokens t JOIN agent_grants g ON g.id = t.grant_id WHERE t.token_hash = ?`);
  q('useRefresh', "UPDATE agent_tokens SET used_at = ? WHERE token_hash = ? AND kind = 'refresh' AND used_at IS NULL RETURNING token_hash");
  q('delToken', 'DELETE FROM agent_tokens WHERE token_hash = ?');
  q('itemByDoc', 'SELECT * FROM agent_items WHERE household_id = ? AND doc_id = ?');
  q('insItem', 'INSERT INTO agent_items (household_id, doc_id, grant_id, ext_key, created_at) VALUES (?, ?, ?, ?, ?)');

  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* já desfeito */ }
      throw e;
    }
  };

  function writeDocs(hid, docs, seq, userId, at) {
    for (const d of docs) st.docUpsert.run(hid, d.id, d.type, JSON.stringify(d.data), d.deleted ? 1 : 0, seq, at, userId);
  }

  return {
    kind: 'sqlite',
    file,
    async countUsers() { return Number(st.countUsers.get().n); },
    async countHouseholdUsers(hid) { return Number(st.countHouseUsers.get(hid).n); },
    async getUserByEmail(email) { return st.userByEmail.get(email) || null; },
    async getUserById(id) { return st.userById.get(id) || null; },
    async getHousehold(id) { return st.household.get(id) || null; },
    async setPassword(userId, hash) { st.updPass.run(hash, userId); },

    async createHousehold({ household, user, docs, requireEmpty = false }) {
      const at = new Date().toISOString();
      return tx(() => {
        if (requireEmpty && Number(st.countUsers.get().n) > 0) throw new MutationError('Esta instalação já foi configurada.', 'setup');
        st.insHousehold.run(household.id, household.name, at);
        st.insUser.run(user.id, household.id, user.email, user.name, user.passHash, user.personId, at);
        const seq = Number(st.bumpSeq.get(household.id).seq);
        writeDocs(household.id, docs, seq, user.personId, at);
        st.insActivity.run(household.id, user.personId, 'criou a conta da casa', seq, at, null);
        return seq;
      });
    },

    async createSession({ tokenHash, userId, expiresAt, userAgent }) {
      st.insSession.run(tokenHash, userId, new Date().toISOString(), expiresAt, userAgent || null);
    },
    async getSession(tokenHash) { return st.session.get(tokenHash) || null; },
    async deleteSession(tokenHash) { st.delSession.run(tokenHash); },
    async extendSession(tokenHash, expiresAt) { st.extSession.run(expiresAt, tokenHash); },
    async deleteOtherSessions(userId, keepHash) { st.delUserSessions.run(userId, keepHash || ''); },

    async createInvite({ tokenHash, householdId, personId, createdBy, expiresAt }) {
      tx(() => {
        st.delOpenInvites.run(householdId);
        st.insInvite.run(tokenHash, householdId, personId, createdBy, new Date().toISOString(), expiresAt);
      });
    },
    async getInvite(tokenHash) { return st.invite.get(tokenHash) || null; },

    // aceita o convite: cria o login e liga à pessoa (tudo ou nada)
    async acceptInvite({ tokenHash, user, personPatch }) {
      const at = new Date().toISOString();
      return tx(() => {
        const inv = st.invite.get(tokenHash);
        if (!inv || inv.used_at || inv.expires_at < at) throw new MutationError('Convite inválido ou expirado', 'invite');
        if (Number(st.countHouseUsers.get(inv.household_id).n) >= 2) throw new MutationError('Esta casa já tem duas pessoas conectadas', 'full');
        if (st.userByEmail.get(user.email)) throw new MutationError('Já existe uma conta com este e-mail', 'email');
        st.insUser.run(user.id, inv.household_id, user.email, user.name, user.passHash, inv.person_id, at);
        st.useInvite.run(at, user.id, tokenHash);
        const seq = Number(st.bumpSeq.get(inv.household_id).seq);
        const cur = st.docGet.get(inv.household_id, inv.person_id);
        if (cur) {
          const data = { ...JSON.parse(cur.data), ...personPatch, userId: user.id };
          st.docUpsert.run(inv.household_id, inv.person_id, 'person', JSON.stringify(data), 0, seq, at, inv.person_id);
        }
        st.insActivity.run(inv.household_id, inv.person_id, 'entrou na conta da casa', seq, at, null);
        return { householdId: inv.household_id, personId: inv.person_id, seq };
      });
    },

    async pull(hid, since, limit = 3000) {
      const seqRow = st.getSeq.get(hid);
      const head = seqRow ? Number(seqRow.seq) : 0;
      const rows = st.pull.all(hid, since, limit + 1);
      const more = rows.length > limit;
      const docs = rows.slice(0, limit).map(rowDoc);
      const maxDoc = docs.length ? docs[docs.length - 1].seq : 0;
      return { docs, seq: more ? maxDoc : Math.max(head, maxDoc, since), more };
    },

    async allDocs(hid) { return st.allDocs.all(hid).map(rowDoc); },
    async headSeq(hid) { const r = st.getSeq.get(hid); return r ? Number(r.seq) : 0; },

    async applyMutation(hid, userId, { mid, ops, note, via = null }) {
      const at = new Date().toISOString();
      return tx(() => {
        if (mid && st.midSeen.get(hid, mid)) return { duplicate: true, docs: [], seq: Number(st.getSeq.get(hid).seq) };
        const existing = new Map();
        for (const op of ops || []) {
          if (existing.has(op?.id)) continue;
          const r = typeof op?.id === 'string' ? st.docGet.get(hid, op.id) : null;
          if (r) existing.set(op.id, { type: r.type, data: JSON.parse(r.data), deleted: !!r.deleted });
        }
        const changed = computeChanges(existing, ops);
        if (changed.some((d) => !d.deleted && !existing.has(d.id)) && Number(st.countDocs.get(hid).n) > 20000) {
          throw new MutationError('Limite de itens atingido');
        }
        const seq = Number(st.bumpSeq.get(hid).seq);
        writeDocs(hid, changed, seq, userId, at);
        if (mid) st.insMid.run(hid, mid, at);
        if (note) st.insActivity.run(hid, userId, String(note).slice(0, 300), seq, at, via ? String(via).slice(0, 60) : null);
        return { seq, docs: changed.map((d) => ({ ...d, seq, at, by: userId })) };
      });
    },

    async listActivity(hid, limit = 40) {
      return st.listActivity.all(hid, limit).map((r) => ({ id: Number(r.id), userId: r.user_id, note: r.note, at: r.at, via: r.via || null }));
    },
    async activitySeq(hid) { return Number(st.maxActivity.get(hid).n); },

    async loginFailures(key, sinceISO) { return Number(st.failCount.get(key, sinceISO).n); },
    async addLoginFailure(key) { st.failAdd.run(key, new Date().toISOString()); },
    async clearLoginFailures(key) { st.failClear.run(key); },

    async addActivity(hid, userId, note, via = null) {
      st.insActivity.run(hid, userId, String(note).slice(0, 300), null, new Date().toISOString(), via ? String(via).slice(0, 60) : null);
    },

    // ---------- agentes de IA (OAuth + MCP) ----------
    async createOAuthClient(c) {
      st.insClient.run(c.clientId, c.secretHash || null, c.name, JSON.stringify(c.redirectUris), c.authMethod, c.kind, c.meta ? JSON.stringify(c.meta) : null, new Date().toISOString());
    },
    async upsertOAuthClient(c) {
      st.upsClient.run(c.clientId, c.secretHash || null, c.name, JSON.stringify(c.redirectUris), c.authMethod, c.kind, c.meta ? JSON.stringify(c.meta) : null, new Date().toISOString());
    },
    async getOAuthClient(clientId) { return rowClient(st.client.get(clientId)); },
    async touchOAuthClient(clientId) { st.touchClient.run(new Date().toISOString(), clientId); },
    async createOAuthRequest({ idHash, clientId, params, expiresAt }) {
      st.insReq.run(idHash, clientId, JSON.stringify(params), new Date().toISOString(), expiresAt);
    },
    async getOAuthRequest(idHash) { const r = st.req.get(idHash); return r ? { ...r, params: JSON.parse(r.params) } : null; },
    async deleteOAuthRequest(idHash) { return Number(st.delReq.run(idHash).changes) > 0; },
    async createOAuthCode({ codeHash, clientId, grantId, redirectUri, codeChallenge, resource, expiresAt }) {
      st.insCode.run(codeHash, clientId, grantId, redirectUri, codeChallenge, resource || null, new Date().toISOString(), expiresAt);
    },
    // marca o código como usado (uma vez só); reused = alguém já tinha usado
    async useOAuthCode(codeHash) {
      const r = st.useCode.get(new Date().toISOString(), codeHash);
      if (r) return { row: r, reused: false };
      const old = st.code.get(codeHash);
      return { row: old || null, reused: !!old };
    },
    async createGrant(g) {
      st.insGrant.run(g.id, g.householdId, g.userId, g.personId || null, g.clientId || null, g.name, g.detail || null, g.kind, g.scope, new Date().toISOString());
    },
    async getGrant(id) { return st.grant.get(id) || null; },
    async listGrants(hid) { return st.listGrants.all(new Date().toISOString(), hid).map((r) => ({ ...r, alive: !!r.alive })); },
    async grantsForClient(userId, clientId) { return st.sameClientGrants.all(userId, clientId).map((r) => r.id); },
    async revokeGrant(id) {
      tx(() => { st.revokeGrant.run(new Date().toISOString(), id); st.delGrantTokens.run(id); });
    },
    async touchGrant(id, at) { st.touchGrant.run(at, id); },
    async createAgentTokens(list) {
      const at = new Date().toISOString();
      tx(() => { for (const t of list) st.insToken.run(t.tokenHash, t.grantId, t.kind, at, t.expiresAt || null); });
    },
    async getAgentToken(tokenHash) { return st.token.get(tokenHash) || null; },
    async useRefreshToken(tokenHash) { return !!st.useRefresh.get(new Date().toISOString(), tokenHash); },
    async deleteAgentToken(tokenHash) { st.delToken.run(tokenHash); },
    async agentItemByDoc(hid, docId) { return st.itemByDoc.get(hid, docId) || null; },

    // mutação feita por um agente: dentro da mesma transação confere quais "ids externos" já foram
    // lançados (não duplica nem com duas chamadas ao mesmo tempo), monta as operações e registra os itens
    async applyAgentMutation(hid, userId, { grantId, via = null, extKeys = [], build }) {
      const at = new Date().toISOString();
      return tx(() => {
        const taken = new Map();
        const keys = [...new Set(extKeys.filter(Boolean))];
        if (keys.length) {
          const rows = db.prepare(`SELECT a.ext_key, a.doc_id, d.deleted FROM agent_items a LEFT JOIN docs d ON d.household_id = a.household_id AND d.id = a.doc_id
            WHERE a.household_id = ? AND a.ext_key IN (${keys.map(() => '?').join(',')})`).all(hid, ...keys);
          for (const r of rows) taken.set(r.ext_key, { docId: r.doc_id, deleted: r.deleted == null ? true : !!r.deleted });
        }
        const plan = build(taken);
        if (!plan || !plan.ops || !plan.ops.length) return { noop: true, taken, plan: plan || null, seq: Number(st.getSeq.get(hid).seq) };
        const existing = new Map();
        for (const op of plan.ops) {
          if (existing.has(op?.id)) continue;
          const r = typeof op?.id === 'string' ? st.docGet.get(hid, op.id) : null;
          if (r) existing.set(op.id, { type: r.type, data: JSON.parse(r.data), deleted: !!r.deleted });
        }
        const changed = computeChanges(existing, plan.ops);
        if (changed.some((d) => !d.deleted && !existing.has(d.id)) && Number(st.countDocs.get(hid).n) > 20000) {
          throw new MutationError('Limite de itens atingido');
        }
        const seq = Number(st.bumpSeq.get(hid).seq);
        writeDocs(hid, changed, seq, userId, at);
        for (const it of plan.items || []) st.insItem.run(hid, it.docId, grantId, it.extKey || null, at);
        if (plan.note) st.insActivity.run(hid, userId, String(plan.note).slice(0, 300), seq, at, via ? String(via).slice(0, 60) : null);
        return { seq, taken, plan };
      });
    },

    async prune() {
      const now = new Date();
      const iso = (d) => new Date(now.getTime() - d * 864e5).toISOString();
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now.toISOString());
      db.prepare('DELETE FROM mutations WHERE applied_at < ?').run(iso(14));
      db.prepare('DELETE FROM login_attempts WHERE at < ?').run(iso(2));
      db.prepare('DELETE FROM invites WHERE expires_at < ? AND used_at IS NULL').run(iso(30));
      db.prepare(`DELETE FROM activity WHERE id IN (SELECT id FROM activity a WHERE (SELECT COUNT(*) FROM activity b WHERE b.household_id = a.household_id AND b.id > a.id) >= 500)`).run();
      // agentes: pedidos e códigos vencidos, tokens expirados/trocados, conexões revogadas ou que expiraram
      db.prepare('DELETE FROM oauth_requests WHERE expires_at < ?').run(now.toISOString());
      db.prepare('DELETE FROM oauth_codes WHERE expires_at < ?').run(iso(1));
      db.prepare("DELETE FROM agent_tokens WHERE (expires_at IS NOT NULL AND expires_at < ?) OR (kind = 'refresh' AND used_at IS NOT NULL AND used_at < ?)").run(now.toISOString(), iso(1));
      db.prepare('DELETE FROM agent_tokens WHERE grant_id IN (SELECT id FROM agent_grants WHERE revoked_at IS NOT NULL)').run();
      db.prepare('DELETE FROM agent_grants WHERE revoked_at IS NOT NULL AND revoked_at < ?').run(iso(30));
      db.prepare("DELETE FROM agent_grants WHERE kind = 'oauth' AND revoked_at IS NULL AND created_at < ? AND NOT EXISTS (SELECT 1 FROM agent_tokens t WHERE t.grant_id = agent_grants.id)").run(iso(1));
      db.prepare('DELETE FROM oauth_clients WHERE last_used_at IS NULL AND created_at < ? AND NOT EXISTS (SELECT 1 FROM agent_grants g WHERE g.client_id = oauth_clients.client_id)').run(iso(180));
    },

    async backup(dest) {
      db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
    },
    close() { db.close(); },
  };
}
