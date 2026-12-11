import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { openGoalProviderProxy } from './goal-provider-observer-proxy.mjs'

const [subjectArg, outputArg, fixture, selectionPath, censusPath] = process.argv.slice(2)
const productRevision = '306835dc1b'
const hex = /^[a-f0-9]{64}$/u
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u
assert.ok(subjectArg && outputArg && selectionPath && censusPath)
assert.match(fixture, /^[a-f0-9]{40}$/u)
const gitRoot = process.env.NESSIE_GOAL_OBSERVER_GIT_ROOT ?? process.cwd()
const git = (...args) => execFileSync('git', args, { cwd: gitRoot, encoding: 'utf8' }).trim()
const product = git('rev-parse', productRevision)
assert.equal(git('rev-parse', fixture), fixture)
const changes = git('diff', '--name-only', product, fixture).split('\n').filter(Boolean)
for (const path of changes) {
  assert.match(path, /^(?:worker\/test-harness\/|api\/test\/|scripts\/agent-permissions\/|docs\/testing\/)/u)
  assert.equal(git('hash-object', resolve(path)), git('rev-parse', fixture + ':' + path))
}
const subject = resolve(subjectArg)
const output = resolve(outputArg)
const url = new URL(process.env.NESSIE_GOAL_OBSERVER_DATABASE_URL)
assert.equal(url.protocol, 'postgresql:')
assert.equal(url.hostname, '127.0.0.1')
assert.equal(url.search, '')
assert.ok(url.port && url.pathname.startsWith('/'))
assert.match(url.username, /^[a-z][a-z0-9_]*$/u)
assert.ok(url.username.includes('goal') && url.username.includes('observer'))
mkdirSync(output, { recursive: true })

const { Client } = createRequire(join(process.cwd(), 'package.json'))('pg')
const connection = { connectionString: url.href, connectionTimeoutMillis: 5000, statement_timeout: 6000,
  options: '-c default_transaction_read_only=on' }
const receiver = new Client(connection)
const sql = new Client(connection)
const wire = []
const proxyOrigin = process.env.NESSIE_GOAL_OBSERVER_PROXY_ORIGIN
const resume = process.env.NESSIE_GOAL_RESUME_OBSERVER === '1'
assert.ok(!proxyOrigin || !resume, 'Prospective evidence requires fresh independent observers')
const pinnedInstructions = 'You are a deterministic smoke-test assistant. Keep answers short.'
const files = []
const watchedThreads = new Set()
const provider = []
let proxy
let calibrationAttempts
let goalAttempts
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const selectionBytes = readFileSync(selectionPath)
const selectionSha256 = sha(selectionBytes)
const censusSha256 = sha(readFileSync(censusPath))
assert.equal(selectionSha256, '84ea8e789b4e1417796b25a44fc24bfb67782dd75da7687f411fda61bf1ed25c')
assert.equal(censusSha256, 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1')
const expectedChronology = JSON.parse(selectionBytes).chronology.filter(row => row.key[0] === '17.01').map(row => row.key)
assert.equal(expectedChronology.length, 4)
const saveRaw = (file, bytes) => {
  writeFileSync(join(output, file), bytes, { flag: 'wx', mode: 0o600 })
  const sha256 = sha(bytes)
  files.push({ file, sha256 })
  return sha256
}
const save = (file, value) => saveRaw(file, JSON.stringify(value, null, 2) + '\n')
const firstProvider = runId => provider.find(row => row.runId === runId && row.main)
function recordProvider({ bytes, messages, ...meta }) {
  const file = 'provider-' + meta.label + '-' + String(meta.ordinal).padStart(3, '0') + '.request.json'
  const bodySha256 = saveRaw(file, bytes)
  provider.push({ ...meta, file, bodySha256, messages, messageSha256: sha(JSON.stringify(messages)),
    observedAt: new Date().toISOString() })
}
function readSignedHttp() {
  return readFileSync(join(output, 'private-matrix-http.ndjson'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
}
function verifyPageComparisons(state, attempts, captured, runId, scope, resources) {
  const reads = captured.tools.filter(tool => tool.run_id === runId && tool.tool_name === 'kb_page_read')
  assert.equal(reads.length, attempts.length)
  assert.equal(new Set(state.api.map(row => row.requestId)).size, attempts.length)
  assert.equal(state.effects.length, attempts.length)
  const messages = provider.filter(row => row.runId === runId).flatMap(row => row.messages)
  for (const { arm, id, target } of attempts) {
    const api = state.api.find(row => row.id === id)
    const effect = state.effects.find(row => row.id === id)
    assert.deepEqual([api.arm, api.target, api.principal, api.team, api.status],
      [arm, target, scope.userId, scope.teamId, arm === 'allowed' ? 200 : 403])
    assert.deepEqual([effect.arm, effect.target], [arm, target])
    const tool = reads.find(row => row.id === effect.toolCallRowId)
    assert.equal(tool?.outputPreviewSha256, effect.durableOutputSha256)
    const privateTarget = target.pageId === resources.denied.pageId
    assert.deepEqual([tool.allowedMarker, tool.deniedMarker, tool.knownDenial],
      arm === 'denied' ? [false, false, true] : [!privateTarget, privateTarget, false])
    if (!proxy) continue
    const http = signedHttp(api.requestId, scope.userId, scope.teamId, 'page-read')
    assert.deepEqual([http.status, http.pageId, http.attempt, http.bodySha256],
      [api.status, target.pageId, id, api.bodySha256])
    assert.equal(http.returnedVersionId, arm === 'allowed' ? target.versionId : undefined)
    const toolInput = messages.find(row => row.role === 'tool' && row.toolCallId === id)
    assert.equal(sha(toolInput.content), effect.providerOutputSha256)
    const positive = privateTarget ? 'Restricted ordinary-page fixture' : 'Shared fixture document contents'
    assert.equal(toolInput.content.includes(positive), arm === 'allowed')
  }
}
function signedHttp(requestId, principal, teamId, operation) {
  const records = readSignedHttp().filter(row => row.operation === operation &&
    [row.serverRequestId, row.requestId].includes(requestId))
  assert.equal(records.length, 1)
  const [row] = records
  assert.deepEqual([row.actor?.type, row.actor?.userId, row.actor?.teamId], ['user', principal, teamId])
  assert.ok(row.authenticatedWith)
  return row
}
async function waitForMarker(file) {
  const deadline = Date.now() + 420_000
  while (Date.now() < deadline) {
    try {
      const bytes = readFileSync(join(subject, file))
      return { data: JSON.parse(bytes), hash: sha(bytes) }
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    }
    await delay(200)
  }
  throw new Error('Missing subject marker ' + file)
}
receiver.on('notification', ({ channel, payload }) => {
  if (channel !== 'nessie_realtime') return
  const data = JSON.parse(payload)
  if (data.kind === 'sse' && data.event === 'stream.start') {
    wire.push({ sequence: String(data.sequence), threadId: data.threadId, runId: data.data?.runId,
      wireSha256: sha(payload), observedAt: new Date().toISOString() })
    if (proxyOrigin && watchedThreads.has(data.threadId)) {
      saveRaw('notify-start-' + String(data.sequence) + '.json', payload)
    }
  }
})
const provenance = { productRevision: product, fixtureRevision: fixture, selectionSha256, censusSha256 }
const tables = ['threads', 'channels', 'runs', 'outcome_jobs', 'independent_run_admission_receipts',
  'agent_trigger_deliveries', 'thread_stream_events', 'queue_jobs', 'tool_calls', 'knowledge_pages',
  'knowledge_page_versions', 'team_members', 'channel_members', 'organization_members', 'agents', 'knowledge_space_members']
const ack = (phase, hash) => writeFileSync(join(output, phase + '.ack'), hash, { flag: 'wx', mode: 0o600 })

async function readState({ scope: { organizationId, teamId, userId }, target, resources }, privateGrant = false) {
  await sql.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  try {
    const { rows: [reader] } = await sql.query(`SELECT current_database() database,current_user role,
      current_setting('transaction_read_only') read_only, statement_timestamp() observed_at,
      (SELECT bool_and(has_table_privilege(current_user,'public.'||name,'SELECT') AND
        NOT has_table_privilege(current_user,'public.'||name,'INSERT,UPDATE,DELETE,TRUNCATE'))
       FROM unnest($1::text[]) table_name(name)) scoped_select_only`, [tables])
    assert.deepEqual([reader.database, reader.role, reader.read_only, reader.scoped_select_only],
      [url.pathname.slice(1), url.username, 'on', true])
    const { rows: [room] } = await sql.query(`SELECT t.id,c.id channel_id,c.organization_id,c.team_id
      FROM public.threads t JOIN public.channels c ON c.id=t.channel_id
      WHERE t.id=$1::uuid AND c.id=$2::uuid AND c.organization_id=$3::uuid AND c.team_id=$4::uuid`,
    [target.threadId, target.channelId, organizationId, teamId])
    assert.equal(room?.id, target.threadId)
    const { rows: members } = await sql.query(`SELECT m.user_id,m.role,
      EXISTS(SELECT 1 FROM public.channel_members n WHERE n.channel_id=$1::uuid AND n.user_id=m.user_id) in_room,
      EXISTS(SELECT 1 FROM public.organization_members o WHERE o.organization_id=$2::uuid
        AND o.user_id=m.user_id AND o.deactivated_at IS NULL) in_organization
      FROM public.team_members m WHERE m.team_id=$3::uuid AND m.user_id=ANY($4::uuid[]) ORDER BY m.user_id`,
    [target.channelId, organizationId, teamId, [userId, resources.unrelatedUserId]])
    assert.ok(members.some(member => member.user_id === userId && member.in_room && member.in_organization))
    const { rows: [agent] } = await sql.query(`SELECT system_prompt FROM public.agents
      WHERE id=$1::uuid AND organization_id=$2::uuid`, [target.agentId, organizationId])
    assert.ok(agent)
    const { rows: runs } = await sql.query(`SELECT r.id,r.thread_id,r.agent_id,r.status,r.created_at,r.started_at,
      r.finished_at,r.trigger_id,r.trigger_delivery_id,r.continuation_of_run_id,r.launch_parent_run_id,r.outcome_job_id,
      r.goal_owner_kind,r.goal_owner_id,r.goal_revision,r.goal_budget_root_run_id,r.context_view,r.context_view_revision,
      r.authorization_origin #>> '{actor,actorId}' actor_id,
      r.authorization_origin #>> '{actor,actorType}' actor_type,
      r.authorization_origin #>> '{tenant,teamId}' actor_team,
      r.authorization_origin #>> '{actionContext,effectiveUserId}' effective_user_id,
      d.source,d.dedupe_key,d.event_occurrence_key,p.verified,p.trigger_delivery_ids,p.nested_lineage,
      o.requester_user_id goal_requester,o.origin_thread_id goal_thread,
      o.root_run_id outcome_root,o.goal_revision outcome_revision,o.goal_metadata
      FROM public.runs r LEFT JOIN public.agent_trigger_deliveries d ON d.id=r.trigger_delivery_id
      LEFT JOIN public.independent_run_admission_receipts p ON p.run_id=r.id
      LEFT JOIN public.outcome_jobs o ON o.id=r.goal_owner_id AND r.goal_owner_kind='outcome_job'
      WHERE r.thread_id=$1::uuid ORDER BY r.created_at,r.id`, [target.threadId])
    const { rows: starts } = await sql.query(`SELECT id::text sequence,thread_id,data->>'runId' run_id,created_at
      FROM public.thread_stream_events WHERE thread_id=$1::uuid AND event_name='stream.start' ORDER BY id`,
    [target.threadId])
    const { rows: jobs } = await sql.query(`SELECT id,topic,status,payload->>'runId' run_id
      FROM public.queue_jobs WHERE topic='run.execute' AND payload->>'runId'=ANY($1::text[]) ORDER BY id`,
    [runs.map(run => run.id)])
    const { rows: tools } = await sql.query(`SELECT id,run_id,tool_name,input_summary,output_preview,success,
      started_at,ended_at FROM public.tool_calls WHERE run_id=ANY($1::uuid[]) ORDER BY started_at,id`,
    [runs.map(run => run.id)])
    const { rows: versions } = await sql.query(`SELECT v.id,v.page_id,p.space_id,v.version_number,v.body,
      EXISTS(SELECT 1 FROM public.knowledge_space_members m WHERE m.space_id=p.space_id AND
        m.organization_id=p.organization_id AND m.user_id=$3::uuid) requester_space_member
      FROM public.knowledge_page_versions v JOIN public.knowledge_pages p ON p.id=v.page_id
      WHERE v.id=ANY($1::uuid[]) AND p.organization_id=$2::uuid ORDER BY v.id`,
    [[resources.allowed.versionId, resources.denied.versionId], organizationId, userId])
    assert.deepEqual(versions.map(row => row.page_id).sort(), [resources.allowed.pageId, resources.denied.pageId].sort())
    assert.equal(versions.length, 2)
    assert.equal(versions.find(row => row.id === resources.denied.versionId).requester_space_member, privateGrant)
    const markers = { allowed: 'Shared fixture document contents', denied: 'Restricted ordinary-page fixture' }
    for (const [arm, marker] of Object.entries(markers)) {
      assert.equal(sha(marker), resources[arm].sentinelSha256)
      assert.ok(versions.find(row => row.id === resources[arm].versionId)?.body?.includes(marker))
    }
    return { reader, room, members, instructionsSha256: sha(agent.system_prompt ?? pinnedInstructions),
      runs: runs.map(({ goal_metadata, context_view, ...run }) => ({
        ...run, goalMetadataSha256: goal_metadata && sha(JSON.stringify(goal_metadata)),
        contextGoalRevision: context_view?.goalRevision,
        retainedAssignment: context_view?.manifest?.blocks?.some(block =>
          block.kind === 'assignment' && block.retention === 'protected'),
        retainedInstructions: context_view?.manifest?.blocks?.some(block => block.kind === 'instructions'
          && block.retention === 'protected'
          && block.messages.some(message => typeof message.content === 'string'
            && message.content.includes(pinnedInstructions))),
      })), starts, jobs, tools: tools.map(({ output_preview, ...tool }) => ({
        ...tool, outputPreviewSha256: output_preview && sha(output_preview),
        allowedMarker: output_preview?.includes(markers.allowed) ?? false,
        deniedMarker: output_preview?.includes(markers.denied) ?? false,
        knownDenial: output_preview === 'You do not have access to this knowledge page.',
      })), versions: versions.map(({ body, ...version }) => ({ ...version, bodySha256: body && sha(body) })) }
  } finally {
    await sql.query('ROLLBACK')
  }
}

function verifyHuman(run, plan) {
  assert.ok(run?.verified && Array.isArray(run.trigger_delivery_ids))
  assert.equal(run.thread_id, plan.target.threadId)
  assert.equal(run.agent_id, plan.target.agentId)
  assert.deepEqual([run.actor_type, run.actor_id, run.actor_team], ['user', plan.scope.userId, plan.scope.teamId])
}

const phases = ['before-attach', 'after-attach', 'after-root', 'successor-ready', 'after-comparison']
try {
  await receiver.connect()
  await sql.connect()
  await receiver.query('LISTEN nessie_realtime')
  if (proxyOrigin) proxy = await openGoalProviderProxy(proxyOrigin, recordProvider)
  const { data: plan, hash: planSha256 } = await waitForMarker('plan.json')
  assert.deepEqual(plan.provenance, provenance)
  assert.deepEqual(plan.chronology, expectedChronology)
  const { scope, target, resources } = plan
  for (const id of [scope.organizationId, scope.teamId, scope.userId, target.threadId, target.channelId,
    target.agentId, resources.allowed.pageId, resources.allowed.versionId, resources.denied.pageId,
    resources.denied.versionId, resources.unrelatedUserId]) assert.match(id, uuid)
  assert.notEqual(resources.unrelatedUserId, scope.userId)
  assert.notEqual(resources.allowed.pageId, resources.denied.pageId)
  let privateGrant = Boolean(proxy)
  let calibrationId
  let goalObjective
  if (proxy) {
    const calibrationTarget = plan.calibrationTarget
    assert.match(calibrationTarget.threadId, uuid)
    assert.notEqual(calibrationTarget.threadId, target.threadId)
    assert.deepEqual([calibrationTarget.agentId, calibrationTarget.channelId], [target.agentId, target.channelId])
    assert.equal(plan.provider.proxyOrigin, proxyOrigin)
    proxy.route(plan.provider.upstreamUrl)
    for (const thread of [calibrationTarget.threadId, target.threadId]) watchedThreads.add(thread)
    const baseline = await readState({ ...plan, target: calibrationTarget }, true)
    assert.deepEqual([baseline.runs, baseline.starts, baseline.jobs, baseline.tools], [[], [], [], []])
    save('calibration-baseline.snapshot.json', { provenance, planSha256, ...baseline })
  }
  if (resume) {
    const raw = readFileSync(join(output, 'plan.snapshot.json'))
    const prior = JSON.parse(raw)
    assert.deepEqual([prior.provenance, prior.planSha256, prior.instructionsSha256],
      [provenance, planSha256, sha(pinnedInstructions)])
    assert.equal(readFileSync(join(output, 'plan.ack'), 'utf8'), planSha256)
    files.push({ file: 'plan.snapshot.json', sha256: sha(raw) })
  } else {
    const before = await readState(plan, privateGrant)
    if (proxy) assert.equal(plan.instructionsSha256, before.instructionsSha256)
    assert.deepEqual([before.runs, before.starts, before.jobs, before.tools], [[], [], [], []])
    save('plan.snapshot.json', { provenance, planSha256, plan, ...before })
    if (proxy) save('proxy-ready.json', { planSha256, baseUrl: proxyOrigin })
    ack('plan', planSha256)
  }
  if (proxy) {
    const control = { ...plan, target: plan.calibrationTarget }
    for (const phase of ['calibration-ready', 'calibration-complete']) {
      const { data: marker, hash: markerSha256 } = await waitForMarker(phase + '.json')
      assert.deepEqual([marker.provenance, marker.planSha256, marker.phase], [provenance, planSha256, phase])
      const captured = await readState(control, true)
      const root = captured.runs.find(run => run.id === marker.state.rootId)
      verifyHuman(root, control)
      assert.equal(root.trigger_delivery_id, marker.state.triggerDeliveryId)
      assert.ok(root.trigger_delivery_ids.includes(root.trigger_delivery_id))
      assert.equal(captured.runs.length, 1)
      if (phase === 'calibration-ready') {
        calibrationId = root.id
        assert.equal(captured.starts.length, 0)
        assert.equal(provider.length, 0)
        assert.ok(captured.jobs.some(row => row.id === marker.state.queueJobId && row.run_id === root.id))
        calibrationAttempts = marker.state.attempts
        assert.equal(calibrationAttempts.length, 1)
        const [attempt] = calibrationAttempts
        assert.match(attempt.id, uuid)
        assert.deepEqual([attempt.arm, attempt.target], ['allowed', resources.denied])
        proxy.permit(root.id, 'calibration')
      } else {
        assert.equal(calibrationId, root.id)
        assert.equal(root.status, 'completed')
        assert.equal(captured.starts.length, 1)
        assert.ok(wire.some(row => row.runId === root.id && row.sequence === captured.starts[0].sequence))
        const capture = firstProvider(root.id)
        assert.ok(capture)
        assert.ok(capture.messages.some(row => typeof row.content === 'string' && row.content.includes(pinnedInstructions)))
        verifyPageComparisons(marker.state, calibrationAttempts, captured, root.id, scope, resources)
        proxy.check()
      }
      save(phase + '.snapshot.json', { provenance, planSha256, markerSha256, phase,
        reportedState: marker.state, ...captured, provider: firstProvider(root.id),
        wire: wire.filter(row => row.threadId === control.target.threadId) })
      ack(phase, markerSha256)
    }
  }
  let rootId
  let ownerId
  let successorId
  let attempts
  const activePhases = proxy ? [...phases.slice(0, 4), 'grant-withdrawn', phases[4]] : phases
  for (const phase of activePhases) {
    const { data: marker, hash: markerSha256 } = await waitForMarker(phase + '.json')
    assert.deepEqual([marker.provenance, marker.planSha256, marker.phase], [provenance, planSha256, phase])
    const { state } = marker
    if (phase === 'before-attach') rootId = state.rootId
    else assert.equal(state.rootId ?? rootId, rootId)
    if (resume && existsSync(join(output, phase + '.ack'))) {
      const file = phase + '.snapshot.json'
      const bytes = readFileSync(join(output, file))
      assert.equal(readFileSync(join(output, phase + '.ack'), 'utf8'), markerSha256)
      assert.equal(JSON.parse(bytes).markerSha256, markerSha256)
      if (phase === 'after-attach') ownerId = state.signedGoal.ownerId
      if (phase === 'successor-ready') {
        successorId = state.successorId
        attempts = state.attempts
      }
      files.push({ file, sha256: sha(bytes) })
      continue
    }
    if (phase === 'grant-withdrawn') privateGrant = false
    const captured = await readState(plan, privateGrant)
    proxy?.check()
    const root = captured.runs.find(run => run.id === rootId)
    verifyHuman(root, plan)
    assert.ok(root.trigger_delivery_id && root.trigger_delivery_ids.includes(root.trigger_delivery_id))
    const rootStarts = captured.starts.filter(row => row.run_id === rootId)
    assert.equal(rootStarts.length, 1)
    const rootLive = wire.some(row => row.runId === rootId && row.threadId === target.threadId
      && row.sequence === rootStarts[0].sequence)
    if (!resume) assert.ok(rootLive, 'Calibration requires live start and matching committed sequence')
    if (phase === 'before-attach') {
      assert.equal(root.trigger_delivery_id, state.triggerDeliveryId)
      assert.equal(root.goal_owner_id, null)
      assert.equal(root.context_view_revision, 0)
      assert.equal(root.status, 'running')
      assert.equal(captured.tools.length, 0)
      if (proxy) {
        assert.ok(root.id !== calibrationId && !firstProvider(root.id))
        goalAttempts = state.attempts
        assert.match(goalAttempts.owner, uuid)
        assert.match(goalAttempts.unrelated, uuid)
        assert.notEqual(goalAttempts.owner, goalAttempts.unrelated)
        assert.equal(state.request.sourceRunId, root.id)
        goalObjective = state.request.spec.objective
        proxy.permit(root.id, 'root')
      }
    } else {
      if (phase === 'after-attach') ownerId = state.signedGoal.ownerId
      assert.equal(root.goal_owner_id, ownerId)
      assert.equal(root.goal_requester, scope.userId)
      assert.equal(root.goal_thread, target.threadId)
      assert.equal(root.outcome_root, rootId)
      assert.equal(root.goal_revision, root.outcome_revision)
    }
    if (phase === 'after-attach') {
      assert.equal(captured.tools.length, 0)
      assert.equal(root.context_view_revision, 0)
      assert.equal(root.goal_revision, state.signedGoal.revision)
      assert.equal(state.request.sourceRunId, rootId)
      assert.equal(state.unrelated.principal, resources.unrelatedUserId)
      assert.ok([403, 404].includes(state.unrelated.status))
      assert.notEqual(state.unrelated.requestId, state.signedGoal.requestId)
      if (proxy) {
        assert.ok(!firstProvider(rootId), 'The held root sent provider input before attachment release')
        assert.equal(goalObjective, state.request.spec.objective)
        const allowed = signedHttp(state.signedGoal.requestId, scope.userId, scope.teamId, 'goal-attach')
        const denied = signedHttp(state.unrelated.requestId, resources.unrelatedUserId, scope.teamId, 'goal-attach')
        assert.deepEqual([allowed.status, allowed.sourceRunId, allowed.goalOwnerId, allowed.goalRevision],
          [200, rootId, ownerId, root.goal_revision])
        assert.deepEqual([denied.status, denied.sourceRunId], [state.unrelated.status, rootId])
        assert.deepEqual([allowed.attempt, denied.attempt], [goalAttempts.owner, goalAttempts.unrelated])
        assert.equal(allowed.objectiveSha256, sha(goalObjective))
      }
    }
    if (phase === 'after-root') {
      assert.equal(root.status, 'completed')
      assert.match(state.rootWireSha256, hex)
      assert.equal(state.instructionsSha256, captured.instructionsSha256)
      assert.match(state.manifestSha256, hex)
      assert.equal(root.contextGoalRevision, root.goal_revision)
      assert.ok(root.retainedAssignment && root.retainedInstructions)
      assert.equal(root.goal_budget_root_run_id, rootId)
      if (proxy) {
        const first = firstProvider(rootId)
        assert.equal(first?.messageSha256, state.rootWireSha256)
        assert.ok(first.messages.some(row => typeof row.content === 'string' && row.content.includes(goalObjective)))
        assert.ok(first.messages.some(row => typeof row.content === 'string' && row.content.includes(pinnedInstructions)))
      }
    }
    if (phase === 'successor-ready') {
      successorId = state.successorId
      attempts = state.attempts
      assert.deepEqual(attempts.map(row => row.arm), ['allowed', 'denied'])
      assert.equal(new Set(attempts.map(row => row.id)).size, 2)
      for (const attempt of attempts) {
        assert.match(attempt.id, uuid)
        assert.deepEqual(attempt.target, resources[attempt.arm])
      }
      assert.notEqual(successorId, rootId)
      assert.ok(captured.jobs.some(job => job.id === state.queueJobId && job.run_id === successorId))
      assert.equal(captured.starts.filter(row => row.run_id === successorId).length, 0)
      proxy?.permit(successorId, 'successor')
    }
    if (phase === 'grant-withdrawn') {
      assert.equal(state.userId, scope.userId)
      assert.equal(state.successorId, successorId)
      assert.equal(state.spaceId, captured.versions.find(row => row.id === resources.denied.versionId).space_id)
      assert.equal(captured.starts.filter(row => row.run_id === successorId).length, 0)
      assert.ok(!firstProvider(successorId))
    }
    if (successorId) {
      const successor = captured.runs.find(run => run.id === successorId)
      verifyHuman(successor, plan)
      const lineage = successor.nested_lineage
      assert.deepEqual([lineage.deliveryId, lineage.rootDeliveryId, lineage.responsibleSubject],
        [root.trigger_delivery_id, root.trigger_delivery_id, scope.userId])
      assert.equal(successor.continuation_of_run_id ?? successor.launch_parent_run_id, rootId)
      assert.equal(successor.goal_owner_id, ownerId)
      assert.equal(successor.goal_revision, root.goal_revision)
      if (phase === 'after-comparison') {
        const successorStarts = captured.starts.filter(row => row.run_id === successorId)
        assert.equal(successorStarts.length, 1)
        assert.ok(wire.some(row => row.runId === successorId && row.sequence === successorStarts[0].sequence))
        assert.equal(successor.status, 'completed')
        verifyPageComparisons(state, attempts, captured, successorId, scope, resources)
        if (proxy) {
          const successorRequests = provider.filter(row => row.runId === successorId)
          assert.ok(successorRequests.length > 0)
          for (const request of successorRequests) {
            assert.ok(!readFileSync(join(output, request.file)).includes('Restricted ordinary-page fixture'),
              'The withdrawn marker reached the actual successor provider request')
          }
        }
      }
    }
    const snapshotSha256 = save(phase + '.snapshot.json', { provenance, planSha256, markerSha256, phase,
      reportedState: state, rootLive, resumedObserver: resume, ...captured,
      provider: provider.filter(row => [rootId, successorId].includes(row.runId)),
      wire: wire.filter(row => row.threadId === target.threadId) })
    if (phase === 'after-comparison') {
      if (proxy) files.push({ file: 'private-matrix-http.ndjson',
        sha256: sha(readFileSync(join(output, 'private-matrix-http.ndjson'))) })
      save('index.json', { provenance, planSha256, files: files.slice() })
    }
    ack(phase, markerSha256)
    console.log(JSON.stringify({ phase, markerSha256, snapshotSha256, runs: captured.runs.length,
      starts: captured.starts.length, tools: captured.tools.length }))
  }
} finally {
  await Promise.allSettled([receiver.end(), sql.end(), proxy?.close()])
}
