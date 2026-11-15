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
`;

const rowDoc = (r) => ({
  id: r.id, type: r.type, data: JSON.parse(r.data), deleted: !!r.deleted, seq: Number(r.seq), at: r.updated_at, by: r.updated_by || null,
});

export function createSqlite(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'duofinn.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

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
  q('insActivity', 'INSERT INTO activity (household_id, user_id, note, seq, at) VALUES (?, ?, ?, ?, ?)');
  q('listActivity', 'SELECT id, user_id, note, at FROM activity WHERE household_id = ? ORDER BY id DESC LIMIT ?');
  q('maxActivity', 'SELECT COALESCE(MAX(id), 0) AS n FROM activity WHERE household_id = ?');
  q('failCount', 'SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?');
  q('failAdd', 'INSERT INTO login_attempts (key, at) VALUES (?, ?)');
  q('failClear', 'DELETE FROM login_attempts WHERE key = ?');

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
        st.insActivity.run(household.id, user.personId, 'criou a conta da casa', seq, at);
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
        st.insActivity.run(inv.household_id, inv.person_id, 'entrou na conta da casa', seq, at);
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

    async applyMutation(hid, userId, { mid, ops, note }) {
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
        if (note) st.insActivity.run(hid, userId, String(note).slice(0, 300), seq, at);
        return { seq, docs: changed.map((d) => ({ ...d, seq, at, by: userId })) };
      });
    },

    async listActivity(hid, limit = 40) {
      return st.listActivity.all(hid, limit).map((r) => ({ id: Number(r.id), userId: r.user_id, note: r.note, at: r.at }));
    },
    async activitySeq(hid) { return Number(st.maxActivity.get(hid).n); },

    async loginFailures(key, sinceISO) { return Number(st.failCount.get(key, sinceISO).n); },
    async addLoginFailure(key) { st.failAdd.run(key, new Date().toISOString()); },
    async clearLoginFailures(key) { st.failClear.run(key); },

    async prune() {
      const now = new Date();
      const iso = (d) => new Date(now.getTime() - d * 864e5).toISOString();
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now.toISOString());
      db.prepare('DELETE FROM mutations WHERE applied_at < ?').run(iso(14));
      db.prepare('DELETE FROM login_attempts WHERE at < ?').run(iso(2));
      db.prepare('DELETE FROM invites WHERE expires_at < ? AND used_at IS NULL').run(iso(30));
      db.prepare(`DELETE FROM activity WHERE id IN (SELECT id FROM activity a WHERE (SELECT COUNT(*) FROM activity b WHERE b.household_id = a.household_id AND b.id > a.id) >= 500)`).run();
    },

    async backup(dest) {
      db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
    },
    close() { db.close(); },
  };
}
