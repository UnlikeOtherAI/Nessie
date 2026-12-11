import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const [planFile, expected, phase, output] = process.argv.slice(2)
assert.ok(planFile && output)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const bytes = readFileSync(planFile)
assert.equal(hash(bytes), expected)
const plan = JSON.parse(bytes)
const product = '705bf74b50026fce35a165dc81502da845190906'
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const fixture = git('rev-parse', 'HEAD')
assert.equal(plan.provenance.executedProductRevision, product)
assert.equal(plan.provenance.fixtureRevision, fixture)
assert.equal(git('merge-base', product, fixture), product)
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '')
assert.ok(git('diff', '--name-only', product, fixture).split(/\r?\n/).every(path =>
  /^(?:worker\/test(?:-harness)?\/|api\/test\/|docs\/testing\/|scripts\/agent-permissions\/)/.test(path)))
const namedMarker = {
  'before-dispatch': null, 'after-calibration': 'calibration-ready.json', 'after-execution': 'observer-ready.json',
}[phase]
assert.ok(namedMarker !== undefined || /^observer-checkpoint-[a-z0-9.-]+$/i.test(phase))
const marker = namedMarker === null ? null : readFileSync(join(dirname(planFile), namedMarker ?? phase + '.json'))
if (marker) assert.equal(JSON.parse(marker).plan.sha256, expected)
const uuid = id => {
  assert.match(id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i)
  return "'" + id + "'::uuid"
}
const { organizationId, teamId, userId } = plan.scope
assert.equal(new Set(plan.channelIds).size, plan.channelIds.length)
const channels = plan.channelIds.map(uuid).join(',')
assert.ok(channels)
const port = process.env.NESSIE_CHAT_OBSERVER_PORT
assert.match(port, /^[0-9]{4,5}$/)
assert.ok(Number(port) <= 65535)
const owningTeam = `(CASE WHEN c.system_channel_type = 'client_channel' AND c.project_id IS NULL THEN c.team_id
  ELSE (SELECT COALESCE(p.team_id, (SELECT anchor.id FROM public.teams anchor
    WHERE anchor.project_id = p.id AND anchor.system_managed = false ORDER BY anchor.created_at, anchor.id LIMIT 1))
    FROM public.projects p WHERE p.id = c.project_id) END)`
const sql = `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT jsonb_build_object('database',current_database(),'role',current_user,
  'readOnly',current_setting('transaction_read_only'),'clock',statement_timestamp(),
  'canWrite',EXISTS(SELECT 1 FROM unnest(ARRAY['runs','agent_triggers','agent_trigger_deliveries',
    'independent_run_admission_receipts','tool_calls','threads','channels','queue_jobs','run_checkpoints',
    'knowledge_space_members','channel_members','projects','teams']) AS tables(name)
    WHERE has_table_privilege(current_user,'public.' || name,'INSERT,UPDATE,DELETE,TRUNCATE')),
  'rooms',(SELECT COALESCE(jsonb_agg(c.id),'[]') FROM public.channels c WHERE c.id IN (${channels})
    AND c.organization_id=${uuid(organizationId)} AND ${owningTeam}=${uuid(teamId)}),
  'records',(SELECT COALESCE(jsonb_agg(observed ORDER BY thread_id,run_id),'[]') FROM (
    SELECT th.id thread_id,th.channel_id,r.id run_id,r.status,r.started_at,r.finished_at,
      r.trigger_id,r.trigger_delivery_id,r.launch_parent_run_id,r.continuation_of_run_id,r.restart_of_run_id,
      r.authorization_origin #>> '{tenant,teamId}' team_id,
      r.authorization_origin #>> '{actor,actorId}' actor_id,
      r.authorization_origin #>> '{actionContext,effectiveUserId}' effective_user_id,
      t.launch_revision current_trigger_revision,d.launch_revision admitted_trigger_revision,
      d.source,d.dedupe_key,d.payload occurrence,p.verified,p.trigger_delivery_ids,p.nested_lineage,
      checkpoint.id checkpoint_id,checkpoint.consumed_by_run_id checkpoint_consumed_by_run_id,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',tc.id,'name',tc.tool_name,'success',tc.success,
         'startedAt',tc.started_at,'endedAt',tc.ended_at) ORDER BY tc.started_at),'[]')
       FROM public.tool_calls tc WHERE tc.run_id=r.id) tool_calls,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',q.id,'status',q.status,'topic',q.topic,
         'requestId',q.payload #>> '{actorContext,actionContext,requestId}')),'[]')
       FROM public.queue_jobs q WHERE q.run_id=r.id) queue_jobs
    FROM public.threads th JOIN public.channels c ON c.id=th.channel_id
    LEFT JOIN public.runs r ON r.thread_id=th.id
    LEFT JOIN public.agent_trigger_deliveries d ON d.id=r.trigger_delivery_id
    LEFT JOIN public.agent_triggers t ON t.id=COALESCE(r.trigger_id,d.trigger_id)
    LEFT JOIN public.independent_run_admission_receipts p ON p.run_id=r.id
    LEFT JOIN public.run_checkpoints checkpoint ON checkpoint.run_id=r.id
    WHERE th.channel_id IN (${channels}) AND c.organization_id=${uuid(organizationId)}
      AND ${owningTeam}=${uuid(teamId)}) observed));
COMMIT;
`
const snapshot = execFileSync(process.env.NESSIE_CHAT_OBSERVER_PSQL || 'psql',
  ['-X','-qAt','-w','-h','127.0.0.1','-p',port,'-U','admission_observer',
    '-d','minis_chat_continuation_evidence_test','-v','ON_ERROR_STOP=1'], { input: sql, timeout: 20_000 })
const packet = JSON.parse(snapshot)
assert.deepEqual([packet.database, packet.role, packet.readOnly, packet.canWrite],
  ['minis_chat_continuation_evidence_test', 'admission_observer', 'on', false])
assert.deepEqual(packet.rooms.sort(), [...plan.channelIds].sort())
const runs = packet.records.filter(row => row.run_id)
if (phase === 'before-dispatch') assert.equal(runs.length, 0)
if (phase === 'after-calibration') {
  assert.equal(runs.length, 1)
  const [run] = runs
  assert.equal(run.thread_id, plan.calibration.target.threadId)
  assert.ok(run.verified && run.started_at && run.status === 'completed')
  assert.equal(run.effective_user_id ?? run.actor_id, userId)
  assert.equal(run.team_id, teamId)
}
writeFileSync(output + '.json', snapshot, { flag: 'wx', mode: 0o600 })
writeFileSync(output + '.sql', sql, { flag: 'wx', mode: 0o600 })
writeFileSync(output + '.scope.json', JSON.stringify({ fixture, product, planSha256: expected, phase,
  markerSha256: marker && hash(marker), snapshotSha256: hash(snapshot), sqlSha256: hash(sql) }, null, 2) + '\n',
{ flag: 'wx', mode: 0o600 })
