// Banco Postgres (Neon/Vercel, Supabase ou qualquer Postgres) — mesmo comportamento do SQLite
import postgres from 'postgres';
import { computeChanges, MutationError } from '../mutate.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS households (id TEXT PRIMARY KEY, name TEXT NOT NULL, seq BIGINT NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pass_hash TEXT NOT NULL, person_id TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, user_agent TEXT)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)`,
  `CREATE TABLE IF NOT EXISTS invites (token_hash TEXT PRIMARY KEY, household_id TEXT NOT NULL, person_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, used_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS docs (household_id TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL, deleted SMALLINT NOT NULL DEFAULT 0, seq BIGINT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT, PRIMARY KEY (household_id, id))`,
  `CREATE INDEX IF NOT EXISTS docs_seq ON docs (household_id, seq)`,
  `CREATE TABLE IF NOT EXISTS mutations (household_id TEXT NOT NULL, mid TEXT NOT NULL, applied_at TEXT NOT NULL, PRIMARY KEY (household_id, mid))`,
  `CREATE TABLE IF NOT EXISTS activity (id BIGSERIAL PRIMARY KEY, household_id TEXT NOT NULL, user_id TEXT, note TEXT NOT NULL, seq BIGINT, at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS activity_h ON activity (household_id, id)`,
  `CREATE TABLE IF NOT EXISTS login_attempts (key TEXT NOT NULL, at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS login_attempts_k ON login_attempts (key, at)`,
];

const rowDoc = (r) => ({
  id: r.id, type: r.type, data: JSON.parse(r.data), deleted: !!Number(r.deleted), seq: Number(r.seq), at: r.updated_at, by: r.updated_by || null,
});

export async function createPostgres(url, env = {}) {
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  const ssl = env.PGSSL === 'disable' || /sslmode=disable/.test(url) ? false : (local ? false : 'require');
  const sql = postgres(url, {
    ssl, max: Number(env.PG_POOL_MAX || 5), idle_timeout: 20, connect_timeout: 15, prepare: false, onnotice: () => {},
  });

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      for (const stmt of SCHEMA) await sql.unsafe(stmt);
      break;
    } catch (e) {
      // duas instâncias criando as tabelas ao mesmo tempo: tenta de novo
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 500));
    }
  }

  const one = async (q) => (await q)[0] || null;

  async function writeDocs(tx, hid, docs, seq, userId, at) {
    for (const d of docs) {
      await tx`INSERT INTO docs (household_id, id, type, data, deleted, seq, updated_at, updated_by)
        VALUES (${hid}, ${d.id}, ${d.type}, ${JSON.stringify(d.data)}, ${d.deleted ? 1 : 0}, ${seq}, ${at}, ${userId})
        ON CONFLICT (household_id, id) DO UPDATE SET type = EXCLUDED.type, data = EXCLUDED.data, deleted = EXCLUDED.deleted,
          seq = EXCLUDED.seq, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`;
    }
  }

  return {
    kind: 'postgres',
    async countUsers() { return Number((await one(sql`SELECT COUNT(*) AS n FROM users`)).n); },
    async countHouseholdUsers(hid) { return Number((await one(sql`SELECT COUNT(*) AS n FROM users WHERE household_id = ${hid}`)).n); },
    async getUserByEmail(email) { return one(sql`SELECT * FROM users WHERE email = ${email}`); },
    async getUserById(id) { return one(sql`SELECT * FROM users WHERE id = ${id}`); },
    async getHousehold(id) { return one(sql`SELECT * FROM households WHERE id = ${id}`); },
    async setPassword(userId, hash) { await sql`UPDATE users SET pass_hash = ${hash} WHERE id = ${userId}`; },

    async createHousehold({ household, user, docs, requireEmpty = false }) {
      const at = new Date().toISOString();
      return sql.begin(async (tx) => {
        if (requireEmpty) {
          await tx`LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE`;
          if (Number((await tx`SELECT COUNT(*) AS n FROM users`)[0].n) > 0) throw new MutationError('Esta instalação já foi configurada.', 'setup');
        }
        await tx`INSERT INTO households (id, name, seq, created_at) VALUES (${household.id}, ${household.name}, 0, ${at})`;
        await tx`INSERT INTO users (id, household_id, email, name, pass_hash, person_id, created_at) VALUES (${user.id}, ${household.id}, ${user.email}, ${user.name}, ${user.passHash}, ${user.personId}, ${at})`;
        const seq = Number((await tx`UPDATE households SET seq = seq + 1 WHERE id = ${household.id} RETURNING seq`)[0].seq);
        await writeDocs(tx, household.id, docs, seq, user.personId, at);
        await tx`INSERT INTO activity (household_id, user_id, note, seq, at) VALUES (${household.id}, ${user.personId}, 'criou a conta da casa', ${seq}, ${at})`;
        return seq;
      });
    },

    async createSession({ tokenHash, userId, expiresAt, userAgent }) {
      await sql`INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (${tokenHash}, ${userId}, ${new Date().toISOString()}, ${expiresAt}, ${userAgent || null})`;
    },
    async getSession(tokenHash) { return one(sql`SELECT * FROM sessions WHERE token_hash = ${tokenHash}`); },
    async deleteSession(tokenHash) { await sql`DELETE FROM sessions WHERE token_hash = ${tokenHash}`; },
    async extendSession(tokenHash, expiresAt) { await sql`UPDATE sessions SET expires_at = ${expiresAt} WHERE token_hash = ${tokenHash}`; },
    async deleteOtherSessions(userId, keepHash) { await sql`DELETE FROM sessions WHERE user_id = ${userId} AND token_hash <> ${keepHash || ''}`; },

    async createInvite({ tokenHash, householdId, personId, createdBy, expiresAt }) {
      await sql.begin(async (tx) => {
        await tx`DELETE FROM invites WHERE household_id = ${householdId} AND used_at IS NULL`;
        await tx`INSERT INTO invites (token_hash, household_id, person_id, created_by, created_at, expires_at) VALUES (${tokenHash}, ${householdId}, ${personId}, ${createdBy}, ${new Date().toISOString()}, ${expiresAt})`;
      });
    },
    async getInvite(tokenHash) { return one(sql`SELECT * FROM invites WHERE token_hash = ${tokenHash}`); },

    async acceptInvite({ tokenHash, user, personPatch }) {
      const at = new Date().toISOString();
      return sql.begin(async (tx) => {
        const inv = (await tx`SELECT * FROM invites WHERE token_hash = ${tokenHash} FOR UPDATE`)[0];
        if (!inv || inv.used_at || inv.expires_at < at) throw new MutationError('Convite inválido ou expirado', 'invite');
        const seq = Number((await tx`UPDATE households SET seq = seq + 1 WHERE id = ${inv.household_id} RETURNING seq`)[0].seq);
        const n = Number((await tx`SELECT COUNT(*) AS n FROM users WHERE household_id = ${inv.household_id}`)[0].n);
        if (n >= 2) throw new MutationError('Esta casa já tem duas pessoas conectadas', 'full');
        if ((await tx`SELECT 1 FROM users WHERE email = ${user.email}`).length) throw new MutationError('Já existe uma conta com este e-mail', 'email');
        await tx`INSERT INTO users (id, household_id, email, name, pass_hash, person_id, created_at) VALUES (${user.id}, ${inv.household_id}, ${user.email}, ${user.name}, ${user.passHash}, ${inv.person_id}, ${at})`;
        await tx`UPDATE invites SET used_at = ${at}, used_by = ${user.id} WHERE token_hash = ${tokenHash}`;
        const cur = (await tx`SELECT * FROM docs WHERE household_id = ${inv.household_id} AND id = ${inv.person_id}`)[0];
        if (cur) {
          const data = { ...JSON.parse(cur.data), ...personPatch, userId: user.id };
          await writeDocs(tx, inv.household_id, [{ id: inv.person_id, type: 'person', data, deleted: false }], seq, inv.person_id, at);
        }
        await tx`INSERT INTO activity (household_id, user_id, note, seq, at) VALUES (${inv.household_id}, ${inv.person_id}, 'entrou na conta da casa', ${seq}, ${at})`;
        return { householdId: inv.household_id, personId: inv.person_id, seq };
      });
    },

    async pull(hid, since, limit = 3000) {
      // lê o "head" ANTES dos documentos: como os commits saem em ordem de seq,
      // tudo até o head já está visível na consulta seguinte (sem buracos)
      const h = await one(sql`SELECT seq FROM households WHERE id = ${hid}`);
      const head = Number(h?.seq || 0);
      const rows = await sql`SELECT * FROM docs WHERE household_id = ${hid} AND seq > ${since} ORDER BY seq LIMIT ${limit + 1}`;
      const more = rows.length > limit;
      const docs = rows.slice(0, limit).map(rowDoc);
      const maxDoc = docs.length ? docs[docs.length - 1].seq : 0;
      return { docs, seq: more ? maxDoc : Math.max(head, maxDoc, since), more };
    },

    async allDocs(hid) { return (await sql`SELECT * FROM docs WHERE household_id = ${hid} AND deleted = 0 ORDER BY seq`).map(rowDoc); },
    async headSeq(hid) { const h = await one(sql`SELECT seq FROM households WHERE id = ${hid}`); return Number(h?.seq || 0); },

    async applyMutation(hid, userId, { mid, ops, note }) {
      const at = new Date().toISOString();
      return sql.begin(async (tx) => {
        // trava a casa: as mutações ficam em fila e o "seq" sobe sempre em ordem
        const seq = Number((await tx`UPDATE households SET seq = seq + 1 WHERE id = ${hid} RETURNING seq`)[0].seq);
        if (mid && (await tx`SELECT 1 FROM mutations WHERE household_id = ${hid} AND mid = ${mid}`).length) {
          throw Object.assign(new Error('dup'), { duplicate: true });
        }
        const ids = [...new Set((ops || []).map((o) => o?.id).filter((x) => typeof x === 'string'))];
        const existing = new Map();
        if (ids.length) {
          const rows = await tx`SELECT * FROM docs WHERE household_id = ${hid} AND id IN ${tx(ids)}`;
          for (const r of rows) existing.set(r.id, { type: r.type, data: JSON.parse(r.data), deleted: !!Number(r.deleted) });
        }
        const changed = computeChanges(existing, ops);
        if (changed.some((d) => !d.deleted && !existing.has(d.id))) {
          const n = Number((await tx`SELECT COUNT(*) AS n FROM docs WHERE household_id = ${hid} AND deleted = 0`)[0].n);
          if (n > 20000) throw new MutationError('Limite de itens atingido');
        }
        await writeDocs(tx, hid, changed, seq, userId, at);
        if (mid) await tx`INSERT INTO mutations (household_id, mid, applied_at) VALUES (${hid}, ${mid}, ${at}) ON CONFLICT DO NOTHING`;
        if (note) await tx`INSERT INTO activity (household_id, user_id, note, seq, at) VALUES (${hid}, ${userId}, ${String(note).slice(0, 300)}, ${seq}, ${at})`;
        return { seq, docs: changed.map((d) => ({ ...d, seq, at, by: userId })) };
      }).catch(async (e) => {
        if (e && e.duplicate) return { duplicate: true, docs: [], seq: await this.headSeq(hid) };
        throw e;
      });
    },

    async listActivity(hid, limit = 40) {
      const rows = await sql`SELECT id, user_id, note, at FROM activity WHERE household_id = ${hid} ORDER BY id DESC LIMIT ${limit}`;
      return rows.map((r) => ({ id: Number(r.id), userId: r.user_id, note: r.note, at: r.at }));
    },
    async activitySeq(hid) { return Number((await one(sql`SELECT COALESCE(MAX(id), 0) AS n FROM activity WHERE household_id = ${hid}`)).n); },

    async loginFailures(key, sinceISO) { return Number((await one(sql`SELECT COUNT(*) AS n FROM login_attempts WHERE key = ${key} AND at > ${sinceISO}`)).n); },
    async addLoginFailure(key) { await sql`INSERT INTO login_attempts (key, at) VALUES (${key}, ${new Date().toISOString()})`; },
    async clearLoginFailures(key) { await sql`DELETE FROM login_attempts WHERE key = ${key}`; },

    async prune() {
      const now = Date.now();
      const iso = (d) => new Date(now - d * 864e5).toISOString();
      await sql`DELETE FROM sessions WHERE expires_at < ${new Date(now).toISOString()}`;
      await sql`DELETE FROM mutations WHERE applied_at < ${iso(14)}`;
      await sql`DELETE FROM login_attempts WHERE at < ${iso(2)}`;
      await sql`DELETE FROM invites WHERE expires_at < ${iso(30)} AND used_at IS NULL`;
      await sql`DELETE FROM activity a USING (SELECT household_id, id FROM (SELECT household_id, id, ROW_NUMBER() OVER (PARTITION BY household_id ORDER BY id DESC) AS rn FROM activity) t WHERE rn > 500) old WHERE a.id = old.id`;
    },
    async close() { await sql.end({ timeout: 5 }); },
  };
}
