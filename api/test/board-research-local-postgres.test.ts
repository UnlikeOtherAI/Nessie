import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { setTimeout as delay } from 'node:timers/promises'
import { loadConfig } from '@nessie/config'
import { readRunAuthorityOrigin } from '@nessie/db'
import { createLocalInferenceFrameRelay, createPgListener, LOCAL_INFERENCE_WAKE_CHANNEL,
  settleLocalInferenceAttemptAdmission, hashJsonValue, WORK_IDLE_LIMIT_MS } from '@nessie/runtime'
import { prepareLocalInferenceBindingActivation, consumeLocalInferenceBindingAuthority } from '@nessie/team-admin'
import type { LocalInferenceResult, LocalInferenceAttemptRequest } from '@nessie/schemas'
import { boardResearchFixture } from '../../worker/test/db/board-research-fixture.js'
import { dispatchBoardResearch } from '../../worker/src/control/board-research-dispatch.js'
import { prepareBoardResearchLocalAuthority, consumeBoardResearchLocalAuthority,
  lockBoardResearchLocalAuthority, type BoardResearchLocalAuthority } from '../../worker/src/run/execute/board-research-local-authority.js'
import { authorizeLocalInferenceRecipient } from '../../worker/src/run/execute/local-inference-recipient.js'
import { resolveRunLocalInferenceBinding, persistRunLocalInferenceBinding } from '../../worker/src/run/execute/local-inference-binding.js'
import { dispatchLocalInference } from '../../worker/src/run/execute/local-inference-dispatch.js'
import { withRunExecutorFence, registerExecutorFence, releaseExecutorFence, RunFencedError } from '../../worker/src/run/execute/lifecycle.js'
import { coverProviderInputComponent, finalizeProvenancedProviderInput } from '../../worker/src/run/execute/provenanced-provider-input.js'
import type { ExecutionDependencies, RunContext } from '../../worker/src/run/execute/types.js'
import { prepareBoardResearchAttemptCandidates } from '../src/services/board-research-attempt-authority.js'
import { pollLocalInferenceAttempt } from '../src/services/local-inference-attempt-poll.js'
import { recordLocalInferenceResult } from '../src/services/local-inference-attempt-result.js'
import { controlLocalInferenceAttempt } from '../src/services/local-inference-attempt-control.js'

const ring = { activeVersion: 'fixture', keys: { fixture: 'serial-board-local-fixture-only' } }
const resultFor = (digest: string): LocalInferenceResult => ({ content: 'SERIAL_BOARD_LOCAL_RECEIPT',
  finishReason: 'stop', modelDigest: digest, remoteHost: null, remoteModel: null, toolCalls: [],
  usage: { inputTokens: 4, outputTokens: 5 }, generationMs: 10,
  capability: { discoveredAt: new Date().toISOString(), model: 'fixture:local', provider: 'local_device', source: 'live',
    structuredOutputMode: 'text-only', supportsChat: true, supportsEmbeddings: false, supportsModelDiscovery: true,
    supportsStreaming: true, supportsVision: false, systemPromptMode: 'native', toolCallingMode: 'native',
    toolResultMode: 'native-tool-message', usageReporting: { inputTokens: true, outputTokens: true,
      cachedInputTokens: false, cachedOutputTokens: false, cacheReadTokens: false, cacheWriteTokens: false,
      providerReportedCost: false } } })

/** Real PostgreSQL/UOA custody and canonical worker + host-service boundary; deterministic fixture provider only. */
const fixture = async (t: Parameters<typeof boardResearchFixture>[0], separateBindingOwner = false) => {
  const f = await boardResearchFixture(t, { separateBindingOwner })
  await f.company('Local company')
  await dispatchBoardResearch(f.prisma, { organizationId: f.organization.id, triggerId: f.trigger.id }, f.authority.admission)
  const r = await f.running()
  await f.prisma.scopedSetting.create({ data: { organizationId: f.organization.id, scope: 'organization',
    key: 'inference.localAgents.enabled', value: true, updatedByUserId: f.person.id } })
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { lastSeenAt: new Date(),
    inventoryObservedAt: new Date(), inventory: [{ name: 'fixture:local', capabilities: ['text'],
      manifestDigest: f.binding.manifestDigest, numCtxCap: 8192, remoteHost: null, remoteModel: null,
      reportedAt: new Date().toISOString(), sizeBytes: 100 }] } })
  const resource = await f.prisma.localInferenceResource.create({ data: { organizationId: f.organization.id,
    custodianUserId: f.bindingOwner.id, publicKey: 'bounded-fixture-public-key', publicKeyFingerprint: randomUUID() } })
  await f.prisma.localInferenceResourceEnrollment.create({ data: { hostId: f.host.id, resourceId: resource.id,
    organizationId: f.organization.id, custodianUserId: f.bindingOwner.id } })
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { inferenceResourceId: resource.id } })
  const original = await readRunAuthorityOrigin(f.prisma, { runId: r.run.id, organizationId: f.organization.id })
  assert.ok(original)
  assert.equal(original.actor.actorType, 'agent')
  assert.equal(original.actionContext.effectiveUserId, undefined)
  const context = { ...r.context, agent: await f.prisma.agent.findUniqueOrThrow({ where: { id: f.researcher.id } }),
    originalHumanActor: original, run: r.run } as unknown as RunContext
  context.captureContextSourceReceipts = async () => []
  context.consumedSources.add({ scopeType: 'project', scopeId: f.project.id })
  const pgListener = createPgListener(process.env.DATABASE_URL!)
  await new Promise<void>(resolve => {
    const unsubscribe = pgListener.subscribe(LOCAL_INFERENCE_WAKE_CHANNEL, () => undefined, { onReconnect: resolve })
    f.beforeCleanup.push(async () => { unsubscribe(); await pgListener.close() })
  })
  const deps = { prisma: f.prisma, humanAuthorityAdmission: f.authority.admission,
    personalInferenceConfig: loadConfig(), atRestEncryptionKeyRing: ring, pgListener,
    localInferenceFrames: createLocalInferenceFrameRelay(), modelClient: new Proxy({}, { get() {
      throw new Error('This board workflow must not call a cloud provider')
    } }) } as unknown as ExecutionDependencies
  const source = { bindingId: f.binding.id, organizationId: f.organization.id, editorUserId: f.bindingOwner.id,
    teamId: f.team.id, config: loadConfig(), status: 'active' as const }
  f.beforeCleanup.push(async () => {
    await f.prisma.localInferenceAttempt.deleteMany({ where: { hostId: f.host.id } })
    await f.prisma.inferenceResourceAdmission.deleteMany({ where: { resourceId: resource.id } })
    await f.prisma.localInferenceResourceEnrollment.deleteMany({ where: { hostId: f.host.id } })
    await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { inferenceResourceId: null } })
    await f.prisma.localInferenceResource.delete({ where: { id: resource.id } })
  })
  return { ...f, ...r, context, deps, resource, source }
}

const fenced = <T>(f: Awaited<ReturnType<typeof fixture>>, action: () => Promise<T>) =>
  withRunExecutorFence(f.run.id, async () => { registerExecutorFence(f.run.id, f.token); return action() })

const waitForAttempt = async (f: Awaited<ReturnType<typeof fixture>>) => {
  for (let i = 0; i < 250; i++) {
    const row = await f.prisma.localInferenceAttempt.findFirst({ where: { runId: f.run.id } })
    if (row) return row
    await delay(10)
  }
  throw new Error('No supported local attempt was persisted')
}

const start = async (f: Awaited<ReturnType<typeof fixture>>, signal: AbortSignal) => {
  const local = await resolveRunLocalInferenceBinding(f.deps, f.context)
  assert.equal(local.kind, 'local')
  if (local.kind !== 'local') throw new Error('No admitted local lane')
  await persistRunLocalInferenceBinding(f.prisma, { binding: local.binding, runId: f.run.id })
  return dispatchLocalInference({ deps: f.deps, context: f.context, binding: local.binding,
    idleLimitMs: WORK_IDLE_LIMIT_MS, runFence: f.token, thinking: false, tools: [], signal,
    providerInput: finalizeProvenancedProviderInput([coverProviderInputComponent({ role: 'user',
      content: 'Read this company ticket and retain its sourced research checkpoint.' }, 'direct_prompt')]) })
}

const accept = async (f: Awaited<ReturnType<typeof fixture>>, beforeControl?: () => Promise<void>,
  expected: 'active' | 'fenced' = 'active') => {
  const originalHost = await prepareLocalInferenceBindingActivation(f.prisma, f.source, { humanAuthority: f.authority.admission })
  const boardResearch = await prepareBoardResearchAttemptCandidates(f.prisma, { hostId: f.host.id,
    humanAuthority: f.authority.admission })
  const lease = await f.prisma.$transaction(tx => pollLocalInferenceAttempt(tx, { hostEpoch: f.host.connectionEpoch,
    hostId: f.host.id, requestId: randomUUID(), encryptionKeyRing: ring, boardResearch }))
  assert.ok(lease?.dispatchFence)
  const request = lease.request as unknown as LocalInferenceAttemptRequest
  assert.equal(request.runId, f.run.id)
  assert.equal(request.bindingId, f.binding.id)
  assert.equal(request.modelDigest, f.binding.manifestDigest)
  const stillAuthorized = (tx: import('@prisma/client').Prisma.TransactionClient) => async () => {
    await consumeLocalInferenceBindingAuthority(tx, f.source, originalHost)
    return Boolean(await tx.localInferenceHost.count({ where: { id: f.host.id,
      connectionEpoch: f.host.connectionEpoch, revokedAt: null, pausedAt: null, custodianUserId: f.bindingOwner.id } }))
  }
  const controlAuthority = await prepareBoardResearchAttemptCandidates(f.prisma, { hostId: f.host.id,
    attemptId: request.attemptId, humanAuthority: f.authority.admission })
  await beforeControl?.()
  assert.equal(await f.prisma.$transaction(tx => controlLocalInferenceAttempt({
    tx, hostEpoch: f.host.connectionEpoch, hostId: f.host.id,
    attemptId: request.attemptId, dispatchFence: lease.dispatchFence!, stillAuthorized: stillAuthorized(tx),
    boardResearch: controlAuthority })), expected)
  return { request, lease, stillAuthorized }
}

const receipt = async (f: Awaited<ReturnType<typeof fixture>>, accepted?: Awaited<ReturnType<typeof accept>>) => {
  const { request, lease, stillAuthorized } = accepted ?? await accept(f)
  assert.equal(await f.prisma.$transaction(async tx => {
    const accepted = await recordLocalInferenceResult(tx, { hostId: f.host.id, encryptionKeyRing: ring,
      resourceId: f.resource.id, receipt: { attemptId: request.attemptId, dispatchFence: lease.dispatchFence!,
        result: resultFor(f.binding.manifestDigest) }, stillAuthorized: stillAuthorized(tx) })
    if (accepted) await settleLocalInferenceAttemptAdmission(tx, { ...lease.admission,
      attemptId: request.attemptId, confirmed: true })
    return accepted
  }), true)
  return request
}

test('truthful sponsored ticket.work reaches the supported local fixture request/receipt with no human actor or cloud call', async t => {
  const f = await fixture(t)
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'pending', executorToken: null } })
  await withRunExecutorFence(f.run.id, async () => {
    const admission = await resolveRunLocalInferenceBinding(f.deps, f.context)
    assert.equal(admission.kind, 'local', 'funding admission precedes the executor claim')
    if (admission.kind !== 'local') throw new Error('No pre-claim local admission')
    const consumeAdmission = () => f.prisma.$transaction(async tx => admission.binding.lockSourceAuthority?.(tx))
    await assert.rejects(consumeAdmission(), RunFencedError, 'pre-claim admission cannot deliver input')
    assert.equal(await f.prisma.localInferenceAttempt.count({ where: { runId: f.run.id } }), 0)
    await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'running', executorToken: f.token } })
    registerExecutorFence(f.run.id, f.token)
    await assert.rejects(consumeAdmission(), /AUTHORITY_CHANGED/, 'dispatch must prepare a new claimed receipt')
    assert.equal(await authorizeLocalInferenceRecipient(f.deps, f.context), true)
    const controller = new AbortController()
    const pending = start(f, controller.signal)
    f.beforeCleanup.unshift(async () => { controller.abort(); await pending.catch(() => undefined) })
    await waitForAttempt(f)
    const request = await receipt(f)
    assert.equal((await pending).outputText, 'SERIAL_BOARD_LOCAL_RECEIPT')
    t.diagnostic(JSON.stringify({ boundary: 'bounded-local-fixture-receipt', workId: f.work.id, runId: f.run.id,
      attemptId: request.attemptId, invocationId: request.invocationId, authorizationId: f.authorization.id,
      actualActor: f.context.originalHumanActor!.actor, localBindingId: request.bindingId }))
    assert.equal(request.runFence, f.token)
    assert.equal(f.context.originalHumanActor!.actor.actorType, 'agent')
    assert.equal(f.context.originalHumanActor!.actionContext.effectiveUserId, undefined)
    assert.equal(f.context.run.principalUserId, null)
    assert.equal(await f.prisma.localInferenceAttempt.count({ where: { runId: f.run.id } }), 1)
    assert.equal((await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })).researchReadyEventId, null)
  })
})

test('board capability refuses serialization, another run/team, stale binding/host/source, paused/reassigned work and current custody loss', async t => {
  const f = await fixture(t)
  await fenced(f, async () => {
    const capability = await prepareBoardResearchLocalAuthority(f.prisma, f.context, f.authority.admission)
    assert.ok(capability)
    const consume = (value = capability, context = f.context) => f.prisma.$transaction(async tx => {
      await lockBoardResearchLocalAuthority(tx, value, context)
      return consumeBoardResearchLocalAuthority(tx, value, context)
    })
    releaseExecutorFence(f.run.id)
    await assert.rejects(consume(), RunFencedError, 'a released claim cannot consume source authority')
    registerExecutorFence(f.run.id, f.token)
    await assert.rejects(consume(JSON.parse(JSON.stringify(capability)) as BoardResearchLocalAuthority), /AUTHORITY_MISSING/)
    await assert.rejects(consume(capability, { ...f.context, run: { ...f.context.run, id: randomUUID() } }), RunFencedError)
    await assert.rejects(consume(capability, { ...f.context, channel: { ...f.context.channel, owningTeamId: randomUUID() } }), /AUTHORITY_CHANGED/)
    await f.prisma.agentLocalInferenceBinding.update({ where: { id: f.binding.id }, data: { revision: { increment: 1 } } })
    await assert.rejects(consume(), /AUTHORITY_CHANGED/)
    await f.prisma.agentLocalInferenceBinding.update({ where: { id: f.binding.id }, data: { revision: f.binding.revision } })
    await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { connectionEpoch: { increment: 1 } } })
    await assert.rejects(consume(), /AUTHORITY_CHANGED/)
    await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: { connectionEpoch: f.host.connectionEpoch } })
    await f.prisma.agentTicketWork.update({ where: { id: f.work.id }, data: { status: 'parked', stateReason: 'trigger_disabled' } })
    await assert.rejects(consume(), /AUTHORITY_CHANGED/)
    await f.prisma.agentTicketWork.update({ where: { id: f.work.id }, data: { status: 'active', stateReason: null } })
    await f.prisma.task.update({ where: { id: f.work.taskId }, data: { assigneeAgentId: f.coordinator.id } })
    await assert.rejects(consume(), /AUTHORITY_CHANGED/)
    await f.prisma.task.update({ where: { id: f.work.taskId }, data: { assigneeAgentId: f.researcher.id } })
    const requests = f.authority.requestCount()
    await consume()
    assert.equal(f.authority.requestCount(), requests, 'no UOA HTTP under the effect fence')
    await f.prisma.uoaAssuranceCredential.update({ where: { id: f.authority.identity(f.person.id).assuranceCredentialId },
      data: { revokedAt: new Date() } })
    await assert.rejects(consume(), /AUTHORITY_(REVOKED|LOCAL_REQUIRED)/)
  })
})

test('a model receipt remains durable when the sponsor is revoked after acceptance; no output or next company is admitted', async t => {
  const f = await fixture(t)
  await fenced(f, async () => {
    const controller = new AbortController()
    const pending = start(f, controller.signal)
    const outcome = pending.catch(error => error as Error)
    f.beforeCleanup.unshift(async () => { controller.abort(); await outcome })
    const attempt = await waitForAttempt(f)
    const accepted = await accept(f)
    const renewal = await prepareBoardResearchAttemptCandidates(f.prisma, { hostId: f.host.id,
      attemptId: attempt.id, humanAuthority: f.authority.admission })
    // The supported fixture host may finish the accepted generation; it does not regain sponsor authority.
    await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: { enabled: false } })
    assert.equal(await f.prisma.$transaction(tx => controlLocalInferenceAttempt({
      tx, hostEpoch: f.host.connectionEpoch, hostId: f.host.id,
      attemptId: attempt.id, dispatchFence: accepted.lease.dispatchFence!, boardResearch: renewal,
      stillAuthorized: accepted.stillAuthorized(tx) })), 'fenced')
    await receipt(f, accepted)
    assert.match(String(await outcome), /AUTHORITY_REVOKED/)
    assert.ok((await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attempt.id } })).encryptedResult)
    assert.equal(await f.prisma.agentTicketWork.count({ where: { agentId: f.researcher.id } }), 1)
    assert.equal((await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })).researchReadyEventId, null)
  })
})


test('revocation between original preparation and host pickup holds the queued input, including repeat poll', async t => {
  const f = await fixture(t)
  await fenced(f, async () => {
    const controller = new AbortController()
    const pending = start(f, controller.signal).catch(error => error as Error)
    f.beforeCleanup.unshift(async () => { controller.abort(); await pending })
    const attempt = await waitForAttempt(f)
    const boardResearch = await prepareBoardResearchAttemptCandidates(f.prisma, { hostId: f.host.id,
      humanAuthority: f.authority.admission })
    await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: { enabled: false } })
    const poll = () => f.prisma.$transaction(tx => pollLocalInferenceAttempt(tx, { hostEpoch: f.host.connectionEpoch,
      hostId: f.host.id, requestId: randomUUID(), encryptionKeyRing: ring, boardResearch }))
    assert.equal(await poll(), null)
    assert.equal(await poll(), null)
    const held = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attempt.id } })
    assert.equal(held.state, 'queued')
    assert.equal(held.acceptedAt, null)
    assert.equal(held.failureReason, 'board_research_revoked')
  })
})

test('the saved sponsor cannot substitute for the binding owner standing sign-in', async t => {
  const f = await fixture(t, true)
  await fenced(f, async () => {
    const capability = await prepareBoardResearchLocalAuthority(f.prisma, f.context, f.authority.admission)
    assert.ok(capability)
    // Product-specific custody revocation; no local membership mirror is introduced.
    const ownerProof = f.authority.identity(f.bindingOwner.id).assuranceCredentialId
    const sponsorProof = f.authority.identity(f.person.id).assuranceCredentialId
    assert.notEqual(ownerProof, sponsorProof)
    await f.prisma.uoaAssuranceCredential.update({ where: { id: ownerProof }, data: { revokedAt: new Date() } })
    assert.equal((await f.authority.admission.prepare({ organizationId: f.organization.id, teamId: f.team.id,
      userId: f.person.id, uoaIdentity: f.authority.identity(f.person.id) })).decision.status, 'allowed')
    await assert.rejects(prepareBoardResearchLocalAuthority(f.prisma, f.context, f.authority.admission), /AUTHORITY_LOCAL_REQUIRED/)
    await assert.rejects(f.prisma.$transaction(async tx => {
      await lockBoardResearchLocalAuthority(tx, capability, f.context)
      await consumeBoardResearchLocalAuthority(tx, capability, f.context)
    }), /AUTHORITY_LOCAL_REQUIRED/)
  })
})


for (const change of ['content', 'foreign_team', 'unknown_private_author', 'known_private_author', 'host_epoch', 'binding_revision', 'disabled_policy', 'ended_work',
  'archived_task', 'executor_loss', 'expired_receipt', 'missing_proof'] as const) {
  test(`${change} after preparation refuses local pickup using the current exact source`, async t => {
    const f = await fixture(t)
    await fenced(f, async () => {
      const message = await f.prisma.message.create({ data: { threadId: f.work.threadId, role: 'user',
        userId: f.person.id, content: 'An admitted sourced company finding.',
        basisScopes: { create: { organizationId: f.organization.id,
          scopeType: 'project', scopeId: f.project.id } } } })
      f.context.consumedSources.recordAdmittedVersion!({ kind: 'message', id: message.id,
        version: '1', hash: hashJsonValue(message.content) })
      const controller = new AbortController()
      const pending = start(f, controller.signal).catch(error => error as Error)
      f.beforeCleanup.unshift(async () => { controller.abort(); await pending })
      const attempt = await waitForAttempt(f)
      const boardResearch = await prepareBoardResearchAttemptCandidates(f.prisma, { hostId: f.host.id,
        humanAuthority: f.authority.admission })
      if (change === 'content') await f.prisma.message.update({ where: { id: message.id }, data: { content: 'Changed.' } })
      if (change === 'foreign_team') await f.prisma.messageBasisScope.create({ data: {
        messageId: message.id, organizationId: f.organization.id, scopeType: 'team', scopeId: randomUUID() } })
      if (change === 'unknown_private_author') await f.prisma.messageDisclosureSource.create({ data: {
        messageId: message.id, organizationId: f.organization.id, sourceChannelId: f.channel.id, sourceAuthorUserId: null } })
      if (change === 'known_private_author') await f.prisma.messageDisclosureSource.create({ data: {
        messageId: message.id, organizationId: f.organization.id, sourceChannelId: f.channel.id, sourceAuthorUserId: f.person.id } })
      if (change === 'missing_proof') await f.prisma.localInferenceAttempt.update({ where: { id: attempt.id },
        data: { boardResearchInputAuthority: Prisma.DbNull } })
      if (change === 'ended_work') await f.prisma.agentTicketWork.update({ where: { id: f.work.id },
        data: { status: 'done', endedAt: new Date(), endedReason: 'left_flow', stateReason: 'left_flow' } })
      if (change === 'archived_task') await f.prisma.task.update({ where: { id: f.work.taskId }, data: { archivedAt: new Date() } })
      if (change === 'executor_loss') await f.prisma.run.update({ where: { id: f.run.id }, data: { executorToken: randomUUID() } })
      if (change === 'expired_receipt') f.authority.setUnavailable(true)
      if (change === 'disabled_policy') await f.prisma.scopedSetting.updateMany({ where: { organizationId: f.organization.id,
        key: 'inference.localAgents.enabled' }, data: { value: false } })
      if (change === 'host_epoch') await f.prisma.localInferenceHost.update({ where: { id: f.host.id },
        data: { connectionEpoch: { increment: 1 } } })
      if (change === 'binding_revision') await f.prisma.agentLocalInferenceBinding.update({ where: { id: f.binding.id },
        data: { revision: { increment: 1 } } })
      assert.equal(await f.prisma.$transaction(tx => pollLocalInferenceAttempt(tx, {
        hostEpoch: f.host.connectionEpoch, hostId: f.host.id,
        requestId: randomUUID(), encryptionKeyRing: ring, boardResearch })), null)
      const held = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attempt.id } })
      assert.equal(held.state, 'queued')
      assert.equal(held.resourceAdmissionId, null)
      assert.match(held.failureReason!, /board_research_(source_changed|changed|local_required|unavailable|input_proof_changed)/)
    })
  })
}

test('changed admitted source after host acceptance retains the physical receipt and withholds output', async t => {
  const f = await fixture(t)
  await fenced(f, async () => {
    const message = await f.prisma.message.create({ data: { threadId: f.work.threadId, role: 'user',
      userId: f.person.id, content: 'The exact admitted research source.' } })
    f.context.consumedSources.recordAdmittedVersion!({ kind: 'message', id: message.id,
      version: '1', hash: hashJsonValue(message.content) })
    const controller = new AbortController()
    const outcome = start(f, controller.signal).catch(error => error as Error)
    f.beforeCleanup.unshift(async () => { controller.abort(); await outcome })
    const attempt = await waitForAttempt(f)
    const accepted = await accept(f)
    await f.prisma.message.update({ where: { id: message.id }, data: { content: 'Source changed after native acceptance.' } })
    await receipt(f, accepted)
    assert.match(String(await outcome), /AUTHORITY_CHANGED/)
    const retained = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attempt.id } })
    assert.equal(retained.state, 'completed')
    assert.ok(retained.encryptedResult)
    assert.equal((await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })).researchReadyEventId, null)
  })
})


test('sponsor revocation after lease preparation fences native acceptance before provider work starts', async t => {
  const f = await fixture(t)
  await fenced(f, async () => {
    const controller = new AbortController()
    const pending = start(f, controller.signal).catch(error => error as Error)
    f.beforeCleanup.unshift(async () => { controller.abort(); await pending })
    const attempt = await waitForAttempt(f)
    await accept(f, async () => {
      await f.prisma.agentTrigger.update({ where: { id: f.trigger.id }, data: { enabled: false } })
    }, 'fenced')
    const held = await f.prisma.localInferenceAttempt.findUniqueOrThrow({ where: { id: attempt.id } })
    assert.equal(held.state, 'leased')
    assert.equal(held.acceptedAt, null)
    assert.equal(held.failureReason, 'board_research_revoked')
  })
})
