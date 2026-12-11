import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
const [path, expect, revision, phase, out] = process.argv.slice(2)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const bytes = readFileSync(path)
assert.equal(sha(bytes), expect)
const plan = JSON.parse(bytes)
assert.match(revision, /^[a-f0-9]{40}$/)
assert.match(phase, /^(before-dispatch|after-calibration|after-execution)$/)
assert.equal(plan.sourceRevision, revision)
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const integratedProduct = '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
const productRevision = plan.productRevision === integratedProduct
  ? integratedProduct : 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
if (productRevision === integratedProduct) {
  const inventory = readFileSync(process.env.NESSIE_TRANSITION_OBSERVER_INVENTORY)
  const selection = readFileSync(process.env.NESSIE_TRANSITION_OBSERVER_SELECTION)
  assert.deepEqual([sha(inventory), plan.inventorySha256], Array(2).fill(
    'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1'))
  assert.deepEqual([sha(selection), plan.selectionSha256], Array(2).fill(
    '84ea8e789b4e1417796b25a44fc24bfb67782dd75da7687f411fda61bf1ed25c'))
  const inventoryData = JSON.parse(inventory)
  const selectionData = JSON.parse(selection)
  assert.deepEqual([inventoryData.sourceRevision, selectionData.sourceRevision, selectionData.inventorySha256],
    [productRevision, productRevision, plan.inventorySha256])
  const dimensions = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']
  const allKeys = new Set(inventoryData.cases.map(row => JSON.stringify(dimensions.map(field => row[field]))))
  const keys = rows => rows.map(row => JSON.stringify(row.key)).sort()
  const selected = keys(selectionData.cases)
  assert.equal(new Set(selected).size, 60)
  assert.ok(selected.every(key => allKeys.has(key)))
  assert.deepEqual(keys(plan.cases), selected)
}
assert.equal(git('rev-parse', 'HEAD'), revision)
assert.equal(git('merge-base', productRevision, revision), productRevision)
assert.equal(git('status', '--porcelain', '--untracked-files=no', '--ignore-submodules=none'), '')
assert.equal(git('diff', '--name-only', productRevision, revision, '--', '.',
  ':(exclude)api/test/', ':(exclude)worker/test/', ':(exclude)worker/test-harness/',
  ':(exclude)docs/testing/', ':(exclude)scripts/agent-permissions/', ':(exclude)packages/mock-llm/src/server.ts'), '')
const markerName = { 'after-calibration': 'calibration-ready.json', 'after-execution': 'observer-ready.json' }[phase]
const marker = markerName ? readFileSync(join(dirname(path), markerName)) : null
if (marker) assert.deepEqual(JSON.parse(marker).plan, { file: 'plan.json', sha256: expect })
const arms = plan.cases.flatMap(row => row.arms)
const ownerless = plan.cases.some(row => row.key[3] === 'read-ownerless-page-under-exact-private-space-membership')
const pendingReplay = plan.cases.filter(row => row.key[0] === '16.06')
const pendingThreadIds = new Set(pendingReplay.flatMap(row => row.arms.map(arm => arm.threadId)))
if (pendingReplay.length) assert.equal(pendingThreadIds.size, 2)
const calibration = plan.calibration
const ids = [...new Set([...arms.map(arm => arm.threadId), ...(calibration ? [calibration.threadId] : [])])]
assert.equal(ids.length, 18 + Number(Boolean(calibration)) + pendingThreadIds.size)
const uuid = id => {
  assert.match(id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)
  return "'" + id + "'::uuid"
}
const threads = ids.map(uuid).join(',')
assert.ok(Array.isArray(plan.channelIds) && plan.channelIds.length > 0)
const channels = plan.channelIds.map(uuid).join(',')
const resources = [...new Set([...arms, ...(calibration?.operations ?? [])].flatMap(arm => {
  const target = arm.target
  return target?.pageId && target?.versionId ? [`(${uuid(target.pageId)}, ${uuid(target.versionId)})`] : []
}))].join(', ')
assert.ok(resources)
const port = process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DB_PORT
assert.match(port, /^\d{4,5}$/)
assert.ok(Number(port) > 1024 && Number(port) <= 65535)
const pendingThreads = [...pendingThreadIds].map(uuid).join(',')
const sql = 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET LOCAL TIME ZONE \'UTC\';\n' +
`SELECT jsonb_build_object('database', current_database(),'role',current_user,
  'readOnly',current_setting('transaction_read_only'), 'at', statement_timestamp(),
  'canWrite', EXISTS(SELECT 1 FROM unnest(ARRAY['runs','agent_triggers','agent_trigger_deliveries',
    'independent_run_admission_receipts','tool_calls','threads','channels','knowledge_pages','knowledge_page_versions','attachments','queue_jobs'${ownerless ? ",'knowledge_spaces','knowledge_space_members'" : ''}
    ${pendingThreads ? ",'run_thread_pending_messages','thread_stream_events'" : ''}]) AS table_names(name)
    WHERE has_table_privilege(current_user,'public.' || name,'INSERT,UPDATE,DELETE,TRUNCATE')),
  ${productRevision === integratedProduct ? `'physicalStarts',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'sequence',e.id::text,'threadId',e.thread_id,'runId',e.data->>'runId','storedAt',e.created_at,
      'payloadThreadId',e.data->>'threadId') ORDER BY e.id),'[]') FROM public.thread_stream_events e
    JOIN public.threads th ON th.id=e.thread_id JOIN public.channels c ON c.id=th.channel_id
    WHERE e.event_name='stream.start' AND th.id IN (${threads}) AND c.id IN (${channels})
      AND c.organization_id=${uuid(plan.organizationId)}),` : ''}
  ${pendingThreads ? `'pendingReplay',(SELECT COALESCE(jsonb_agg(jsonb_build_object('threadId', th.id,
      'pending', (SELECT COALESCE(jsonb_agg(jsonb_build_object('sequence', p.seq::text, 'messageId', p.message_id,
        'deliveryId', p.trigger_delivery_id) ORDER BY p.seq),'[]') FROM public.run_thread_pending_messages p WHERE p.thread_id=th.id),
      'starts', (SELECT COALESCE(jsonb_agg(jsonb_build_object('sequence', e.id::text, 'runId', e.data->>'runId',
        'storedAt', e.created_at, 'payloadThreadId', e.data->>'threadId') ORDER BY e.id),'[]')
        FROM public.thread_stream_events e WHERE e.thread_id=th.id AND e.event_name='stream.start')
      ) ORDER BY th.id),'[]') FROM public.threads th JOIN public.channels c ON c.id=th.channel_id
      WHERE th.id IN (${pendingThreads}) AND c.id IN (${channels}) AND c.organization_id=${uuid(plan.organizationId)}),` : ''}
  'targets', (SELECT COALESCE(jsonb_agg(target ORDER BY page_id, version_id),'[]') FROM (
    SELECT p.id page_id, v.id version_id, a.id attachment_id, a.storage_key, a.size_bytes${ownerless ? `,
      s.id space_id, s.visibility space_visibility, s.user_id space_owner_user_id,
      s.owner_agent_id space_owner_agent_id, s.created_by space_creator_id, s.team_id space_team_id,
      (SELECT member.id FROM public.knowledge_space_members member
        WHERE member.space_id = s.id AND member.user_id = ${uuid(plan.ownerUserId)}) owner_space_membership_id,
      p.private_to_agent_id page_private_to_agent_id,
      EXISTS(SELECT 1 FROM public.knowledge_space_members member
        WHERE member.space_id = s.id AND member.user_id = ${uuid(plan.ownerUserId)}) owner_space_member` : ''}
    FROM (VALUES ${resources}) AS frozen(page_id,version_id)
    JOIN public.knowledge_pages p ON p.id = frozen.page_id AND p.organization_id = ${uuid(plan.organizationId)}
    JOIN public.knowledge_page_versions v ON v.id = frozen.version_id AND v.page_id = p.id
    LEFT JOIN public.attachments a ON a.id = v.attachment_id AND a.organization_id = p.organization_id
    ${ownerless ? 'JOIN public.knowledge_spaces s ON s.id = p.space_id AND s.organization_id = p.organization_id' : ''}
  ) target),
  'records', (SELECT COALESCE(jsonb_agg(obs ORDER BY thread_id, run_id),'[]') FROM (
  SELECT th.id thread_id, th.channel_id, c.organization_id channel_org, r.id run_id,
    r.status, r.started_at, r.finished_at, r.trigger_id run_trigger_id, r.launch_parent_run_id,
    r.authorization_origin #>> '{actor,actorType}' actor_type,
    r.authorization_origin #>> '{actor,actorId}' actor_id,
    r.authorization_origin #>> '{actionContext,effectiveUserId}' effective_user,
    r.authorization_origin #>> '{tenant,teamId}' runtime_team,
    r.authorization_origin #>> '{tenant,organizationId}' runtime_org,
    d.id delivery_id, d.trigger_id delivery_trigger_id, d.source, d.status delivery_status,
    d.launch_revision admitted_revision, d.dedupe_key, t.launch_revision current_revision, t.type rule_type,
    t.next_run_at rule_next_run_at, t.nested_parent_trigger_id, t.nested_root_trigger_id,
    t.config->>'authorUserId' author_id, t.config->>'createdByUserId' private_owner,
    d.manual_authority #>> '{invokerOrigin,userId}' manual_invoker,
    d.event_publisher->>'userId' event_publisher, d.event_publisher->>'requestId' publisher_request,
    d.event_publisher->>'queueJobId' publisher_queue_job,
    q.id event_queue_job, q.topic event_queue_topic, q.payload->>'source' event_queue_source,
    q.payload #>> '{actorContext,actionContext,requestId}' event_queue_request,
    q.payload #>> '{actorContext,actor,actorId}' event_queue_actor,
    p.verified, p.trigger_delivery_ids, p.nested_lineage,
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',tc.id,'name',tc.tool_name,
      'startedAt',tc.started_at,'endedAt',tc.ended_at,'success',tc.success) ORDER BY tc.started_at),'[]')
      FROM public.tool_calls tc WHERE tc.run_id=r.id) tool_calls
  FROM public.threads th JOIN public.channels c ON c.id=th.channel_id
  LEFT JOIN public.runs r ON r.thread_id=th.id
  LEFT JOIN public.agent_trigger_deliveries d ON d.id=r.trigger_delivery_id
  LEFT JOIN public.agent_triggers t ON t.id=COALESCE(r.trigger_id,d.trigger_id)
  LEFT JOIN public.independent_run_admission_receipts p ON p.run_id=r.id
  LEFT JOIN public.queue_jobs q ON q.id::text = d.event_publisher->>'queueJobId'
    AND q.topic = 'trigger.event.dispatch' AND q.payload->>'source' = d.source
  WHERE th.id IN (${threads}) AND th.channel_id IN (${channels}) AND c.organization_id = ${uuid(plan.organizationId)}) obs));\nCOMMIT;\n`
const raw = execFileSync(process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_PSQL || 'psql',
  ['-X', '-qAt', '-w', '-h', '127.0.0.1', '-p', port, '-U', 'admission_observer', '-d',
    'private_trigger_evidence_test', '-v', 'ON_ERROR_STOP=1'], { input: sql, timeout: 20000 })
const result=JSON.parse(raw)
assert.deepEqual([result.database,result.role,result.readOnly,result.canWrite],['private_trigger_evidence_test','admission_observer','on',false])
writeFileSync(out+'.json',raw,{flag:'wx',mode:0o600})
writeFileSync(out+'.sql',sql,{flag:'wx',mode:0o600})
writeFileSync(out+'.scope.json',JSON.stringify({planSha256:expect,sourceRevision:plan.sourceRevision,snapshotSha256:sha(raw),
  productRevision, phase, sqlSha256:sha(sql), markerSha256:marker && sha(marker)})+'\n',{flag:'wx',mode:0o600})
assert.deepEqual([...new Set(result.records.map(row => row.thread_id))].sort(), ids.sort())
if (phase === 'before-dispatch') assert.ok(result.records.every(row => row.run_id === null))
if (phase === 'before-dispatch' && result.physicalStarts) assert.deepEqual(result.physicalStarts, [])
if (pendingReplay.length) {
  assert.deepEqual(result.pendingReplay.map(row => row.threadId).sort(), [...pendingThreadIds].sort())
  if (phase !== 'after-execution') assert.ok(result.pendingReplay.every(row => !row.pending.length && !row.starts.length))
}
if (phase === 'after-calibration') {
  const [calibrationRun] = result.records.filter(row => row.run_id)
  assert.equal(result.records.filter(row => row.run_id).length, 1)
  assert.equal(calibrationRun.thread_id, calibration.threadId)
  assert.equal(calibrationRun.source, calibration.triggerSource)
  assert.deepEqual([calibrationRun.verified, calibrationRun.status], [true, 'completed'])
  if (result.physicalStarts) assert.deepEqual(result.physicalStarts.map(row => [row.runId, row.threadId, row.payloadThreadId]),
    [[calibrationRun.run_id, calibration.threadId, calibration.threadId]])
}
if (phase !== 'before-dispatch') assert.ok(result.records.filter(row => row.verified).every(row =>
  row.runtime_team === plan.teamId && row.runtime_org === plan.organizationId &&
  (row.effective_user ?? row.actor_id) === plan.ownerUserId))
console.log(JSON.stringify({records:result.records.length,verified:result.records.filter(x=>x.verified).length,
  completed:result.records.filter(x=>x.verified&&x.status==='completed').length,sha256:sha(raw)}))
