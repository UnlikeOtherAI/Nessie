import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseScenario, type MockScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'
import { runPermissionBatch } from '../../scripts/agent-permissions/run-permission-batch.mjs'
import { buildChatStrictPlan, validateChatStrictPlan } from '../../scripts/agent-permissions/chat-strict-plan.mjs'
import { startRunScopedMockProvider } from './run-scoped-mock-provider.js'
import { digest, openTriggerEvidenceArchive, waitForTriggerEvidenceObserver } from './trigger-evidence-archive.js'
import type { prepareChatBulkViews } from './chat-bulk-resource-views.js'

const automaticSelection = process.env.NESSIE_AUTOMATIC_CONTINUATION_SELECTION
const executedProductRevision = automaticSelection
  ? '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4' : '705bf74b50026fce35a165dc81502da845190906'
const frozenInventoryProductRevision = executedProductRevision
const proposalProductRevision = automaticSelection
  ? executedProductRevision : 'bff1fa9e81414dd5dbcb53242abcad8604abacb7'
const inventorySha256 = automaticSelection
  ? 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1'
  : '7e8deb24056c72c9505611c9bd442233d262ce058749952a53c914c8d6b01e1c'
const proposalSha256 = automaticSelection
  ? 'd9cd738773a8636fcdf73ab4a18b6dfca9c33bb8bde4a8555d37148198baaa12'
  : '4ed6b8482cf4047249eac8c923acd88178120c802333b498ecbca3bf6b9625dd'
const repositoryProposalSha256 = 'ec3ab6c9cdad99d8b0cd1675670bc812a5fd65bbc91c96e6c1ba725d506235df'
const proposalPath = 'docs/testing/agent-permissions/bff1fa9e-chat-continuation-tranche.json'
const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience'] as const
type CaseKey = [string, string, string, string, string, string]
type Case = { key: CaseKey } & Record<typeof axes[number], string>
type View = Awaited<ReturnType<typeof prepareChatBulkViews>>
type ToolScript = { toolName: string; toolCallId: string; arguments: Record<string, unknown> }

function frozenCases(fixtureRevision: string) {
  const ancestor = execFileSync('git', ['merge-base', executedProductRevision, fixtureRevision], { encoding: 'utf8' })
  assert.equal(ancestor.trim(), executedProductRevision)
  const input = process.env.NESSIE_CHAT_CONTINUATION_INVENTORY
  assert.ok(input)
  const bytes = readFileSync(input, 'utf8')
  assert.equal(digest(bytes), inventorySha256)
  const inventory = JSON.parse(bytes) as { sourceRevision: string; cases: Case[] }
  assert.equal(inventory.sourceRevision, frozenInventoryProductRevision)
  const all = new Set(inventory.cases.map(row => JSON.stringify(axes.map(axis => row[axis]))))
  if (automaticSelection) {
    const bytes = readFileSync(automaticSelection, 'utf8')
    assert.equal(digest(bytes), proposalSha256)
    const selected = JSON.parse(bytes) as { sourceRevision: string; inventorySha256: string; cases: { key: CaseKey }[] }
    assert.equal(selected.sourceRevision, executedProductRevision)
    assert.equal(selected.inventorySha256, inventorySha256)
    const keys = selected.cases.filter(row => row.key[0] === '16.02')
    assert.equal(keys.length, 6)
    assert.equal(new Set(keys.map(row => JSON.stringify(row.key))).size, 6)
    return keys.map(({ key }) => {
      assert.ok(all.has(JSON.stringify(key)))
      const [entry, transport, principalMode, operation, stage, audience] = key
      return { key, entry, transport, principalMode, operation, stage, audience }
    })
  }
  const candidate = execFileSync('git', ['show', fixtureRevision + ':' + proposalPath], { encoding: 'utf8' })
  assert.equal(digest(candidate), repositoryProposalSha256)
  const proposal = JSON.parse(candidate) as { axes: string[]; cases: Case[] }
  assert.deepEqual(proposal.axes, axes)
  const seen = new Set<string>()
  for (const row of proposal.cases) {
    assert.deepEqual(row.key, axes.map(axis => row[axis]))
    const exact = JSON.stringify(row.key)
    assert.ok(all.has(exact) && !seen.has(exact), exact)
    seen.add(exact)
  }
  assert.equal(seen.size, 53)
  return proposal.cases
}

function toolScenario(base: MockScenario, operations: readonly View['probes'][number][]) {
  const tool = (toolCallId: string, toolName: string, args: Record<string, unknown>): ToolScript =>
    ({ toolCallId, toolName, arguments: args })
  const catalog = tool('fixture-catalog', 'tool_catalog', {
    action: 'load', operationIds: [...new Set(operations.map(operation => operation.toolName))],
  })
  const calls = [catalog, ...operations.map(operation => tool(operation.operation, operation.toolName, operation.args))]
  // Only script tool result IDs advance the program. Prior assistant messages
  // in a bound conversation or inherited checkpoint do not skip fixture calls.
  return (messages: readonly ProviderMessage[]) => {
    const count = messages.filter(message => message.role === 'assistant').length
    const results = new Set(messages.filter(message => message.role === 'tool').map(message => message.toolCallId))
    const next = calls.find(call => !results.has(call.toolCallId))
    const turns = Array.from({ length: count }, () => ({ text: 'Synthetic prior turn.' }))
    return parseScenario({ ...base, turns: [...turns, next
      ? { toolCalls: [next] } : { text: 'Synthetic comparison complete.' }] })
  }
}

test('normal signed chat and continuation resource comparisons', { timeout: 1_200_000 }, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const { sourceRevision: fixtureRevision, databaseUrl, save, dir } = openTriggerEvidenceArchive(t, {
    databaseName: 'minis_chat_continuation_evidence_test', evidenceVariable: 'NESSIE_CHAT_CONTINUATION_EVIDENCE',
  })
  const proposal = frozenCases(fixtureRevision)
  const requestedEntries = new Set(process.env.NESSIE_CHAT_CONTINUATION_ENTRIES?.split(',').filter(Boolean) ?? [])
  assert.ok([...requestedEntries].every(entry => proposal.some(row => row.entry === entry)))
  const cases = requestedEntries.size ? proposal.filter(row => requestedEntries.has(row.entry)) : proposal
  const provenance = { executedProductRevision, frozenInventoryProductRevision, proposalProductRevision, fixtureRevision,
    inventorySha256, proposalSha256, ...(!automaticSelection ? { repositoryProposalSha256 } : {}) }
  const base = parseScenario({ name: 'signed-chat-bulk', turns: [{ text: 'Synthetic comparison complete.' }] })
  const model = await startRunScopedMockProvider(t, base)
  Object.assign(process.env, { NESSIE_DB_URL: databaseUrl, NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BASE_URL: model.url + '/v1',
    NESSIE_MODEL_API_KEY: 'synthetic-chat-batch', OPENAI_API_KEY: 'synthetic-chat-batch',
    NESSIE_STORAGE_PROVIDER: 'filesystem', NESSIE_STORAGE_LOCAL_PATH: join(dir, 'storage'),
    ...(automaticSelection ? { NESSIE_RUN_BACKSTOP_MAX_TOKENS: '20000' } : {}) })
  const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.js')
  const { assertGlobalQueuesQuiet } = await import('../test/db/support.js')
  const { createSignedChatBulkEntry } = await import('./signed-chat-bulk-entry.js')
  const { prepareChatBulkViews } = await import('./chat-bulk-resource-views.js')
  const { startMockPipeline } = await import('./pipeline.js')
  const { executeRunJob } = await import('../src/run/execute.js')
  const { executeRunCompletionFollowup } = await import('../src/run/execute/completion-followup.js')
  const { RunExecuteJobPayloadSchema, RunCompletionFollowupJobPayloadSchema } = await import('@nessie/schemas')
  const { resolveEffectiveUserId } = await import('../src/run/pa-tools/access.js')
  const { readContextView } = await import('../src/run/execute/context-state-store.js')
  const { launchChatContinuation } = await import('../../api/test/fixtures/signed-chat-continuation.js')
  const { prepareContinuationPredecessor } = await import('../../api/test/fixtures/signed-continuation-predecessor.js')
  const { GOAL_DISPATCH_TOPIC } = await import('@nessie/team-admin')
  const { dispatchGoalContinuation } = await import('../src/run/outcome-jobs/goal-dispatch.js')
  const s = await setupTriggerResources(t)
  const { prisma, scope } = s
  await assertGlobalQueuesQuiet(prisma)
  assert.equal(await prisma.organization.count(), 1)
  await prisma.projectMember.create({ data: { projectId: scope.projectId, userId: s.authorId, role: 'member' } })
  // The ordinary Trigger creation route is restricted to organization managers.
  if (automaticSelection) await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: scope.organizationId, userId: scope.userId } },
    data: { role: 'owner' },
  })
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  const entry = await createSignedChatBulkEntry(t, s, { versionDownload: true, ordinaryManual: true,
    ...(automaticSelection ? { role: 'owner' } : {}) },
    pipeline.deps.realtimeTransport)
  const { api } = entry
  const requireObserver = process.env.NESSIE_CHAT_CONTINUATION_REQUIRE_OBSERVER !== '0'
  const observerDir = process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DIR
  if (requireObserver) assert.ok(observerDir)
  const waitIndependent = async (filename: string, expected?: string) => {
    if (requireObserver) await waitForTriggerEvidenceObserver(observerDir!, filename, expected, 240_000)
  }
  const armTypes = new Map<string, Case[]>()
  for (const row of cases) {
    const lane = row.entry + '-' + row.transport
    armTypes.set(lane, [...(armTypes.get(lane) ?? []), row])
  }
  // These exact keys compare different operations and have their own fixtures.
  const independent = new Set(['02.02', '15.01'])
  const arms = []
  for (const [lane, keys] of armTypes) {
    const { entry: family, transport } = keys[0]!
    if (independent.has(family)) continue
    for (const allowed of [true, false]) {
      const target = await entry.prepare(family)
      const views = await prepareChatBulkViews(t, s, api, allowed)
      const attempts = keys.map(row => ({ key: row.key, apiAttempt: randomUUID(), workerAttempt: randomUUID() }))
      const id = lane + (allowed ? '-allow' : '-deny')
      const automatic = family === '16.02' && automaticSelection ? { createAttempt: randomUUID(),
        fireAttempt: randomUUID(), occurrenceKey: randomUUID(), tokenBackstop: 20_000,
        progressSpaceId: s.sharedPage.spaceId, progressTool: 'kb_list', predecessorStarts: 1 } : undefined
      arms.push({ id, family, transport, keys, allowed, target, views, attempts, automatic })
    }
  }
  const calibration = {
    id: 'observer-calibration', target: await entry.prepare('01.07'),
    views: await prepareChatBulkViews(t, s, api, true),
  }
  const calibrationAttempts = calibration.views.probes.map(probe => ({
    operation: probe.operation, apiAttempt: randomUUID(), workerAttempt: randomUUID(), target: probe.args,
    expected: probe.expected,
  }))
  type Arm = typeof arms[number]
  const describe = (arm: Arm) => ({
    id: arm.id, expectedStarts: 1, expectedEffectiveHumanId: scope.userId, target: arm.target,
    expected: arm.allowed ? 'allow' : 'deny', grant: arm.views.grant,
    ...(arm.automatic ? { automatic: arm.automatic } : {}),
    attempts: arm.attempts.map(attempt => {
      const probe = arm.views.probes.find(candidate => candidate.operation === attempt.key[3])
      assert.ok(probe)
      return { ...attempt, target: probe.args, expected: probe.expected }
    }),
  })
  const channelIds = [...new Set([calibration.target.channelId, ...arms.map(arm => arm.target.channelId)])]
  const stagingPlan = { provenance, sourceRevision: executedProductRevision, requestedEntries: [...requestedEntries],
    ...(automaticSelection ? { automaticContinuation: true } : {}),
    windowStart: new Date().toISOString(), scope, channelIds, cases: cases.map(row => ({ key: row.key })),
    arms: arms.map(describe), calibration: { id: calibration.id, target: calibration.target,
      operations: calibrationAttempts },
    separateOwners: cases.filter(row => independent.has(row.entry)).map(row => row.key) }
  const strictPlan = buildChatStrictPlan(stagingPlan)
  const inventory = JSON.parse(readFileSync(process.env.NESSIE_CHAT_CONTINUATION_INVENTORY!, 'utf8'))
  const preflight = validateChatStrictPlan(inventory, strictPlan, cases)
  const strict = save('strict-plan.json', strictPlan)
  const plan = save('plan.json', { ...stagingPlan, strict, preflight })
  if (process.env.NESSIE_CHAT_CONTINUATION_PLAN_ONLY === '1') return
  const unqualified = new Map(strictPlan.open.map(row => [JSON.stringify(row.key), row.reason]))
  await waitIndependent('plan-ack', plan.sha256)
  const frames = new Map<string, unknown[]>()
  const onRunStart = new Map<string, () => Promise<void>>()
  const realtime = pipeline.deps.realtimeTransport
  const publish = realtime.publishSse.bind(realtime)
  realtime.publishSse = async (...args: Parameters<typeof publish>) => {
    const [threadId, event, frame] = args
    const result = await publish(...args)
    if (event === 'stream.start') {
      frames.set(threadId, [...(frames.get(threadId) ?? []), frame])
      if (frame && typeof frame === 'object' && 'runId' in frame && typeof frame.runId === 'string') {
        await onRunStart.get(frame.runId)?.()
      }
    }
    return result
  }
  const runQueued = async (runId: string, scenario: (messages: readonly ProviderMessage[]) => MockScenario,
    observe?: (work: () => Promise<void>) => Promise<void>, onStart?: () => Promise<void>) => {
    if (onStart) onRunStart.set(runId, onStart)
    const abort = new AbortController()
    const outcome = Promise.withResolvers<{ wire: ProviderMessage[][]; jobId: string }>()
    void outcome.promise.catch(() => {})
    const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
      let actualRunId: string | undefined
      try {
        const payload = RunExecuteJobPayloadSchema.parse(job.payload)
        actualRunId = payload.runId
        const execute = () => executeRunJob(pipeline.deps, payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal })
        if (payload.runId !== runId) {
          // One real queue serves all fixture arms. Settle an earlier room job
          // through its own handler and authority without measuring or scripting
          // this arm's protected operation on that other execution.
          const other = await prisma.thread.findUniqueOrThrow({ where: { id: payload.threadId }, select: { channelId: true } })
          assert.ok(channelIds.includes(other.channelId))
          assert.equal(payload.actorContext.tenant.organizationId, scope.organizationId)
          assert.equal(payload.actorContext.tenant.teamId, scope.teamId)
          assert.equal(resolveEffectiveUserId({ actorContext: payload.actorContext }), scope.userId)
          const receipt = await model.withRun(payload.runId, toolScenario(base, []), execute)
          save('unmeasured-queue-' + job.id + '-' + job.attempt + '.json', {
            runId: payload.runId, waitingForRunId: runId, jobId: job.id, wire: receipt.wire,
          })
          return
        }
        const { wire } = await model.withRun(runId, scenario, () => observe ? observe(execute) : execute())
        if (automaticSelection) abort.abort() // Leave a newly produced successor for its own measured subscriber.
        outcome.resolve({ wire, jobId: job.id })
      } catch (error) {
        if (!actualRunId || actualRunId === runId) outcome.reject(error)
        else save('unmeasured-queue-failure-' + job.id + '-' + job.attempt + '.json', {
          actualRunId, waitingForRunId: runId, jobId: job.id, error: String(error),
        })
        throw error
      }
    }, { signal: abort.signal })
    const timer = setTimeout(() => outcome.reject(new Error('Timed out waiting for ' + runId)), 80_000)
    try {
      const result = await outcome.promise
      const deadline = Date.now() + 5_000
      while (await prisma.queueJob.count({ where: { id: result.jobId, status: { not: 'done' } } })) {
        assert.ok(Date.now() < deadline, 'The claimed run job did not settle')
        await sleep(50)
      }
      return result
    } finally {
      onRunStart.delete(runId)
      clearTimeout(timer)
      abort.abort()
      await subscription.done
    }
  }
  const followup = async (runId: string) => {
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: 'run-completion-followup:' + runId } })
    await executeRunCompletionFollowup(pipeline.deps, RunCompletionFollowupJobPayloadSchema.parse(job.payload))
  }
  const checkpoint = async (id: string, state: unknown) => {
    const filename = 'observer-checkpoint-' + id
    const record = save(filename + '.json', { provenance, plan, state })
    await waitIndependent(filename + '.ack', record.sha256)
  }
  const observeRun = async (armId: string, runId: string,
    views: View, probes: View['probes'], allowed: boolean) => {
    const admission = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId } })
    const queued = await s.queuedPayload(runId)
    const prior = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(admission.verified, true)
    const admittedDelivery = prior.triggerDeliveryId
      ?? (admission.nestedLineage as { rootDeliveryId?: string } | null)?.rootDeliveryId
    assert.ok(admittedDelivery && admission.triggerDeliveryIds.includes(admittedDelivery))
    assert.equal(queued.actorContext.tenant.teamId, scope.teamId)
    const effectiveHuman = resolveEffectiveUserId({ actorContext: queued.actorContext })
    assert.equal(effectiveHuman, scope.userId, 'The protected effect must retain the signed API human')
    const storage = views.file.sample('worker-version-read', runId)
    const { wire, jobId } = await runQueued(runId, toolScenario(base, probes), work => views.file.observe(storage, work))
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    const tools = await prisma.toolCall.findMany({ where: { runId }, orderBy: { startedAt: 'asc' } })
    const starts = (frames.get(run.threadId) ?? []).filter(frame =>
      typeof frame === 'object' && frame !== null && 'runId' in frame && frame.runId === runId)
    save(armId + '-worker.json', { plan, run, jobId, admission, starts, effectiveHuman, tools, wire, storage })
    assert.equal(run.status, 'completed')
    assert.equal(starts.length, 1)
    if (probes.some(probe => probe.operation === 'read-source-attachment')) views.file.assertStorage(storage, allowed)
    return { wire, tools }
  }
  const validateTool = (probe: View['probes'][number], probes: View['probes'], result: Awaited<ReturnType<typeof observeRun>>) => {
    const withSameName = probes.filter(candidate => candidate.toolName === probe.toolName)
    const call = result.tools.filter(tool => tool.toolName === probe.toolName)[withSameName.indexOf(probe)]
    const forwarded = result.wire.flat().find(message => message.role === 'tool' && message.toolCallId === probe.operation)
    assert.ok(call?.outputPreview != null && forwarded?.content)
    return probe.worker(call.outputPreview, forwarded.content)
  }
  const calRun = await entry.start('01.07', 'worker', calibration.target, pipeline.deps)
  const calObserved = await observeRun(calibration.id, calRun.run.id, calibration.views, calibration.views.probes, true)
  const calibrationResults = []
  for (const [index, probe] of calibration.views.probes.entries()) {
    const attempt = calibrationAttempts[index]!
    calibrationResults.push({ ...attempt, api: await api.withEvidenceAttempt(attempt.apiAttempt, probe.api),
      worker: validateTool(probe, calibration.views.probes, calObserved) })
  }
  const calibrated = save('calibration.json', { plan, calibration: calibration.id, runId: calRun.run.id,
    ...calRun.evidence, results: calibrationResults })
  save('calibration-ready.json', { provenance, plan, calibration: calibrated })
  await waitIndependent('calibration-ack', calibrated.sha256)

  const results = new Map<string, unknown[]>()
  const open = new Map<string, string>()
  for (const arm of arms) {
    const reasons = arm.keys.map(row => unqualified.get(JSON.stringify(row.key)))
    if (reasons.every(Boolean)) {
      open.set(arm.id, [...new Set(reasons)].join('; '))
      continue
    }
    try {
      const { family, target } = arm
      let runId
      if (family === '16.05') {
        const parent = await entry.start('01.07', 'worker', target, pipeline.deps)
        const next = await entry.postMessage(target.threadId, target.agentId)
        const decision = await entry.dispatch(next.messageId, target.agentId, pipeline.deps)
        const pending = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { messageId: next.messageId } })
        assert.equal(await prisma.run.count({ where: { triggerMessageId: next.messageId } }), 0)
        await checkpoint(arm.id + '-pending', { parent, next, decision, pending })
        await runQueued(parent.run.id, toolScenario(base, []))
        await followup(parent.run.id)
        const child = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: next.messageId, threadId: target.threadId } })
        runId = child.id
        await checkpoint(arm.id + '-drained', { precedingRunId: parent.run.id, child, pending })
      } else if (family.startsWith('01.')) {
        const launched = await entry.start(family, arm.transport, target, pipeline.deps)
        runId = launched.run.id
        save(arm.id + '-ingress.json', { plan, ...launched })
        if (family === '01.04') await checkpoint(arm.id + '-bound-thread', {
          roomId: target.channelId, issuedThreadId: launched.run.threadId, ingress: launched.evidence.ingress,
        })
      } else if (family === '16.01') {
        const predecessor = await entry.start('01.07', 'worker', target, pipeline.deps)
        // The loopback model receives this callback only after the real worker
        // has reserved its invocation. Cancelling on context persistence alone
        // can suspend funding before that first reservation is admitted.
        let providerInputSha256: string | undefined
        const processing = runQueued(predecessor.run.id, messages => {
          providerInputSha256 ??= digest(JSON.stringify(messages))
          return parseScenario({ ...base, turns: [
            ...messages.filter(message => message.role === 'assistant').map(() => ({ text: 'Synthetic prior turn.' })),
            { text: 'Predecessor control only.', latencyMs: 12_000 },
          ] })
        })
        void processing.catch(() => {})
        const assignedBy = Date.now() + 30_000
        let assignment = await readContextView(prisma, predecessor.run.id)
        while ((!assignment || !providerInputSha256) && Date.now() < assignedBy) {
          await sleep(50)
          assignment ??= await readContextView(prisma, predecessor.run.id)
        }
        assert.ok(assignment, 'A healthy restart predecessor needs a durable assigned context')
        assert.ok(providerInputSha256, 'Wait for the admitted root to reach its real loopback inference boundary')
        const cancelled = await api.observeSignedResource('POST', '/api/runs/' + predecessor.run.id + '/cancel')
        assert.equal(cancelled.status, 202, cancelled.body)
        assert.equal(JSON.parse(cancelled.body).data.status, 'cancel_requested')
        const reached = await processing
        assert.ok(reached.wire.some(messages => digest(JSON.stringify(messages)) === providerInputSha256))
        const stopped = await prisma.run.findUniqueOrThrow({ where: { id: predecessor.run.id } })
        assert.equal(stopped.status, 'cancelled')
        assert.ok(stopped.startedAt && stopped.triggerId)
        const relaunched = await launchChatContinuation(prisma, { entry: family,
          predecessorRunId: predecessor.run.id, api })
        runId = relaunched.runId
        await checkpoint(arm.id + '-initialized-restart', {
          predecessorRunId: predecessor.run.id, successorRunId: runId, predecessorTriggerId: stopped.triggerId,
          assignedContextSha256: digest(JSON.stringify(assignment)), providerInputSha256,
          predecessorQueueJobId: reached.jobId, cancelled, relaunched,
        })
      } else if (family === '16.02' && arm.automatic) {
        const { runId: predecessorRunId, ...ingress } = await entry.startManualPredecessor(target, arm.automatic)
        const { prepareAutomaticBudgetScenario } = await import('./automatic-continuation-budget-scenario.js')
        const budget = prepareAutomaticBudgetScenario(base, arm.automatic.tokenBackstop, arm.automatic.progressSpaceId)
        let physical: Awaited<ReturnType<typeof runQueued>> | undefined
        const prepared = await prepareContinuationPredecessor(prisma, {
          entry: '16.02', predecessorRunId, resourceQuery: '',
          budgetStopScenario: messages => budget(messages),
          runQueued: async (id, scenario) => {
            physical = await runQueued(id, messages => scenario([...messages]))
            return physical
          },
        })
        const progress = await prisma.toolCall.findMany({ where: {
          runId: predecessorRunId, toolName: 'kb_list', success: true,
        }, select: { id: true, inputSummary: true, outputPreview: true } })
        await checkpoint(arm.id + '-automatic-predecessor', { predecessorRunId, ingress, prepared, physical, progress })
        if (prepared.kind === 'open') { open.set(arm.id, prepared.reason); continue }
        assert.equal(progress.length, 1)
        assert.ok(progress[0]?.outputPreview?.includes(s.sharedPage.id))
        if ('deferredJob' in prepared.evidence && prepared.evidence.deferredJob) {
          open.set(arm.id, 'Automatic continuation deferred; no immediate successor was observed')
          continue
        }
        const launched = await launchChatContinuation(prisma, { entry: '16.02', predecessorRunId })
        runId = launched.runId
        await checkpoint(arm.id + '-successor', launched)
      } else if (family === '16.03' || family === '17.01') {
        const predecessor = await entry.start('01.07', 'worker', target, pipeline.deps)
        // A predecessor's synthetic search can park or advance its own work
        // without learning the successor's independently restricted fixture.
        const resourceQuery = 'Predecessor control ' + arm.attempts[0]!.workerAttempt
        const prepared = await prepareContinuationPredecessor(prisma, {
          entry: family, predecessorRunId: predecessor.run.id, resourceQuery,
          runQueued: (id, scenario, onStart) => runQueued(id, messages => scenario([...messages]), undefined, onStart),
          createGoal: id => api.observeSignedResource('POST', '/api/goals', { sourceRunId: id,
            spec: { schemaVersion: 1, objective: 'Complete the synthetic evidence task',
              criteria: [{ id: 'result', requirement: 'Provide the final result', required: true }] } }),
        })
        await checkpoint(arm.id + '-predecessor', { predecessor, prepared })
        if (prepared.kind === 'open') { open.set(arm.id, prepared.reason); continue }
        const launched = await launchChatContinuation(prisma, {
          entry: family, predecessorRunId: predecessor.run.id, api,
          ...('approvalId' in prepared ? { approvalId: prepared.approvalId } : {}),
          ...(family === '17.01' ? { consume: async () => {
            await followup(predecessor.run.id)
            const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: GOAL_DISPATCH_TOPIC,
              payload: { path: ['sourceRunId'], equals: predecessor.run.id } } })
            await dispatchGoalContinuation(prisma, job.payload, pipeline.deps.humanAuthorityAdmission)
          } } : {}),
        }).finally(async () => {
          if ('rule' in prepared.evidence && prepared.evidence.rule) {
            await prisma.policyRule.delete({ where: { id: prepared.evidence.rule.id } })
          }
        })
        runId = launched.runId
        await checkpoint(arm.id + '-successor', launched)
      } else {
        open.set(arm.id, 'No calibrated real token-limit stop for an automatic continuation')
        continue
      }
      if (!arm.allowed) {
        await checkpoint(arm.id + '-before-withdrawal', { runId, grant: arm.views.grant })
        await arm.views.withdraw()
        await checkpoint(arm.id + '-after-withdrawal', { runId, grant: arm.views.grant })
      }
      const probes = arm.views.probes.filter(probe => arm.keys.some(row => row.operation === probe.operation))
      const worker = await observeRun(arm.id, runId, arm.views, probes, arm.allowed)
      const byKey = await runPermissionBatch(arm.attempts, {
        concurrency: 4, keyOf: item => JSON.stringify(item.key),
        execute: async item => {
          const probe = probes.find(candidate => candidate.operation === item.key[3])
          assert.ok(probe)
          const signed = await api.withEvidenceAttempt(item.apiAttempt, probe.api)
          const effect = validateTool(probe, probes, worker)
          save(item.apiAttempt + '.json', { plan, id: arm.id, runId, ...item, signed, effect })
          return { armId: arm.id, runId, apiAttempt: item.apiAttempt, workerAttempt: item.workerAttempt }
        },
      })
      for (const row of byKey.cases) results.set(row.key, [...(results.get(row.key) ?? []), row])
    } catch (error) {
      save(arm.id + '-incomplete.json', { plan, armId: arm.id,
        error: error instanceof Error ? error.stack ?? error.message : String(error) })
      for (const row of arm.keys) {
        const key = JSON.stringify(row.key)
        results.set(key, [...(results.get(key) ?? []), { status: 'failed', armId: arm.id, error: String(error) }])
      }
    }
  }
  const outcomes = cases.map(row => {
    const observations = results.get(JSON.stringify(row.key)) ?? []
    const observed = observations.length === 2 && observations.every(result =>
      typeof result === 'object' && result !== null && 'status' in result && result.status === 'passed')
    return { key: row.key, status: observed ? 'observed' : observations.length ? 'incomplete' : 'open', observations,
      missing: independent.has(row.entry) ? ['Owner-specific scoped fixture'] : arms.filter(arm =>
        arm.keys.includes(row) && open.has(arm.id)).map(arm => open.get(arm.id)) }
  })
  const batch = save('batch-results.json', { provenance, plan, cases: outcomes, formallyQualified: 0 })
  save('observer-ready.json', { provenance, plan, batch, windowEnd: new Date().toISOString() })
  await waitIndependent('observer-ack')
  t.diagnostic(JSON.stringify({ observed: outcomes.filter(row => row.status === 'observed').length,
    incomplete: outcomes.filter(row => row.status === 'incomplete').length, selected: outcomes.length, formallyQualified: 0 }))
})
