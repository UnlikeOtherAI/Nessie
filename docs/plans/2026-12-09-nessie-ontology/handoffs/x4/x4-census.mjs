// X4 census and privilege snapshots, read from the live schema (README.md "Cleanup" and "Privilege snapshot").
//
// The census is what makes cleanup exact. The seed records every table's primary keys before it writes,
// then every row it added that is tied to the fixture: a row is tied when any uuid in it (its own key, a
// foreign key, or an id inside JSON) is the key of a tied row, starting from the fixture's organisation,
// teams and people. Rows the instance wrote meanwhile that are not tied (a sweep lock, a global job) are
// listed as untied and never touched. Cleanup repeats the same closure over everything newer than the
// pre-seed keys, so the sessions' conversations, runs and receipts go with the fixture they hang from.
//
// The privilege snapshot hashes the rows of every membership, grant and policy table (plus the access
// columns of agents, triggers, projects and channels) so a run can be checked for changes to who may
// read or do what. Spaces and pages are content, not grants: on an ordinary agent's first run,
// worker/src/run/execute/agent-core-admission.ts:92 calls ensureCanonicalAgentCore
// (packages/knowledge/src/agent-core-write.ts:178), which creates the agent's private `<Agent> — Documents`
// home (`owner_agent_id`, visibility `private` — ensureAgentDocsSpace,
// packages/knowledge/src/provisioning.ts:220, :262-277) and its AGENTS.md and personality.md core pages
// (docs/standards/agent-documents.md; stewardship in docs/standards/agent-ownership.md). Those new rows
// land in `content` and are reported by diffContentCreated as a non-gating diagnostic, never as a
// privilege change. Read-only except `deleteRows`. Every query is raw SQL through the checkout's Prisma client.
import { createHash } from 'node:crypto'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const UUID_EXACT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SKIPPED_TABLES = new Set(['_prisma_migrations'])
export const q = (name) => `"${String(name).replace(/"/g, '""')}"`
export const uuidsIn = (text) => new Set((String(text).match(UUID) ?? []).map((id) => id.toLowerCase()))
const hash = (value) => createHash('sha256').update(value).digest('hex')

/** Tables, columns with types, and primary keys of the `public` schema at this revision. */
export const loadSchema = async (prisma) => {
  const columns = await prisma.$queryRawUnsafe(`
    SELECT c.relname AS "table", a.attname AS "column", format_type(a.atttypid, a.atttypmod) AS "type"
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname, a.attnum`)
  const keys = await prisma.$queryRawUnsafe(`
    SELECT c.relname AS "table", array_agg(a.attname::text ORDER BY k.ord) AS "columns"
    FROM pg_constraint p JOIN pg_class c ON c.oid = p.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL unnest(p.conkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
    WHERE n.nspname = 'public' AND p.contype = 'p' GROUP BY c.relname`)
  const tables = new Map()
  for (const row of columns) {
    if (SKIPPED_TABLES.has(row.table)) continue
    if (!tables.has(row.table)) tables.set(row.table, { name: row.table, columns: [], primaryKey: null })
    tables.get(row.table).columns.push({ name: row.column, type: row.type })
  }
  for (const row of keys) if (tables.has(row.table)) tables.get(row.table).primaryKey = row.columns
  for (const table of tables.values()) {
    // A table without a primary key is identified by its whole row.
    table.keyExpression = table.primaryKey
      ? `json_build_array(${table.primaryKey.map(q).join(', ')})::text`
      : `md5(row_to_json(t)::text)`
    const bytea = table.columns.filter((column) => column.type === 'bytea').map((column) => column.name)
    table.textExpression = bytea.length
      ? `(to_jsonb(t) - ARRAY[${bytea.map((name) => `'${name.replace(/'/g, "''")}'`).join(', ')}]::text[])::text`
      : 'to_jsonb(t)::text'
  }
  return { tables: [...tables.values()].sort((a, b) => a.name.localeCompare(b.name)) }
}

/** Every table's primary keys, as `{ table: [key, …] }` with empty tables left out. */
export const snapshotKeys = async (prisma, schema) => {
  const keys = {}
  for (const table of schema.tables) {
    const rows = await prisma.$queryRawUnsafe(`SELECT ${table.keyExpression} AS k FROM ${q(table.name)} t`)
    if (rows.length) keys[table.name] = rows.map((row) => row.k).sort()
  }
  return keys
}

const ownIdsOf = (key) => {
  try {
    const parts = JSON.parse(key)
    return (Array.isArray(parts) ? parts : []).filter((part) => typeof part === 'string' && UUID_EXACT.test(part))
      .map((part) => part.toLowerCase())
  } catch { return [] }
}

/** Rows whose key is not in `exclude` (a `{ table: [key] }` map); each with the uuids it mentions. */
export const scanRows = async (prisma, schema, { exclude = {}, tables = null } = {}) => {
  const rows = []
  for (const table of schema.tables) {
    if (tables && !tables.has(table.name)) continue
    const skip = new Set(exclude[table.name] ?? [])
    const found = await prisma.$queryRawUnsafe(
      `SELECT ${table.keyExpression} AS k, ${table.textExpression} AS j FROM ${q(table.name)} t`)
    for (const row of found) {
      if (skip.has(row.k)) continue
      rows.push({ table: table.name, key: row.k, ownIds: ownIdsOf(row.k), mentions: uuidsIn(row.j) })
    }
  }
  return rows
}

/**
 * The rows tied to the fixture: start from `rootIds`, add every row that mentions a tied id, then that row's own
 * key ids, until nothing changes. Only a tied row's own key widens the set, never ids it merely mentions, so a
 * shared catalogue row a fixture row points at is never swept in.
 */
export const closure = (rows, rootIds) => {
  const ids = new Set([...rootIds].map((id) => id.toLowerCase()))
  const tied = new Set()
  for (let changed = true; changed;) {
    changed = false
    for (const [index, row] of rows.entries()) {
      if (tied.has(index)) continue
      if ([...row.mentions].some((id) => ids.has(id)) || row.ownIds.some((id) => ids.has(id))) {
        tied.add(index)
        for (const id of row.ownIds) ids.add(id)
        changed = true
      }
    }
  }
  const byTable = (indexes) => {
    const out = {}
    for (const index of indexes) (out[rows[index].table] ??= []).push(rows[index].key)
    for (const keys of Object.values(out)) keys.sort()
    return out
  }
  const untied = rows.map((_, index) => index).filter((index) => !tied.has(index))
  return { rows: byTable(tied), ids: [...ids].sort(), untied: byTable(untied) }
}

export const countRows = (map) => Object.values(map).reduce((sum, keys) => sum + keys.length, 0)

/** Rows of `map` that still exist, as the same shape. */
export const existingRows = async (prisma, schema, map) => {
  const out = {}
  for (const table of schema.tables) {
    const keys = map[table.name]
    if (!keys?.length) continue
    const rows = await prisma.$queryRawUnsafe(
      `SELECT ${table.keyExpression} AS k FROM ${q(table.name)} t WHERE ${table.keyExpression} = ANY($1::text[])`, keys)
    if (rows.length) out[table.name] = rows.map((row) => row.k).sort()
  }
  return out
}

/**
 * Delete `map`'s rows in one transaction, retrying a table whose delete a foreign key refuses until a pass makes
 * no progress. `verify(tx)` runs inside the transaction; a non-empty answer rolls everything back.
 */
export const deleteRows = async (prisma, schema, map, verify) => prisma.$transaction(async (tx) => {
  const pending = schema.tables.filter((table) => map[table.name]?.length)
  const deleted = {}
  const refusals = {}
  for (let pass = 1; pending.length; pass += 1) {
    let progress = false
    for (const table of [...pending]) {
      await tx.$executeRawUnsafe('SAVEPOINT x4_delete')
      try {
        const count = await tx.$executeRawUnsafe(
          `DELETE FROM ${q(table.name)} t WHERE ${table.keyExpression} = ANY($1::text[])`, map[table.name])
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT x4_delete')
        deleted[table.name] = { requested: map[table.name].length, deletedDirectly: count, pass }
        pending.splice(pending.indexOf(table), 1)
        delete refusals[table.name]
        progress = true
      } catch (error) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT x4_delete')
        refusals[table.name] = error instanceof Error ? error.message.split('\n').slice(-2).join(' ') : String(error)
      }
    }
    if (!progress) throw Object.assign(new Error('cleanup could not delete every census row'), { refusals })
  }
  const problems = await verify(tx)
  if (problems) throw Object.assign(new Error('verification failed inside the cleanup transaction'), { problems })
  return deleted
}, { maxWait: 60_000, timeout: 30 * 60_000 })

// --- Privilege snapshot -------------------------------------------------------

/** Membership, grant and policy tables; any that this revision lacks are recorded as absent. */
export const PRIVILEGE_TABLES = [
  'organization_members', 'team_members', 'project_members', 'channel_members', 'agent_bindings',
  'knowledge_space_members', 'knowledge_page_shares', 'resource_shares', 'disclosure_grants',
  'scope_disclosure_grants', 'tool_grants', 'agent_delegations', 'agent_skill_policies', 'policy_rules',
  'policy_bindings', 'scoped_settings', 'secret_grants', 'dashboard_grants', 'send_authorization_grants',
  'comms_endpoint_grants', 'comms_endpoint_agent_access', 'mailbox_connection_agent_access',
  'gmail_mailbox_agent_access', 'model_subscription_agent_grants', 'agent_access_credentials',
  'agent_access_credential_teams', 'executor_team_access', 'executor_project_access',
  'automatic_membership_rules', 'automatic_membership_grants', 'board_share_publications',
]
/** For these, only the columns that decide access; the rest of the row changes with ordinary use. */
export const PRIVILEGE_COLUMNS = {
  agents: ['id', 'tool_policy', 'visibility', 'owner_user_id', 'team_id', 'project_id', 'delegation_mode',
    'surface_policy', 'agent_kind', 'system_managed'],
  agent_triggers: ['id', 'agent_id', 'type', 'enabled', 'config', 'target_channel_id', 'target_thread_id'],
  projects: ['id', 'visibility', 'team_id', 'organization_id'],
  channels: ['id', 'visibility', 'type', 'project_id', 'team_id', 'system_channel_type', 'organization_id'],
}
/**
 * Spaces and pages hold content; who reaches them is decided by `knowledge_space_members`,
 * `knowledge_page_shares`, `resource_shares`, `*_disclosure_grants` and `Agent.ownerUserId`
 * (docs/standards/agent-documents.md, docs/standards/agent-ownership.md). Tracked separately so a new
 * agent home or page is a content-created diagnostic, never a privilege failure.
 */
export const CONTENT_COLUMNS = {
  knowledge_spaces: ['id', 'visibility', 'write_restricted', 'sensitivity_tier', 'project_id', 'team_id',
    'private_to_agent_id', 'owner_agent_id', 'channel_id', 'user_id'],
  knowledge_pages: ['id', 'visibility', 'sensitivity_tier', 'space_id', 'private_to_agent_id', 'project_id',
    'team_id', 'user_id', 'status', 'published_version_id'],
}
const VOLATILE_TYPE = /^(timestamp|date|time|interval|bytea|tsvector|vector)/
const VOLATILE_NAME = /(^|_)(last|seen|read|unread|cursor|counter|count|updated|claim|claimed|lease|heartbeat|health|attempts?)(_|$)/

const snapshotTable = async (prisma, table, columns) => {
  // jsonb keeps its keys sorted, so the same values always hash the same.
  const rows = await prisma.$queryRawUnsafe(`SELECT ${table.keyExpression} AS k,
    (SELECT jsonb_object_agg(e.key, e.value) FROM jsonb_each(to_jsonb(t)) e WHERE e.key = ANY($1::text[]))::text AS v
    FROM ${q(table.name)} t ORDER BY 1`, columns)
  return { columns, rows: Object.fromEntries(rows.map((row) => [row.k, hash(row.v)])) }
}

export const privilegeSnapshot = async (prisma, schema) => {
  const byName = new Map(schema.tables.map((table) => [table.name, table]))
  const tables = {}
  const content = {}
  const absent = []
  for (const name of [...PRIVILEGE_TABLES, ...Object.keys(PRIVILEGE_COLUMNS)]) {
    const table = byName.get(name)
    if (!table) { absent.push(name); continue }
    const wanted = PRIVILEGE_COLUMNS[name]
    const columns = table.columns.filter((column) => (wanted ? wanted.includes(column.name)
      : !VOLATILE_TYPE.test(column.type) && !VOLATILE_NAME.test(column.name))).map((column) => column.name)
    tables[name] = await snapshotTable(prisma, table, columns)
  }
  for (const [name, wanted] of Object.entries(CONTENT_COLUMNS)) {
    const table = byName.get(name)
    if (!table) { absent.push(name); continue }
    content[name] = await snapshotTable(prisma, table, table.columns.filter((column) => wanted.includes(column.name)).map((column) => column.name))
  }
  return { takenAt: new Date().toISOString(), tables, content, absent }
}

const diffRows = (a, b) => {
  const added = Object.keys(b).filter((key) => !(key in a))
  const removed = Object.keys(a).filter((key) => !(key in b))
  const changed = Object.keys(b).filter((key) => key in a && a[key] !== b[key])
  return added.length || removed.length || changed.length ? { added, removed, changed } : null
}

/** Added, removed and changed access-bearing rows per table; `{}` when nothing changed. Content is excluded. */
export const diffPrivileges = (before, after) => {
  const changes = {}
  for (const name of new Set([...Object.keys(before?.tables ?? {}), ...Object.keys(after?.tables ?? {})])) {
    if (name in CONTENT_COLUMNS) continue
    const diff = diffRows(before?.tables?.[name]?.rows ?? {}, after?.tables?.[name]?.rows ?? {})
    if (diff) changes[name] = diff
  }
  return changes
}

/**
 * Non-gating content diagnostic: new (and removed or changed) spaces and pages between two snapshots.
 * Reads `content`, falling back to `tables` so receipts taken before the split still report their rows.
 */
export const diffContentCreated = (before, after) => {
  const created = {}
  for (const name of Object.keys(CONTENT_COLUMNS)) {
    const a = before?.content?.[name]?.rows ?? before?.tables?.[name]?.rows ?? {}
    const b = after?.content?.[name]?.rows ?? after?.tables?.[name]?.rows ?? {}
    const diff = diffRows(a, b)
    if (diff) created[name] = diff
  }
  return created
}
