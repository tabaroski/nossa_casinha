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
  // agentes de IA (MCP): clientes OAuth, pedidos de autorização, códigos, conexões, tokens e itens lançados
  `ALTER TABLE activity ADD COLUMN IF NOT EXISTS via TEXT`,
  `CREATE TABLE IF NOT EXISTS oauth_clients (client_id TEXT PRIMARY KEY, secret_hash TEXT, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, auth_method TEXT NOT NULL, kind TEXT NOT NULL, meta TEXT, created_at TEXT NOT NULL, last_used_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS oauth_requests (id_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, params TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS oauth_codes (code_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, grant_id TEXT NOT NULL, redirect_uri TEXT NOT NULL, code_challenge TEXT NOT NULL, resource TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS agent_grants (id TEXT PRIMARY KEY, household_id TEXT NOT NULL, user_id TEXT NOT NULL, person_id TEXT, client_id TEXT, name TEXT NOT NULL, detail TEXT, kind TEXT NOT NULL, scope TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS agent_grants_h ON agent_grants (household_id)`,
  `CREATE TABLE IF NOT EXISTS agent_tokens (token_hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT, used_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS agent_tokens_g ON agent_tokens (grant_id)`,
  `CREATE TABLE IF NOT EXISTS agent_items (household_id TEXT NOT NULL, doc_id TEXT NOT NULL, grant_id TEXT NOT NULL, ext_key TEXT, created_at TEXT NOT NULL, PRIMARY KEY (household_id, doc_id))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS agent_items_ext ON agent_items (household_id, ext_key)`,
];

const NOOP = Symbol('noop');

const rowClient = (r) => (r ? {
  clientId: r.client_id, secretHash: r.secret_hash || null, name: r.name, redirectUris: JSON.parse(r.redirect_uris),
  authMethod: r.auth_method, kind: r.kind, meta: r.meta ? JSON.parse(r.meta) : {}, createdAt: r.created_at, lastUsedAt: r.last_used_at || null,
} : null);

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

    async applyMutation(hid, userId, { mid, ops, note, via = null }) {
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
        if (note) await tx`INSERT INTO activity (household_id, user_id, note, seq, at, via) VALUES (${hid}, ${userId}, ${String(note).slice(0, 300)}, ${seq}, ${at}, ${via ? String(via).slice(0, 60) : null})`;
        return { seq, docs: changed.map((d) => ({ ...d, seq, at, by: userId })) };
      }).catch(async (e) => {
        if (e && e.duplicate) return { duplicate: true, docs: [], seq: await this.headSeq(hid) };
        throw e;
      });
    },

    async listActivity(hid, limit = 40) {
      const rows = await sql`SELECT id, user_id, note, at, via FROM activity WHERE household_id = ${hid} ORDER BY id DESC LIMIT ${limit}`;
      return rows.map((r) => ({ id: Number(r.id), userId: r.user_id, note: r.note, at: r.at, via: r.via || null }));
    },
    async activitySeq(hid) { return Number((await one(sql`SELECT COALESCE(MAX(id), 0) AS n FROM activity WHERE household_id = ${hid}`)).n); },

    async loginFailures(key, sinceISO) { return Number((await one(sql`SELECT COUNT(*) AS n FROM login_attempts WHERE key = ${key} AND at > ${sinceISO}`)).n); },
    async addLoginFailure(key) { await sql`INSERT INTO login_attempts (key, at) VALUES (${key}, ${new Date().toISOString()})`; },
    async clearLoginFailures(key) { await sql`DELETE FROM login_attempts WHERE key = ${key}`; },

    async addActivity(hid, userId, note, via = null) {
      await sql`INSERT INTO activity (household_id, user_id, note, seq, at, via) VALUES (${hid}, ${userId}, ${String(note).slice(0, 300)}, ${null}, ${new Date().toISOString()}, ${via ? String(via).slice(0, 60) : null})`;
    },

    // ---------- agentes de IA (OAuth + MCP) ----------
    async createOAuthClient(c) {
      await sql`INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, auth_method, kind, meta, created_at)
        VALUES (${c.clientId}, ${c.secretHash || null}, ${c.name}, ${JSON.stringify(c.redirectUris)}, ${c.authMethod}, ${c.kind}, ${c.meta ? JSON.stringify(c.meta) : null}, ${new Date().toISOString()})`;
    },
    async upsertOAuthClient(c) {
      await sql`INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, auth_method, kind, meta, created_at)
        VALUES (${c.clientId}, ${c.secretHash || null}, ${c.name}, ${JSON.stringify(c.redirectUris)}, ${c.authMethod}, ${c.kind}, ${c.meta ? JSON.stringify(c.meta) : null}, ${new Date().toISOString()})
        ON CONFLICT (client_id) DO UPDATE SET name = EXCLUDED.name, redirect_uris = EXCLUDED.redirect_uris, auth_method = EXCLUDED.auth_method, meta = EXCLUDED.meta`;
    },
    async getOAuthClient(clientId) { return rowClient(await one(sql`SELECT * FROM oauth_clients WHERE client_id = ${clientId}`)); },
    async touchOAuthClient(clientId) { await sql`UPDATE oauth_clients SET last_used_at = ${new Date().toISOString()} WHERE client_id = ${clientId}`; },
    async createOAuthRequest({ idHash, clientId, params, expiresAt }) {
      await sql`INSERT INTO oauth_requests (id_hash, client_id, params, created_at, expires_at) VALUES (${idHash}, ${clientId}, ${JSON.stringify(params)}, ${new Date().toISOString()}, ${expiresAt})`;
    },
    async getOAuthRequest(idHash) {
      const r = await one(sql`SELECT * FROM oauth_requests WHERE id_hash = ${idHash}`);
      return r ? { ...r, params: JSON.parse(r.params) } : null;
    },
    async deleteOAuthRequest(idHash) { return (await sql`DELETE FROM oauth_requests WHERE id_hash = ${idHash} RETURNING id_hash`).length > 0; },
    async createOAuthCode({ codeHash, clientId, grantId, redirectUri, codeChallenge, resource, expiresAt }) {
      await sql`INSERT INTO oauth_codes (code_hash, client_id, grant_id, redirect_uri, code_challenge, resource, created_at, expires_at)
        VALUES (${codeHash}, ${clientId}, ${grantId}, ${redirectUri}, ${codeChallenge}, ${resource || null}, ${new Date().toISOString()}, ${expiresAt})`;
    },
    async useOAuthCode(codeHash) {
      const r = await one(sql`UPDATE oauth_codes SET used_at = ${new Date().toISOString()} WHERE code_hash = ${codeHash} AND used_at IS NULL RETURNING *`);
      if (r) return { row: r, reused: false };
      const old = await one(sql`SELECT * FROM oauth_codes WHERE code_hash = ${codeHash}`);
      return { row: old, reused: !!old };
    },
    async createGrant(g) {
      await sql`INSERT INTO agent_grants (id, household_id, user_id, person_id, client_id, name, detail, kind, scope, created_at)
        VALUES (${g.id}, ${g.householdId}, ${g.userId}, ${g.personId || null}, ${g.clientId || null}, ${g.name}, ${g.detail || null}, ${g.kind}, ${g.scope}, ${new Date().toISOString()})`;
    },
    async getGrant(id) { return one(sql`SELECT * FROM agent_grants WHERE id = ${id}`); },
    async listGrants(hid) {
      const now = new Date().toISOString();
      const rows = await sql`SELECT g.*, u.name AS user_name,
          EXISTS (SELECT 1 FROM agent_tokens t WHERE t.grant_id = g.id AND (t.expires_at IS NULL OR t.expires_at > ${now}) AND (t.kind <> 'refresh' OR t.used_at IS NULL)) AS alive
        FROM agent_grants g LEFT JOIN users u ON u.id = g.user_id WHERE g.household_id = ${hid} AND g.revoked_at IS NULL ORDER BY g.created_at DESC`;
      return rows.map((r) => ({ ...r, alive: !!r.alive }));
    },
    async grantsForClient(userId, clientId) {
      return (await sql`SELECT id FROM agent_grants WHERE user_id = ${userId} AND client_id = ${clientId} AND revoked_at IS NULL`).map((r) => r.id);
    },
    async revokeGrant(id) {
      await sql.begin(async (tx) => {
        await tx`UPDATE agent_grants SET revoked_at = ${new Date().toISOString()} WHERE id = ${id} AND revoked_at IS NULL`;
        await tx`DELETE FROM agent_tokens WHERE grant_id = ${id}`;
      });
    },
    async touchGrant(id, at) { await sql`UPDATE agent_grants SET last_used_at = ${at} WHERE id = ${id}`; },
    async createAgentTokens(list) {
      const at = new Date().toISOString();
      await sql.begin(async (tx) => {
        for (const t of list) await tx`INSERT INTO agent_tokens (token_hash, grant_id, kind, created_at, expires_at) VALUES (${t.tokenHash}, ${t.grantId}, ${t.kind}, ${at}, ${t.expiresAt || null})`;
      });
    },
    async getAgentToken(tokenHash) {
      return one(sql`SELECT t.*, g.household_id, g.user_id, g.person_id, g.client_id, g.name AS grant_name, g.kind AS grant_kind, g.scope, g.revoked_at, g.last_used_at
        FROM agent_tokens t JOIN agent_grants g ON g.id = t.grant_id WHERE t.token_hash = ${tokenHash}`);
    },
    async useRefreshToken(tokenHash) {
      return (await sql`UPDATE agent_tokens SET used_at = ${new Date().toISOString()} WHERE token_hash = ${tokenHash} AND kind = 'refresh' AND used_at IS NULL RETURNING token_hash`).length > 0;
    },
    async deleteAgentToken(tokenHash) { await sql`DELETE FROM agent_tokens WHERE token_hash = ${tokenHash}`; },
    async agentItemByDoc(hid, docId) { return one(sql`SELECT * FROM agent_items WHERE household_id = ${hid} AND doc_id = ${docId}`); },

    // mesma ideia do SQLite: tudo numa transação, com a casa travada (as mutações ficam em fila)
    async applyAgentMutation(hid, userId, { grantId, via = null, extKeys = [], build }) {
      const at = new Date().toISOString();
      let info = null;
      try {
        return await sql.begin(async (tx) => {
          const seq = Number((await tx`UPDATE households SET seq = seq + 1 WHERE id = ${hid} RETURNING seq`)[0].seq);
          const taken = new Map();
          const keys = [...new Set(extKeys.filter(Boolean))];
          if (keys.length) {
            const rows = await tx`SELECT a.ext_key, a.doc_id, d.deleted FROM agent_items a LEFT JOIN docs d ON d.household_id = a.household_id AND d.id = a.doc_id
              WHERE a.household_id = ${hid} AND a.ext_key IN ${tx(keys)}`;
            for (const r of rows) taken.set(r.ext_key, { docId: r.doc_id, deleted: r.deleted == null ? true : !!Number(r.deleted) });
          }
          const plan = build(taken);
          if (!plan || !plan.ops || !plan.ops.length) { info = { noop: true, taken, plan: plan || null }; throw NOOP; }
          const ids = [...new Set(plan.ops.map((o) => o?.id).filter((x) => typeof x === 'string'))];
          const existing = new Map();
          if (ids.length) {
            const rows = await tx`SELECT * FROM docs WHERE household_id = ${hid} AND id IN ${tx(ids)}`;
            for (const r of rows) existing.set(r.id, { type: r.type, data: JSON.parse(r.data), deleted: !!Number(r.deleted) });
          }
          const changed = computeChanges(existing, plan.ops);
          if (changed.some((d) => !d.deleted && !existing.has(d.id))) {
            const n = Number((await tx`SELECT COUNT(*) AS n FROM docs WHERE household_id = ${hid} AND deleted = 0`)[0].n);
            if (n > 20000) throw new MutationError('Limite de itens atingido');
          }
          await writeDocs(tx, hid, changed, seq, userId, at);
          for (const it of plan.items || []) {
            await tx`INSERT INTO agent_items (household_id, doc_id, grant_id, ext_key, created_at) VALUES (${hid}, ${it.docId}, ${grantId}, ${it.extKey || null}, ${at})`;
          }
          if (plan.note) await tx`INSERT INTO activity (household_id, user_id, note, seq, at, via) VALUES (${hid}, ${userId}, ${String(plan.note).slice(0, 300)}, ${seq}, ${at}, ${via ? String(via).slice(0, 60) : null})`;
          return { seq, taken, plan };
        });
      } catch (e) {
        if (e === NOOP) return { ...info, seq: await this.headSeq(hid) };
        throw e;
      }
    },

    async prune() {
      const now = Date.now();
      const iso = (d) => new Date(now - d * 864e5).toISOString();
      await sql`DELETE FROM sessions WHERE expires_at < ${new Date(now).toISOString()}`;
      await sql`DELETE FROM mutations WHERE applied_at < ${iso(14)}`;
      await sql`DELETE FROM login_attempts WHERE at < ${iso(2)}`;
      await sql`DELETE FROM invites WHERE expires_at < ${iso(30)} AND used_at IS NULL`;
      await sql`DELETE FROM activity a USING (SELECT household_id, id FROM (SELECT household_id, id, ROW_NUMBER() OVER (PARTITION BY household_id ORDER BY id DESC) AS rn FROM activity) t WHERE rn > 500) old WHERE a.id = old.id`;
      // agentes: pedidos e códigos vencidos, tokens expirados/trocados, conexões revogadas ou que expiraram
      const nowISO = new Date(now).toISOString();
      await sql`DELETE FROM oauth_requests WHERE expires_at < ${nowISO}`;
      await sql`DELETE FROM oauth_codes WHERE expires_at < ${iso(1)}`;
      await sql`DELETE FROM agent_tokens WHERE (expires_at IS NOT NULL AND expires_at < ${nowISO}) OR (kind = 'refresh' AND used_at IS NOT NULL AND used_at < ${iso(1)})`;
      await sql`DELETE FROM agent_tokens WHERE grant_id IN (SELECT id FROM agent_grants WHERE revoked_at IS NOT NULL)`;
      await sql`DELETE FROM agent_grants WHERE revoked_at IS NOT NULL AND revoked_at < ${iso(30)}`;
      await sql`DELETE FROM agent_grants WHERE kind = 'oauth' AND revoked_at IS NULL AND created_at < ${iso(1)} AND NOT EXISTS (SELECT 1 FROM agent_tokens t WHERE t.grant_id = agent_grants.id)`;
      await sql`DELETE FROM oauth_clients WHERE last_used_at IS NULL AND created_at < ${iso(180)} AND NOT EXISTS (SELECT 1 FROM agent_grants g WHERE g.client_id = oauth_clients.client_id)`;
    },
    async close() { await sql.end({ timeout: 5 }); },
  };
}
