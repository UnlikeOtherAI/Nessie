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
const acceptedProducts = ['705bf74b50026fce35a165dc81502da845190906', '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4']
const product = plan.provenance.executedProductRevision
assert.ok(acceptedProducts.includes(product))
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const fixture = git('rev-parse', 'HEAD')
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
const checkpointArm = plan.arms.find(arm => phase.startsWith('observer-checkpoint-' + arm.id + '-'))
const grantScopes = plan.arms.map(({ target, grant }) => {
  assert.equal(grant.userId, userId)
  return `(${uuid(target.threadId)},${uuid(grant.spaceId)},${uuid(grant.historyChannelId)},${uuid(userId)})`
}).join(',')
assert.ok(grantScopes)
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
const physicalStarts = process.env.NESSIE_CHAT_OBSERVER_PHYSICAL_STARTS === '1'
const openerEvidence = Boolean(plan.strict) && phase === 'after-execution'
const pairedTargets = [plan.calibration.target, ...plan.arms.map(arm => arm.target)].filter(target => target.paired)
const credentials = pairedTargets.map(target => uuid(target.paired.credentialId)).join(',')
const pairedProjection = credentials ? `
  'pairedCredentials',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',a.id,'userId',a.user_id,
      'organizationId',a.organization_id,'teamId',a.team_id,'projectId',a.project_id,'scopes',a.scopes,
      'accessScopes',a.access_scopes,'allTeams',a.all_teams,'resourceTeamId',a.resource_team_id,
      'expiresAt',a.expires_at,'revokedAt',a.revoked_at,'accessExpiresAt',a.access_expires_at,
      'teams',(SELECT COALESCE(jsonb_agg(jsonb_build_object('teamId',b.team_id,'projectId',b.project_id)
        ORDER BY b.team_id),'[]') FROM public.agent_access_credential_teams b WHERE b.credential_id=a.id)
      ) ORDER BY a.id),'[]') FROM public.agent_access_credentials a WHERE a.id IN (${credentials})
    AND a.organization_id=${uuid(organizationId)} AND a.user_id=${uuid(userId)}),` : ''
const startProjection = physicalStarts ? `
  'physicalStarts',(SELECT COALESCE(jsonb_agg(jsonb_build_object('sequence',e.id::text,'threadId',e.thread_id,
      'runId',e.data->>'runId','payloadThreadId',e.data->>'threadId','storedAt',e.created_at) ORDER BY e.id),'[]')
    FROM public.thread_stream_events e JOIN public.threads th ON th.id=e.thread_id
    JOIN public.channels c ON c.id=th.channel_id
    WHERE e.event_name='stream.start' AND c.id IN (${channels}) AND c.organization_id=${uuid(organizationId)}
      AND ${owningTeam}=${uuid(teamId)}),` : ''
const sql = `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
WITH grants(thread_id,space_id,history_channel_id,user_id) AS (VALUES ${grantScopes})
SELECT jsonb_build_object('database',current_database(),'role',current_user,
  'readOnly',current_setting('transaction_read_only'),'clock',statement_timestamp(),
  'canWrite',EXISTS(SELECT 1 FROM unnest(ARRAY['runs','agent_triggers','agent_trigger_deliveries',
    'independent_run_admission_receipts','tool_calls','threads','channels','queue_jobs','run_checkpoints',
    'run_thread_pending_messages','knowledge_spaces','knowledge_space_members','channel_members','projects','teams'
    ${physicalStarts ? ", 'thread_stream_events'" : ''}${openerEvidence || credentials ? ", 'messages'" : ''}
    ${credentials ? ", 'agent_access_credentials','agent_access_credential_teams'" : ''}])
    AS tables(name)
    WHERE has_table_privilege(current_user,'public.' || name,'INSERT,UPDATE,DELETE,TRUNCATE')),
  'rooms',(SELECT COALESCE(jsonb_agg(c.id),'[]') FROM public.channels c WHERE c.id IN (${channels})
    AND c.organization_id=${uuid(organizationId)} AND ${owningTeam}=${uuid(teamId)}),
  ${startProjection}
  ${pairedProjection}
  'grants',(SELECT COALESCE(jsonb_agg(jsonb_build_object('threadId',g.thread_id,'spaceId',s.id,
      'spaceVisibility',s.visibility,'spaceOwner',s.user_id,'spaceAgentOwner',s.owner_agent_id,
      'spaceCreator',s.created_by,'spaceDeletedAt',s.deleted_at,'historyChannelId',c.id,
      'historyVisibility',c.visibility,'spaceMemberId',sm.id,'historyMemberId',cm.id) ORDER BY g.thread_id),'[]')
    FROM grants g JOIN public.knowledge_spaces s ON s.id=g.space_id
    JOIN public.channels c ON c.id=g.history_channel_id
    LEFT JOIN public.knowledge_space_members sm ON sm.space_id=s.id AND sm.user_id=g.user_id
      AND sm.organization_id=s.organization_id
    LEFT JOIN public.channel_members cm ON cm.channel_id=c.id AND cm.user_id=g.user_id
    WHERE s.organization_id=${uuid(organizationId)} AND s.team_id=${uuid(teamId)}
      AND c.organization_id=${uuid(organizationId)} AND ${owningTeam}=${uuid(teamId)}),
  'pending',(SELECT COALESCE(jsonb_agg(jsonb_build_object('seq',pending.seq::text,'threadId',pending.thread_id,
      'messageId',pending.message_id,'channelId',pending.channel_id,'agentId',pending.agent_id,
      'userId',pending.principal_user_id,'parentRunId',pending.launch_parent_run_id,
      'triggerId',pending.trigger_id,'deliveryId',pending.trigger_delivery_id,
      'actorId',pending.actor_context #>> '{actor,actorId}',
      'organizationId',pending.actor_context #>> '{tenant,organizationId}',
      'teamId',pending.actor_context #>> '{tenant,teamId}',
      'requestId',pending.actor_context #>> '{actionContext,requestId}') ORDER BY pending.seq),'[]')
    FROM public.run_thread_pending_messages pending JOIN public.threads th ON th.id=pending.thread_id
    JOIN public.channels c ON c.id=th.channel_id AND c.id=pending.channel_id
    WHERE c.id IN (${channels}) AND c.organization_id=${uuid(organizationId)} AND ${owningTeam}=${uuid(teamId)}),
  'records',(SELECT COALESCE(jsonb_agg(observed ORDER BY thread_id,run_id),'[]') FROM (
    SELECT th.id thread_id,th.channel_id,r.id run_id,r.status,r.created_at,r.started_at,r.finished_at,
      r.trigger_id,r.trigger_delivery_id,r.trigger_message_id,r.launch_parent_run_id,r.continuation_of_run_id,r.restart_of_run_id,
      ${openerEvidence || credentials ? `m.client_message_id,m.user_id trigger_message_user_id,m.root_message_id,
      th.started_by_user_id,th.agent_id thread_agent_id,` : ''}
      ${credentials ? `o.id ingress_queue_id, o.payload #>> '{actorContext,actionContext,requestId}' ingress_request_id,
      o.payload #>> '{actorContext,actor,actorId}' ingress_actor_id,
      o.payload #>> '{actorContext,tenant,teamId}' ingress_team_id,` : ''}
      r.context_view_revision,r.context_view->>'version' context_view_version,
      r.context_view #>> '{manifest,revision}' context_manifest_revision,
      r.context_view #>> '{manifest,scope,team}' context_manifest_team,
      r.context_view #>> '{manifest,scope,principal}' context_manifest_principal,
      r.context_view #>> '{manifest,scope,work}' context_manifest_work,
      r.authorization_origin #>> '{tenant,teamId}' team_id,
      r.authorization_origin #>> '{actor,actorId}' actor_id,
      r.authorization_origin #>> '{actionContext,effectiveUserId}' effective_user_id,
      t.launch_revision current_trigger_revision,d.launch_revision admitted_trigger_revision,
      d.trigger_id delivery_trigger_id,t.type trigger_rule_type,t.config->>'authorUserId' trigger_author_id,
      t.config->>'createdByUserId' trigger_configurator_id,
      d.source,d.dedupe_key,d.delivered_at,d.payload occurrence,p.verified,p.trigger_delivery_ids,p.nested_lineage,
      checkpoint.id checkpoint_id,checkpoint.consumed_by_run_id checkpoint_consumed_by_run_id,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',tc.id,'name',tc.tool_name,'success',tc.success,
         'startedAt',tc.started_at,'endedAt',tc.ended_at) ORDER BY tc.started_at),'[]')
       FROM public.tool_calls tc WHERE tc.run_id=r.id) tool_calls,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',q.id,'status',q.status,'topic',q.topic,
         'requestId',q.payload #>> '{actorContext,actionContext,requestId}')),'[]')
       FROM public.queue_jobs q WHERE q.run_id=r.id) queue_jobs
    FROM public.threads th JOIN public.channels c ON c.id=th.channel_id
    LEFT JOIN public.runs r ON r.thread_id=th.id
    ${openerEvidence || credentials ? 'LEFT JOIN public.messages m ON m.id=r.trigger_message_id AND m.thread_id=th.id' : ''}
    ${credentials ? `LEFT JOIN public.queue_jobs o ON o.idempotency_key='orchestrate:'||r.trigger_message_id::text
      AND o.topic='orchestrate.decide'` : ''}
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
if (credentials) {
  assert.deepEqual(packet.pairedCredentials.map(row => row.id).sort(), pairedTargets.map(target => target.paired.credentialId).sort())
  for (const target of pairedTargets) {
    const credential = target.paired
    const actual = packet.pairedCredentials.find(row => row.id === credential.credentialId)
    assert.deepEqual([actual.userId, actual.organizationId, actual.teamId, actual.projectId, actual.scopes, actual.allTeams],
      [credential.userId, credential.organizationId, credential.teamId, credential.projectId, credential.scopes, false])
    if (phase === 'before-dispatch') assert.ok(!actual.revokedAt && Date.parse(actual.expiresAt) > Date.parse(packet.clock))
  }
}
const runs = packet.records.filter(row => row.run_id)
assert.equal(packet.grants.length, plan.arms.length)
if (phase === 'before-dispatch') {
  assert.equal(runs.length, 0)
  assert.equal(packet.pending.length, 0)
  if (physicalStarts) assert.deepEqual(packet.physicalStarts, [])
  assert.ok(packet.grants.every(grant => grant.spaceMemberId && grant.historyMemberId && !grant.spaceDeletedAt))
}
if (checkpointArm && /-(?:before|after)-withdrawal$/.test(phase)) {
  const current = packet.grants.find(grant => grant.threadId === checkpointArm.target.threadId)
  assert.ok(current && !current.spaceDeletedAt)
  if (phase.endsWith('-before-withdrawal')) assert.ok(current.spaceMemberId && current.historyMemberId)
  else {
    const beforePath = output.replace(/-after-withdrawal$/, '-before-withdrawal') + '.json'
    const before = JSON.parse(readFileSync(beforePath)).grants.find(grant => grant.threadId === current.threadId)
    const { spaceMemberId, historyMemberId, ...beforeTarget } = before
    assert.ok(spaceMemberId && historyMemberId)
    assert.deepEqual(current, { ...beforeTarget, spaceMemberId: null, historyMemberId: null })
  }
}
if (checkpointArm && /-(?:pending|drained)$/.test(phase)) {
  const { state } = JSON.parse(marker)
  const messageId = state.pending.messageId
  const queued = packet.pending.filter(row => row.threadId === checkpointArm.target.threadId && row.messageId === messageId)
  const successors = runs.filter(row => row.thread_id === checkpointArm.target.threadId && row.trigger_message_id === messageId)
  if (phase.endsWith('-pending')) {
    assert.equal(queued.length, 1)
    assert.equal(successors.length, 0)
    const [observed] = queued
    assert.deepEqual([observed.seq, observed.channelId, observed.agentId, observed.userId, observed.actorId,
      observed.organizationId, observed.teamId, observed.requestId], [String(state.pending.seq),
      checkpointArm.target.channelId, checkpointArm.target.agentId, state.pending.principalUserId,
      userId, organizationId, teamId, state.next.ingress.requestId])
    assert.equal(messageId, state.next.messageId)
  } else {
    assert.equal(queued.length, 0)
    assert.deepEqual(successors.map(row => row.run_id), [state.child.id])
  }
}
if (checkpointArm && phase.endsWith('-initialized-restart')) {
  const { state } = JSON.parse(marker)
  const predecessor = runs.find(row => row.run_id === state.predecessorRunId)
  const successor = runs.find(row => row.run_id === state.successorRunId)
  assert.ok(predecessor && successor && predecessor.run_id !== successor.run_id)
  assert.deepEqual([predecessor.thread_id, successor.thread_id, predecessor.status],
    [checkpointArm.target.threadId, checkpointArm.target.threadId, 'cancelled'])
  assert.ok(predecessor.started_at && predecessor.finished_at && predecessor.context_view_revision > 0)
  assert.deepEqual([predecessor.context_view_version, Number(predecessor.context_manifest_revision),
    predecessor.context_manifest_team, predecessor.context_manifest_principal, predecessor.context_manifest_work],
    ['1', predecessor.context_view_revision, teamId, 'user:' + userId, predecessor.run_id])
  assert.equal(predecessor.delivery_trigger_id, state.predecessorTriggerId)
  assert.ok(predecessor.verified && successor.verified && !successor.started_at)
  assert.deepEqual([successor.restart_of_run_id, successor.source, successor.occurrence.kind, successor.occurrence.actorId],
    [predecessor.run_id, 'explicit_human_start', 'run_restart', userId])
  const lineage = successor.nested_lineage
  assert.deepEqual([lineage.parentRunId, lineage.parentTriggerId, lineage.rootTriggerId, lineage.parentDeliveryId,
    lineage.rootDeliveryId, lineage.triggerId, lineage.deliveryId], [predecessor.run_id, predecessor.delivery_trigger_id,
    predecessor.delivery_trigger_id, predecessor.trigger_delivery_id, predecessor.trigger_delivery_id,
    successor.delivery_trigger_id, successor.trigger_delivery_id])
}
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
