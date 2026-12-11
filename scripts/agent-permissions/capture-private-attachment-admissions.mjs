import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const productRevision = 'f686ed5ddea0d02221f4595f5551c07ff3d58832'
const [planFile, planSha256, overlayRevision, output] = process.argv.slice(2)
assert.ok(planFile && planSha256 && overlayRevision && output)
assert.match(overlayRevision, /^[a-f0-9]{40}$/)
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const planBytes = readFileSync(planFile)
assert.equal(digest(planBytes), planSha256)
const plan = JSON.parse(planBytes)
assert.equal(plan.sourceRevision, overlayRevision)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', 'HEAD'), overlayRevision)
assert.equal(git('merge-base', productRevision, overlayRevision), productRevision)
assert.equal(git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none'), '')
const fixturePaths = new Set([
  'api/test/fixtures/trigger-resource-api.ts',
  'docs/testing/agent-entry-permissions.md',
  'scripts/agent-permissions/observe-worker-page-reader.mjs',
  'worker/test-harness/trigger-attachment-storage.ts',
  'worker/test-harness/trigger-resource-evidence.test.ts',
  'worker/test/db/trigger-resource-fixture.ts',
])
const changedPaths = git('diff', '--name-only', productRevision, overlayRevision).split('\n')
assert.ok(changedPaths.length && changedPaths.every(file => fixturePaths.has(file)), 'Expected a fixture-only overlay')
const marker = readFileSync(join(dirname(planFile), 'observer-ready.json'))
assert.deepEqual(JSON.parse(marker).plan, { file: 'plan.json', sha256: planSha256 })
assert.deepEqual(plan.rows.map(row => [row.entry, row.state]), [
  ['05.01', 'allow'], ['05.01', 'deny'], ['06.01', 'allow'], ['06.01', 'deny'],
  ['07.01', 'allow'], ['07.01', 'deny'], ['05.01', 'revoke-after-read'],
])
const uuid = value => {
  assert.match(value, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  return "'" + value + "'::uuid"
}
const [initial] = plan.rows
assert.ok(plan.rows.every(row => row.operation === 'read-source-attachment' && row.stage === 'read' &&
  row.principalMode === 'private-owner' && row.teamId === plan.teamId && row.taskScope === row.threadId &&
  row.target === initial.target && row.fixtureRevision === initial.fixtureRevision && row.attachmentId === initial.attachmentId))
const threads = plan.rows.map(row => uuid(row.threadId))
assert.equal(new Set(threads).size, 7)
const port = process.env.NESSIE_ATTACHMENT_OBSERVER_DB_PORT
assert.match(port, /^\d{4,5}$/)
assert.ok(Number(port) > 1024 && Number(port) <= 65535)
const sql = `
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT jsonb_build_object('database', current_database(), 'role', current_user,
  'readOnly', current_setting('transaction_read_only'), 'at', now(),
  'canWriteRuns', has_table_privilege(current_user, 'public.runs', 'INSERT, UPDATE, DELETE, TRUNCATE'),
  'target', (SELECT jsonb_build_object('pageId', page.id, 'versionId', version.id, 'attachmentId', a.id,
    'organizationId', a.organization_id, 'storageKey', a.storage_key, 'byteLength', a.size_bytes)
    FROM public.knowledge_pages page JOIN public.knowledge_page_versions version ON version.page_id = page.id
    JOIN public.attachments a ON a.id = version.attachment_id AND a.organization_id = page.organization_id
    WHERE page.id = ${uuid(initial.target)} AND version.id = ${uuid(initial.fixtureRevision)}
      AND a.id = ${uuid(initial.attachmentId)}),
  'records', (SELECT COALESCE(jsonb_agg(observed ORDER BY observed->>'threadId', observed->>'runId'), '[]')
    FROM (
      SELECT jsonb_build_object('threadId', th.id, 'runId', r.id, 'agentId', r.agent_id,
        'triggerId', r.trigger_id, 'deliveryId', d.id, 'source', d.source, 'status', r.status,
        'configuredBy', t.config->>'authorUserId', 'privateTriggerOwnerId', t.config->>'createdByUserId',
        'principal', r.authorization_origin #>> '{actionContext,effectiveUserId}',
        'originRequestId', r.authorization_origin #>> '{actionContext,requestId}',
        'organizationId', r.authorization_origin #>> '{tenant,organizationId}',
        'teamId', r.authorization_origin #>> '{tenant,teamId}',
        'verified', p.verified, 'contributingDeliveries', p.trigger_delivery_ids,
        'admittedRevision', d.launch_revision, 'currentRevision', t.launch_revision,
        'nestedRootTriggerId', p.nested_lineage->>'rootTriggerId',
        'nestedParentTriggerId', p.nested_lineage->>'parentTriggerId',
        'eventPublisher', CASE WHEN d.event_publisher IS NOT NULL THEN jsonb_strip_nulls(jsonb_build_object(
          'userId', d.event_publisher->>'userId', 'organizationId', d.event_publisher->>'organizationId',
          'teamId', d.event_publisher->>'teamId', 'requestId', d.event_publisher->>'requestId',
          'queueJobId', d.event_publisher->>'queueJobId',
          'uoaIdentity', CASE WHEN jsonb_typeof(d.event_publisher->'uoaIdentity') = 'object' THEN jsonb_build_object(
            'subject', d.event_publisher #>> '{uoaIdentity,subject}',
            'organizationId', d.event_publisher #>> '{uoaIdentity,organizationId}',
            'teamId', d.event_publisher #>> '{uoaIdentity,teamId}') END
        )) END,
        'eventDispatch', CASE WHEN q.id IS NOT NULL THEN jsonb_build_object(
          'queueJobId', q.id, 'topic', q.topic, 'source', q.payload->>'source',
          'publisherRequestId', q.payload #>> '{actorContext,actionContext,requestId}',
          'triggerId', d.trigger_id, 'deliveryId', d.id) END
      ) AS observed
      FROM public.threads th LEFT JOIN public.runs r ON r.thread_id = th.id
      LEFT JOIN public.agent_trigger_deliveries d ON d.id = r.trigger_delivery_id
      LEFT JOIN public.agent_triggers t ON t.id = r.trigger_id
      LEFT JOIN public.independent_run_admission_receipts p ON p.run_id = r.id
      LEFT JOIN public.queue_jobs q ON q.id = (d.event_publisher->>'queueJobId')::uuid
        AND q.topic = 'trigger.event.dispatch' AND q.payload->>'source' = d.source
      WHERE th.channel_id = ${uuid(plan.channelId)} AND th.id IN (${threads.join(', ')})
    ) readings)
);
COMMIT;
`
const raw = execFileSync(process.env.NESSIE_ATTACHMENT_OBSERVER_PSQL || 'psql',
  ['-X', '-qAt', '-w', '-h', '127.0.0.1', '-p', port, '-U', 'admission_observer',
    '-d', 'private_trigger_evidence_test', '-v', 'ON_ERROR_STOP=1'], { input: sql, timeout: 25000 })
const packet = JSON.parse(raw)
assert.equal(packet.database, 'private_trigger_evidence_test')
assert.equal(packet.role, 'admission_observer')
assert.equal(packet.readOnly, 'on')
assert.equal(packet.canWriteRuns, false)
const scope = { productRevision, overlayRevision, planSha256, readinessSha256: digest(marker),
  captureSha256: digest(raw), sqlSha256: digest(sql) }
for (const [suffix, bytes] of [['.json', raw], ['.sql', sql], ['.scope.json', JSON.stringify(scope) + '\n']]) {
  writeFileSync(output + suffix, bytes, { flag: 'wx', mode: 0o600 })
}
assert.ok(packet.target, 'Frozen version/attachment mapping was unavailable')
assert.deepEqual([...new Set(packet.records.map(row => row.threadId))].sort(), plan.rows.map(row => row.threadId).sort())
console.log('Observed ' + packet.records.length + ' scoped run rows; SHA-256 ' + scope.captureSha256)
