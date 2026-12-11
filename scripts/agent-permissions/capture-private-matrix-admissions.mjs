import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const productRevision = 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
const [planFile, planSha256, fixtureRevision, output, phase, inventoryFile] = process.argv.slice(2)
assert.ok(planFile && output, 'Expected frozen plan, digest, fixture revision, new output prefix and phase')
assert.match(fixtureRevision, /^[a-f0-9]{40}$/)
assert.match(phase, /^(before-dispatch|after-execution)$/)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', 'HEAD'), fixtureRevision)
assert.equal(git('merge-base', productRevision, fixtureRevision), productRevision)
assert.equal(git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none'), '')
const allowed = /^(?:worker\/(?:test-harness|test\/db)\/|api\/test\/fixtures\/|docs\/testing\/|scripts\/agent-permissions\/)/
assert.ok(git('diff', '--name-only', productRevision, fixtureRevision).split('\n')
  .filter(Boolean).every(file => allowed.test(file)), 'Expected a fixture-only overlay')

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const planBytes = readFileSync(planFile)
assert.equal(digest(planBytes), planSha256)
const plan = JSON.parse(planBytes)
const inventoryBytes = readFileSync(inventoryFile)
const inventorySha256 = digest(inventoryBytes)
assert.equal(inventorySha256, '9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101')
const inventory = JSON.parse(inventoryBytes)
assert.equal(inventory.sourceRevision, productRevision)
const key = row => JSON.stringify([row.entry, row.transport, row.principalMode, row.operation, row.stage, row.audience])
const expectedKeys = new Set(inventory.cases.map(key))
assert.equal(plan.sourceRevision, fixtureRevision)
if (plan.productRevision !== undefined) assert.equal(plan.productRevision, productRevision)
const marker = phase === 'after-execution' ? readFileSync(join(dirname(planFile), 'observer-ready.json')) : null
if (marker) assert.deepEqual(JSON.parse(marker).plan, { file: 'plan.json', sha256: planSha256 })
const uuid = value => {
  assert.match(value, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  return "'" + value + "'::uuid"
}
const supported = new Map([
  ['03.01', 'http'], ['05.01', 'scheduler'], ['05.02', 'scheduler'], ['05.03', 'scheduler'],
  ['05.04', 'worker'], ['05.06', 'worker'], ['06.01', 'http-webhook-bearer'], ['07.01', 'http'],
])
const arms = plan.rows.flatMap(row => row.arms
  ? row.arms.map(arm => ({ ...row.key, ...arm, taskScope: arm.threadId, teamId: plan.teamId }))
  : [row])
const controls = (plan.controls ?? []).map(row => {
  assert.equal(row.key.entry, '05.07')
  assert.equal(row.key.operation, 'apply-control-admission')
  assert.ok(['team-agent', 'private-owner'].includes(row.key.principalMode))
  return { ...row.key, state: row.visibility, threadId: row.threadId }
})
assert.ok(arms.length && arms.length <= 36)
const plannedClaims = [...arms, ...controls, ...(plan.recipientKeys ?? []), ...(plan.committedRetry ? [plan.committedRetry.key] : [])]
const unmatchedKeys = [...new Set(plannedClaims.map(key))].filter(value => !expectedKeys.has(value)).sort()
const allThreads = [...arms, ...controls].map(row => row.threadId)
assert.equal(new Set(allThreads).size, allThreads.length)
const planned = arms.map(row => {
  assert.equal(supported.get(row.entry), row.transport)
  assert.equal(row.principalMode, 'private-owner')
  assert.equal(row.teamId, plan.teamId)
  assert.equal(row.taskScope, row.threadId)
  assert.ok(['read-source-page', 'read-source-attachment'].includes(row.operation))
  assert.ok(['allow', 'deny', 'revoke-after-read'].includes(row.state))
  return `('${row.entry}', '${row.operation}', '${row.state}', ${uuid(row.threadId)}, ${uuid(row.target)},
    ${uuid(row.fixtureRevision)}, ${row.attachmentId ? uuid(row.attachmentId) : 'NULL::uuid'})`
})
for (const row of controls) {
  assert.ok(['team','private'].includes(row.state))
  planned.push(`('05.07', 'apply-control-admission', '${row.state}', ${uuid(row.threadId)}, NULL::uuid, NULL::uuid, NULL::uuid)`)
}
const port = process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DB_PORT
assert.match(port, /^\d{4,5}$/)
assert.ok(Number(port) > 1024 && Number(port) <= 65535)
const tables = ['threads', 'channels', 'runs', 'agent_trigger_deliveries', 'agent_triggers',
  'independent_run_admission_receipts', 'queue_jobs', 'tool_calls', 'knowledge_pages', 'knowledge_page_versions', 'attachments']
const sql = `
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
WITH planned(entry, operation, arm, thread_id, page_id, version_id, attachment_id) AS (
  VALUES ${planned.join(', ')}
), observed AS (
  SELECT s.entry, s.operation, s.arm, s.thread_id AS planned_thread_id, th.id AS thread_id,
    c.organization_id AS channel_org, r.id AS run_id, r.status AS run_status, r.started_at AS run_started_at,
    r.agent_id, r.trigger_id AS run_trigger_id, r.launch_parent_run_id, d.id AS delivery_id,
    d.trigger_id AS delivery_trigger_id, d.source, d.status AS delivery_status, d.dedupe_key,
    d.launch_revision AS admitted_revision, t.launch_revision AS current_revision, t.type AS trigger_type,
    t.config->>'authorUserId' AS author_id, t.config->>'createdByUserId' AS private_owner,
    t.nested_parent_trigger_id, t.nested_root_trigger_id,
    r.authorization_origin #>> '{actor,actorType}' AS actor_type,
    r.authorization_origin #>> '{actor,actorId}' AS actor_id,
    r.authorization_origin #>> '{actionContext,effectiveUserId}' AS effective_user_id,
    r.authorization_origin #>> '{actionContext,requestId}' AS run_request_id,
    r.authorization_origin #>> '{actionContext,uoaIdentity,subject}' AS run_uoa_subject,
    r.authorization_origin #>> '{tenant,organizationId}' AS run_org,
    r.authorization_origin #>> '{tenant,teamId}' AS run_team,
    d.manual_authority->>'configuredByUserId' AS manual_configurator,
    d.manual_authority #>> '{invokerOrigin,userId}' AS manual_invoker,
    d.manual_authority #>> '{invokerOrigin,organizationId}' AS manual_org,
    d.manual_authority #>> '{invokerOrigin,teamId}' AS manual_team,
    d.manual_authority #>> '{invokerOrigin,uoaIdentity,subject}' AS manual_uoa_subject,
    p.verified, p.trigger_delivery_ids, p.nested_lineage,
    CASE WHEN d.event_publisher IS NOT NULL THEN jsonb_build_object(
      'userId', d.event_publisher->>'userId', 'organizationId', d.event_publisher->>'organizationId',
      'teamId', d.event_publisher->>'teamId', 'requestId', d.event_publisher->>'requestId',
      'queueJobId', d.event_publisher->>'queueJobId', 'uoaIdentity',
      CASE WHEN jsonb_typeof(d.event_publisher->'uoaIdentity') = 'object' THEN jsonb_build_object(
        'subject', d.event_publisher #>> '{uoaIdentity,subject}',
        'organizationId', d.event_publisher #>> '{uoaIdentity,organizationId}',
        'teamId', d.event_publisher #>> '{uoaIdentity,teamId}') END) END AS event_publisher,
    CASE WHEN q.id IS NOT NULL THEN jsonb_build_object('queueJobId', q.id, 'topic', q.topic,
      'source', q.payload->>'source', 'publisherRequestId', q.payload #>> '{actorContext,actionContext,requestId}',
      'triggerId', d.trigger_id, 'deliveryId', d.id) END AS dispatch,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', call.id, 'toolName', call.tool_name,
      'success', call.success, 'startedAt', call.started_at, 'endedAt', call.ended_at)
      ORDER BY call.started_at, call.id) FROM public.tool_calls call WHERE call.run_id = r.id), '[]') AS tool_calls
  FROM planned s
  LEFT JOIN public.threads th ON th.id = s.thread_id AND th.channel_id = ${uuid(plan.channelId)}
  LEFT JOIN public.channels c ON c.id = th.channel_id
  LEFT JOIN public.runs r ON r.thread_id = th.id
  LEFT JOIN public.agent_trigger_deliveries d ON d.id = r.trigger_delivery_id
  LEFT JOIN public.agent_triggers t ON t.id = COALESCE(r.trigger_id, d.trigger_id)
  LEFT JOIN public.independent_run_admission_receipts p ON p.run_id = r.id
  LEFT JOIN public.queue_jobs q ON q.id::text = d.event_publisher->>'queueJobId'
    AND q.topic = 'trigger.event.dispatch' AND q.payload->>'source' = d.source
), targets AS (
  SELECT DISTINCT s.page_id, page.organization_id, s.version_id, version.id AS observed_version,
    s.attachment_id, version.attachment_id AS version_attachment_id, asset.size_bytes${arms.some(arm => arm.attachmentId) ? ', asset.storage_key' : ''}
  FROM planned s
  JOIN public.knowledge_pages page ON page.id = s.page_id
  JOIN public.knowledge_page_versions version ON version.id = s.version_id AND version.page_id = page.id
  LEFT JOIN public.attachments asset ON asset.id = version.attachment_id AND asset.organization_id = page.organization_id
)
SELECT jsonb_build_object('at', statement_timestamp(), 'database', current_database(), 'role', current_user,
  'readOnly', current_setting('transaction_read_only'),
  'canWrite', EXISTS(SELECT 1 FROM unnest(ARRAY[${tables.map(name => "'" + name + "'").join(', ')}]) AS names(name)
    WHERE has_table_privilege(current_user, 'public.' || name, 'INSERT, UPDATE, DELETE, TRUNCATE')),
  'records', COALESCE((SELECT jsonb_agg(observed ORDER BY entry, operation, arm, run_id) FROM observed), '[]'),
  'targets', COALESCE((SELECT jsonb_agg(targets ORDER BY page_id, version_id, attachment_id) FROM targets), '[]'));
COMMIT;
`
const raw = execFileSync(process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_PSQL || 'psql',
  ['-X', '-qAt', '-w', '-h', '127.0.0.1', '-p', port, '-U', 'admission_observer',
    '-d', 'private_trigger_evidence_test', '-v', 'ON_ERROR_STOP=1'], { input: sql, timeout: 25000 })
const snapshot = JSON.parse(raw)
assert.deepEqual([snapshot.database, snapshot.role, snapshot.readOnly, snapshot.canWrite],
  ['private_trigger_evidence_test', 'admission_observer', 'on', false])
const scope = { productRevision, fixtureRevision, phase, planSha256, inventorySha256, unmatchedKeys, markerSha256: marker && digest(marker),
  captureSha256: digest(raw), sqlSha256: digest(sql) }
for (const [suffix, data] of [['.json', raw], ['.sql', sql], ['.scope.json', JSON.stringify(scope) + '\n']]) {
  writeFileSync(output + suffix, data, { flag: 'wx', mode: 0o600 })
}
assert.deepEqual([...new Set(snapshot.records.map(row => row.thread_id))].sort(),
  allThreads.sort(), 'The frozen fixture threads were unavailable')
for (const arm of arms) {
  const target = snapshot.targets.find(row => row.page_id === arm.target && row.observed_version === arm.fixtureRevision)
  assert.ok(target, 'The frozen page and version mapping was unavailable')
  if (arm.attachmentId) assert.equal(target.version_attachment_id, arm.attachmentId)
}
if (phase === 'before-dispatch') assert.ok(snapshot.records.every(row => row.run_id === null), 'Dispatch already began')
console.log(JSON.stringify({ rows: snapshot.records.length, runCount: snapshot.records.filter(row => row.run_id).length, ...scope }))
