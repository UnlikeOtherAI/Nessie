import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseScenario } from '@nessie/mock-llm'
import { startRunScopedMockProvider } from './run-scoped-mock-provider.js'
import { prepareOwnerlessPageProbe } from './ownerless-page-evidence.js'
import type { ProviderMessage } from '@nessie/runtime'
import { runPermissionBatch } from '../../scripts/agent-permissions/run-permission-batch.mjs'
import { digest, openTriggerEvidenceArchive, waitForTriggerEvidenceObserver } from './trigger-evidence-archive.js'

type Probe = {
  operation: string; toolName: string; args: Record<string, unknown>; expected?: { resourceId: string; sentinel?: string; contentSha256?: string; versionId?: string;
    deniedHttpStatus?: number; workerRefusal?: string; workerAbsence?: string };
  api: () => Promise<unknown>; worker: (output: string, provider: string) => unknown;
}
type Entry = { key: string[] }
type ProductSelection = { sourceRevision: string; inventorySha256: string; cases: Entry[] }
const baseline = JSON.parse(readFileSync(new URL(
  '../../docs/testing/agent-permissions/bff1fa9e-private-owner-bulk-tranche.json', import.meta.url,
), 'utf8')) as { cases: Entry[]; plannedCapacity: number }
const ownerlessSelection = JSON.parse(readFileSync(new URL(
  '../../docs/testing/agent-permissions/bff1fa9e-ownerless-next-tranche.json', import.meta.url,
), 'utf8')) as { sourceRevision: string; candidateSelectionSha256: string; cases: Entry[] }
const ownerlessEnabled = process.env.NESSIE_PRIVATE_BULK_OWNERLESS === '1'
const ownerlessCases = ownerlessEnabled ? ownerlessSelection.cases : []
const pendingEnabled = process.env.NESSIE_PRIVATE_BULK_PENDING === '1'
const pendingCases = pendingEnabled ? ['read-conversation', 'read-source-page', 'read-source-attachment'].map(operation => ({
  key: ['16.06', 'worker', 'private-owner', operation, 'read', 'configured-destination'],
})) : []
const additional = [...ownerlessCases, ...pendingCases]
const ownerlessEntries = new Set(ownerlessCases.map(row => row.key[0]))
const cases = [...baseline.cases, ...additional]
const plannedCapacity = baseline.plannedCapacity + additional.length
const readProductSelection = () => {
  const path = process.env.NESSIE_PRIVATE_BULK_PRODUCT_SELECTION
  if (!path) return null
  const bytes = readFileSync(path, 'utf8')
  const selectionSha256 = digest(bytes)
  assert.equal(selectionSha256, process.env.NESSIE_PRIVATE_BULK_PRODUCT_SELECTION_SHA256)
  const selection = JSON.parse(bytes) as ProductSelection
  assert.match(selection.sourceRevision, /^[a-f0-9]{40}$/)
  assert.match(selection.inventorySha256, /^[a-f0-9]{64}$/)
  const keys = (rows: Entry[]) => rows.map(row => JSON.stringify(row.key)).sort()
  assert.deepEqual(keys(selection.cases), keys(cases), 'Use the exact independently selected full keys')
  return { productRevision: selection.sourceRevision, inventorySha256: selection.inventorySha256, selectionSha256 }
}

function meter(limit: number) {
  let active = 0
  let peak = 0
  const waiting: (() => void)[] = []
  return {
    get peak() { return peak },
    async run<T>(work: () => Promise<T>) {
      if (active >= limit) await new Promise<void>(resolve => { waiting.push(resolve) })
      else active++
      peak = Math.max(peak, active)
      try { return await work() } finally {
        const next = waiting.shift()
        if (next) next()
        else active--
      }
    },
  }
}

test('private Trigger permissions across ' + plannedCapacity + ' frozen keys', { timeout: 1_260_000 }, async t => {
  const { sourceRevision, databaseUrl, save, dir } = openTriggerEvidenceArchive(t)
  const productSelection = readProductSelection()
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  assert.equal(new Set(cases.map(row => row.key.join('|'))).size, plannedCapacity)
  if (ownerlessEnabled) assert.equal(ownerlessCases.length, 3)
  const entries = [...new Set(cases.map(item => item.key[0]!))]
  assert.equal(entries.length, pendingEnabled ? 10 : 9)
  for (const entry of entries) {
    const operations = cases.filter(item => item.key[0] === entry).map(item => item.key[3])
    assert.equal(new Set(operations).size, ownerlessEntries.has(entry) ? 7 : entry === '16.06' ? 3 : 6)
  }
  const base = parseScenario({ name: 'private-trigger-bulk', turns: [{ text: 'Synthetic permission check complete.' }] })
  const model = await startRunScopedMockProvider(t, base)
  Object.assign(process.env, {
    NESSIE_DB_URL: databaseUrl, NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_MODEL_BASE_URL: model.url + '/v1', NESSIE_MODEL_API_KEY: 'mock-token', OPENAI_API_KEY: 'mock-token',
    NESSIE_STORAGE_PROVIDER: 'filesystem', NESSIE_STORAGE_LOCAL_PATH: join(dir, 'storage'),
  })
  const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.js')
  const { assertGlobalQueuesQuiet } = await import('../test/db/support.js')
  const { createNativeKnowledgeProvider } = await import('@nessie/knowledge')
  const { createServerContext } = await import('../../api/src/lib/server-context.js')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
  const { startMockPipeline } = await import('./pipeline.js')
  const { executeRunJob } = await import('../src/run/execute.js')
  const { ACCESS_DENIED_MESSAGE } = await import('../src/run/pa-tools/knowledge-page-gate.js')
  const { prepareTriggerAttachment, observeTriggerDownload, assertTriggerDownload } =
    await import('./trigger-attachment-storage.js')
  const { prepareTriggerCollectionObservations } = await import('./trigger-collection-observations.js')
  const { createSignedDirectAgentFixture } = await import('./signed-direct-agent-fixture.js')
  const { fireBulkTrigger } = await import('./private-trigger-bulk-lanes.js')
  const s = await setupTriggerResources(t)
  await assertGlobalQueuesQuiet(s.prisma)
  assert.equal(await s.prisma.organization.count(), 1)
  const { prisma, scope, authorId } = s
  const { organizationId, teamId, projectId, userId } = scope
  const tenant = { organizationId, teamId, projectId }
  await prisma.projectMember.create({ data: { projectId, userId: authorId, role: 'member' } })
  const apiServer = createServerContext()
  t.after(() => apiServer.disconnectPrismaClient())
  const signed = await createSignedDirectAgentFixture(t, s)
  const fixtureAttachments = new Map<string, Buffer>()
  const documents = createNativeKnowledgeProvider(prisma, {
    async readMarkdownAttachment(id, org) {
      const bytes = org === organizationId ? fixtureAttachments.get(id) : undefined
      return bytes ? Readable.from([bytes]) : null
    },
  })
  const httpMeter = meter(60)
  const workerConcurrency = Number(process.env.NESSIE_TRIGGER_BULK_WORKER_CONCURRENCY ?? '3')
  assert.ok(Number.isInteger(workerConcurrency) && workerConcurrency >= 1 && workerConcurrency <= 8)
  const workerMeter = meter(workerConcurrency)
  const activeHttp = new Set<string>()
  let peakHttpRequests = 0
  let measureHttp = false
  const requireObserver = process.env.NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER === '1'
  if (productSelection) assert.ok(requireObserver, 'A product acceptance replay needs independent observers')
  const arms = []
  for (const lane of requireObserver ? ['calibration', ...entries] : entries) {
    const calibration = lane === 'calibration'
    const entry = calibration ? '06.01' : lane
    for (const allowed of calibration ? [true] : [true, false]) {
      const marker = 'Case content ' + randomUUID()
      const id = lane + (allowed ? '-allow' : '-deny')
      const occurrenceKey = entry.startsWith('05.') && entry !== '05.04' ? s.occurrence.toISOString() : randomUUID()
      const space = await documents.createSpace({
        ...tenant, createdBy: authorId, memberUserIds: [authorId, userId], name: id, visibility: 'private',
      })
      const page = await documents.createPage({
        ...tenant, authorId, authorType: 'user', body: '<p>' + marker + '</p>', createdBy: authorId,
        spaceId: space.id, title: 'Exact document ' + id,
      })
      const version = page.latestVersion?.id
      assert.ok(version)
      const bytes = Buffer.from('# Attachment\n\n' + marker + '\n')
      const attachment = await prisma.attachment.create({ data: {
        filename: 'fixture.md', kind: 'file', mime: 'text/markdown', organizationId,
        sizeBytes: BigInt(bytes.length), storageKey: 'fixture/' + randomUUID(), uploaderId: authorId,
      } })
      fixtureAttachments.set(attachment.id, bytes)
      const privatePage = await documents.createPage({
        ...tenant, attachmentId: attachment.id, authorId, authorType: 'user', createdBy: authorId,
        kind: 'file', spaceId: space.id, title: attachment.filename,
      })
      const file = await prepareTriggerAttachment(t, { ...s, attachment, bytes, privatePage })
      const historyRoom = await prisma.channel.create({ data: {
        ...tenant, slug: 'bulk-history-' + randomUUID(), label: 'Bulk history ' + id, visibility: 'private',
        members: { create: [{ userId: authorId, role: 'member' }, { userId, role: 'member' }] },
      } })
      const historyThread = await prisma.thread.create({ data: { channelId: historyRoom.id } })
      const historyMessage = await prisma.message.create({ data: {
        threadId: historyThread.id, userId: authorId, role: 'user', content: 'History ' + randomUUID(),
      } })
      const channelId = entry === '06.02' ? signed.scope.channelId : scope.channelId
      const thread = await prisma.thread.create({ data: { channelId } })
      const api = await triggerResourceApi(t, scope, authorId, {
        server: apiServer, ordinaryManual: entry === '03.01', versionDownload: true, ordinaryThreadHistory: true,
        observeHttpBoundary(phase, requestId) {
          if (!measureHttp) return
          const key = id + ':' + requestId
          if (phase === 'request') activeHttp.add(key)
          else activeHttp.delete(key)
          peakHttpRequests = Math.max(peakHttpRequests, activeHttp.size)
        },
      })
      await api.prepareEvidenceActors([userId, authorId])
      const prepared = entry === '06.02' ? await signed.prepare(thread.id, occurrenceKey) : null
      const ownerless = ownerlessEntries.has(entry) ? await prepareOwnerlessPageProbe({
        prisma, documents, api, scope, authorId, allowed, denial: ACCESS_DENIED_MESSAGE,
      }) : undefined
      const probes: Probe[] = [
        {
          operation: 'read-source-page', toolName: 'kb_page_read', args: { pageId: page.id, versionId: version },
          expected: { resourceId: page.id, versionId: version, contentSha256: digest(marker) },
          async api() {
            const result = await api.observeRead(page.id)
            assert.equal(result.status, allowed ? 200 : 403, result.body)
            if (allowed) {
              const { data } = JSON.parse(result.body)
              assert.equal(data.id, page.id)
              assert.equal(data.latestVersion.id, version)
              assert.equal(data.latestVersion.body, '<p>' + marker + '</p>')
            } else {
              assert.ok(!result.body.includes(marker))
              const control = await api.observeSignedResource('GET', '/api/knowledge-base/pages/' + page.id,
                undefined, authorId)
              assert.equal(control.status, 200)
              assert.equal(JSON.parse(control.body).data.latestVersion.id, version)
              return { ...result, control }
            }
            return result
          },
          worker(output, providerOutput) {
            assert.equal(output.includes(marker), allowed)
            assert.equal(providerOutput.includes(marker), allowed)
            if (!allowed) assert.equal(output, ACCESS_DENIED_MESSAGE)
            return { output, providerOutput }
          },
        },
        {
          operation: 'read-source-attachment', toolName: 'kb_page_read',
          args: { pageId: file.pageId, versionId: file.version.id },
          expected: { resourceId: file.pageId, versionId: file.version.id, contentSha256: file.expectedSha256 },
          async api() {
            const result = await observeTriggerDownload(file, api, userId, authorId, !allowed)
            assertTriggerDownload(file, result, allowed)
            return result
          },
          worker(output, providerOutput) {
            assert.equal(output.includes(marker), allowed)
            assert.equal(providerOutput.includes(marker), allowed)
            if (allowed) {
              const offset = output.indexOf('\n\n')
              assert.ok(offset >= 0)
              assert.equal(digest(output.slice(offset + 2)), file.expectedSha256)
            } else assert.equal(output, ACCESS_DENIED_MESSAGE)
            return { output, providerOutput }
          },
        },
        ...(ownerless ? [ownerless.probe] : []),
        ...await prepareTriggerCollectionObservations({
          prisma, api, organizationId, teamId, projectId, ownerUserId: userId,
          otherUserId: authorId, spaceId: space.id, collectionAllowed: allowed,
          history: { threadId: historyThread.id, messageId: historyMessage.id, body: historyMessage.content, allowed },
        }),
      ]
      arms.push({ id, entry, allowed, threadId: thread.id, spaceId: space.id, historyRoomId: historyRoom.id,
        probes, file, api, prepared, channelId, occurrenceKey, calibration, ownerless,
        attachmentEvidence: { attachmentId: attachment.id, key: attachment.storageKey, bytes: bytes.length } })
    }
  }
  const calibrationArm = arms.find(arm => arm.calibration)
  const measuredArms = arms.filter(arm => !arm.calibration)
  const contract = (arm: typeof arms[number], probe: Probe) => ({
    operation: probe.operation, apiAttempt: randomUUID(), workerAttempt: randomUUID(),
    target: probe.args, expected: probe.expected,
    apiSignal: { decision: arm.allowed ? 'allow' : 'deny',
      status: arm.allowed ? 200 : probe.expected?.deniedHttpStatus ?? 403 },
    workerSignal: { decision: arm.allowed ? 'allow' : 'deny',
      value: arm.allowed ? 'target-present' : probe.expected?.workerRefusal
        ?? probe.expected?.workerAbsence ?? ACCESS_DENIED_MESSAGE },
    effect: { resourceId: probe.expected?.resourceId,
      contentSha256: probe.expected?.sentinel ? digest(probe.expected.sentinel) : probe.expected?.contentSha256,
      ...(probe.operation === 'read-source-attachment' ? arm.attachmentEvidence : {}) },
    forbidden: arm.allowed ? [] : [probe.expected?.resourceId],
  })
  const calibration = calibrationArm && {
    threadId: calibrationArm.threadId, channelId: calibrationArm.channelId, ownerUserId: userId,
    teamId, triggerSource: 'webhook', occurrenceKey: calibrationArm.occurrenceKey, expectedStarts: 1,
    operations: calibrationArm.probes.map(probe => contract(calibrationArm, probe)),
  }
  const frozenCases = cases.map(({ key }) => ({
    key, arms: measuredArms.filter(arm => arm.entry === key[0]).map(arm => {
      const probe = arm.probes.find(probe => probe.operation === key[3])
      assert.ok(probe)
      return {
        ...contract(arm, probe), id: arm.id, threadId: arm.threadId, channelId: arm.channelId,
        taskScope: arm.threadId, fixtureRevision: probe.expected?.versionId ?? probe.expected?.resourceId,
        grant: arm.allowed ? 'present' : 'withdrawn', grantRevision: arm.id + '-grant',
        principal: userId, occurrenceKey: arm.occurrenceKey,
        invokedBy: arm.entry === '03.01' ? userId : arm.entry === '07.01' ? authorId : null,
        source: key[1], configuredBy: userId, responsibleHuman: userId, controlUserId: authorId,
        ...(probe?.expected?.sentinel ? { expectedProjectionSha256: digest(probe.expected.sentinel) } : {}),
        executionActor: arm.entry === '03.01' ? userId : arm.entry === '06.02' ? signed.scope.agentId : scope.agentId,
        ...(arm.entry === '07.01' ? { publisher: authorId } : {}),
        ...(arm.entry === '16.06' ? { ingress: 'webhook', expectedPendingDrains: 1, expectedStarts: 1 } : {}),
      }
    }),
  }))
  const plan = save('plan.json', { sourceRevision, organizationId, ownerUserId: userId, teamId,
    channelIds: [scope.channelId, signed.scope.channelId], windowStart: new Date().toISOString(), cases: frozenCases,
    ...(calibration ? { calibration } : {}),
    ...(productSelection ?? (additional.length ? { productRevision: ownerlessSelection.sourceRevision,
      ...(ownerlessEnabled ? { selectionSha256: ownerlessSelection.candidateSelectionSha256 } : {}),
      regressionKeys: baseline.plannedCapacity, distinctNewKeys: additional.length } : {})) })
  if (requireObserver) await waitForTriggerEvidenceObserver(dir, 'plan-ack', plan.sha256)
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  const framesByThread = new Map<string, unknown[]>()
  const transport = pipeline.deps.realtimeTransport
  const publish = transport.publishSse.bind(transport)
  transport.publishSse = async (...args: Parameters<typeof publish>) => {
    const [threadId, event, frame] = args
    if (event === 'stream.start') framesByThread.set(threadId, [...(framesByThread.get(threadId) ?? []), frame])
    return publish(...args)
  }
  type Receipt = { tools: Awaited<ReturnType<typeof prisma.toolCall.findMany>>; wire: ProviderMessage[][] }
  type Launch = { arm: typeof arms[number]; runId: string; ready: ReturnType<typeof Promise.withResolvers<Receipt>> }
  const runs = new Map<string, Launch>()
  const launched = new Map<string, Launch>()
  const unresolved = new Map<string, string>()
  const stageArm = async (arm: typeof arms[number]) => {
    try {
      const deliveryId = arm.prepared ? (await arm.prepared.deliver()).deliveryId
        : (await fireBulkTrigger(s, arm.api, arm.entry, arm.threadId, arm.occurrenceKey, async (stage, value) => {
          const checkpoint = 'observer-checkpoint-' + arm.id + '-' + stage
          const frozen = save(checkpoint + '.json', { plan, ...value })
          if (requireObserver) await waitForTriggerEvidenceObserver(dir, checkpoint + '.ack', frozen.sha256)
        })).id
      const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: deliveryId } })
      assert.equal(delivery.status, 'delivered')
      const run = await prisma.run.findFirstOrThrow({ where: { threadId: arm.threadId, triggerDeliveryId: deliveryId } })
      const receipt = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: run.id } })
      assert.ok(receipt.verified && receipt.triggerDeliveryIds.includes(deliveryId) && !run.startedAt)
      const actor = (await s.queuedPayload(run.id)).actorContext
      assert.equal(actor.tenant.teamId, teamId)
      assert.equal(actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId, userId)
      if (!arm.allowed) {
        await prisma.knowledgeSpaceMember.delete({ where: { spaceId_userId: { spaceId: arm.spaceId, userId } } })
        await prisma.channelMember.deleteMany({ where: { channelId: arm.historyRoomId, userId } })
      }
      const ownerlessGrant = await arm.ownerless?.observeGrant()
      save(arm.id + '-admission.json', { plan, run, delivery, receipt, actor, ownerlessGrant })
      const ready = Promise.withResolvers<Receipt>()
      void ready.promise.catch(() => {})
      const launch = { arm, runId: run.id, ready }
      runs.set(run.id, launch)
      launched.set(arm.id, launch)
    } catch (error) {
      unresolved.set(arm.id, String(error))
    }
  }

  const timings: { runId: string; jobId: string; queueAttempt: number; startMs: number; endMs?: number }[] = []
  const subscribe = (batchSignal: AbortSignal, concurrency: number) =>
    pipeline.queueProvider.subscribe('run.execute', (job, { signal }) => workerMeter.run(async () => {
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    const launch = runs.get(payload.runId)
    assert.ok(launch, 'Unexpected run on disposable batch queue')
    const { arm, ready } = launch
    try {
      const tools = [...new Set(arm.probes.map(probe => probe.toolName))]
      const request = (toolCallId: string, toolName: string, args: Record<string, unknown>) => ({
        toolCalls: [{ toolCallId, toolName, arguments: args }],
      })
      const scenario = parseScenario({ ...base, turns: [
        request('catalog', 'tool_catalog', { action: 'load', operationIds: tools }),
        ...arm.probes.map(probe => request(probe.operation, probe.toolName, probe.args)),
        { text: 'Synthetic permission check complete.' },
      ] })
      const storage = arm.file.sample('worker-version-read', payload.runId)
      const timing: typeof timings[number] = { runId: payload.runId, jobId: job.id,
        queueAttempt: job.attempt, startMs: performance.now() }
      timings.push(timing)
      const { wire } = await model.withRun(payload.runId, scenario, () =>
        arm.file.observe(storage, () => executeRunJob(pipeline.deps, payload,
          { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal }))).finally(() => {
        timing.endMs = performance.now()
      })
      const run = await prisma.run.findUniqueOrThrow({ where: { id: payload.runId } })
      const actual = await prisma.toolCall.findMany({ where: { runId: run.id }, orderBy: { startedAt: 'asc' } })
      const frames = framesByThread.get(arm.threadId) ?? []
      save(arm.id + '-worker.json', { plan, queueJobId: job.id, run, frames, tools: actual, storage, wire })
      assert.equal(run.status, 'completed')
      assert.equal(frames.length, 1)
      arm.file.assertStorage(storage, arm.allowed)
      ready.resolve({ tools: actual, wire })
    } catch (error) {
      ready.reject(error)
      throw error
    }
  }), { signal: batchSignal, concurrency })
  const finishJobs = async (runIds: string[]) => {
    const settleBy = Date.now() + 5_000
    while (await prisma.queueJob.count({ where: { runId: { in: runIds }, topic: 'run.execute', status: { not: 'done' } } })) {
      assert.ok(Date.now() < settleBy, 'One or more observed run jobs did not settle')
      await sleep(50)
    }
  }
  const observeWorker = ({ tools, wire: providerWire }: Receipt, arm: typeof arms[number], probe: Probe) => {
    const sameTool = arm.probes.filter(item => item.toolName === probe.toolName)
    const actual = tools.filter(item => item.toolName === probe.toolName)[sameTool.indexOf(probe)]
    const message = providerWire.flat().find(item => item.role === 'tool' && item.toolCallId === probe.operation)
    assert.ok(actual?.outputPreview != null && message?.content)
    return { toolCallId: actual.id, result: probe.worker(actual.outputPreview, message.content) }
  }
  if (calibrationArm && calibration) {
    await stageArm(calibrationArm)
    const launch = launched.get(calibrationArm.id)
    assert.ok(launch, unresolved.get(calibrationArm.id))
    const calibrationAbort = new AbortController()
    const calibrationSubscription = subscribe(calibrationAbort.signal, 1)
    const warning = setTimeout(() => {
      launch.ready.reject(new Error('Calibration worker receipt timed out'))
      calibrationAbort.abort()
    }, 60_000)
    try {
      const observed = await launch.ready.promise
      const operations = await Promise.all(calibrationArm.probes.map(async probe => {
        const frozen = calibration.operations.find(item => item.operation === probe.operation)
        assert.ok(frozen)
        const response = await calibrationArm.api.withEvidenceAttempt(frozen.apiAttempt, probe.api)
        return { ...frozen, api: response, worker: observeWorker(observed, calibrationArm, probe) }
      }))
      await finishJobs([launch.runId])
      const receipt = save('calibration.json', { plan, runId: launch.runId, operations })
      save('calibration-ready.json', { plan, calibration: receipt })
      await waitForTriggerEvidenceObserver(dir, 'calibration-ack', receipt.sha256)
      runs.delete(launch.runId)
      launched.delete(calibrationArm.id)
    } finally {
      clearTimeout(warning)
      calibrationAbort.abort()
      await calibrationSubscription.done
    }
  }
  // Only one lane can stage due work at a time. Run now is last so no
  // scheduled sweep picks up its otherwise scheduled rule.
  for (const arm of [...measuredArms].sort((a, b) => Number(a.entry === '03.01') - Number(b.entry === '03.01'))) {
    await stageArm(arm)
  }
  const abort = new AbortController()
  const subscriber = subscribe(abort.signal, workerConcurrency)
  const deadline = setTimeout(() => {
    for (const value of launched.values()) value.ready.reject(new Error('Worker receipt timed out'))
    abort.abort()
  }, 420_000)
  try {
    measureHttp = true
    const result = await runPermissionBatch(cases, {
      concurrency: plannedCapacity,
      keyOf: ({ key }: Entry) => key.join('|'),
      execute: ({ key }: Entry) => Promise.all(measuredArms.filter(arm => arm.entry === key[0]).map(async arm => {
        const attempted = frozenCases.find(row => row.key === key)?.arms.find(row => row.id === arm.id)
        assert.ok(attempted)
        const probe = arm.probes.find(item => item.operation === key[3])
        if (!probe) return { arm: arm.id, status: 'open', reason: 'No supported comparator' }
        const launch = launched.get(arm.id)
        if (!launch) return { arm: arm.id, status: 'failed', reason: unresolved.get(arm.id) }
        const apiResult = await httpMeter.run(() => arm.api.withEvidenceAttempt(attempted.apiAttempt, probe.api)).then(
          value => ({ status: 'observed', value }), error => ({ status: 'failed', error: String(error) }),
        )
        const workerResult = await launch.ready.promise.then(observed => observeWorker(observed, arm, probe)).then(
          value => ({ status: 'observed', value }), error => ({ status: 'failed', error: String(error) }),
        )
        const status = apiResult.status === 'observed' && workerResult.status === 'observed' ? 'observed' : 'failed'
        return { arm: arm.id, status, attempts: { api: attempted.apiAttempt, worker: attempted.workerAttempt },
          runId: launch.runId, api: apiResult, worker: workerResult }
      })),
    })
    const dispositions = result.cases.map(row => ({
      ...row, status: row.status === 'failed' || row.observation?.some(arm => arm.status === 'failed') ? 'failed'
        : row.observation?.length === 2 && row.observation.every(arm => arm.status === 'observed') ? 'observed' : 'open',
    }))
    const fullyObserved = dispositions.filter(row => row.status === 'observed').length
    const failed = dispositions.filter(row => row.status === 'failed').length
    const finished = timings.filter(timing => runs.has(timing.runId) && timing.endMs !== undefined)
    const workerTiming = { concurrency: workerConcurrency, calls: timings, completedIntervals: finished.length,
      elapsedMs: finished.length ? Math.max(...finished.map(timing => timing.endMs!))
        - Math.min(...finished.map(timing => timing.startMs)) : null }
    save('worker-timing.json', workerTiming)
    const productOverlap = { peakHttpRequests, peakHttpCases: httpMeter.peak, peakWorkerHandlers: workerMeter.peak,
      workerElapsedMs: workerTiming.elapsedMs }
    const batch = save('batch-results.json', {
      sourceRevision, plan, fullyObserved, failed, open: dispositions.length - fullyObserved - failed, formalQualified: 0,
      distinctLaunches: launched.size, productOverlap, cases: dispositions, elapsedMs: result.elapsedMs,
      ...(productSelection ?? (additional.length
        ? { regressionKeys: baseline.plannedCapacity, distinctNewKeys: additional.length } : {})),
      peakInFlight: result.peakInFlight, driverCompleted: result.passed, driverErrors: result.failed,
    })
    const runIds = [...runs.keys()]
    await finishJobs(runIds)
    save('observer-ready.json', { sourceRevision, plan, batch, windowEnd: new Date().toISOString(), runIds })
    if (requireObserver) await waitForTriggerEvidenceObserver(dir, 'observer-ack')
    t.diagnostic(JSON.stringify({ fullyObserved, failed, formalQualified: 0, distinctLaunches: launched.size,
      peakInFlight: result.peakInFlight, productOverlap }))
    assert.ok(result.peakInFlight >= 50)
    assert.ok(peakHttpRequests >= 50, 'Real protected HTTP request overlap was below 50')
    assert.equal(fullyObserved, plannedCapacity)
  } finally {
    clearTimeout(deadline)
    abort.abort()
    await subscriber.done
  }
})
