import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { openTriggerEvidenceArchive, waitForTriggerEvidenceObserver } from './trigger-evidence-archive.js'
import { prepareTriggerAttachment, observeTriggerDownload, assertTriggerDownload } from './trigger-attachment-storage.js'

test('task-set document import rechecks the owner before reading the pinned attachment', { timeout: 360_000 }, async t => {
  const { sourceRevision, databaseUrl, save, dir } = openTriggerEvidenceArchive(t)
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  Object.assign(process.env, {
    NESSIE_DB_URL: databaseUrl, NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'unused-import-fixture',
    NESSIE_MODEL_BASE_URL: 'http://127.0.0.1:9/v1', NESSIE_MODEL_API_KEY: 'unused-local-fixture',
    NESSIE_STORAGE_PROVIDER: 'filesystem', NESSIE_STORAGE_LOCAL_PATH: join(dir, 'storage'),
  })
  const { startMockPipeline, seedScope } = await import('./pipeline.js')
  const { createFileService, getStorage } = await import('@nessie/runtime')
  const { resolveEncryptionKeyRing, loadConfig } = await import('@nessie/config')
  const { createNativeKnowledgeProvider } = await import('@nessie/knowledge')
  const { personalAssistantHomeKey } = await import('@nessie/schemas')
  const { readTaskSetAttemptAdmission, readTaskSetManualDelivery } = await import('@nessie/db')
  const { registerTaskSetWorker } = await import('../src/task-sets/register.js')
  const { registerTaskSetRoutes } = await import('../../api/src/routes/task-sets.js')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { assertGlobalQueuesQuiet } = await import('../test/db/support.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  const { prisma, pool, queueProvider } = pipeline
  await assertGlobalQueuesQuiet(prisma)
  const scope = await seedScope(prisma, 'task-set-import', 'member')
  const { organizationId, projectId, teamId, userId, agentId } = scope
  const tenant = { organizationId, projectId, teamId }
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  const author = await prisma.user.create({ data: { displayName: 'Synthetic source author' } })
  await prisma.organizationMember.create({ data: { organizationId, userId: author.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId, userId: author.id, role: 'member' } })
  const dmKey = personalAssistantHomeKey({ organizationId, teamId, userId })
  await prisma.channel.update({ where: { id: scope.channelId }, data: { dmKey } })
  const host = await prisma.localInferenceHost.create({ data: {
    organizationId, custodianUserId: userId, displayLabel: 'Unused fixture computer',
    publicKey: 'fixture-public-key', publicKeyFingerprint: randomUUID(), transport: 'desktop',
  } })
  const binding = await prisma.agentLocalInferenceBinding.create({ data: {
    organizationId, agentId, hostId: host.id, agentEditRevision: new Date(), status: 'active',
    capabilitySnapshot: { tools: true }, manifestDigest: 'a'.repeat(64), modelName: 'unused-import-fixture',
    numCtx: 8192, policyVersion: 1,
  } })
  await prisma.agent.update({ where: { id: agentId }, data: { localInferenceBindingId: binding.id } })
  const processor = { provider: 'local/ollama', model: binding.modelName, localInferenceBindingId: binding.id }
  const api = await triggerResourceApi(t, scope, author.id, { register: registerTaskSetRoutes, versionDownload: true })
  await api.prepareEvidenceActors([userId, author.id])
  const documents = createNativeKnowledgeProvider(prisma)
  const arms = []
  for (const state of ['calibration', 'allowed', 'withdrawn']) {
    const marker = randomUUID()
    const bytes = Buffer.from(JSON.stringify([{ marker }]))
    const sourceRoom = await prisma.channel.create({ data: {
      ...tenant, slug: randomUUID(), label: 'Synthetic document placement', visibility: 'private',
      members: { create: [{ userId }, { userId: author.id }] },
    } })
    const space = await documents.createSpace({ ...tenant, name: state, visibility: 'channel', channelId: sourceRoom.id,
      createdBy: author.id, memberUserIds: [userId], memberAgentIds: [agentId] })
    const attachment = await prisma.attachment.create({ data: {
      organizationId, filename: 'records.json', kind: 'file', mime: 'application/json',
      sizeBytes: BigInt(bytes.length), storageKey: 'fixture/' + randomUUID(), uploaderId: author.id,
    } })
    const privatePage = await documents.createPage({ ...tenant, attachmentId: attachment.id, authorId: author.id,
      authorType: 'user', createdBy: author.id, kind: 'file', spaceId: space.id, title: attachment.filename })
    const file = await prepareTriggerAttachment(t, { prisma, attachment, bytes, privatePage })
    const source = { kind: 'document', pageId: file.pageId, versionId: file.version.id, format: 'json', selection: {} }
    const draft = await api.observeSignedResource('POST', '/api/v1/tasks/task-sets', {
      name: 'Synthetic import', objective: 'Import one fixture', instructions: '', output: { kind: 'journal' },
      processor, source,
    })
    assert.equal(draft.status, 200, draft.body)
    const set = await prisma.taskSet.findUniqueOrThrow({ where: { id: JSON.parse(draft.body).data.id } })
    assert.equal(set.status, 'draft')
    const grant = await prisma.channelMember.findFirstOrThrow({ where: { channelId: sourceRoom.id, userId } })
    const spaceGrant = await prisma.knowledgeSpaceMember.findUniqueOrThrow({
      where: { spaceId_userId: { spaceId: space.id, userId } }, select: { id: true },
    })
    const allowed = state !== 'withdrawn'
    const contract = { state, taskSetId: set.id, threadId: set.executionThreadId, grantId: grant.id,
      channelId: sourceRoom.id, spaceId: space.id, spaceGrantId: spaceGrant.id,
      ownerUserId: userId, controlUserId: author.id, processingAgentId: agentId,
      source, expectedBytes: file.byteLength, expectedSha256: file.expectedSha256, attachmentId: file.attachmentId,
      attempts: { start: randomUUID(), api: randomUUID(), worker: randomUUID() },
      expected: { httpStatus: allowed ? 200 : 403, protectedBytes: allowed ? bytes.length : 0,
        importedItems: allowed ? 1 : 0, importHandlerStarts: 1, independentStarts: 0 } }
    arms.push({ state, set, file, marker, contract })
  }
  const requireObserver = process.env.NESSIE_TASK_SET_REQUIRE_OBSERVER === '1'
  const plan = save('plan.json', { sourceRevision, productRevision: 'bff1fa9e81414dd5dbcb53242abcad8604abacb7',
    organizationId, teamId, key: ['15.03', 'worker', 'task-set-owner', 'read-source-attachment', 'read',
      'task-set-destination'], boundary: 'task_set.execute import, before item admission',
    arms: arms.map(({ contract }) => contract) })
  if (requireObserver) await waitForTriggerEvidenceObserver(dir, 'plan-ack', plan.sha256)
  const config = loadConfig()
  const fileService = createFileService({ prisma, storage: getStorage(config.storage),
    maxUploadBytes: config.storage.maxUploadBytes, signedDownloadMinBytes: config.storage.signedDownloadMinBytes })
  const paused = new Set<string>()
  for (const { state, set, file, marker, contract } of arms) {
    const allowed = state !== 'withdrawn'
    const started = await api.withEvidenceAttempt(contract.attempts.start, () =>
      api.observeSignedResource('POST', '/api/v1/tasks/task-sets/' + set.id + '/actions', { action: 'start' }))
    assert.equal(started.status, 200, started.body)
    const importing = await prisma.taskSet.findUniqueOrThrow({ where: { id: set.id } })
    assert.equal(importing.status, 'importing')
    assert.equal(await readTaskSetAttemptAdmission(prisma, set.id), true)
    const deliveryId = await readTaskSetManualDelivery(prisma, set.id)
    assert.ok(deliveryId)
    const admission = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: deliveryId } })
    assert.equal(admission.source, 'explicit_human_start')
    const job = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: 'task-set:' + set.id + ':' + importing.revision } })
    assert.equal(job.topic, 'task_set.execute')
    if (!allowed) await prisma.$transaction([
      prisma.channelMember.delete({ where: { id: contract.grantId } }),
      prisma.knowledgeSpaceMember.delete({ where: { id: contract.spaceGrantId } }),
    ])
    const http = await api.withEvidenceAttempt(contract.attempts.api, () =>
      observeTriggerDownload(file, api, userId, author.id, !allowed))
    assertTriggerDownload(file, http, allowed)
    const stop = new AbortController()
    const storage = file.sample('task-set-import')
    const timing: { startedAt?: string; completedAt?: string; jobId?: string } = {}
    let subscriber: ReturnType<typeof queueProvider.subscribe> | undefined
    const subscribe: typeof queueProvider.subscribe = (topic, handle, options) => {
      assert.equal(topic, 'task_set.execute')
      const subscription = queueProvider.subscribe(topic, async (claimed, context) => {
        const payload = claimed.payload as { taskSetId: string; revision: number }
        // The normal handler discards only the stale successor of a prior paused import.
        if (paused.has(payload.taskSetId)) return handle(claimed, context)
        assert.equal(claimed.id, job.id)
        timing.startedAt = new Date().toISOString()
        timing.jobId = claimed.id
        try { await file.observe(storage, () => handle(claimed, context)) }
        finally {
          timing.completedAt = new Date().toISOString()
          stop.abort()
        }
      }, options)
      subscriber = subscription
      return subscription
    }
    registerTaskSetWorker({
      abortSignal: stop.signal, config, prisma, pool, queueProvider, subscribe, fileService,
      encryptionKeyRing: resolveEncryptionKeyRing(config), modelClient: pipeline.deps.modelClient,
      realtimeTransport: pipeline.deps.realtimeTransport, ledgerIdentity: null,
    } as Parameters<typeof registerTaskSetWorker>[0])
    try {
      const deadline = Date.now() + 15_000
      while (!timing.completedAt && Date.now() < deadline) await sleep(100)
      assert.ok(timing.completedAt)
    } finally {
      stop.abort()
      await subscriber?.done
    }
    file.assertStorage(storage, allowed)
    const result = await prisma.taskSet.findUniqueOrThrow({ where: { id: set.id } })
    const items = await prisma.taskSetItem.findMany({ where: { taskSetId: set.id } })
    const runs = await prisma.run.count({ where: { threadId: set.executionThreadId } })
    assert.equal(runs, 0)
    assert.equal(result.status, allowed ? 'running' : 'blocked')
    if (allowed) assert.deepEqual(items.map(item => item.input), [{ marker }])
    else assert.deepEqual(items, [])
    const completed = await prisma.queueJob.findUniqueOrThrow({ where: { id: job.id } })
    assert.equal(completed.status, 'done')
    save(state + '.json', { plan, started, http, storage, timing, importing, admission,
      items, result, completed, independentStarts: runs })
    if (allowed) {
      const pause = await api.observeSignedResource('POST', '/api/v1/tasks/task-sets/' + set.id + '/actions', { action: 'pause' })
      assert.equal(pause.status, 200, pause.body)
      paused.add(set.id)
    }
    if (state === 'calibration' && requireObserver) await waitForTriggerEvidenceObserver(dir, 'calibration-ack')
  }
  save('observer-ready.json', { plan, completedAt: new Date().toISOString() })
  if (requireObserver) await waitForTriggerEvidenceObserver(dir, 'observer-ack')
})
