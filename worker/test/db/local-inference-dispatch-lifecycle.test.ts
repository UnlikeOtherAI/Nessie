import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { TestContext } from 'node:test'
import { createPgListener, LOCAL_INFERENCE_WAKE_CHANNEL, notifyLocalInferenceAttempt,
  openLocalInferenceAttempt, sealLocalInferenceAttempt, WORK_IDLE_LIMIT_MS } from '@nessie/runtime'
import type { LocalInferenceAttemptRequest, LocalInferenceResult } from '@nessie/schemas'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { dispatchLocalInference, LocalInferenceDispatchError } from '../../src/run/execute/local-inference-dispatch.js'
import { loadRunContext } from '../../src/run/execute/lifecycle.js'
import { RunDrainedError } from '../../src/run/loop-resume.js'
import { RunInterruption } from '../../src/run/execute/run-control.js'
import { coverProviderInputComponent, finalizeProvenancedProviderInput } from '../../src/run/execute/provenanced-provider-input.js'
import { runDatabaseTest } from './support.js'

// The pipeline wires a model client, but every request in this file stays local.
process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-lifecycle-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-lifecycle-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

const keyRing = { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } }

const fixture = async (t: TestContext) => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  // A ready listener prevents its initial onReconnect reread from masking a missing leased announcement.
  const pgListener = createPgListener(process.env['DATABASE_URL']!)
  t.after(() => pgListener.close())
  await new Promise<void>(resolve => {
    const unsubscribe = pgListener.subscribe(LOCAL_INFERENCE_WAKE_CHANNEL, () => undefined, { onReconnect: resolve })
    t.after(unsubscribe)
  })
  const scope = await seedScope(prisma, 'local-dispatch-lifecycle')
  const seeded = await seedRun(prisma, scope, 'Teď odpověz CURRENT_Ω, pls.')
  const publicKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const modelName = 'fixture:local'
  const manifestDigest = 'a'.repeat(64)
  const host = await prisma.localInferenceHost.create({ data: {
    organizationId: scope.organizationId, custodianUserId: scope.userId, displayLabel: 'Lifecycle', transport: 'desktop',
    publicKey, publicKeyFingerprint: randomUUID(), lastSeenAt: new Date(), inventoryObservedAt: new Date(),
    inventory: [{ capabilities: ['text'], manifestDigest, name: modelName, numCtxCap: 8192,
      remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: 100 }],
  } })
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: scope.agentId } })
  const editor = await prisma.user.findUniqueOrThrow({ where: { id: scope.userId } })
  const stored = await prisma.agentLocalInferenceBinding.create({ data: {
    organizationId: scope.organizationId, agentId: scope.agentId, hostId: host.id, modelName, manifestDigest,
    numCtx: 8192, policyVersion: 0, capabilitySnapshot: {}, agentEditRevision: agent.updatedAt, status: 'active',
    preparedEditorUserId: editor.id, preparedEditorTokenVersion: editor.tokenVersion,
  } })
  await prisma.scopedSetting.create({ data: { organizationId: scope.organizationId, scope: 'organization',
    key: 'inference.localAgents.enabled', value: true, updatedByUserId: scope.userId } })
  await prisma.agent.update({ where: { id: agent.id },
    data: { provider: 'local/ollama', localInferenceBindingId: stored.id } })
  await prisma.run.update({ where: { id: seeded.runId }, data: { status: 'running', executorToken: randomUUID() } })
  const context = await loadRunContext(prisma, seeded.payload)
  assert(context)
  t.after(async () => {
    await prisma.localInferenceAttempt.deleteMany({ where: { runId: seeded.runId } })
    await prisma.agentLocalInferenceBinding.delete({ where: { id: stored.id } })
    await prisma.localInferenceHost.delete({ where: { id: host.id } })
    try { await cleanupScope(prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  })
  const providerInput = finalizeProvenancedProviderInput([
    coverProviderInputComponent({ role: 'user', content: 'Teď odpověz CURRENT_Ω, pls.' }, 'direct_prompt'),
  ])
  const binding = { bindingId: stored.id, hostEpoch: host.connectionEpoch, hostId: host.id,
    manifestDigest, modelName, numCtx: stored.numCtx, revision: stored.revision }
  let queuedReadObserved: () => void = () => undefined
  const queuedRead = new Promise<void>(resolve => { queuedReadObserved = resolve })
  const dispatchPrisma = prisma.$extends({ query: { localInferenceAttempt: {
    async findFirst({ args, query }) {
      const row = await query(args)
      if (row?.state === 'queued') queuedReadObserved()
      return row
    },
  } } }) as unknown as typeof prisma
  const dispatch = (signal?: AbortSignal) => dispatchLocalInference({ binding, context,
    deps: { ...pipeline.deps, prisma: dispatchPrisma, pgListener, atRestEncryptionKeyRing: keyRing },
    idleLimitMs: WORK_IDLE_LIMIT_MS, providerInput,
    runFence: randomUUID(), thinking: false, tools: [],
    ...(signal ? { signal } : {}) })
  const waitForAttempt = async () => {
    for (let check = 0; check < 250; check += 1) {
      const attempt = await prisma.localInferenceAttempt.findFirst({ where: { runId: seeded.runId } })
      if (attempt) return attempt
      await delay(10)
    }
    throw new Error('The seeded local request was not persisted')
  }
  return { prisma, seeded, binding, dispatch, waitForAttempt, queuedRead }
}

runDatabaseTest('the sealed deadline is a backstop no working model meets, and Stop withdraws the request', async (t) => {
  const f = await fixture(t)
  const controller = new AbortController()
  const startedAt = Date.now()
  const outcome = f.dispatch(controller.signal).catch(error => error as unknown)
  const attempt = await f.waitForAttempt()
  const request = openLocalInferenceAttempt<LocalInferenceAttemptRequest>(keyRing, attempt.encryptedRequest!)
  assert.equal(request.deadlineAt, attempt.deadlineAt.toISOString(), 'the row and the signed request agree')
  assert.ok(attempt.deadlineAt.getTime() - startedAt >= 23 * 60 * 60_000,
    'the host-enforced deadline is no longer a five-minute generation limit')
  const stop = new RunInterruption('stop')
  controller.abort(stop)
  assert.equal(await outcome, stop, 'the person\'s Stop is what the call ends with')
  const terminal = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attempt.id } })
  assert.equal(terminal.state, 'cancelled')
  assert.equal(terminal.failureReason, 'cancelled')
  assert.equal(terminal.resourceAdmissionId, null)
})

runDatabaseTest('ordinary transport abort cancels queued work instead of treating it as a worker drain', async (t) => {
  const f = await fixture(t)
  const controller = new AbortController()
  const outcome = f.dispatch(controller.signal).catch(error => error as unknown)
  const attempt = await f.waitForAttempt()
  controller.abort()
  assert.equal(await outcome, controller.signal.reason)
  assert.equal((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).state, 'cancelled')
})

runDatabaseTest('an unaccepted delivery lease expires before the model deadline with an accurate notice', async (t) => {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const f = await fixture(t)
  const outcome = f.dispatch(controller.signal).catch(error => error as unknown)
  const attempt = await f.waitForAttempt()
  // Force the CI ordering: the dispatcher already read queued state and has no lease clock yet.
  await f.queuedRead
  await f.prisma.$transaction(async tx => {
    await tx.localInferenceAttempt.update({ where: { id: attempt.id }, data: {
      state: 'leased', resourceAdmissionId: randomUUID(), leaseExpiresAt: new Date(Date.now() - 1000),
    } })
    // The real polling service announces this transition in the same transaction.
    await notifyLocalInferenceAttempt(tx, { attemptId: attempt.id, event: 'leased', hostId: f.binding.hostId })
  })
  const error = await outcome
  assert.ok(error instanceof LocalInferenceDispatchError)
  assert.equal(error.notice, 'local_receipt_missing')
  const terminal = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attempt.id } })
  assert.equal(terminal.state, 'expired')
  assert.equal(terminal.failureReason, 'lease_expired')
  assert.ok(terminal.terminalAt! < terminal.deadlineAt)
})

runDatabaseTest('a genuine drain retains its exact invocation and a completed receipt recovers after run termination', async (t) => {
  const f = await fixture(t)
  const controller = new AbortController()
  const outcome = f.dispatch(controller.signal).catch(error => error as unknown)
  const attempt = await f.waitForAttempt()
  const drain = new RunDrainedError()
  controller.abort(drain)
  assert.equal(await outcome, drain)
  assert.equal((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).state, 'queued')
  const result: LocalInferenceResult = { capability: {
    discoveredAt: new Date().toISOString(), model: f.binding.modelName, provider: 'local_device', source: 'live',
    structuredOutputMode: 'text-only', supportsChat: true, supportsEmbeddings: false, supportsModelDiscovery: true,
    supportsStreaming: true, supportsVision: false, systemPromptMode: 'native', toolCallingMode: 'disabled',
    toolResultMode: 'native-tool-message', usageReporting: { inputTokens: true, outputTokens: true,
      cachedInputTokens: false, cachedOutputTokens: false, cacheReadTokens: false, cacheWriteTokens: false,
      providerReportedCost: false } },
    content: 'CURRENT_Ω', finishReason: 'stop', modelDigest: f.binding.manifestDigest, remoteHost: null, remoteModel: null,
    toolCalls: [], usage: { inputTokens: 2, outputTokens: 3 },
  }
  await f.prisma.localInferenceAttempt.update({ where: { id: attempt.id }, data: { state: 'completed',
    terminalAt: new Date(), encryptedResult: Uint8Array.from(sealLocalInferenceAttempt(keyRing, result)) } })
  await f.prisma.run.update({ where: { id: f.seeded.runId }, data: { status: 'completed' } })
  await f.prisma.localInferenceAttempt.update({ where: { id: attempt.id },
    data: { deadlineAt: new Date(Date.now() - 1000) } })
  assert.equal((await f.dispatch()).outputText, 'CURRENT_Ω')
  assert.equal(await f.prisma.localInferenceAttempt.count({ where: { runId: f.seeded.runId } }), 1)
})

runDatabaseTest('an inactive run cannot create a local request even while its binding remains valid', async (t) => {
  const f = await fixture(t)
  await f.prisma.run.update({ where: { id: f.seeded.runId }, data: { status: 'failed' } })
  await assert.rejects(f.dispatch(), /no longer active/)
  assert.equal(await f.prisma.localInferenceAttempt.count({ where: { runId: f.seeded.runId } }), 0)
})
