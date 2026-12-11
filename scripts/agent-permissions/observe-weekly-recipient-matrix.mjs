import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, link, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const [planFile, planSha256, exchangePath, rawPath, ...extra] = process.argv.slice(2)
assert.ok(planFile && planSha256 && exchangePath && rawPath && !extra.length,
  'Usage: node observe-weekly-recipient-matrix.mjs PLAN PLAN_SHA256 EXCHANGE NEW_RAW_DIR')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const planBytes = await readFile(planFile)
assert.equal(digest(planBytes), planSha256)
const plan = JSON.parse(planBytes)
const { fixture, attempts, calibration, phases } = plan
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const word = value => typeof value === 'string' && value.trim() === value && value.length > 0
assert.match(plan.sourceRevision, /^[0-9a-f]{40}$/)
assert.ok(hash(plan.inventorySha256))
assert.match(plan.role, /^weekly_observer_[a-z0-9_]+$/)
assert.match(plan.database, /^[a-zA-Z0-9_]+$/)
assert.ok([fixture.organizationId, fixture.teamId, fixture.principalId, ...fixture.userIds, ...fixture.credentialIds].every(uuid))
assert.ok(fixture.userIds.includes(fixture.principalId))
assert.ok(fixture.targets.length > 1 && fixture.targets.every(target => uuid(target.channelId) && uuid(target.threadId)
  && (target.triggerId == null || uuid(target.triggerId)) && (target.ticketId == null || uuid(target.ticketId))))
const channels = [...new Set(fixture.targets.map(row => row.channelId))]
const threads = [...new Set(fixture.targets.map(row => row.threadId))]
const tickets = fixture.targets.flatMap(row => row.ticketId ? [row.ticketId] : [])
const triggers = fixture.targets.flatMap(row => row.triggerId ? [row.triggerId] : [])
assert.ok(uuid(calibration.attempt) && fixture.targets.some(row =>
  row.threadId === calibration.threadId && row.channelId === calibration.channelId))
const byAttempt = new Map(attempts.map(row => [row.attempt, row]))
assert.ok(attempts.length && byAttempt.size === attempts.length && !byAttempt.has(calibration.attempt))
const keyArms = new Map()
const reservations = new Set([...byAttempt.keys(), calibration.attempt, calibration.apiRead,
  calibration.pairedRead, calibration.apiReply, calibration.pairedReply])
for (const attempt of attempts) {
  const { key, side, arm } = attempt
  assert.ok(uuid(attempt.attempt) && uuid(attempt.targetId) && Array.isArray(key) && key.length === 6 && key.every(word))
  assert.ok(['api', 'agent'].includes(side) && ['allow', 'deny'].includes(arm))
  if (key[4] === 'reuse') {
    assert.equal(attempt.sourceAttempts.length, attempt.batch === 'reuse-membership' ? 2 : 1)
    assert.equal(attempt.sourceAttempts[0].postId, attempt.targetId)
    assert.equal(new Set(attempt.sourceAttempts.map(input => input.postId)).size, attempt.sourceAttempts.length)
    for (const input of attempt.sourceAttempts) {
      assert.ok(uuid(input.postId) && uuid(input.attempt) && !reservations.has(input.attempt))
      reservations.add(input.attempt)
    }
  }
  assert.ok([attempt.grantRevision, attempt.taskScope, attempt.signal].every(word))
  assert.ok(fixture.targets.some(row => row.channelId === attempt.channelId && row.threadId === attempt.threadId
    && (attempt.targetId === row.ticketId || !key[0].startsWith('01.13'))), 'Attempt outside initial target scope')
  const id = JSON.stringify(key)
  if (!keyArms.has(id)) keyArms.set(id, [])
  keyArms.get(id).push(arm + '/' + side)
}
for (const arms of keyArms.values()) assert.deepEqual(arms.sort(), ['allow/agent', 'allow/api', 'deny/agent', 'deny/api'])
const batches = new Map()
for (const row of attempts) {
  assert.ok(word(row.batch))
  if (!batches.has(row.batch)) batches.set(row.batch, [])
  assert.equal([...batches.keys()].at(-1), row.batch, 'Batch attempts must be contiguous')
  batches.get(row.batch).push(row)
}
assert.deepEqual(phases, ['matrix-preflight', 'matrix-post-calibration',
  ...[...batches.entries()].flatMap(([stage, batch]) => [
    ...['pre', 'post'].flatMap(direction => batch.map(row => 'matrix-' + direction + '-' + row.attempt)),
    ...(stage === 'initial' && batches.has('reuse') ? ['matrix-input-reuse'] : []),
    ...(stage === 'withdrawn' && batches.has('reuse-membership') ? ['matrix-input-reuse-membership'] : [])]),
  'matrix-complete'])

const conn = process.env.NESSIE_WEEKLY_OBSERVER_DATABASE_URL
assert.ok(conn, 'Dedicated observer connection is required')
const url = new URL(conn)
assert.ok(['postgres:', 'postgresql:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  && !url.search && !url.hash && decodeURIComponent(url.username) === plan.role
  && decodeURIComponent(url.pathname.slice(1)) === plan.database, 'Expected dedicated loopback database and observer role')
const exchange = await realpath(exchangePath)
const raw = resolve(rawPath)
for (const rel of [relative(exchange, raw), relative(raw, exchange)]) {
  assert.ok(rel.startsWith('..'), 'Keep transport exchange and raw observer custody separate')
}
await mkdir(raw, { mode: 0o700 })
await writeFile(join(raw, 'approved-plan.json'), planBytes, { flag: 'wx', mode: 0o600 })
const observerSha256 = digest(await readFile(new URL(import.meta.url)))
const require = createRequire(new URL('../../packages/runtime/package.json', import.meta.url))
const { Client } = require('pg')
const client = new Client({ connectionString: conn, connectionTimeoutMillis: 5000,
  options: '-c default_transaction_read_only=on -c statement_timeout=5000' })
const sql = {
  targets: `SELECT t.id, t.channel_id FROM threads t JOIN channels c ON c.id=t.channel_id
    WHERE t.id=ANY($1::uuid[]) AND c.id=ANY($2::uuid[]) AND c.team_id=$3 AND c.organization_id=$4 ORDER BY t.id`,
  membership: 'SELECT channel_id,user_id,role FROM channel_members WHERE channel_id=ANY($1::uuid[]) AND user_id=ANY($2::uuid[]) ORDER BY channel_id,user_id',
  messages: 'SELECT id,thread_id,root_message_id,user_id,agent_id,content FROM messages WHERE thread_id=ANY($1::uuid[]) ORDER BY id',
  tickets: 'SELECT id,run_id,project_id,board_id,organization_id,team_id FROM tasks WHERE id=ANY($1::uuid[]) AND organization_id=$2 ORDER BY id',
  comments: `SELECT c.id,c.task_id,c.author_user_id,c.author_agent_id,c.body,
    encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') AS row_sha256
    FROM task_comments c WHERE c.task_id=ANY($1::uuid[]) ORDER BY c.id`,
  grants: `SELECT id,trigger_id,channel_id,thread_id,user_id,granted_at,withdrawn_at
    FROM weekly_projection_grants WHERE trigger_id=ANY($1::uuid[]) ORDER BY id`,
  deliveries: `SELECT id,trigger_id,source,status,dedupe_key,result->>'reason' AS reason,
      result->>'messageId' AS message_id, result->>'projectionGrantId' AS grant_id
    FROM agent_trigger_deliveries WHERE trigger_id=ANY($1::uuid[]) ORDER BY id`,
  credentials: `SELECT id,user_id,scopes::text[] AS scopes,revoked_at FROM agent_access_credentials
    WHERE id=ANY($1::uuid[]) AND user_id=ANY($2::uuid[]) ORDER BY id`,
  runs: `SELECT r.id,r.thread_id,r.status,r.started_at,r.trigger_id,r.trigger_delivery_id,r.launch_parent_run_id,
    r.authorization_origin#>>'{actionContext,requestId}' AS request_id,
    r.authorization_origin#>>'{tenant,teamId}' AS team_id,
    r.authorization_origin#>>'{actor,actorId}' AS actor_id,
    r.authorization_origin#>>'{actionContext,effectiveUserId}' AS effective_user_id,
    d.source,d.dedupe_key,p.verified,p.trigger_delivery_ids,p.nested_lineage
    FROM runs r LEFT JOIN independent_run_admission_receipts p ON p.run_id=r.id
    LEFT JOIN agent_trigger_deliveries d ON d.id=r.trigger_delivery_id
    WHERE r.thread_id=ANY($1::uuid[]) OR (r.authorization_origin#>>'{tenant,teamId}'=$2
      AND r.authorization_origin#>>'{actionContext,requestId}'=$3) ORDER BY r.id`,
  starts: `SELECT id::text,thread_id,data->>'runId' AS run_id,created_at
    FROM thread_stream_events WHERE thread_id=ANY($1::uuid[]) AND event_name='stream.start' ORDER BY id`,
  queue: `SELECT q.id,q.run_id,q.topic,q.status,q.started_at,
    q.payload#>>'{actorContext,actionContext,requestId}' AS request_id
    FROM queue_jobs q LEFT JOIN runs r ON r.id=q.run_id
    WHERE r.thread_id=ANY($1::uuid[]) OR q.payload->>'threadId'=ANY($2::text[])
      OR q.payload->>'channelId'=ANY($3::text[])
      OR (q.payload#>>'{actorContext,tenant,teamId}'=$4 AND q.payload#>>'{actorContext,actionContext,requestId}'=$5)
    ORDER BY q.id`,
}
async function snapshot(requestId) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    const { rows: [authority] } = await client.query(`SELECT current_user AS role,current_database() AS database,
      current_setting('transaction_read_only') AS read_only,statement_timestamp() AS observed_at,
      pg_has_role(current_user,'pg_write_all_data','MEMBER') AS write_all,
      EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND
        (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) AS elevated,
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
        AND c.relkind IN ('r','p','v','m','f') AND (has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
        OR has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE'))) AS write_privilege`)
    assert.deepEqual([authority.role, authority.database, authority.read_only, authority.elevated, authority.write_all, authority.write_privilege],
      [plan.role, plan.database, 'on', false, false, false])
    const args = { targets: [threads,channels,fixture.teamId,fixture.organizationId],
      membership: [channels,fixture.userIds], messages: [threads], tickets: [tickets,fixture.organizationId], comments: [tickets],
      grants: [triggers], deliveries: [triggers], credentials: [fixture.credentialIds,fixture.userIds],
      runs: [threads,fixture.teamId,requestId], starts: [threads], queue: [threads,threads,channels,fixture.teamId,requestId] }
    const observed = {}
    for (const [name, statement] of Object.entries(sql)) observed[name] = (await client.query(statement, args[name])).rows
    assert.equal(observed.targets.length, threads.length)
    assert.equal(observed.tickets.length, new Set(tickets).size)
    for (const target of fixture.targets) assert.ok(observed.targets.some(row =>
      row.id === target.threadId && row.channel_id === target.channelId), 'Selected destination does not match fixture')
    return { authority, observed }
  } finally {
    await client.query('ROLLBACK')
  }
}
async function receive(phase) {
  const path = join(exchange, 'request-' + phase + '.json')
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline) {
    try {
      const stat = await lstat(path)
      assert.ok(stat.isFile() && stat.size < 1024 * 1024)
      return readFile(path)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await delay(200)
    }
  }
  throw new Error('Timed out awaiting ' + phase)
}
await client.connect()
try {
  for (const phase of phases) {
    const bytes = await receive(phase)
    const request = JSON.parse(bytes)
    assert.equal(request.phase, phase)
    assert.equal(request.sourceRevision, plan.sourceRevision)
    assert.deepEqual(request.fixture, fixture)
    const attempt = byAttempt.get(request.evidence?.attempt)
    if (phase.startsWith('matrix-pre-') || phase.startsWith('matrix-post-') && phase !== 'matrix-post-calibration') {
      assert.ok(attempt && phase.endsWith(attempt.attempt), 'Request does not match sealed attempt')
    }
    const requestId = request.evidence?.requestId ?? null
    if (phase.startsWith('matrix-post-')) assert.ok(word(requestId) && requestId.length <= 128)
    const result = await snapshot(requestId)
    if (phase === 'matrix-post-calibration') {
      assert.equal(request.evidence.attempt, calibration.attempt)
      const observed = result.observed.runs.find(run => run.id === request.evidence.runId)
      assert.ok(observed?.started_at && observed.verified === true && observed.thread_id === calibration.threadId
        && observed.trigger_id && observed.trigger_delivery_id, 'Calibrate against a real started, verified Trigger execution')
      assert.equal(observed.effective_user_id ?? observed.actor_id, fixture.principalId)
      assert.equal(observed.team_id, fixture.teamId)
      assert.equal(result.observed.starts.filter(frame => frame.run_id === observed.id
        && frame.thread_id === calibration.threadId).length, 1, 'Expected exactly one durable calibration start frame')
    }
    const requestSha256 = digest(bytes)
    const sealed = JSON.stringify({ phase, planSha256, observerSha256, requestSha256, requestId,
      ...(attempt && { attempt }), ...result }, null, 2) + '\n'
    await writeFile(join(raw, 'snapshot-' + phase + '.json'), sealed, { flag: 'wx', mode: 0o600 })
    const ack = { phase, requestSha256, snapshotSha256: digest(sealed) }
    const temp = join(exchange, 'ack-' + phase + '.tmp')
    await writeFile(temp, JSON.stringify(ack) + '\n', { flag: 'wx', mode: 0o600 })
    try {
      await link(temp, join(exchange, 'ack-' + phase + '.json'))
    } finally {
      await unlink(temp)
    }
    console.log(JSON.stringify(ack))
  }
} finally {
  await client.end()
}
