import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const productRevision = '87a889cdaad8b63c84581e80f3c5d493c47640d0'
const [planFile, planSha256, overlayRevision, output] = process.argv.slice(2)
assert.ok(planFile && planSha256 && overlayRevision && output, 'Expected frozen plan, digest, overlay revision and new output')
assert.match(overlayRevision, /^[a-f0-9]{40}$/)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', 'HEAD'), overlayRevision)
assert.equal(git('merge-base', productRevision, overlayRevision), productRevision)
assert.equal(git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none'), '')
const allowed = new Set([
  'api/test/fixtures/trigger-resource-api.ts',
  'worker/test-harness/trigger-resource-evidence.test.ts',
  'worker/test-harness/trigger-resource-publication.ts',
  'worker/test/db/trigger-resource-fixture.ts',
])
const differences = git('diff', '--name-only', productRevision, overlayRevision).split('\n')
assert.ok(differences.length && differences.every(file => allowed.has(file)), 'Expected a fixture-only overlay')

const bytes = readFileSync(planFile)
const digest = value => createHash('sha256').update(value).digest('hex')
assert.equal(digest(bytes), planSha256, 'The independently supplied plan digest differs')
const plan = JSON.parse(bytes)
assert.equal(plan.sourceRevision, overlayRevision)
const readiness = JSON.parse(readFileSync(join(dirname(planFile), 'observer-ready.json')))
assert.deepEqual(readiness.plan, { file: 'plan.json', sha256: planSha256 })
assert.deepEqual(plan.rows.map(row => row.state), ['allow', 'deny', 'revoke-after-read'])
const uuid = value => {
  assert.match(value, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  return "'" + value + "'::uuid"
}
assert.ok(plan.rows.every(row => row.entry === '03.01' && row.kind === 'manual' &&
  row.transport === 'http' && row.principalMode === 'private-owner' && row.teamId === plan.teamId &&
  row.taskScope === row.threadId))
const threads = plan.rows.map(row => uuid(row.threadId))
assert.equal(new Set(threads).size, 3)
const port = process.env.NESSIE_MANUAL_OBSERVER_DB_PORT
assert.match(port, /^\d{1,5}$/)
assert.ok(Number(port) > 1024 && Number(port) <= 65535)
const sql = `
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT jsonb_build_object(
  'database', current_database(), 'role', current_user, 'readOnly', current_setting('transaction_read_only'),
  'canWriteRuns', has_table_privilege(current_user, 'public.runs', 'INSERT, UPDATE, DELETE, TRUNCATE'), 'at', now(),
  'records', COALESCE(jsonb_agg(observed ORDER BY observed->>'threadId', observed->>'runId'), '[]')
) FROM (
  SELECT jsonb_build_object(
    'threadId', th.id, 'runId', r.id, 'agentId', r.agent_id, 'triggerId', r.trigger_id,
    'deliveryId', d.id, 'dedupeKey', d.dedupe_key, 'source', d.source, 'status', r.status,
    'triggerType', t.type, 'privateTriggerOwnerId', t.config->>'createdByUserId', 'configuredBy', d.manual_authority->>'configuredByUserId',
    'manualInvokerId', d.manual_authority #>> '{invokerOrigin,userId}',
    'manualInvokerOrganizationId', d.manual_authority #>> '{invokerOrigin,organizationId}',
    'manualInvokerTeamId', d.manual_authority #>> '{invokerOrigin,teamId}',
    'manualInvokerSubject', d.manual_authority #>> '{invokerOrigin,uoaIdentity,subject}',
    'storedActorId', r.authorization_origin #>> '{actor,actorId}',
    'storedActorType', r.authorization_origin #>> '{actor,actorType}',
    'storedUoaSubject', r.authorization_origin #>> '{actionContext,uoaIdentity,subject}',
    'storedEffectiveUserId', r.authorization_origin #>> '{actionContext,effectiveUserId}',
    'storedRequestId', r.authorization_origin #>> '{actionContext,requestId}',
    'storedOrganizationId', r.authorization_origin #>> '{tenant,organizationId}',
    'storedTeamId', r.authorization_origin #>> '{tenant,teamId}',
    'admittedRevision', d.launch_revision, 'currentRevision', t.launch_revision,
    'admissionVerified', p.verified, 'contributingDeliveries', p.trigger_delivery_ids,
    'parentRunId', r.launch_parent_run_id,
    'nestedRootTriggerId', p.nested_lineage->>'rootTriggerId',
    'nestedParentTriggerId', p.nested_lineage->>'parentTriggerId'
  ) AS observed
  FROM public.threads th LEFT JOIN public.runs r ON r.thread_id = th.id
  LEFT JOIN public.agent_trigger_deliveries d ON d.id = r.trigger_delivery_id
  LEFT JOIN public.agent_triggers t ON t.id = r.trigger_id
  LEFT JOIN public.independent_run_admission_receipts p ON p.run_id = r.id
  WHERE th.channel_id = ${uuid(plan.channelId)} AND th.id IN (${threads.join(', ')})
) readings;
COMMIT;
`
const raw = execFileSync(process.env.NESSIE_MANUAL_OBSERVER_PSQL || 'psql', ['-X', '-qAt', '-w',
  '-h', '127.0.0.1', '-p', port, '-U', 'admission_observer', '-d', 'private_trigger_evidence_test',
  '-v', 'ON_ERROR_STOP=1'], { input: sql, timeout: 25000 })
const snapshot = JSON.parse(raw)
assert.equal(snapshot.database, 'private_trigger_evidence_test')
assert.equal(snapshot.role, 'admission_observer')
assert.equal(snapshot.readOnly, 'on')
assert.equal(snapshot.canWriteRuns, false)
for (const [suffix, data] of [
  ['.json', raw], ['.sql', sql], ['.scope.json', JSON.stringify({
    productRevision, overlayRevision, planSha256, readinessSha256: digest(readFileSync(join(dirname(planFile), 'observer-ready.json'))),
    captureSha256: digest(raw), sqlSha256: digest(sql),
  }) + '\n'],
]) writeFileSync(output + suffix, data, { flag: 'wx', mode: 0o600 })
console.log('Observed ' + snapshot.records.length + ' scoped rows; SHA-256 ' + digest(raw))
assert.deepEqual([...new Set(snapshot.records.map(row => row.threadId))].sort(),
  plan.rows.map(row => row.threadId).sort(), 'The frozen fixture threads were no longer available')
