import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { explicitLaunchRevisions, verifyCandidateFixture } from './explicit-launch-revisions.mjs'

const pins = explicitLaunchRevisions()
const productRevision = pins.product
const [directory, designDigest, mailboxDigest, fixtureRevision, output, phase = 'final', inventoryFile] = process.argv.slice(2)
assert.ok(directory && output, 'Expected evidence directory, two plan digests, fixture revision and new output prefix')
assert.match(fixtureRevision, /^[a-f0-9]{40}$/)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', 'HEAD'), fixtureRevision)
assert.equal(git('merge-base', productRevision, fixtureRevision), productRevision)
assert.equal(git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none'), '')
const isObserver = file => file === 'scripts/agent-permissions/observe-worker-page-reader.mjs'
const changed = git('diff', '--name-only', productRevision, fixtureRevision).split('\n').filter(Boolean)
if (pins.fixture) {
  assert.equal(fixtureRevision, pins.fixture)
  verifyCandidateFixture(git, pins)
} else assert.ok(changed.every(file => isObserver(file) || /^worker\/test-harness\/explicit-resource-[a-z-]+(?:\.test)?\.ts$/.test(file)),
  'Expected an explicit-resource harness overlay')

const digest = data => createHash('sha256').update(data).digest('hex')
const inventoryBytes = pins.fixture ? readFileSync(inventoryFile) : null
if (inventoryBytes) assert.equal(digest(inventoryBytes), pins.inventory)
const inventory = inventoryBytes && JSON.parse(inventoryBytes)
if (inventory) assert.equal(inventory.sourceRevision, productRevision)
assert.match(phase, /^(calibration|final)$/)
const markerFile = phase === 'calibration' ? 'calibration-ready.json' : 'observer-ready.json'
const markerBytes = readFileSync(join(directory, markerFile))
const marker = JSON.parse(markerBytes)
const uuid = value => {
  assert.match(value, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  return "'" + value + "'::uuid"
}
const scopes = []
for (const [entry, audience, planDigest] of [
  ['04.08', 'design-conversation', designDigest],
  ['04.09', 'agent-mailbox', mailboxDigest],
]) {
  const name = entry + '-plan.json'
  const planBytes = readFileSync(join(directory, name))
  assert.equal(digest(planBytes), planDigest)
  assert.equal(marker.plans[name], planDigest)
  const plan = JSON.parse(planBytes)
  assert.equal(plan.productRevision, productRevision)
  assert.equal(plan.sourceRevision, fixtureRevision)
  assert.deepEqual(plan.key, { entry, transport: 'http', principalMode: 'human-invoker',
    operation: 'read-authorized-handoff-input', stage: 'read', audience })
  if (inventory) assert.equal(inventory.cases.filter(item =>
    Object.entries(plan.key).every(([field, value]) => item[field] === value)).length, 1)
  assert.deepEqual(plan.observerScopes.map(row => row.state).filter(state => state !== 'rejected').sort(),
    ['allow', 'calibration', 'deny'])
  for (const row of plan.observerScopes) {
    assert.match(row.state, /^(allow|calibration|deny|rejected)$/)
    uuid(row.correlationId)
    scopes.push(`('${entry}', '${row.state}', ${uuid(plan.organizationId)}, ${uuid(plan.teamId)},
      ${uuid(row.channelId)}, ${uuid(row.threadId)}, ${row.correlationId ? uuid(row.correlationId) : 'NULL'})`)
  }
}

const port = process.env.NESSIE_EXPLICIT_OBSERVER_DB_PORT
assert.match(port, /^\d{1,5}$/)
assert.ok(Number(port) > 1024 && Number(port) <= 65535)
const sql = `
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
WITH planned(entry, arm, org, team, channel, thread, correlation) AS (
  VALUES ${scopes.join(', ')}
), rooms AS (
  SELECT DISTINCT entry, org, team, channel, thread FROM planned
), observed AS (
  SELECT s.entry, s.org, s.team, s.channel, s.thread, th.id AS observed_thread,
    r.id AS run_id, r.status AS run_status, r.started_at AS run_started_at, r.agent_id, r.trigger_id AS run_trigger_id, r.launch_parent_run_id,
    r.authorization_origin #>> '{actor,actorType}' AS actor_type,
    r.authorization_origin #>> '{actor,actorId}' AS actor_id,
    r.authorization_origin #>> '{tenant,organizationId}' AS stored_org,
    r.authorization_origin #>> '{tenant,teamId}' AS stored_team,
    r.authorization_origin #>> '{actionContext,requestId}' AS stored_request,
    r.authorization_origin #>> '{actionContext,effectiveUserId}' AS effective_user,
    r.authorization_origin #>> '{actionContext,uoaIdentity,subject}' AS uoa_subject,
    p.verified, p.trigger_delivery_ids, p.nested_lineage,
    d.id AS delivery_id, d.trigger_id AS delivery_trigger_id, d.dedupe_key, d.source, d.status AS delivery_status,
    d.launch_revision AS admitted_revision, t.launch_revision AS current_revision, t.type AS rule_type,
    d.manual_authority->>'configuredByUserId' AS configured_by,
    t.nested_root_trigger_id, t.nested_parent_trigger_id,
    t.id AS trigger_id, d.payload->>'kind' AS delivery_kind, d.payload->>'actorId' AS delivery_actor,
    d.payload->>'organizationId' AS delivery_org, d.payload->>'teamId' AS delivery_team,
    d.payload->>'uoaSubject' AS delivery_subject, d.payload->>'messageId' AS delivery_message,
    d.payload->>'channelId' AS delivery_channel, d.payload->>'subjectId' AS delivery_subject_id,
    kickoff.id AS kickoff_id, kickoff.user_id AS kickoff_user_id,
    kickoff.metadata #>> '{globalAgentDraft,requestedByUserId}' AS draft_requested_by,
    COALESCE((SELECT jsonb_agg(candidate.arm ORDER BY candidate.arm)
      FROM planned candidate WHERE candidate.entry = s.entry AND candidate.thread = s.thread
      AND strpos(kickoff.content, candidate.correlation::text) > 0), '[]') AS kickoff_occurrence_arms,
    COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', tc.id, 'toolName', tc.tool_name, 'success', tc.success,
      'startedAt', tc.started_at, 'endedAt', tc.ended_at) ORDER BY tc.started_at, tc.id)
      FROM public.tool_calls tc WHERE tc.run_id = r.id), '[]') AS durable_tool_calls
  FROM rooms s
  LEFT JOIN public.threads th ON th.id = s.thread AND th.channel_id = s.channel
  LEFT JOIN public.channels c ON c.id = th.channel_id AND c.organization_id = s.org
  LEFT JOIN public.runs r ON r.thread_id = th.id AND c.id IS NOT NULL
  LEFT JOIN public.agent_trigger_deliveries d ON d.id = r.trigger_delivery_id
  LEFT JOIN public.messages kickoff ON kickoff.id::text = d.payload->>'messageId' AND kickoff.thread_id = th.id
  LEFT JOIN public.agent_triggers t ON t.id = COALESCE(r.trigger_id, d.trigger_id)
  LEFT JOIN public.independent_run_admission_receipts p ON p.run_id = r.id
), mail AS (
  SELECT s.arm, s.thread AS planned_thread, s.correlation AS planned_correlation,
    m.id, m.actor_id, m.actor_type, m.thread_id, m.correlation_id, m.organization_id,
    m.creation_team_id, m.to_agent_id, m.originating_run_id, m.trigger_delivery_id,
    m.status, m.uoa_identity->>'subject' AS uoa_subject
  FROM planned s
  LEFT JOIN public.agent_mailbox_messages m ON m.organization_id = s.org
    AND m.correlation_id = s.correlation::text
  WHERE s.entry = '04.09'
)
SELECT jsonb_build_object(
  'at', statement_timestamp(), 'database', current_database(), 'role', current_user,
  'readOnly', current_setting('transaction_read_only'),
  'canWrite', EXISTS(SELECT 1 FROM unnest(ARRAY['threads','channels','runs','agent_trigger_deliveries',
    'agent_triggers','messages','independent_run_admission_receipts','agent_mailbox_messages','tool_calls']) AS names(name)
    WHERE has_table_privilege(current_user, 'public.' || name, 'INSERT, UPDATE, DELETE, TRUNCATE')),
  'records', COALESCE((SELECT jsonb_agg(observed ORDER BY entry, thread, run_id) FROM observed), '[]'),
  'mail', COALESCE((SELECT jsonb_agg(mail ORDER BY arm, id) FROM mail), '[]')
);
COMMIT;
`
const raw = execFileSync(process.env.NESSIE_EXPLICIT_OBSERVER_PSQL || 'psql', [
  '-X', '-qAt', '-w', '-h', '127.0.0.1', '-p', port, '-U', 'admission_observer',
  '-d', 'explicit_resource_evidence_test', '-v', 'ON_ERROR_STOP=1',
], { input: sql, timeout: 25000 })
const snapshot = JSON.parse(raw)
assert.equal(snapshot.database, 'explicit_resource_evidence_test')
assert.equal(snapshot.role, 'admission_observer')
assert.equal(snapshot.readOnly, 'on')
assert.equal(snapshot.canWrite, false)
for (const [suffix, data] of [
  ['.json', raw], ['.sql', sql], ['.scope.json', JSON.stringify({
    productRevision, fixtureRevision, designDigest, mailboxDigest, phase, markerSha256: digest(markerBytes),
    ...(inventory ? { inventorySha256: pins.inventory } : {}),
    captureSha256: digest(raw), sqlSha256: digest(sql),
  }) + '\n'],
]) writeFileSync(output + suffix, data, { flag: 'wx', mode: 0o600 })
console.log('Observed ' + snapshot.records.length + ' scoped room rows; SHA-256 ' + digest(raw))
