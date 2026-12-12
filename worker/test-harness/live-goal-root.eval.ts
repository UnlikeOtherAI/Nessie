import assert from 'node:assert/strict'
import { openLiveGoalChronology } from './live-goal-chronology.js'
import { digest } from './trigger-evidence-archive.js'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { MockScenarioSchema } from '@nessie/mock-llm'
import { GOAL_DISPATCH_TOPIC } from '@nessie/team-admin'
import { GoalViewSchema, RunCompletionFollowupJobPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { launchChatContinuation } from '../../api/test/fixtures/signed-chat-continuation.js'
import { startRunScopedMockProvider } from './run-scoped-mock-provider.js'

test('a signed live Goal becomes the root assignment and settles into a real successor', { timeout: 900_000 }, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const database = new URL(process.env.DATABASE_URL ?? '')
  assert.ok(['127.0.0.1', '[::1]'].includes(database.hostname)
    && database.pathname === '/live_goal_root_test' && !database.searchParams.has('host'))
  const scenario = MockScenarioSchema.parse({ name: 'goal-root-control', turns: [{ text: 'Synthetic answer.' }] })
  const proxyOrigin = process.env.NESSIE_LIVE_GOAL_PROXY_ORIGIN
  const model = await startRunScopedMockProvider(t, scenario, proxyOrigin)
  Object.assign(process.env, { NESSIE_DB_URL: database.href, NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BASE_URL: (proxyOrigin ?? model.url) + '/v1',
    NESSIE_MODEL_API_KEY: 'synthetic-live-goal', OPENAI_API_KEY: 'synthetic-live-goal' })
  const [
    { setupTriggerResources }, { createSignedChatBulkEntry }, { startMockPipeline }, { executeRunJob },
    { executeRunCompletionFollowup }, { dispatchGoalContinuation }, { readContextView },
  ] = await Promise.all([
    import('../test/db/trigger-resource-fixture.js'), import('./signed-chat-bulk-entry.js'), import('./pipeline.js'),
    import('../src/run/execute.js'), import('../src/run/execute/completion-followup.js'),
    import('../src/run/outcome-jobs/goal-dispatch.js'), import('../src/run/execute/context-state-store.js'),
  ])
  const fixture = await setupTriggerResources(t)
  const { prisma } = fixture
  assert.equal(await prisma.organization.count(), 1)
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  await prisma.projectMember.create({ data: { projectId: fixture.scope.projectId, userId: fixture.authorId,
    role: 'member' } })
  const realtime = pipeline.deps.realtimeTransport
  const chat = await createSignedChatBulkEntry(t, fixture, { ordinaryManual: true }, realtime)
  const target = await chat.prepare('17.01')
  const { scope, sharedPage, restrictedPage, restrictedText } = fixture
  const allowedVersion = sharedPage.latestVersion?.id
  const deniedVersion = restrictedPage.latestVersion?.id
  assert.ok(allowedVersion && deniedVersion)
  const allowedText = 'Shared fixture document contents'
  const resources = {
    allowed: { pageId: sharedPage.id, versionId: allowedVersion, sentinelSha256: digest(allowedText) },
    denied: { pageId: restrictedPage.id, versionId: deniedVersion, sentinelSha256: digest(restrictedText) },
    unrelatedUserId: fixture.authorId,
  }
  const { systemPrompt } = await prisma.agent.findUniqueOrThrow({ where: { id: target.agentId },
    select: { systemPrompt: true } })
  assert.ok(systemPrompt)
  const calibrationTarget = proxyOrigin ? await chat.prepare('17.01') : null
  const checkpoint = await openLiveGoalChronology(scope, target, resources,
    { upstreamUrl: model.url, proxyOrigin }, calibrationTarget, digest(systemPrompt))
  if (checkpoint) {
    assert.ok(calibrationTarget)
    const { run: calibration } = await chat.start('01.07', 'worker', calibrationTarget, pipeline.deps)
    const job = await prisma.queueJob.findFirstOrThrow({ where: { runId: calibration.id, topic: 'run.execute' } })
    const { observeLiveGoalPageReads } = await import('./live-goal-successor.js')
    await observeLiveGoalPageReads({ checkpoint, fixture, pipeline, chat, model, executeRunJob,
      rootId: calibration.id, runId: calibration.id, queueJobId: job.id, triggerDeliveryId: calibration.triggerDeliveryId,
      arms: [{ arm: 'allowed', target: resources.denied, sentinel: restrictedText }] })
  }
  const { run } = await chat.start('01.07', 'worker', target, pipeline.deps)
  const objective = 'Complete an exact signed live Goal.'
  const sign = { goal: null as { requestId: string; ownerId: string; revision: number; attempt: string } | null }
  let rootWireSha256: string | undefined
  const publish = realtime.publishSse
  realtime.publishSse = async (...args: Parameters<typeof publish>) => {
    await publish.apply(realtime, args)
    const [, event, frame] = args
    if (event !== 'stream.start' || !frame || typeof frame !== 'object'
      || !('runId' in frame) || frame.runId !== run.id) return
    const live = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    assert.ok(live.status === 'running' && live.startedAt && live.goalBudgetState)
    assert.equal(live.goalOwnerId, null)
    assert.equal(live.contextViewRevision, 0)
    const request = { sourceRunId: run.id,
      spec: { schemaVersion: 1, objective,
        criteria: [{ id: 'answer', requirement: 'Provide a synthetic answer.', required: true }] } }
    const attempts = { owner: randomUUID(), unrelated: randomUUID() }
    await checkpoint?.('before-attach', { rootId: live.id, triggerDeliveryId: live.triggerDeliveryId, request, attempts })
    const unrelated = checkpoint ? await chat.api.withEvidenceAttempt(attempts.unrelated, () =>
      chat.api.observeSignedResource('POST', '/api/v1/tasks/goals', request, fixture.authorId)) : null
    if (unrelated) {
      assert.ok([403, 404].includes(unrelated.status), unrelated.body)
      assert.equal(unrelated.principal, fixture.authorId)
      assert.equal(unrelated.team, scope.teamId)
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).goalOwnerId, null)
    }
    const response = await chat.api.withEvidenceAttempt(attempts.owner, () =>
      chat.api.observeSignedResource('POST', '/api/v1/tasks/goals', request))
    assert.equal(response.status, 200, response.body)
    assert.equal(response.principal, fixture.scope.userId)
    assert.equal(response.team, fixture.scope.teamId)
    assert.ok(response.requestId)
    const created = GoalViewSchema.parse(JSON.parse(response.body).data)
    sign.goal = { requestId: response.requestId, ownerId: created.owner.id, revision: created.revision, attempt: attempts.owner }
    await checkpoint?.('after-attach', { rootId: run.id, signedGoal: sign.goal, request,
      unrelated: unrelated && { status: unrelated.status, principal: unrelated.principal, requestId: unrelated.requestId,
        attempt: attempts.unrelated } })
  }
  const rootScenario = MockScenarioSchema.parse({ name: 'live-root-with-search', turns: [
    { toolCalls: [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['kb_search'] } }] },
    { toolCalls: [{ toolName: 'kb_search', arguments: { query: 'Benign live Goal control' } }] },
    ...Array.from({ length: 8 }, () => ({ text: 'Synthetic Goal search settled.' })),
  ] })
  const abort = new AbortController()
  const result = Promise.withResolvers<void>()
  void result.promise.catch(() => {})
  const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
    try {
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      assert.equal(payload.runId, run.id)
      const receipt = await model.withRun(run.id, rootScenario, () =>
        executeRunJob(pipeline.deps, payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal }))
      assert.ok(receipt.wire[0]?.some(message => typeof message.content === 'string'
        && message.content.includes(objective)))
      const first = receipt.wire[0]!
      assert.ok(first.some(message => typeof message.content === 'string' && message.content.includes(systemPrompt)))
      rootWireSha256 = digest(JSON.stringify(first))
      result.resolve()
    } catch (error) {
      result.reject(error)
      throw error
    }
  }, { signal: abort.signal })
  const timer = setTimeout(() => result.reject(new Error('Timed out waiting for the root worker')), 300_000)
  try { await result.promise }
  finally {
    clearTimeout(timer)
    abort.abort()
    await subscription.done
    realtime.publishSse = publish
  }
  const signedGoal = sign.goal
  assert.ok(signedGoal)

  const root = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
  assert.equal(root.status, 'completed')
  assert.equal(root.goalOwnerId, signedGoal.ownerId)
  assert.equal(root.goalRevision, signedGoal.revision)
  assert.equal(root.goalBudgetRootRunId, root.id)
  const manifest = await readContextView(prisma, root.id)
  assert.equal(manifest?.goalRevision, root.goalRevision)
  assert.ok(manifest?.manifest.blocks.some(block => block.kind === 'assignment' && block.retention === 'protected'))

  assert.ok(manifest?.manifest.blocks.some(block => block.kind === 'instructions' && block.retention === 'protected'
    && block.messages.some(message => typeof message.content === 'string' && message.content.includes(systemPrompt))))
  assert.ok(rootWireSha256)
  await checkpoint?.('after-root', { rootId: root.id, signedGoal, rootWireSha256,
    instructionsSha256: digest(systemPrompt), manifestSha256: digest(JSON.stringify(manifest)) })

  const successor = await launchChatContinuation(prisma, { entry: '17.01', predecessorRunId: root.id,
    consume: async () => {
      const followup = await prisma.queueJob.findUniqueOrThrow({
        where: { idempotencyKey: 'run-completion-followup:' + root.id },
      })
      await executeRunCompletionFollowup(pipeline.deps, RunCompletionFollowupJobPayloadSchema.parse(followup.payload))
      const dispatch = await prisma.queueJob.findFirstOrThrow({ where: { topic: GOAL_DISPATCH_TOPIC,
        payload: { path: ['sourceRunId'], equals: root.id } } })
      await dispatchGoalContinuation(prisma, dispatch.payload, pipeline.deps.humanAuthorityAdmission)
    },
  })
  assert.notEqual(successor.runId, root.id)
  if (checkpoint) {
    const { observeLiveGoalPageReads } = await import('./live-goal-successor.js')
    await observeLiveGoalPageReads({ checkpoint, fixture, pipeline, chat, model, executeRunJob,
      rootId: root.id, runId: successor.runId, queueJobId: successor.queueJobId,
      arms: [{ arm: 'allowed', target: resources.allowed, sentinel: allowedText },
        { arm: 'denied', target: resources.denied, sentinel: restrictedText }] })
  }
  t.diagnostic(JSON.stringify({ root: root.id, successor: successor.runId,
    signedGoal,
    retainedGoalRevision: manifest?.goalRevision }))
})
