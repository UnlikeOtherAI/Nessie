import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const [planPath, exchangePath, rawPath, ...extra] = process.argv.slice(2)
if (!planPath || !exchangePath || !rawPath || extra.length) {
  throw new Error('Usage: node observe-weekly-recipient.mjs APPROVED_PLAN EXCHANGE_DIRECTORY NEW_RAW_DIRECTORY')
}
const planBytes = await readFile(planPath)
const plan = JSON.parse(planBytes)
const digest = value => createHash('sha256').update(value).digest('hex')
const observerSha256 = digest(await readFile(new URL(import.meta.url)))
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const sha = /^[0-9a-f]{40}$/
const hash = /^[0-9a-f]{64}$/
const safePhase = /^(?:channel|ticket)-[a-z0-9-]+$/
const rolePattern = /^weekly_observer_[a-z0-9_]+$/
const singletonIds = ['triggerId', 'threadId', 'teamId', 'channelId', 'ticketId']
if (!sha.test(plan.sourceRevision) || !hash.test(plan.inventorySha256)
  || !rolePattern.test(plan.role) || !/^[a-zA-Z0-9_]+$/.test(plan.database)
  || !Array.isArray(plan.phases) || !plan.phases.length || plan.phases.some(phase => !safePhase.test(phase))
  || new Set(plan.phases).size !== plan.phases.length) throw new Error('Invalid independent observer plan')

function scopedFixture(fixture) {
  const { userIds, credentialIds, ...input } = fixture
  const ids = Object.fromEntries(singletonIds.map(name => [name, input[name] ?? null]))
  if (!ids.triggerId || !ids.threadId || !ids.teamId || !ids.channelId
    || Object.values(ids).some(id => id !== null && !uuid.test(id))
    || !Array.isArray(userIds) || !userIds.length || userIds.some(id => !uuid.test(id))
    || !Array.isArray(credentialIds) || credentialIds.some(id => !uuid.test(id))) {
    throw new Error('Expected an independently approved allowlist of fixture IDs')
  }
  return { ...ids, userIds: [...new Set(userIds)].sort(), credentialIds: [...new Set(credentialIds)].sort() }
}

const allowed = scopedFixture(plan.fixture)
const connectionString = process.env.NESSIE_WEEKLY_OBSERVER_DATABASE_URL
if (!connectionString) throw new Error('Independent observer connection is required')
const target = new URL(connectionString)
if (!['postgres:', 'postgresql:'].includes(target.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
  || target.search || target.hash || decodeURIComponent(target.username) !== plan.role
  || decodeURIComponent(target.pathname.slice(1)) !== plan.database) {
  throw new Error('Connection must target the approved loopback fixture database with the independent role')
}
const exchange = await realpath(exchangePath)
const parent = await realpath(dirname(resolve(rawPath)))
const raw = join(parent, basename(resolve(rawPath)))
function includes(parentPath, childPath) {
  const rel = relative(parentPath, childPath)
  return !rel || (!rel.startsWith('..') && resolve(parentPath, rel) === childPath)
}
if (includes(exchange, raw) || includes(raw, exchange)) throw new Error('Raw custody and exchange directories must be separate')
await mkdir(raw, { mode: 0o700 })
await writeFile(join(raw, 'approved-plan.json'), planBytes, { flag: 'wx', mode: 0o600 })

const require = createRequire(new URL('../../packages/runtime/package.json', import.meta.url))
const { Client } = require('pg')
const client = new Client({
  connectionString,
  options: '-c default_transaction_read_only=on -c statement_timeout=5000',
  connectionTimeoutMillis: 5000,
})
const queries = {
  destination: ['SELECT t.id, t.channel_id, c.team_id FROM threads t JOIN channels c ON c.id=t.channel_id WHERE t.id=$1 AND c.id=$2 AND c.team_id=$3', [allowed.threadId, allowed.channelId, allowed.teamId]],
  messages: ['SELECT id, root_message_id, user_id, agent_id, content FROM messages WHERE thread_id=$1 ORDER BY id', [allowed.threadId]],
  membership: ['SELECT user_id, role FROM channel_members WHERE channel_id=$1 AND user_id=ANY($2::uuid[]) ORDER BY user_id', [allowed.channelId, allowed.userIds]],
  grants: ['SELECT id, granted_at, withdrawn_at FROM weekly_projection_grants WHERE trigger_id=$1 ORDER BY id', [allowed.triggerId]],
  deliveries: ["SELECT id, dedupe_key, status, source, delivered_at, result->>'reason' AS reason FROM agent_trigger_deliveries WHERE trigger_id=$1 ORDER BY id", [allowed.triggerId]],
  credentials: ['SELECT id, user_id, scopes::text[] AS scopes, revoked_at FROM agent_access_credentials WHERE id=ANY($1::uuid[]) AND user_id=ANY($2::uuid[]) ORDER BY id', [allowed.credentialIds, allowed.userIds]],
  task: ['SELECT id, project_id, board_id, organization_id, team_id FROM tasks WHERE id=$1', [allowed.ticketId]],
  projectMembership: ['SELECT m.user_id, m.role FROM project_members m JOIN tasks t ON t.project_id=m.project_id WHERE t.id=$1 AND m.user_id=ANY($2::uuid[]) ORDER BY m.user_id', [allowed.ticketId, allowed.userIds]],
  comments: ["SELECT c.id, c.author_user_id, c.author_agent_id, c.body, encode(sha256(convert_to(to_jsonb(c)::text, 'UTF8')), 'hex') AS row_sha256 FROM task_comments c WHERE c.task_id=$1 ORDER BY c.id", [allowed.ticketId]],
  runs: ['SELECT id, status, created_at FROM runs WHERE thread_id=$1 ORDER BY id', [allowed.threadId]],
}

async function takeSnapshot() {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    const { rows: [authority] } = await client.query(`SELECT current_user AS role, current_database() AS database,
      current_setting('transaction_read_only') AS read_only, pg_has_role(current_user,'pg_write_all_data','MEMBER') AS write_all,
      transaction_timestamp() AS observed_at,
      EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND
        (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) AS elevated,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
        AND c.relkind IN ('r','p','v','m','f')
        AND (has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
          OR has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE'))) AS write_privilege`)
    if (authority.database !== plan.database || authority.role !== plan.role || authority.read_only !== 'on'
      || authority.write_all || authority.elevated || authority.write_privilege) throw new Error('Observer role is not SELECT-only')
    const observed = {}
    for (const [label, [statement, params]] of Object.entries(queries)) {
      observed[label] = (await client.query(statement, params)).rows
    }
    if (observed.destination.length !== 1 || (allowed.ticketId && observed.task.length !== 1)) {
      throw new Error('Fixture destination does not match the independent plan')
    }
    return { authority, observed }
  } finally {
    await client.query('ROLLBACK')
  }
}

async function awaitRequest(phase) {
  const path = join(exchange, 'request-' + phase + '.json')
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline) {
    try {
      const stat = await lstat(path)
      if (!stat.isFile() || stat.size > 256 * 1024) throw new Error('Unsafe request file ' + phase)
      return readFile(path)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await delay(250)
    }
  }
  throw new Error('Timed out awaiting ' + phase)
}

await client.connect()
try {
  const existing = await readdir(exchange)
  if (existing.some(name => name.startsWith('ack-'))) throw new Error('Exchange has stale acknowledgements')
  for (const phase of plan.phases) {
    const bytes = await awaitRequest(phase)
    const request = JSON.parse(bytes)
    const fixture = scopedFixture(request.fixture)
    if (request.phase !== phase || request.sourceRevision !== plan.sourceRevision
      || singletonIds.some(name => fixture[name] !== null && fixture[name] !== allowed[name])
      || fixture.userIds.some(id => !allowed.userIds.includes(id))
      || fixture.credentialIds.some(id => !allowed.credentialIds.includes(id))) {
      throw new Error('Request does not match the independently approved phase and fixture')
    }
    const requestSha256 = digest(bytes)
    const snapshot = await takeSnapshot()
    const sealed = JSON.stringify({ phase, sourceRevision: plan.sourceRevision, inventorySha256: plan.inventorySha256,
      planSha256: digest(planBytes), observerSha256, requestSha256, ...snapshot }, null, 2) + '\n'
    await writeFile(join(raw, 'snapshot-' + phase + '.json'), sealed, { flag: 'wx', mode: 0o600 })
    const ack = { phase, requestSha256, snapshotSha256: digest(sealed) }
    const temp = join(exchange, 'ack-' + phase + '.tmp')
    await writeFile(temp, JSON.stringify(ack) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temp, join(exchange, 'ack-' + phase + '.json'))
    console.log(JSON.stringify(ack))
  }
} finally {
  await client.end()
}
