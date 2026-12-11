import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { explicitLaunchRevisions, verifyCandidateFixture } from './explicit-launch-revisions.mjs'

const pins = explicitLaunchRevisions()
const { product: productRevision, inventory: inventorySha256 } = pins
const fixtureRevision = pins.fixture ?? pins.pageFixture
const [directory, frozenIndex, inventoryFile, phase, output] = process.argv.slice(2)
assert.ok(output, 'Expected subject path, independently retained plan index, census, calibration/final and new output prefix')
assert.match(phase, /^(calibration|final)$/)
const digest = data => createHash('sha256').update(data).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', 'HEAD'), fixtureRevision)
assert.equal(git('merge-base', productRevision, fixtureRevision), productRevision)
assert.equal(git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none'), '')
if (pins.fixture) verifyCandidateFixture(git, pins)
else assert.ok(git('diff', '--name-only', productRevision, fixtureRevision).split('\n').every(file =>
  ['scripts/agent-permissions/observe-worker-page-reader.mjs', 'docs/testing/agent-entry-permissions.md'].includes(file) ||
  /^worker\/test-harness\/explicit-resource-[a-z-]+(?:\.test)?\.ts$/.test(file)))
const censusBytes = readFileSync(inventoryFile)
assert.equal(digest(censusBytes), inventorySha256)
const inventory = JSON.parse(censusBytes)
assert.equal(inventory.sourceRevision, productRevision)
const frozenBytes = readFileSync(frozenIndex)
const frozen = JSON.parse(frozenBytes)
assert.equal(frozen.productRevision, productRevision)
assert.equal(frozen.sourceRevision, fixtureRevision)
const marker = readFileSync(join(directory, phase === 'calibration' ? 'calibration-ready.json' : 'observer-ready.json'))
assert.deepEqual(JSON.parse(marker).plans, frozen.plans)

const uuid = value => {
  assert.match(value, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  return "'" + value + "'::uuid"
}
const planRows = []
for (const [entry, audience, joinType] of [
  ['04.01', 'configured-destination', 'todo-subject'],
  ['04.05', 'personal-assistant-conversation', 'accepted-message'],
  ['04.07', 'project-manager-conversation', 'board-subject'],
]) {
  const name = entry + '-plan.json'
  const raw = readFileSync(join(directory, name))
  assert.equal(digest(raw), frozen.plans[name])
  const plan = JSON.parse(raw)
  assert.equal(plan.productRevision, productRevision)
  assert.equal(plan.sourceRevision, fixtureRevision)
  const key = { entry, transport: 'http', principalMode: 'human-invoker', operation: 'read-source-page',
    stage: 'read', audience }
  assert.deepEqual(plan.key, key)
  assert.equal(inventory.cases.filter(item => Object.entries(key).every(([field, value]) => item[field] === value)).length, 1)
  assert.deepEqual(plan.observerScopes.map(row => row.state).sort(), ['allow', 'calibration', 'deny'])
  for (const scope of plan.observerScopes) {
    assert.equal(scope.join, joinType)
    planRows.push(`('${entry}', '${scope.state}', ${uuid(plan.organizationId)}, ${uuid(plan.teamId)},
      ${uuid(scope.channelId)}, ${uuid(scope.threadId)}, ${uuid(scope.subjectId)})`)
  }
}

const port = process.env.NESSIE_EXPLICIT_OBSERVER_DB_PORT
assert.match(port, /^\d{4,5}$/)
assert.ok(Number(port) > 1024 && Number(port) <= 65535)
const sql = `
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
WITH planned(entry, arm, org, team, channel_id, thread_id, subject_id) AS (
  VALUES ${planRows.join(', ')}
), rooms AS (
  SELECT DISTINCT entry, org, team, channel_id, thread_id FROM planned
), observed AS (
  SELECT s.*, th.id AS observed_thread, r.id AS run_id, r.agent_id, r.started_at, r.status,
    r.launch_parent_run_id, p.verified, p.trigger_delivery_ids, p.nested_lineage,
    d.id AS delivery_id, d.trigger_id, d.dedupe_key, d.source, d.launch_revision, t.launch_revision AS current_revision,
    d.payload->>'kind' AS delivery_kind, d.payload->>'subjectId' AS delivery_subject_id,
    d.payload->>'actorId' AS delivery_actor_id, d.payload->>'teamId' AS delivery_team_id,
    d.payload->>'organizationId' AS delivery_org_id, d.payload->>'uoaSubject' AS delivery_uoa_subject,
    d.payload->>'messageId' AS delivery_message_id,
    r.authorization_origin #>> '{actor,actorId}' AS stored_actor_id,
    r.authorization_origin #>> '{actor,actorType}' AS stored_actor_type,
    r.authorization_origin #>> '{tenant,organizationId}' AS stored_org_id,
    r.authorization_origin #>> '{tenant,teamId}' AS stored_team_id,
    r.authorization_origin #>> '{actionContext,requestId}' AS stored_request_id,
    r.authorization_origin #>> '{actionContext,effectiveUserId}' AS stored_effective_user_id,
    r.authorization_origin #>> '{actionContext,uoaIdentity,subject}' AS stored_uoa_subject,
    r.trigger_message_id, m.id AS kickoff_id, m.user_id AS kickoff_user_id,
    m.metadata->>'boardRequestId' AS board_request_id,
    m.metadata #>> '{projectManagerBoard,boardId}' AS kickoff_board_id,
    m.metadata #>> '{projectManagerBoard,projectId}' AS kickoff_project_id,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.tool_name, 'success', c.success,
      'startedAt', c.started_at, 'endedAt', c.ended_at) ORDER BY c.started_at, c.id)
      FROM public.tool_calls c WHERE c.run_id = r.id), '[]') AS tool_calls
  FROM rooms s
  LEFT JOIN public.threads th ON th.id = s.thread_id AND th.channel_id = s.channel_id
  LEFT JOIN public.channels channel ON channel.id = th.channel_id AND channel.organization_id = s.org
  LEFT JOIN public.runs r ON r.thread_id = th.id AND channel.id IS NOT NULL
  LEFT JOIN public.agent_trigger_deliveries d ON d.id = r.trigger_delivery_id
  LEFT JOIN public.agent_triggers t ON t.id = COALESCE(r.trigger_id, d.trigger_id)
  LEFT JOIN public.independent_run_admission_receipts p ON p.run_id = r.id
  LEFT JOIN public.messages m ON m.thread_id = th.id
    AND m.id::text = COALESCE(r.trigger_message_id::text, d.payload->>'messageId')
), subjects AS (
  SELECT s.*, todo.id AS todo_id, todo.agent_id AS todo_agent_id, todo.team_id AS todo_team_id,
    todo.created_by_user_id AS todo_created_by, todo.thread_id AS todo_thread_id, todo.active_run_id AS todo_run_id,
    board.id AS board_id, board.project_id AS board_project_id
  FROM planned s
  LEFT JOIN public.agent_todos todo ON s.entry = '04.01' AND todo.id = s.subject_id
    AND todo.organization_id = s.org AND todo.team_id = s.team
  LEFT JOIN public.boards board ON s.entry = '04.07' AND board.id = s.subject_id AND board.organization_id = s.org
)
SELECT jsonb_build_object('at', statement_timestamp(), 'database', current_database(), 'role', current_user,
  'readOnly', current_setting('transaction_read_only'),
  'canWrite', EXISTS(SELECT 1 FROM unnest(ARRAY['threads','channels','runs','agent_trigger_deliveries',
    'agent_triggers','independent_run_admission_receipts','messages','agent_todos','boards','tool_calls']) AS names(name)
    WHERE has_table_privilege(current_user, 'public.' || name, 'INSERT, UPDATE, DELETE, TRUNCATE')),
  'records', COALESCE((SELECT jsonb_agg(observed ORDER BY entry, thread_id, run_id) FROM observed), '[]'),
  'subjects', COALESCE((SELECT jsonb_agg(subjects ORDER BY entry, arm) FROM subjects), '[]'));
COMMIT;
`
const raw = execFileSync(process.env.NESSIE_EXPLICIT_OBSERVER_PSQL || 'psql', [
  '-X', '-qAt', '-w', '-h', '127.0.0.1', '-p', port, '-U', 'admission_observer',
  '-d', 'explicit_resource_evidence_test', '-v', 'ON_ERROR_STOP=1',
], { input: sql, timeout: 25000 })
const snapshot = JSON.parse(raw)
assert.deepEqual([snapshot.database, snapshot.role, snapshot.readOnly, snapshot.canWrite],
  ['explicit_resource_evidence_test', 'admission_observer', 'on', false])
const scope = { productRevision, fixtureRevision, inventorySha256, phase, plans: frozen.plans,
  frozenIndexSha256: digest(frozenBytes), markerSha256: digest(marker), captureSha256: digest(raw), sqlSha256: digest(sql) }
for (const [suffix, data] of [['.json', raw], ['.sql', sql], ['.scope.json', JSON.stringify(scope) + '\n']]) {
  writeFileSync(output + suffix, data, { flag: 'wx', mode: 0o600 })
}
assert.ok(snapshot.records.every(row => row.observed_thread === row.thread_id))
assert.ok(snapshot.subjects.filter(row => row.entry === '04.01').every(row => row.todo_id === row.subject_id))
assert.ok(snapshot.subjects.filter(row => row.entry === '04.07').every(row => row.board_id === row.subject_id))
console.log(JSON.stringify({ role: snapshot.role, records: snapshot.records.length, subjects: snapshot.subjects.length, ...scope }))
