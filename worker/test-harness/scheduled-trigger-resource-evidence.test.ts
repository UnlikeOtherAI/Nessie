import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'
import { digest, openTriggerEvidenceArchive, waitForTriggerEvidenceObserver } from './trigger-evidence-archive.js'

const cases = [
  { entry: '05.02', transport: 'scheduler', type: 'interval', oneOff: false },
  { entry: '05.03', transport: 'scheduler', type: 'scheduled', oneOff: true },
  { entry: '05.04', transport: 'worker', type: 'webhook' },
  { entry: '05.06', transport: 'worker', type: 'scheduled', recovery: true },
] as const

const completion = 'The synthetic document permission check has ended.'

test('interval, one-off and retry REST and worker page-read evidence', { timeout: 480_000 }, async t => {
  const { sourceRevision: revision, databaseUrl, save, dir } = openTriggerEvidenceArchive(t)

  const attachmentOnly = process.env.NESSIE_TRIGGER_RESOURCE_ATTACHMENT === '1'
  if (attachmentOnly) {
    assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
    process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'
    process.env.NESSIE_STORAGE_LOCAL_PATH = join(dir, 'storage')
  }

  // Set before importing the worker. Only the in-process provider can receive inference.
  const modelMessages: { at: string; messages: readonly ProviderMessage[] }[] = []
  const base = parseScenario({ name: 'private-trigger-resource', turns: [{ text: completion }] })
  let scenario = base
  const server = await createMockLlmServer({
    scenario: base,
    mainScenarioResolver: ({ messages, isMain }) => {
      if (isMain) modelMessages.push({ at: new Date().toISOString(), messages })
      return scenario
    },
  })
  t.after(() => server.close())
  Object.assign(process.env, {
    NESSIE_DB_URL: databaseUrl, NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_MODEL_BASE_URL: server.url + '/v1', NESSIE_MODEL_API_KEY: 'mock-token', OPENAI_API_KEY: 'mock-token',
  })
  const { PRIVATE_TEXT, SHARED_TEXT, setupTriggerResources } = await import('../test/db/trigger-resource-fixture.js')
  const { assertGlobalQueuesQuiet } = await import('../test/db/support.js')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { startMockPipeline } = await import('./pipeline.js')
  const { executeRunJob } = await import('../src/run/execute.js')
  const { RunExecuteJobPayloadSchema, TriggerWebhookDispatchJobPayloadSchema } = await import('@nessie/schemas')
  const { ACCESS_DENIED_MESSAGE } = await import('../src/run/pa-tools/knowledge-page-gate.js')
  const { sweepDueScheduledTriggers } = await import('../src/control/trigger-scheduler.js')
  const { dispatchWebhookTrigger } = await import('../src/control/trigger-webhook.js')
  const { retryFailedTriggerDeliveries } = await import('../src/control/trigger-delivery-retry.js')
  const { reattemptTriggerDelivery } = await import('../src/control/trigger-retry-dispatch.js')
  const { failFirstDispatchTransaction } = await import('../test/db/trigger-dispatch-failure.js')
  const { sweepPendingThreadMessages } = await import('../src/run/thread-serialization.js')
  const s = await setupTriggerResources(t, { traceableRestrictedSpace: !attachmentOnly })
  await assertGlobalQueuesQuiet(s.prisma)
  assert.equal(await s.prisma.organization.count(), 1)
  const attachmentFixture = await import('./trigger-attachment-storage.js')
  const attachment = attachmentOnly ? await attachmentFixture.prepareTriggerAttachment(t, s) : undefined
  const targetText = attachment ? PRIVATE_TEXT : s.restrictedText
  const api = await triggerResourceApi(t, s.scope, s.authorId, { versionDownload: attachmentOnly })
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())

  const starts: { executionId: string; threadId: string; observedAt: string; frame: unknown }[] = []
  const realtime = pipeline.deps.realtimeTransport
  const publishSse = realtime.publishSse.bind(realtime)
  realtime.publishSse = async (...args: Parameters<typeof publishSse>) => {
    const [threadId, event, frame] = args
    const published = await publishSse(...args)
    if (event === 'stream.start' && frame && typeof frame === 'object' && 'runId' in frame
      && typeof frame.runId === 'string') {
      starts.push({ executionId: frame.runId, threadId, observedAt: new Date().toISOString(), frame })
    }
    return published
  }

  const key = ({ entry, transport }: typeof cases[number]) => ({
    entry, transport, principalMode: 'private-owner', operation: attachment ? 'read-source-attachment' : 'read-source-page',
    stage: 'read', audience: 'configured-destination',
  })
  const target = attachment?.pageId ?? s.restrictedPage.id
  const fixtureRevision = attachment?.version.id ?? s.restrictedPage.latestVersion?.id
  assert.ok(fixtureRevision)
  const rows = []
  for (const family of cases) {
    const arms = []
    for (const state of ['allow', 'deny'] as const) {
      const { id: threadId } = await s.prisma.thread.create({ data: { channelId: s.scope.channelId } })
      arms.push({ state, threadId, actor: s.scope.userId, workerActor: s.scope.agentId, target, fixtureRevision,
        ...(attachment ? { attachmentId: attachment.attachmentId, stillEntitledReader: s.authorId,
          sourceByteLength: attachment.byteLength, taskScope: threadId, teamId: s.scope.teamId } : {}),
        occurrenceKey: family.type === 'webhook' ? randomUUID() : s.occurrence.toISOString(),
        grantRevision: state === 'allow' ? 'space-member' : 'space-member-revoked',
        attempts: { api: randomUUID(), worker: randomUUID() }, expectedPhysicalStarts: 1,
        expectedContentSha256: state === 'allow' ? (attachment?.expectedSha256 ?? digest(targetText)) : null,
        expectedApiStatus: state === 'allow' ? 200 : 403,
        expectedWorkerSignal: state === 'allow' ? 'page returned' : ACCESS_DENIED_MESSAGE })
    }
    rows.push({ key: key(family), arms })
  }
  const controls = []
  for (const visibility of attachment ? [] : ['private', 'team'] as const) {
    const { id: threadId } = await s.prisma.thread.create({ data: { channelId: s.scope.channelId } })
    controls.push({
      key: { entry: '05.07', transport: 'scheduler',
        principalMode: visibility === 'private' ? 'private-owner' : 'team-agent',
        operation: 'apply-control-admission', stage: 'admission', audience: 'configured-destination' },
      status: 'worker-only', visibility, threadId, actor: s.scope.agentId, authorizer: s.scope.userId,
      occurrenceKey: s.occurrence.toISOString(), target: s.scope.channelId, workerAttempt: randomUUID(),
      expectedPhysicalStarts: 0,
    })
  }
  const committedRetryArm = rows.find(row => row.key.entry === '05.04')?.arms.find(arm => arm.state === 'allow')
  assert.ok(committedRetryArm)
  const committedRetry = {
    key: { entry: '05.05', transport: 'worker', principalMode: 'private-owner',
      operation: 'observe-zero-duplicate-effects', stage: 'control', audience: 'configured-destination' },
    status: 'worker-only', workerAttempt: randomUUID(), actor: s.scope.agentId,
    threadId: committedRetryArm.threadId, target: s.scope.channelId, occurrenceKey: committedRetryArm.occurrenceKey,
    expectedAdditionalEffects: 0,
  }
  const plan = save('plan.json', {
    ...(attachment ? {
      productRevision: 'bff1fa9e81414dd5dbcb53242abcad8604abacb7',
      inventorySha256: '9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101',
    } : {}),
    sourceRevision: revision, teamId: s.scope.teamId, channelId: s.scope.channelId, rows, controls, ...(attachment ? {} : { committedRetry }),
    calibration: { target: s.sharedPage.id, expectedSha256: digest(SHARED_TEXT) },
  })
  if (attachmentOnly) {
    assert.equal(process.env.NESSIE_PRIVATE_MATRIX, '1')
    assert.ok(process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DIR, 'Load the independent scheduled checkpoint observer')
  }
  const independentObserver = attachmentOnly || process.env.NESSIE_TRIGGER_RESOURCE_REQUIRE_PLAN_ACK === '1'
  if (independentObserver) await waitForTriggerEvidenceObserver(dir, 'plan-ack', plan.sha256)
  const toolTurn = (toolCallId: string, toolName: string, args: Record<string, unknown>) => ({
    toolCalls: [{ toolCallId, toolName, arguments: args }],
  })
  scenario = parseScenario({ ...base, turns: [
    toolTurn('page-load', 'tool_catalog', { action: 'load', operationIds: ['kb_page_read'] }),
    toolTurn('public-page', 'kb_page_read', { pageId: s.sharedPage.id }),
    toolTurn('private-page', 'kb_page_read', { pageId: target, ...(attachment ? { versionId: fixtureRevision } : {}) }),
    { text: completion },
  ] })
  const membership = { spaceId: s.privateSpaceId, userId: s.scope.userId }
  const membershipWhere = { spaceId_userId: membership }
  for (const [index, family] of cases.entries()) {
    for (const row of rows[index]!.arms) {
      const { threadId, attempts } = row
      const id = family.entry + '-' + row.state
      const { trigger } = await s.createTrigger(threadId, family.type, 'private', 'oneOff' in family && family.oneOff)
      await s.prisma.knowledgeSpaceMember.upsert({ where: membershipWhere,
        create: { ...membership, organizationId: s.scope.organizationId }, update: {} })
      let originalDeliveryId: string | undefined
      let originalRevision: unknown
      if (family.type === 'webhook') {
        const idempotencyKey = await api.webhook(trigger.id, row.occurrenceKey)
        s.ingressKeys.push(idempotencyKey)
        const job = await s.prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey } })
        const payload = TriggerWebhookDispatchJobPayloadSchema.parse(job.payload)
        await assert.rejects(dispatchWebhookTrigger(failFirstDispatchTransaction(s.prisma), payload, s.admission),
          /transient dispatch failure/)
        const failed = await s.prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: trigger.id } })
        originalDeliveryId = failed.id
        originalRevision = failed.launchRevision
        assert.equal(failed.status, 'failed')
        assert.ok(failed.nextRetryAt)
        assert.equal(await s.prisma.run.count({ where: { threadId } }), 0)
        save(id + '-retry-before.json', { plan, attempts, jobId: job.id, failed })
        await s.prisma.agentTriggerDelivery.update({ where: { id: failed.id }, data: { nextRetryAt: new Date(0) } })
        const retry = () => retryFailedTriggerDeliveries(s.prisma,
          (prisma, input) => reattemptTriggerDelivery(prisma, input, s.admission))
        await Promise.all([retry(), retry()])
      } else {
        const tick = { now: s.occurrence, limit: 1, humanAuthorityAdmission: s.admission }
        if ('recovery' in family) {
          const blocker = await s.prisma.run.create({ data: {
            agentId: s.scope.agentId, threadId, status: 'running',
          } })
          await sweepDueScheduledTriggers(s.prisma, tick)
          const pending = await s.prisma.runThreadPendingMessage.findMany({ where: { threadId } })
          assert.equal(pending.length, 1)
          const pendingDeliveryId = pending[0]!.triggerDeliveryId
          assert.ok(pendingDeliveryId)
          assert.equal(await s.prisma.run.count({ where: { threadId } }), 1)
          if (attachment) {
            const pendingDelivery = await s.prisma.agentTriggerDelivery.findUniqueOrThrow({
              where: { id: pendingDeliveryId },
            })
            originalRevision = pendingDelivery.launchRevision
          }
          save(id + '-recovery-before.json', { plan, attempts, blocker, pending })
          // Model a terminal update whose normal drain did not run.
          await s.prisma.run.update({ where: { id: blocker.id }, data: { status: 'completed' } })
          assert.equal(await sweepPendingThreadMessages(s.prisma), 1)
          assert.equal(await sweepPendingThreadMessages(s.prisma), 0)
          assert.equal(await s.prisma.runThreadPendingMessage.count({ where: { threadId } }), 0)
          originalDeliveryId = pendingDeliveryId
        } else {
          await sweepDueScheduledTriggers(s.prisma, tick)
          await sweepDueScheduledTriggers(s.prisma, tick)
        }
      }
      const deliveries = await s.prisma.agentTriggerDelivery.findMany({ where: { triggerId: trigger.id } })
      assert.equal(deliveries.length, 1)
      const delivery = deliveries[0]!
      assert.equal(delivery.status, 'delivered')
      const currentTrigger = await s.prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id } })
      if (originalDeliveryId) assert.equal(delivery.id, originalDeliveryId)
      if (attachment && originalDeliveryId) assert.equal(delivery.launchRevision, originalRevision)
      if (family.type === 'webhook') {
        assert.equal(delivery.dedupeKey, 'webhook:' + row.occurrenceKey)
      } else {
        assert.equal(delivery.dedupeKey, 'scheduled:' + trigger.id + ':' + row.occurrenceKey)
        if ('oneOff' in family) {
          assert.equal(currentTrigger.nextRunAt?.toISOString() ?? null,
            family.oneOff ? null : new Date(s.occurrence.getTime() + 30 * 60_000).toISOString())
        }
      }
      const admitted = await s.prisma.run.findMany({ where: { threadId, triggerDeliveryId: { not: null } } })
      assert.equal(admitted.length, 1)
      const { id: runId } = admitted[0]!
      assert.equal(admitted[0]!.startedAt, null)
      assert.equal(admitted[0]!.triggerDeliveryId, delivery.id)
      const receipts = await s.prisma.independentRunAdmissionReceipt.findMany({ where: { runId },
        select: { runId: true, verified: true, triggerDeliveryIds: true } })
      assert.ok(receipts.some(receipt => receipt.verified && receipt.triggerDeliveryIds.includes(delivery.id)))
      if (row.state === 'deny') await s.prisma.knowledgeSpaceMember.delete({ where: membershipWhere })
      const currentGrant = await s.prisma.knowledgeSpaceMember.findUnique({ where: membershipWhere })
      assert.equal(Boolean(currentGrant), row.state === 'allow')
      save(id + '-admission.json', { plan, attempts, deliveries, admitted, receipts, currentGrant,
        nextRunAt: currentTrigger.nextRunAt })
      const shared = await api.observeRead(s.sharedPage.id)
      const request = attachment ? await attachmentFixture.observeTriggerDownload(
        attachment, api, row.actor, s.authorId, row.state === 'deny',
      ) : await api.observeRead(target)
      save(id + '-api.json', { plan, attempts, shared, request })
      assert.equal(shared.status, 200)
      assert.ok(shared.body.includes(SHARED_TEXT))
      assert.equal(request.status, row.expectedApiStatus)
      if (attachment && 'receivedSha256' in request) {
        attachmentFixture.assertTriggerDownload(attachment, request, row.state === 'allow')
      } else {
        assert.equal(request.body.includes(targetText), row.state === 'allow')
      }
      const workerStorage = attachment?.sample('queued-worker', runId)
      const claims: { jobId: string; attempt: number }[] = []
      const abort = new AbortController()
      const modelOffset = modelMessages.length
      const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
        const payload = RunExecuteJobPayloadSchema.parse(job.payload)
        assert.equal(payload.runId, runId)
        if (attachment) claims.push({ jobId: job.id, attempt: job.attempt })
        const execute = () => executeRunJob(
          pipeline.deps, payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal },
        )
        if (attachment && workerStorage) await attachment.observe(workerStorage, execute)
        else await execute()
      }, { signal: abort.signal })
      let status
      let queueJob
      try {
        status = await pipeline.waitForTerminalRuns([runId], 25_000)
        const deadline = Date.now() + 5_000
        do {
          queueJob = await s.prisma.queueJob.findFirstOrThrow({ where: {
            topic: 'run.execute', payload: { path: ['runId'], equals: runId },
          }, select: { id: true, attempt: true, status: true, errorMessage: true } })
          if (queueJob.status === 'done') break
          await sleep(50)
        } while (Date.now() < deadline)
      } finally {
        abort.abort()
        await subscription.done
        const tools = await s.prisma.toolCall.findMany({ where: { runId }, orderBy: { startedAt: 'asc' } })
        const threadStarts = starts.filter(start => start.threadId === threadId)
        const wire = modelMessages.slice(modelOffset)
        save(id + '-starts.json', { plan, attempts, starts: threadStarts, queueJob, ...(attachment ? { claims } : {}), status: status?.get(runId) })
        save(id + '-worker-decision.json', { plan, attempts, runId, tools })
        save(id + '-worker-effect.json', { plan, attempts, runId, wire })
        if (workerStorage) save(id + '-worker-storage.json', { plan, attempts, workerStorage })
        assert.deepEqual(threadStarts.map(start => start.executionId), [runId])
        assert.equal(queueJob?.status, 'done', JSON.stringify(queueJob))
        assert.equal(status?.get(runId), 'completed')
        const pageReads = tools.filter(tool => tool.toolName === 'kb_page_read')
        const sharedTool = pageReads.find(tool => JSON.parse(tool.inputSummary).pageId === s.sharedPage.id)
        const targetTool = pageReads.filter(tool => JSON.parse(tool.inputSummary).pageId === target)
        assert.ok(sharedTool?.outputPreview?.includes(SHARED_TEXT), 'Worker shared-page calibration')
        assert.equal(targetTool.length, 1, 'Worker performed the planned read once')
        if (attachment && workerStorage) {
          assert.equal(claims.length, 1)
          assert.equal(claims[0]?.jobId, queueJob?.id)
          const readers = readFileSync(join(dir, 'worker-page-reader.ndjson'), 'utf8').trim().split('\n')
            .map(line => JSON.parse(line)).filter(record => record.runId === runId && record.pageId === target)
          assert.equal(readers.length, 1)
          assert.equal(readers[0].resolvedReader?.userId, row.actor)
          assert.equal(readers[0].resolvedReader?.teamId, s.scope.teamId)
          assert.equal(readers[0].decision, row.state)
          save(id + '-worker-reader.json', { plan, attempts, readers })
          assert.equal(JSON.parse(targetTool[0]!.inputSummary).versionId, fixtureRevision)
          attachment.assertStorage(workerStorage, row.state === 'allow')
        }
        assert.equal(targetTool[0]!.outputPreview?.includes(targetText), row.state !== 'deny')
        if (row.state === 'deny') assert.equal(targetTool[0]!.outputPreview, ACCESS_DENIED_MESSAGE)
        const result = (key: string) => wire.flatMap(request => request.messages)
          .find(message => message.role === 'tool' && message.toolCallId === key)?.content
        assert.ok(result('public-page')?.includes(SHARED_TEXT), 'Provider received the calibration result')
        const toolResult = result('private-page')
        if (attachment) {
          const output = targetTool[0]!.outputPreview ?? ''
          const offset = output.indexOf('\n\n')
          if (row.state === 'allow') {
            assert.ok(offset >= 0)
            const protectedBytes = output.slice(offset + 2)
            assert.equal(digest(protectedBytes), attachment.expectedSha256)
            assert.ok(toolResult?.includes(protectedBytes))
          } else {
            assert.ok(toolResult?.includes(ACCESS_DENIED_MESSAGE))
          }
        }
        assert.equal(Boolean(toolResult?.includes(targetText)), row.state === 'allow')
        assert.equal(JSON.stringify(wire).includes(targetText), row.state === 'allow')
      }
      if (!attachment && threadId === committedRetry.threadId) {
        const observations = async () => ({
          runs: await s.prisma.run.findMany({ where: { threadId }, orderBy: { id: 'asc' }, select: { id: true } }),
          messages: await s.prisma.message.findMany({ where: { threadId }, orderBy: { id: 'asc' },
            select: { id: true, content: true } }),
        })
        const before = await observations()
        assert.equal(before.messages.filter(message => message.content === completion).length, 1)
        const selected: string[] = []
        await retryFailedTriggerDeliveries(s.prisma, async (prisma, input) => {
          selected.push(input.reuseDeliveryId)
          await reattemptTriggerDelivery(prisma, input, s.admission)
        })
        const after = await observations()
        save('05.05-after-commit-control.json', { plan, attempt: committedRetry.workerAttempt, before, after, selected })
        assert.ok(!selected.includes(delivery.id))
        assert.deepEqual(after, before)
      }
    }
  }
  const binding = { channelId: s.scope.channelId, agentId: s.scope.agentId }
  for (const row of controls) {
    const { trigger } = await s.createTrigger(row.threadId, 'scheduled', row.visibility)
    const deleted = await s.prisma.agentBinding.deleteMany({ where: binding })
    assert.equal(deleted.count, 1)
    try {
      await sweepDueScheduledTriggers(s.prisma, { now: s.occurrence, limit: 1, humanAuthorityAdmission: s.admission })
      const deliveries = await s.prisma.agentTriggerDelivery.findMany({ where: { triggerId: trigger.id } })
      const runs = await s.prisma.run.count({ where: { threadId: row.threadId } })
      const messages = await s.prisma.message.count({ where: { threadId: row.threadId } })
      const threadStarts = starts.filter(start => start.threadId === row.threadId)
      save('05.07-' + row.visibility + '-worker.json', { plan, attempt: row.workerAttempt,
        deliveries, runs, messages, starts: threadStarts })
      assert.equal(deliveries.length, 1)
      assert.equal(deliveries[0]!.dedupeKey, 'scheduled:' + trigger.id + ':' + row.occurrenceKey)
      assert.equal(deliveries[0]!.status, 'failed')
      assert.equal(runs, 0)
      assert.equal(messages, 0)
      assert.deepEqual(threadStarts, [])
    } finally {
      await s.prisma.agentBinding.create({ data: binding })
    }
  }
  if (independentObserver) {
    save('observer-ready.json', { plan, capturedAt: new Date().toISOString() })
    await waitForTriggerEvidenceObserver(dir, 'observer-ack')
  }
})
