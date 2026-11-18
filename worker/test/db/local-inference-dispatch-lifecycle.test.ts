import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { TestContext } from 'node:test'
import { createPgListener, LOCAL_INFERENCE_WAKE_CHANNEL, notifyLocalInferenceAttempt,
  openLocalInferenceAttempt, sealLocalInferenceAttempt, WORK_IDLE_LIMIT_MS } from '@nessie/runtime'
import type { LocalInferenceAttemptRequest, LocalInferenceResult } from '@nessie/schemas'
import { assertPhysicalRunResumeSettled, initialGoalBudget, reserveRootInference,
  rootInferenceInvocationId } from '@nessie/team-admin'
import { reconcileLocalInferenceUsage } from '../../src/run/execute/local-inference-accounting.js'
import { initializeRunTechnicalRoot } from '../../src/run/execute/root-technical-admission.js'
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
  await prisma.run.update({ where: { id: seeded.runId }, data: { status: 'running', executorToken: randomUUID(),
    goalBudgetRootRunId: seeded.runId, goalBudgetState: initialGoalBudget(),
    localInferenceBindingId: stored.id, localInferenceBindingRevision: stored.revision,
    localInferenceHostId: host.id, localInferenceHostEpoch: host.connectionEpoch,
    localInferenceModelDigest: manifestDigest,
  } })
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
  return { prisma, seeded, binding, context, dispatch, waitForAttempt, queuedRead, deps: pipeline.deps }
}

runDatabaseTest('the sealed deadline is a backstop no working model meets, and Stop withdraws the request', async (t) => {
  const f = await fixture(t)
  const controller = new AbortController()
  const startedAt = Date.now()
  const outcome = f.dispatch(controller.signal).catch(error => error as unknown)
  const attempt = await f.waitForAttempt()
  assert.equal(attempt.rootReservationRunId, f.seeded.runId)
  assert.equal(attempt.rootReservationInvocationId, `inference:${f.seeded.runId}:${attempt.invocationId}`)
  await assert.rejects(reconcileLocalInferenceUsage({ ...f.deps, atRestEncryptionKeyRing: keyRing }, f.seeded.runId),
    /Waiting for the original local inference receipt/)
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
    toolCalls: [], usage: { inputTokens: 2, outputTokens: 3 }, generationMs: 25,
  }
  await f.prisma.localInferenceAttempt.update({ where: { id: attempt.id }, data: { state: 'completed',
    terminalAt: new Date(), encryptedResult: Uint8Array.from(sealLocalInferenceAttempt(keyRing, result)) } })
  // A successor consumes the original receipt before root admission, with no second model request.
  const token = randomUUID()
  await f.prisma.run.update({ where: { id: f.seeded.runId }, data: { executorToken: token } })
  await initializeRunTechnicalRoot({ ...f.deps, atRestEncryptionKeyRing: keyRing }, f.seeded.payload,
    f.context, 'running', token)
  await assertPhysicalRunResumeSettled(f.prisma, { rootRunId: f.seeded.runId, runId: f.seeded.runId,
    executorToken: token, includeAnonymous: true })
  const budget = (await f.prisma.run.findUniqueOrThrow({ where: { id: f.seeded.runId } })).goalBudgetState
  assert.deepEqual((budget as ReturnType<typeof initialGoalBudget>).reservations.map(row =>
    [row.state, row.tokens, row.activeMs]), [['confirmed', 5, 25]])
  await f.prisma.run.update({ where: { id: f.seeded.runId }, data: { status: 'completed' } })
  await f.prisma.localInferenceAttempt.update({ where: { id: attempt.id },
    data: { deadlineAt: new Date(Date.now() - 1000) } })
  assert.equal((await f.dispatch()).outputText, 'CURRENT_Ω')
  assert.equal(await f.prisma.localInferenceAttempt.count({ where: { runId: f.seeded.runId } }), 1)
})

runDatabaseTest('a drained local request the computer never answered is adopted and the run carries on', async (t) => {
  const f = await fixture(t)
  const controller = new AbortController()
  const outcome = f.dispatch(controller.signal).catch(error => error as unknown)
  const attempt = await f.waitForAttempt()
  const drain = new RunDrainedError()
  controller.abort(drain)
  assert.equal(await outcome, drain)
  // The deploy also cut the computer's connection: its attempt ended without a receipt.
  await f.prisma.localInferenceAttempt.update({ where: { id: attempt.id }, data: { state: 'expired',
    failureReason: 'lease_expired', terminalAt: new Date() } })
  const held = (await f.prisma.run.findUniqueOrThrow({ where: { id: f.seeded.runId } }))
    .goalBudgetState as ReturnType<typeof initialGoalBudget>
  const lost = held.reservations.find(row => row.state === 'reserved')!
  const token = randomUUID()
  await f.prisma.run.update({ where: { id: f.seeded.runId }, data: { executorToken: token } })
  await initializeRunTechnicalRoot({ ...f.deps, atRestEncryptionKeyRing: keyRing }, f.seeded.payload,
    f.context, 'running', token)
  const adopted = (await f.prisma.run.findUniqueOrThrow({ where: { id: f.seeded.runId } }))
    .goalBudgetState as ReturnType<typeof initialGoalBudget>
  assert.deepEqual(adopted.reservations.find(row => row.invocationId === lost.invocationId),
    { ...lost, state: 'unknown' }, 'the unanswered request keeps its full liability')
  const receipt = await f.prisma.runInvocation.findUniqueOrThrow({ where: { id: lost.invocationId } })
  assert.deepEqual([receipt.state, receipt.closedReason], ['closed_unknown', 'execution_abandoned'])
  await reserveRootInference(f.prisma, { rootRunId: f.seeded.runId, inputTokens: 10,
    invocationId: rootInferenceInvocationId(f.seeded.runId, randomUUID()) })
})

runDatabaseTest('an inactive run cannot create a local request even while its binding remains valid', async (t) => {
  const f = await fixture(t)
  await f.prisma.run.update({ where: { id: f.seeded.runId }, data: { status: 'failed' } })
  await assert.rejects(f.dispatch(), /no longer active/)
  assert.equal(await f.prisma.localInferenceAttempt.count({ where: { runId: f.seeded.runId } }), 0)
})
