import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
const [planFile, planSha256, markerFile, revision, output] = process.argv.slice(2)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const planBytes = readFileSync(planFile)
assert.equal(sha(planBytes), planSha256)
const plan = JSON.parse(planBytes)
assert.equal(plan.sourceRevision, revision)
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), revision)
const markerBytes = readFileSync(markerFile)
const marker = JSON.parse(markerBytes)
assert.deepEqual(marker.plan, { file: 'plan.json', sha256: planSha256 })
const match = /^observer-checkpoint-(05\.04|05\.06|16\.06)-(allow|deny)-(retry-before|recovery-before)\.json$/.exec(basename(markerFile))
assert.ok(match)
const [, entry, state, stage] = match
const retry = entry === '05.04'
const webhookPending = entry === '16.06'
assert.equal(stage, retry ? 'retry-before' : 'recovery-before')
assert.equal(marker.expectedState, retry ? 'failed' : 'pending')
const cases = plan.cases.filter(row => row.key[0] === entry)
assert.ok(cases.length && cases.every(row => row.arms.find(arm => arm.id === entry + '-' + state)?.threadId === marker.threadId))
if (webhookPending) assert.ok(cases.every(row => row.arms.some(arm => arm.id === entry + '-' + state &&
  arm.ingress === 'webhook' && arm.expectedPendingDrains === 1 && arm.expectedStarts === 1)))
const uuid = value => {
  assert.match(value, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  return "'" + value + "'::uuid"
}
const sql = `
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT jsonb_build_object('database', current_database(), 'role', current_user,
  'readOnly', current_setting('transaction_read_only'), 'at', statement_timestamp(),
  'canWrite', EXISTS(SELECT 1 FROM unnest(ARRAY['runs','agent_triggers','agent_trigger_deliveries',
    'run_thread_pending_messages','queue_jobs','threads','channels']) AS tables(name)
    WHERE has_table_privilege(current_user, 'public.' || name, 'INSERT,UPDATE,DELETE,TRUNCATE')),
  'delivery', (SELECT jsonb_build_object('id', d.id, 'status', d.status, 'source', d.source,
    'dedupeKey', d.dedupe_key, 'revision', d.launch_revision, 'ruleRevision', t.launch_revision)
    FROM public.agent_trigger_deliveries d JOIN public.agent_triggers t ON t.id = d.trigger_id
    WHERE d.id = ${uuid(marker.deliveryId)} AND t.id = ${uuid(marker.triggerId)} AND t.target_thread_id = th.id),
  'runs', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status,
    'deliveryId', r.trigger_delivery_id)), '[]') FROM public.runs r WHERE r.thread_id = th.id),
  'pending', (SELECT COALESCE(jsonb_agg(jsonb_build_object('deliveryId', p.trigger_delivery_id${webhookPending ? `,
    'sequence', p.seq::text, 'triggerId', p.trigger_id, 'messageId', p.message_id, 'agentId', p.agent_id,
    'actorId', p.actor_context #>> '{actor,actorId}',
    'effectiveUserId', p.actor_context #>> '{actionContext,effectiveUserId}',
    'teamId', p.actor_context #>> '{tenant,teamId}', 'organizationId', p.actor_context #>> '{tenant,organizationId}'` : ''})), '[]')
    FROM public.run_thread_pending_messages p WHERE p.thread_id = th.id),
  'queue', (SELECT jsonb_build_object('id', q.id, 'topic', q.topic, 'triggerId', q.payload->>'triggerId')
    FROM public.queue_jobs q WHERE q.id = ${retry ? uuid(marker.queueJobId) : 'NULL::uuid'}),
  'threadId', th.id)
FROM public.threads th JOIN public.channels ch ON ch.id = th.channel_id
WHERE th.id = ${uuid(marker.threadId)} AND ch.organization_id = ${uuid(plan.organizationId)};
COMMIT;
`
const port = process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DB_PORT
assert.match(port, /^\d{4,5}$/)
const raw = execFileSync(process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_PSQL || 'psql',
  ['-X', '-qAt', '-w', '-h', '127.0.0.1', '-p', port, '-U', 'admission_observer', '-d',
    'private_trigger_evidence_test', '-v', 'ON_ERROR_STOP=1'], { input: sql, timeout: 20000 })
const snapshot = JSON.parse(raw)
assert.deepEqual([snapshot.database, snapshot.role, snapshot.readOnly, snapshot.canWrite],
  ['private_trigger_evidence_test', 'admission_observer', 'on', false])
assert.equal(snapshot.threadId, marker.threadId)
assert.deepEqual([snapshot.delivery.id, snapshot.delivery.revision, snapshot.delivery.ruleRevision],
  [marker.deliveryId, marker.admittedRevision, marker.admittedRevision])
if (retry) {
  assert.deepEqual([snapshot.delivery.status, snapshot.delivery.source], ['failed', 'webhook'])
  assert.deepEqual(snapshot.queue, { id: marker.queueJobId, topic: 'trigger.webhook.dispatch', triggerId: marker.triggerId })
  assert.deepEqual(snapshot.runs, [])
  assert.deepEqual(snapshot.pending, [])
} else {
  assert.equal(snapshot.delivery.status, marker.deliveryStatus)
  assert.equal(snapshot.delivery.source, webhookPending ? 'webhook' : 'scheduler')
  if (webhookPending) {
    assert.equal(snapshot.pending.length, 1)
    const [pending] = snapshot.pending
    assert.deepEqual([pending.deliveryId, pending.triggerId, pending.sequence, pending.messageId, pending.agentId],
      [marker.deliveryId, marker.triggerId, String(marker.pending.seq), marker.pending.messageId, marker.pending.agentId])
    assert.deepEqual([pending.effectiveUserId ?? pending.actorId, pending.teamId, pending.organizationId],
      [plan.ownerUserId, plan.teamId, plan.organizationId])
  } else assert.deepEqual(snapshot.pending, [{ deliveryId: marker.deliveryId }])
  assert.deepEqual(snapshot.runs, [{ id: marker.blockerRunId, status: 'running', deliveryId: null }])
}
const scope = { revision, stage, planSha256, checkpointSha256: sha(markerBytes),
  sqlSha256: sha(sql), snapshotSha256: sha(raw) }
for (const [suffix, value] of [['.json', raw], ['.sql', sql], ['.scope.json', JSON.stringify(scope) + '\n']]) {
  writeFileSync(output + suffix, value, { flag: 'wx', mode: 0o600 })
}
console.log(JSON.stringify(scope))
