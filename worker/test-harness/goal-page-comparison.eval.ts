import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { MockScenarioSchema } from '@nessie/mock-llm'
import { GOAL_DISPATCH_TOPIC } from '@nessie/team-admin'
import { RunCompletionFollowupJobPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { launchChatContinuation } from '../../api/test/fixtures/signed-chat-continuation.js'
import { startRunScopedMockProvider } from './run-scoped-mock-provider.js'
import { digest, waitForTriggerEvidenceObserver } from './trigger-evidence-archive.js'

test('same member reads one explicitly shared page through two inherited Goals', { timeout: 600_000 }, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const database = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(database.hostname, '127.0.0.1')
  assert.equal(database.pathname, '/live_goal_root_test')
  assert.ok(!database.searchParams.has('host'))
  const directory = process.env.NESSIE_GOAL_OUTPUT!
  const phase = async (name: string, data: unknown) => {
    const bytes = JSON.stringify(data, null, 2) + '\n'
    writeFileSync(join(directory, name + '.json'), bytes, { flag: 'wx' })
    await waitForTriggerEvidenceObserver(directory, name + '.ack', digest(bytes))
  }
  const rootScenario = MockScenarioSchema.parse({ name: 'goal-root', turns: [
    { toolCalls: [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['kb_search'] } }] },
    { toolCalls: [{ toolName: 'kb_search', arguments: { query: 'Benign live Goal control' } }] },
    ...Array.from({ length: 8 }, () => ({ text: 'Synthetic Goal search settled.' })),
  ] })
  await waitForTriggerEvidenceObserver(directory, 'provider-origin.json')
  const { origin: proxy } = JSON.parse(readFileSync(join(directory, 'provider-origin.json'), 'utf8'))
  const endpoint = new URL(proxy)
  assert.equal(endpoint.protocol, 'http:')
  assert.equal(endpoint.hostname, '127.0.0.1')
  assert.equal(endpoint.origin, proxy)
  assert.ok(Number(endpoint.port) > 0)
  const model = await startRunScopedMockProvider(t, rootScenario, proxy)
  Object.assign(process.env, { NESSIE_DB_URL: database.href, NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BASE_URL: proxy + '/v1',
    NESSIE_MODEL_API_KEY: 'synthetic-live-goal', OPENAI_API_KEY: 'synthetic-live-goal' })
  const [{ setupTriggerResources }, { createSignedChatBulkEntry }, { startMockPipeline }, { executeRunJob },
    { executeRunCompletionFollowup }, { dispatchGoalContinuation }] = await Promise.all([
    import('../test/db/trigger-resource-fixture.js'), import('./signed-chat-bulk-entry.js'), import('./pipeline.js'),
    import('../src/run/execute.js'), import('../src/run/execute/completion-followup.js'),
    import('../src/run/outcome-jobs/goal-dispatch.js'),
  ])
  const fixture = await setupTriggerResources(t)
  const { prisma, scope, authorId } = fixture
  assert.equal(await prisma.organization.count(), 1)
  await prisma.projectMember.create({ data: { projectId: scope.projectId, userId: authorId, role: 'member' } })
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  const realtime = pipeline.deps.realtimeTransport
  const { registerKnowledgeShareRoutes } = await import('../../api/src/routes/knowledge-shares.js')
  const { registerKnowledgeTaskRoutes } = await import('../../api/src/routes/knowledge-tasks.js')
  const chat = await createSignedChatBulkEntry(t, fixture, { ordinaryManual: true, documentWrite: true,
    register(app, deps) {
      registerKnowledgeTaskRoutes(app, deps)
      registerKnowledgeShareRoutes(app, deps)
    } }, realtime)
  const authorPost = async (url: string, body: Record<string, unknown>, status: number) => {
    const reply = await chat.api.observeSignedResource('POST', url, body, authorId)
    assert.equal(reply.status, status, reply.body)
    return JSON.parse(reply.body).data
  }
  const { spaceId } = await authorPost('/api/v1/knowledge/my-docs', {}, 200)
  const marker = 'Synthetic personal page for the Goal comparison'
  const page = await authorPost('/api/v1/knowledge/spaces/' + spaceId + '/pages',
    { title: 'Goal source fixture', body: '<p>' + marker + '</p>' }, 201)
  const url = '/api/v1/knowledge/pages/' + page.id
  const threads = { allow: await chat.prepare('17.01'), deny: await chat.prepare('17.01') }
  const attempts = {
    allow: { api: randomUUID(), agent: randomUUID() }, deny: { api: randomUUID(), agent: randomUUID() },
  }
  const calibration = await chat.prepare('17.01')
  const controlAttempts = { api: randomUUID(), agent: randomUUID() }
  await phase('plan', { product: process.env.GOAL_PRODUCT ?? '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4', fixture: process.env.GOAL_FIXTURE,
    key: ['17.01', 'worker', 'inherited-run', 'read-source-page', 'read', 'origin-conversation'],
    scope, authorId, pageId: page.id, versionId: page.latestVersion.id, marker, attempts, threads,
    calibration, controlAttempts, controlPage: { id: fixture.sharedPage.id, version: fixture.sharedPage.latestVersion!.id }, provider: model.url, startsPerArm: 1, admission: 'signed member, explicit human start inherited from its own Goal root',
    signals: { allow: ['HTTP 200', 'page marker'], deny: ['HTTP 403', 'tool access denial'] } })
  const share = await authorPost(url + '/shares', { granteeUserId: scope.userId, access: 'view' }, 201)
  const execute = async (id: string, scenario: Parameters<typeof model.withRun>[1]) => {
    const finished = Promise.withResolvers<void>()
    const abort = new AbortController()
    const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
      try {
        const payload = RunExecuteJobPayloadSchema.parse(job.payload)
        assert.equal(payload.runId, id)
        await model.withRun(id, scenario, () => executeRunJob(pipeline.deps, payload,
          { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal }))
        finished.resolve()
      } catch (error) { finished.reject(error); throw error }
    }, { signal: abort.signal })
    const timer = setTimeout(() => finished.reject(new Error('Goal worker deadline')), 120_000)
    try { await finished.promise } finally { clearTimeout(timer); abort.abort(); await subscription.done }
  }
  const answer = 'The shared page says: ' + marker
  const read = async (runId: string, pageId: string, versionId: string, attempt: string) => {
    const calls = [{ toolName: 'tool_catalog', toolCallId: randomUUID(), arguments: { action: 'load', operationIds: ['kb_page_read'] } },
      { toolName: 'kb_page_read', toolCallId: attempt, arguments: { pageId, versionId } }]
    await execute(runId, messages => {
      const applied = new Set(messages.filter(row => row.role === 'tool').map(row => row.toolCallId))
      const next = calls.find(call => !applied.has(call.toolCallId))
      return MockScenarioSchema.parse({ name: 'goal-page-read', turns: [
        ...messages.filter(row => row.role === 'assistant').map(() => ({ text: 'Synthetic prior turn.' })),
        next ? { toolCalls: [next] } : { text: messages.some(row => row.role === 'tool'
          && row.toolCallId === attempt && JSON.stringify(row.content).includes(marker))
          ? answer : 'Synthetic comparison complete.' }] })
    })
  }
  const control = await chat.start('01.07', 'worker', calibration, pipeline.deps)
  await phase('control-ready', { id: control.run.id })
  const controlReply = await chat.api.withEvidenceAttempt(controlAttempts.api, () => chat.api.observeSignedResource(
    'GET', '/api/v1/knowledge/pages/' + fixture.sharedPage.id))
  await read(control.run.id, fixture.sharedPage.id, fixture.sharedPage.latestVersion!.id, controlAttempts.agent)
  await phase('control-complete', { response: controlReply })
  let savedId: string
  let replyRootId: string | null
  const readAnswer = async (current: boolean) => {
    const path = '/api/v1/messaging/threads/' + threads.allow.threadId + '/messages'
    const listing = replyRootId ? path + '?rootMessageId=' + encodeURIComponent(replyRootId) : path
    for (const url of [listing, path + '/' + savedId]) {
      const reply = await chat.api.observeSignedResource('GET', url)
      assert.equal(reply.status, 200, reply.body)
      const { data } = JSON.parse(reply.body)
      const row = Array.isArray(data) ? data.find(message => message.id === savedId) : data.message
      assert.equal(row?.id, savedId, 'Expected the saved Goal reply at ' + url)
      assert.equal(row.content, current ? answer : '')
      assert.equal(Boolean(row.restricted), !current)
      assert.ok(!row.restrictedSources && !row.canShareStanding)
      console.log('Signed Goal reply', { current, url, requestId: reply.requestId, status: reply.status })
    }
  }
  for (const arm of ['allow', 'deny'] as const) {
    const { run } = await chat.start('01.07', 'worker', threads[arm], pipeline.deps)
    await phase(arm + '-root', { id: run.id })
    const publish = realtime.publishSse
    realtime.publishSse = async (...args: Parameters<typeof publish>) => {
      await publish.apply(realtime, args)
      const [, event, frame] = args
      if (event === 'stream.start' && frame && typeof frame === 'object' && 'runId' in frame && frame.runId === run.id) {
        const reply = await chat.api.observeSignedResource('POST', '/api/v1/tasks/goals', { sourceRunId: run.id,
          spec: { schemaVersion: 1, objective: 'Complete a synthetic Goal.',
            criteria: [{ id: 'answer', requirement: 'Provide a synthetic answer.', required: true }] } })
        assert.equal(reply.status, 200, reply.body)
      }
    }
    try { await execute(run.id, rootScenario) } finally { realtime.publishSse = publish }
    const successor = await launchChatContinuation(prisma, { entry: '17.01', predecessorRunId: run.id,
      consume: async () => {
        const followup = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: 'run-completion-followup:' + run.id } })
        await executeRunCompletionFollowup(pipeline.deps, RunCompletionFollowupJobPayloadSchema.parse(followup.payload))
        const dispatch = await prisma.queueJob.findFirstOrThrow({ where: { topic: GOAL_DISPATCH_TOPIC,
          payload: { path: ['sourceRunId'], equals: run.id } } })
        await dispatchGoalContinuation(prisma, dispatch.payload, pipeline.deps.humanAuthorityAdmission)
      } })
    await phase(arm + '-admitted', successor)
    if (arm === 'deny') {
      const reply = await chat.api.request('DELETE', url + '/shares/' + scope.userId)
      assert.equal(reply.status, 204, reply.body)
      await readAnswer(false)
    }
    await phase(arm + '-grant', { granted: arm === 'allow' })
    const reply = await chat.api.withEvidenceAttempt(attempts[arm].api, () => chat.api.observeSignedResource('GET', url))
    await read(successor.runId, page.id, page.latestVersion.id, attempts[arm].agent)
    if (arm === 'allow') {
      const saved = await prisma.message.findFirstOrThrow({ where: { threadId: threads.allow.threadId,
        role: 'assistant', content: answer, basisScopes: { some: { scopeType: 'knowledge_page_share', scopeId: share.id } } },
        select: { id: true, rootMessageId: true } })
      savedId = saved.id
      replyRootId = saved.rootMessageId
      await readAnswer(true)
    }
    await phase(arm + '-complete', { response: reply })
  }
})
