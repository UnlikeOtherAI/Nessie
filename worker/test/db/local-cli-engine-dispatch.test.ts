import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { TestContext } from 'node:test'
import { createPgListener, LOCAL_INFERENCE_WAKE_CHANNEL, openLocalInferenceAttempt, sealLocalInferenceAttempt,
  WORK_IDLE_LIMIT_MS } from '@nessie/runtime'
import { LOCAL_CLI_CONTEXT_TOKENS, type LocalInferenceAttemptRequest, type LocalInferenceResult } from '@nessie/schemas'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { dispatchLocalInference } from '../../src/run/execute/local-inference-dispatch.js'
import { resolveRunLocalInferenceBinding } from '../../src/run/execute/local-inference-binding.js'
import { loadRunContext } from '../../src/run/execute/lifecycle.js'
import { RunInterruption } from '../../src/run/execute/run-control.js'
import { coverProviderInputComponent, finalizeProvenancedProviderInput } from '../../src/run/execute/provenanced-provider-input.js'
import { runDatabaseTest } from './support.js'

/**
 * An agent whose model is Claude Code on its owner's computer
 * (executor/docs/local-cli-engines.md): the run routes to that computer's
 * `local_cli` host, its request never carries an output cap the CLI cannot
 * honour, its usage names the engine, and a stop on the computer reads as
 * what it is — turned off, paused, or signed out — never as a cloud fallback.
 */
process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-cli-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-cli-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

const keyRing = { activeVersion: 'fixture', keys: { fixture: 'fixture-secret' } }
const MODEL = 'cli:claude-code'
const DIGEST = 'b'.repeat(64)
const inventory = (state: 'ready' | 'signed_out') => [{ name: MODEL, displayName: 'Claude Code',
  cliEngine: 'claude-code', cliEngineState: state, identitySource: 'owner_configuration', manifestDigest: DIGEST,
  capabilities: ['text', 'tools'], numCtxCap: null, remoteHost: null, remoteModel: null, sizeBytes: null,
  reportedAt: new Date().toISOString() }]

const fixture = async (t: TestContext) => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const pgListener = createPgListener(process.env['DATABASE_URL']!)
  t.after(() => pgListener.close())
  await new Promise<void>(resolve => {
    const unsubscribe = pgListener.subscribe(LOCAL_INFERENCE_WAKE_CHANNEL, () => undefined, { onReconnect: resolve })
    t.after(unsubscribe)
  })
  const scope = await seedScope(prisma, 'local-cli-dispatch')
  const seeded = await seedRun(prisma, scope, 'Napiš test, prosím.')
  const executor = await prisma.executor.create({ data: { organizationId: scope.organizationId, scopeKind: 'private',
    pairingOwnerUserId: scope.userId, pairingTeamId: scope.teamId, label: 'Mac mini', status: 'online',
    lastSeenAt: new Date() } })
  const host = await prisma.localInferenceHost.create({ data: {
    organizationId: scope.organizationId, custodianUserId: scope.userId, displayLabel: 'Claude Code',
    transport: 'executor', executorId: executor.id, role: 'local_cli', cliEngine: 'claude-code',
    lastSeenAt: new Date(), inventoryObservedAt: new Date(), inventory: inventory('ready'),
  } })
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: scope.agentId } })
  const editor = await prisma.user.findUniqueOrThrow({ where: { id: scope.userId } })
  const stored = await prisma.agentLocalInferenceBinding.create({ data: {
    organizationId: scope.organizationId, agentId: scope.agentId, hostId: host.id, modelName: MODEL,
    manifestDigest: DIGEST, numCtx: LOCAL_CLI_CONTEXT_TOKENS, policyVersion: 0,
    capabilitySnapshot: { capabilities: ['text', 'tools'], identitySource: 'owner_configuration' },
    agentEditRevision: agent.updatedAt, status: 'active',
    preparedEditorUserId: editor.id, preparedEditorTokenVersion: editor.tokenVersion,
  } })
  await prisma.scopedSetting.create({ data: { organizationId: scope.organizationId, scope: 'organization',
    key: 'inference.localAgents.enabled', value: true, updatedByUserId: scope.userId } })
  await prisma.agent.update({ where: { id: agent.id },
    data: { provider: 'local/ollama', model: MODEL, localInferenceBindingId: stored.id } })
  await prisma.run.update({ where: { id: seeded.runId }, data: { status: 'running', executorToken: randomUUID() } })
  const context = await loadRunContext(prisma, seeded.payload)
  assert(context)
  t.after(async () => {
    await prisma.localInferenceAttempt.deleteMany({ where: { runId: seeded.runId } })
    await prisma.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.delete({ where: { id: stored.id } })
    await prisma.localInferenceHost.delete({ where: { id: host.id } })
    await prisma.executor.delete({ where: { id: executor.id } })
    try { await cleanupScope(prisma, pipeline.pool, scope, [seeded.runId]) }
    finally { await pipeline.stop() }
  })
  const deps = { ...pipeline.deps, pgListener, atRestEncryptionKeyRing: keyRing }
  const resolve = () => resolveRunLocalInferenceBinding(deps, context)
  return { context, deps, executor, host, prisma, resolve, seeded }
}

runDatabaseTest('a run on Claude Code reaches its computer without an output cap and names the engine in usage',
  async (t) => {
    const f = await fixture(t)
    const resolved = await f.resolve()
    assert.equal(resolved.kind, 'local', JSON.stringify(resolved))
    if (resolved.kind !== 'local') return
    assert.deepEqual([resolved.binding.cliEngine, resolved.binding.numCtx, resolved.binding.maxOutputTokens],
      ['claude-code', LOCAL_CLI_CONTEXT_TOKENS, undefined])
    const controller = new AbortController()
    const dispatch = (signal?: AbortSignal) => dispatchLocalInference({ binding: resolved.binding,
      context: f.context, deps: f.deps, idleLimitMs: WORK_IDLE_LIMIT_MS,
      // A bounded utility caller's cap: the CLI has none, so the request carries none.
      maxOutputTokens: 16,
      providerInput: finalizeProvenancedProviderInput([
        coverProviderInputComponent({ role: 'user', content: 'Napiš test, prosím.' }, 'direct_prompt')]),
      runFence: randomUUID(), thinking: true, reasoningEffort: 'high', tools: [],
      ...(signal ? { signal } : {}) })
    const outcome = dispatch(controller.signal).catch(error => error as unknown)
    let attempt = null
    for (let check = 0; check < 250 && !attempt; check += 1) {
      attempt = await f.prisma.localInferenceAttempt.findFirst({ where: { runId: f.seeded.runId } })
      if (!attempt) await delay(10)
    }
    assert.ok(attempt, 'the request was queued for the computer')
    assert.equal(attempt.hostId, f.host.id)
    const request = openLocalInferenceAttempt<LocalInferenceAttemptRequest>(keyRing, attempt.encryptedRequest!)
    assert.equal(request.maxOutputTokens, undefined)
    assert.equal(request.inferenceSource, undefined)
    assert.equal(request.reasoningEffort, 'high', 'the agent\'s effort passes to the CLI')
    assert.equal(request.numCtx, LOCAL_CLI_CONTEXT_TOKENS)
    controller.abort(new RunInterruption('stop'))
    await outcome

    const result: LocalInferenceResult = { capability: {
      discoveredAt: new Date().toISOString(), model: MODEL, provider: 'executor/claude-code', source: 'live',
      structuredOutputMode: 'text-only', supportsChat: true, supportsEmbeddings: false, supportsModelDiscovery: true,
      supportsStreaming: true, supportsVision: false, systemPromptMode: 'native', toolCallingMode: 'native',
      toolResultMode: 'native-tool-message', usageReporting: { inputTokens: true, outputTokens: true,
        cachedInputTokens: false, cachedOutputTokens: false, cacheReadTokens: false, cacheWriteTokens: false,
        providerReportedCost: false } },
      content: 'Hotovo.', finishReason: 'stop', modelDigest: DIGEST, remoteHost: null, remoteModel: null,
      toolCalls: [], usage: { inputTokens: null, outputTokens: null },
    }
    await f.prisma.localInferenceAttempt.update({ where: { id: attempt.id }, data: { state: 'completed',
      terminalAt: new Date(), encryptedResult: Uint8Array.from(sealLocalInferenceAttempt(keyRing, result)) } })
    const answer = await dispatch()
    assert.deepEqual([answer.outputText, answer.provider, answer.invocations[0]?.provider],
      ['Hotovo.', 'executor/claude-code', 'executor/claude-code'])
  })

runDatabaseTest('turned off, paused or signed out on the computer refuses the run in those words', async (t) => {
  const f = await fixture(t)
  const reason = async () => {
    const resolved = await f.resolve()
    assert.equal(resolved.kind, 'unavailable')
    return resolved.kind === 'unavailable' ? [resolved.reason, resolved.remedy] : []
  }
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { inventory: inventory('signed_out') } })
  assert.deepEqual(await reason(), ['Claude Code on Mac mini is signed out. Run `claude` on that computer to sign in',
    'on-computer'])
  await f.prisma.executor.update({ where: { id: f.executor.id }, data: { ownerPausedAt: new Date() } })
  assert.match(String((await reason())[0]), /^Mac mini is paused on the computer/)
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id },
    data: { withdrawnAt: new Date(), withdrawnReason: 'switched_off' } })
  assert.match(String((await reason())[0]), /^Claude Code is turned off on Mac mini\./)
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { withdrawnReason: 'not_installed' } })
  assert.match(String((await reason())[0]), /^Claude Code is no longer installed on Mac mini/)
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { withdrawnAt: null,
    withdrawnReason: null, inventory: inventory('ready') } })
  await f.prisma.executor.update({ where: { id: f.executor.id }, data: { ownerPausedAt: null } })
  assert.equal((await f.resolve()).kind, 'local', 'the saved choice works again once fixed there')
})
