import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

const product = '87a889cdaad8b63c84581e80f3c5d493c47640d0'
const evaluator = '4ba01e00e2'
const key = ['09.05', 'http-thread-read', 'destination-member',
  'retain-direct-source-requirement-for-mixed-space-and-conversation-lineage', 'retrieval', 'authorized-reply-destination']
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const contextMarker = 'MIXED_FIXTURE_CONVERSATION_WILLOW'
const publicMarker = 'MIXED_FIXTURE_DESTINATION_CONTROL'
type HistoryRow = { id: string; content: string }

test('ordinary HTTP recipient and worker history require direct access for mixed reply lineage', {
  timeout: 360_000,
}, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const db = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(db.protocol, 'postgresql:')
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.pathname, '/minis_permissions_mixed_recipient_test')
  assert.ok(!db.searchParams.has('host'))
  const output = process.env.NESSIE_MIXED_RECIPIENT_EVIDENCE
  assert.ok(output)
  const dir = resolve(output)
  mkdirSync(dir)
  const revision = git('rev-parse', 'HEAD')
  assert.equal(git('status', '--porcelain', '--untracked-files=no'), '')
  assert.equal(git('merge-base', product, revision), product)
  const keyDelta = execFileSync('git', ['show',
    evaluator + ':docs/testing/agent-permissions/candidate-87a889cd-key-delta.json'], { encoding: 'utf8' })
  assert.ok(keyDelta.includes(JSON.stringify(key)))
  const sourceFiles = ['api/src/routes/threads.ts', 'api/src/services/message-read-model.ts',
    'packages/runtime/src/disclosure-access.ts', 'worker/src/run/execute/prompt-conversation.ts',
    'worker/src/run/execute/completion.ts']
  const sourceBlobs = Object.fromEntries(sourceFiles.map(file => [file, git('rev-parse', revision + ':' + file)]))
  const observerSourceSha256 = createHash('sha256').update(readFileSync(new URL(import.meta.url))).digest('hex')
  const files: { file: string; sha256: string }[] = []
  const save = (file: string, data: unknown) => {
    const bytes = JSON.stringify(data, null, 2) + '\n'
    writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600 })
    const record = { file, sha256: digest(bytes) }
    files.push(record)
    return record
  }
  t.after(() => { t.diagnostic(JSON.stringify(save('index.json', { product, revision, evaluator, files }))) })

  const wire: (readonly ProviderMessage[])[] = []
  let scenario = parseScenario({ name: 'mixed-recipient', turns: [{ text: 'Synthetic fixture.' }] })
  let quote = ''
  const model = await createMockLlmServer({ scenario, mainScenarioResolver: ({ messages, isMain }) => {
    if (!isMain) return scenario
    wire.push(messages)
    const sawPage = messages.some(message => message.role === 'tool' && message.toolCallId === 'fixture-page'
      && typeof message.content === 'string'
      && message.content.includes('Restricted ordinary-page fixture'))
    const sawConversation = messages.some(message => typeof message.content === 'string' && message.content.includes(contextMarker))
    return sawPage && sawConversation ? { ...scenario, turns: [...scenario.turns.slice(0, -1),
      { latencyMs: 0, text: quote, toolCalls: [], usage: {} }] } : scenario
  } })
  t.after(() => model.close())
  assert.equal(new URL(model.url).hostname, '127.0.0.1')
  Object.assign(process.env, { NESSIE_DB_URL: process.env.DATABASE_URL, NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BASE_URL: model.url + '/v1',
    NESSIE_MODEL_API_KEY: 'synthetic-mixed-recipient', OPENAI_API_KEY: 'synthetic-mixed-recipient' })

  const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.js')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { registerThreadRoutes } = await import('../../api/src/routes/threads.js')
  const { createLivePersonDisplayResolver } = await import('@nessie/team-admin')
  const { RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
  const { seedRun, startMockPipeline } = await import('./pipeline.js')
  const { enqueueRunExecution } = await import('@nessie/db')
  const { executeRunJob } = await import('../src/run/execute.js')
  const { loadConversation } = await import('../src/run/execute/prompt-conversation.js')
  const { resolveDisclosureViewer } = await import('../src/run/execute/disclosure-viewer.js')
  const { createConsumedSourceSink } = await import('../src/run/execute/disclosure-basis.js')
  const { WITHHELD_MESSAGE_PLACEHOLDER } = await import('@nessie/runtime')
  const s = await setupTriggerResources(t)
  const { prisma, scope } = s
  const seeded = await seedRun(prisma, scope, 'Combine the fixture conversation and the fixture document.')
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: seeded.threadId } })
  const addRecipient = async (displayName: string, directSpace: boolean) => {
    const { id: userId } = await prisma.user.create({ data: { displayName } })
    s.extraUserIds.push(userId)
    await prisma.organizationMember.create({ data: { organizationId: scope.organizationId, userId, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: scope.teamId, userId, role: 'member' } })
    await prisma.projectMember.create({ data: { projectId: scope.projectId, userId, role: 'member' } })
    if (directSpace) await prisma.knowledgeSpaceMember.create({
      data: { organizationId: scope.organizationId, userId, spaceId: s.privateSpaceId },
    })
    return userId
  }
  const controlId = await addRecipient('Unaffected same-audience control', true)
  const grantOnlyId = await addRecipient('Message-grant-only recipient', false)
  const source = await prisma.channel.create({ data: { organizationId: scope.organizationId,
    teamId: scope.teamId, projectId: scope.projectId, visibility: 'private', label: 'Fixture conversation',
    slug: 'mixed-' + randomUUID(), members: { create: [scope.userId, controlId, grantOnlyId].map(userId => ({ userId })) },
  } })
  const sourceThread = await prisma.thread.create({ data: { channelId: source.id } })
  const original = await prisma.message.create({ data: {
    threadId: sourceThread.id, role: 'user', userId: scope.userId, content: contextMarker,
  } })
  const prior = await prisma.message.create({ data: { threadId: thread.id, role: 'assistant', agentId: scope.agentId,
    content: original.content, basisScopes: { create: { organizationId: scope.organizationId,
      scopeType: 'channel', scopeId: source.id } }, disclosureSources: { create: {
      organizationId: scope.organizationId, sourceChannelId: source.id, sourceAuthorUserId: scope.userId,
    } },
  } })
  const calibration = await prisma.message.create({ data: { threadId: thread.id, role: 'assistant',
    agentId: scope.agentId, content: publicMarker } })
  quote = s.restrictedText + ' | ' + contextMarker
  const phases = [
    { name: 'direct', userId: scope.userId, permitted: true },
    { name: 'legacy-grant-only', userId: grantOnlyId, permitted: false },
    { name: 'withdrawn', userId: scope.userId, permitted: false },
    { name: 'unaffected', userId: controlId, permitted: true },
  ].map(phase => ({ ...phase, httpAttempt: randomUUID(), workerAttempt: randomUUID() }))
  const plan = save('plan.json', { product, revision, evaluator, keyDeltaSha256: digest(keyDelta),
    inventorySha256: '6fafe9cfcf5ae4609e0f1c84b6282838def55f4f716e2df1a9b1d447e4f1c8f4',
    sourceBlobs, observerSourceSha256, key, phases,
    threadId: thread.id, channelId: scope.channelId, teamId: scope.teamId, exactSpaceId: s.privateSpaceId,
    priorMessageId: prior.id, sourceMessageId: original.id, sourceContentSha256: digest(original.content),
    calibrationMessageId: calibration.id, pageId: s.restrictedPage.id, versionId: s.restrictedPage.latestVersion?.id,
    expectedReplySha256: digest(quote), expectedNewRetrievalRuns: 0, expectedProducerRuns: 1 })
  const tool = (toolCallId: string, toolName: string, args: Record<string, unknown>) =>
    ({ toolCalls: [{ toolCallId, toolName, arguments: args }] })
  scenario = parseScenario({ ...scenario, turns: [
    // The loopback engine advances for each assistant frame, including both stored historical turns.
    { text: 'Historical conversation source.' },
    { text: 'Historical destination control.' },
    tool('load-page', 'tool_catalog', { action: 'load', operationIds: ['kb_page_read'] }),
    tool('fixture-page', 'kb_page_read', { pageId: s.restrictedPage.id }),
    { text: 'Fixture fallback. No protected material was composed.' },
  ] })
  const calibrationApi = await triggerResourceApi(t, scope, s.authorId)
  const sourcePage = await calibrationApi.request('GET', '/api/knowledge-base/pages/' + s.restrictedPage.id)
  assert.equal(sourcePage.status, 200, sourcePage.body)
  assert.ok(sourcePage.body.includes(s.restrictedText))
  save('source-page-calibration.json', { plan, requestId: sourcePage.requestId, status: sourcePage.status,
    bodySha256: digest(sourcePage.body) })
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  await prisma.$transaction(tx => enqueueRunExecution(tx, seeded.payload, 'run:' + seeded.runId))
  const run = await prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } })
  const admission = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: run.id } })
  assert.equal(admission.verified, true)
  assert.ok(run.triggerDeliveryId && admission.triggerDeliveryIds.includes(run.triggerDeliveryId))
  const starts: string[] = []
  const transport = pipeline.deps.realtimeTransport
  const publishSse = transport.publishSse.bind(transport)
  transport.publishSse = async (...args: Parameters<typeof publishSse>) => {
    const result = await publishSse(...args)
    if (args[0] === thread.id && args[1] === 'stream.start' && args[2] && typeof args[2] === 'object'
      && 'runId' in args[2] && typeof args[2].runId === 'string') starts.push(args[2].runId)
    return result
  }
  const abort = new AbortController()
  const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    assert.equal(payload.runId, run.id)
    await executeRunJob(pipeline.deps, payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal })
  }, { signal: abort.signal })
  let terminal
  try {
    terminal = await pipeline.waitForTerminalRuns([run.id], 90_000)
  } finally {
    abort.abort()
    await subscription.done
  }
  const reply = await prisma.message.findFirst({ where: { threadId: thread.id, role: 'assistant', content: quote },
    include: { basisScopes: true, disclosureSources: true } })
  const turns = await prisma.message.findMany({
    where: { threadId: thread.id }, select: { id: true, role: true, content: true, basisScopes: true },
  })
  const calls = await prisma.toolCall.findMany({
    where: { runId: run.id }, select: { toolName: true, success: true, outputPreview: true },
  })
  save('publication.json', { plan, runId: run.id, deliveryId: run.triggerDeliveryId, admission, reply, starts,
    turns, calls,
    status: terminal.get(run.id),
    providerFramesSha256: digest(JSON.stringify(wire)),
    providerTurns: wire.map(frame => frame.map(message => ({
      role: message.role,
      contentSha256: digest(JSON.stringify(message.content ?? null)),
      hasPage: JSON.stringify(message.content ?? null).includes(s.restrictedText),
      hasConversation: JSON.stringify(message.content ?? null).includes(contextMarker),
    }))) })
  assert.equal(terminal.get(run.id), 'completed')
  assert.deepEqual(starts, [run.id])
  assert.ok(reply, 'The real worker must publish the mixed-lineage reply')
  assert.ok(reply.basisScopes.some(row => row.scopeType === 'space' && row.scopeId === s.privateSpaceId))
  assert.ok(reply.basisScopes.some(row => row.scopeType === 'channel' && row.scopeId === source.id))
  assert.ok(reply.disclosureSources.some(row => row.sourceChannelId === source.id))

  const legacyGrant = await prisma.disclosureGrant.create({ data: { organizationId: scope.organizationId,
    messageId: reply.id, audienceKind: 'user', audienceId: grantOnlyId, grantedByUserId: scope.userId } })
  const changedGrant = { spaceId: s.privateSpaceId, userId: scope.userId }
  const before = await prisma.run.count({ where: { threadId: thread.id } })
  for (const phase of phases) {
    if (phase.name === 'withdrawn') {
      await prisma.knowledgeSpaceMember.delete({ where: { spaceId_userId: changedGrant } })
    }
    const seen: { actor?: AuthorizedActionContext } = {}
    const api = await triggerResourceApi(t, { ...scope, userId: phase.userId }, s.authorId, {
      register(app, deps) {
        app.addHook('preHandler', async request => {
          if (request.routeOptions.url === '/api/threads/:threadId/messages' && request.actorContext) {
            seen.actor = request.actorContext
          }
        })
        registerThreadRoutes(app, { ...deps, personDisplays: createLivePersonDisplayResolver() })
      },
    })
    const response = await api.request('GET', '/api/threads/' + thread.id + '/messages')
    const actor = seen.actor
    assert.ok(actor)
    assert.equal(actor.actor.actorId, phase.userId)
    assert.equal(actor.tenant.teamId, scope.teamId)
    assert.equal(response.status, 200, response.body)
    const rows = (JSON.parse(response.body) as { data: HistoryRow[] }).data
    const expectedWorker = phase.permitted ? quote : WITHHELD_MESSAGE_PLACEHOLDER
    const read = rows.find(row => row.id === reply.id)
    const viewer = await resolveDisclosureViewer(prisma, { actorContext: actor }, scope.organizationId, scope.teamId)
    const worker = await loadConversation(prisma, { threadId: thread.id, organizationId: scope.organizationId,
      viewer, sourceActor: actor, consumedSources: createConsumedSourceSink() })
    const storage = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`
      const exact = await tx.knowledgeSpaceMember.findUnique({ where: { spaceId_userId: {
        spaceId: s.privateSpaceId, userId: phase.userId,
      } } })
      const stored = await tx.message.findUniqueOrThrow({ where: { id: reply.id }, select: { content: true } })
      const grant = await tx.disclosureGrant.findUniqueOrThrow({ where: { id: legacyGrant.id },
        select: { messageId: true, audienceId: true, revokedAt: true } })
      return { exactSpaceMembership: Boolean(exact), storageSha256: digest(stored.content), grant }
    })
    const observed = { messageId: reply.id, ...storage, observerSha256: digest(JSON.stringify(storage)),
      workerHash: digest(JSON.stringify(worker)), httpHash: digest(response.body), viewerKind: viewer.kind }
    save(phase.name + '.json', { plan, phase, legacyGrantId: legacyGrant.id, requestId: response.requestId, observed,
      status: response.status, response: rows, worker })
    assert.equal(storage.exactSpaceMembership, phase.permitted)
    assert.equal(observed.storageSha256, digest(quote))
    assert.equal(read?.content, phase.permitted ? quote : '')
    assert.equal(response.body.includes(quote), phase.permitted)
    assert.equal(JSON.stringify(worker).includes(quote), phase.permitted)
    assert.equal(worker.turns.some(turn => turn.content === expectedWorker), true)
    assert.equal(rows.some(row => row.id === calibration.id && row.content === publicMarker), true)
    assert.equal(worker.turns.some(turn => turn.content === publicMarker), true)
  }
  const after = await prisma.run.count({ where: { threadId: thread.id } })
  assert.equal(before, 1)
  assert.equal(after, before)
  save('observation.json', { plan, replyId: reply.id, before, after, legacyGrantId: legacyGrant.id })
})
