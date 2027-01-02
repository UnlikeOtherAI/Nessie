import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { assertRunAdmission, recordManualStartDelivery } from '@nessie/db'
import type { ExecutorCodingSessionSummary, ExecutorSessionViewExchange } from '@nessie/schemas'
import { privateAssignmentFixture } from './private-assignment-fixture.js'
import { CODING_SESSIONS_FACTS, LOCAL_APPS, localAppsDescriptor } from './lease-fixture.js'
import { canonicalExecutorJson, canonicalExecutorPayload } from '../src/executor-canonical-json.js'
import { submitExecutorEnrollment, confirmExecutorEnrollment } from '../src/executor-pairing.js'
import { claimExecutorConnection, recordExecutorDaemonChallenge } from '../src/executor-daemon.js'
import { ensureExecutorLogicalTools } from '../src/executor-logical-tools.js'
import { setExecutorAgentAccessInTransaction } from '../src/executor-agent-access.js'
import { resolveExecutorAvailabilityCandidates } from '../src/executor-availability-resolution.js'
import { bindExecutorCandidateBundleInTransaction } from '../src/executor-binding.js'
import { executorCodingSessionOwnerKey } from '../src/executor-coding-session-owner.js'
import { createExecutorCommand } from '../src/executor-commands.js'
import { pollAuthorizedExecutorCommand, recordAuthorizedExecutorCommandReceipt } from '../src/executor-daemon-control.js'
import { executorCommandDigest, decryptExecutorCommandJson } from '../src/executor-command-codec.js'
import { ExecutorCodingSessionAuthoritySchema, executorCodingSessionResultScope,
  executorManagedSessionEvidenceInput, personalAssistantHomeKey } from '@nessie/schemas'
import { exchangeExecutorSessionViews } from '../src/executor-session-views.js'

/** A new real pairing and control-plane start; all external responses are signed synthetic fixture messages. */
export const originalCodingFixture = async (options: { maxSessions?: number; devStart?: boolean } = {}) => {
  const f = await privateAssignmentFixture()
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const machinePublicKey = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64url')
  const signature = (domain: string, payload: unknown) => sign(null,
    Buffer.from(canonicalExecutorPayload(domain, payload)), privateKey).toString('base64url')
  const descriptor = localAppsDescriptor(1, LOCAL_APPS,
    { codingSessions: CODING_SESSIONS_FACTS, mcpServers: ['coding-sessions', 'kelpie'] })
  const descriptorDigest = `sha256:${createHash('sha256').update(canonicalExecutorJson(descriptor)).digest('hex')}`
  const enrollment = { ...f.invitation, machinePublicKey, descriptorDigest }
  const pending = await submitExecutorEnrollment(f.prisma, { enrollmentId: f.invitation.enrollmentId,
    challenge: f.invitation.challenge, machinePublicKey,
    descriptor: { descriptor, signature: signature('nessie.executor.descriptor.v1', descriptor) },
    proof: signature('nessie.executor.enrollment.v1', { challenge: enrollment.challenge,
      descriptorDigest, enrollmentId: enrollment.enrollmentId, machinePublicKey }) })
  await confirmExecutorEnrollment(f.prisma, f.owner, { executorId: f.executorId, fingerprint: pending.fingerprint })
  if (options.maxSessions !== undefined) {
    await f.raw.executor.update({
      where: { id: f.executorId }, data: { devSettings: { maxSessions: options.maxSessions } },
    })
  }
  const channel = await f.raw.channel.create({ data: { label: 'Original coding fixture',
    organizationId: f.organizationId, projectId: f.projectId, teamId: f.teamId,
    ...(options.devStart ? {
      type: 'dm', visibility: 'private', systemChannelType: 'personal_assistant',
      dmKey: personalAssistantHomeKey({ organizationId: f.organizationId, userId: f.ownerId, teamId: f.teamId }),
      members: { create: { userId: f.ownerId } },
    } : { slug: `custody-${randomUUID()}` }),
  } })
  const tools = await f.prisma.$transaction(tx => ensureExecutorLogicalTools(tx, f.organizationId))
  const agent = await f.raw.agent.create({ data: { name: 'Original coding fixture', organizationId: f.organizationId,
    toolPolicy: Object.fromEntries(LOCAL_APPS.map(key => [tools.get(key as never)!, true])) } })
  await f.raw.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const thread = await f.raw.thread.create({ data: { channelId: channel.id, agentId: agent.id,
    startedByUserId: f.ownerId } })
  await f.prisma.$transaction(tx => setExecutorAgentAccessInTransaction(tx, f.owner,
    { executorId: f.executorId, agentId: agent.id, state: 'allowed' }))
  let epoch = ''
  let sessionPairingSource: Awaited<ReturnType<typeof claimExecutorConnection>>['sessionPairingSource']
  const connect = async () => {
    const challenge = randomUUID()
    await recordExecutorDaemonChallenge(f.prisma, { challenge, executorId: f.executorId,
      expiresAt: new Date(Date.now() + 60_000) })
    const accepted = await claimExecutorConnection(f.prisma, { challenge, executorId: f.executorId,
      signature: signature('nessie.executor.daemon.claim.v1', { challenge, executorId: f.executorId }) })
    epoch = accepted.connectionEpoch
    sessionPairingSource = accepted.sessionPairingSource
    return epoch
  }
  await connect()
  const ownerKey = executorCodingSessionOwnerKey(f.executorId, { actorUserId: f.ownerId, agentId: agent.id })
  const bind = async (actor = f.owner, admit = true) => {
    const message = await f.raw.message.create({ data: { threadId: thread.id, role: 'user',
      userId: actor.actor.actorId, content: 'Run synthetic coding fixture',
      ...(options.devStart ? {
        metadata: { devSessionStart: { executorId: f.executorId, fingerprint: 'fixture' } },
      } : {}),
    } })
    const run = await f.prisma.$transaction(async tx => {
      const origin = admit ? await recordManualStartDelivery(tx, actor, { agentId: agent.id },
        { kind: 'computer_launch', subjectId: thread.id, actionKey: message.id }) : null
      const started = await tx.run.create({ data: { threadId: thread.id, agentId: agent.id,
        triggerMessageId: message.id, triggerDeliveryId: origin?.triggerDeliveryId ?? null, status: 'running' } })
      if (origin) await assertRunAdmission(tx, {
        runId: started.id, agentId: agent.id, threadId: thread.id, messageId: message.id, actorContext: actor,
      })
      return started
    })
    const availability = await resolveExecutorAvailabilityCandidates(f.prisma, actor,
      { executorId: f.executorId, agentId: agent.id, operationKeys: LOCAL_APPS })
    assert.equal(availability.candidates.length, 1, JSON.stringify(availability.explanations))
    const bindings = await f.prisma.$transaction(tx => bindExecutorCandidateBundleInTransaction(tx, {
      actorContext: actor, actorUserId: actor.actor.actorId, candidateHandle: availability.candidates[0]!.handle,
      operationKeys: LOCAL_APPS, runId: run.id,
    }))
    return { runId: run.id, bindingId: bindings.find(binding => binding.operationKey === 'mcp.call')!.bindingId }
  }
  const command = async (binding: Awaited<ReturnType<typeof bind>>, actor = f.owner, tool = 'session_start',
    args?: Record<string, unknown>) => {
    const toolCall = await f.raw.toolCall.create({ data: { agentId: agent.id, runId: binding.runId,
      executorBindingId: binding.bindingId, inputSummary: 'Synthetic coding control',
      toolName: options.devStart && tool === 'session_start' ? 'coding_session_start' : 'executor_mcp_call',
      startedAt: new Date() } })
    const queue = await f.raw.queueJob.create({ data: { topic: 'executor.command', status: 'processing', payload: {},
      idempotencyKey: `original-custody:${f.executorId}:${randomUUID()}` } })
    const commandId = randomUUID()
    await f.prisma.$transaction(tx => createExecutorCommand(tx, { actorContext: actor, bindingId: binding.bindingId,
      commandId, encryptionSecret: f.encryption, expiresAt: new Date(Date.now() + 60_000), queueJobId: queue.id,
      toolCallId: toolCall.id, payload: { args: { server: 'coding-sessions', tool,
        arguments: args ?? (tool === 'session_start' ? { agent: 'claude', root: 'nessie', prompt: 'Synthetic fixture' } : {}) },
      owner: { actorUserId: actor.actor.actorId, agentId: agent.id } } }))
    return commandId
  }
  const poll = async () => {
    const payload = { connectionEpoch: epoch, executorId: f.executorId, observedAt: new Date().toISOString() }
    return pollAuthorizedExecutorCommand(f.prisma, f.encryption, { ...payload,
      signature: signature('nessie.executor.daemon.poll.v1', payload) }, new Date(), { humanAuthority: f.admission })
  }
  const result = async (commandId: string, sessionId: string, replay = false) => {
    const stored = await f.prisma.executorCommand.findUniqueOrThrow({ where: { id: commandId } })
    const scope = ExecutorCodingSessionAuthoritySchema.parse(
      decryptExecutorCommandJson(f.encryption, stored.deliveryPayloadCiphertext!).codingSessionAuthority)
    const proof = { kind: 'managed_start' as const, executorId: f.executorId,
      originalOwnerGeneration: scope.originalOwnerGeneration, ownerKey, sessionId, startCommandId: commandId }
    const answer = { success: true, content: [{ type: 'text', text: JSON.stringify({ sessionId,
      status: 'starting', agent: 'claude', startPhase: 'request_and_host_created',
      startEvidence: { ...proof, evidenceDigest: createHash('sha256').update(executorManagedSessionEvidenceInput(proof)).digest('hex') },
      resultScope: executorCodingSessionResultScope(scope) }) }] }
    const states = replay ? ['result_acknowledged'] as const : ['accepted', 'started', 'result_acknowledged'] as const
    for (const state of states) {
      const receipt = { commandId, state, occurredAt: new Date().toISOString(),
        ...(state === 'result_acknowledged' ? { resultDigest: executorCommandDigest(answer) } : {}) }
      const payload = { connectionEpoch: epoch, executorId: f.executorId, receipt }
      await recordAuthorizedExecutorCommandReceipt(f.prisma, f.encryption, { ...payload,
        signature: signature('nessie.executor.daemon.receipt.v1', payload),
        ...(state === 'result_acknowledged' ? { result: answer } : {}) }, new Date(), { humanAuthority: f.admission })
    }
  }
  const report = async (sessions: ExecutorCodingSessionSummary[], frames: ExecutorSessionViewExchange['frames'] = []) => {
    if (frames.length) {
      const request = { connectionEpoch: epoch, executorId: f.executorId,
        observedAt: new Date().toISOString(), frames: [] }
      const offers = await exchangeExecutorSessionViews(f.prisma, f.encryption, { ...request,
        signature: signature('nessie.executor.daemon.session_view.v1', request) }, new Date(), f.admission)
      frames = frames.map(frame => ({ ...frame, codingSessionAuthority: frame.codingSessionAuthority
        ?? offers.requests.find(row => row.sessionId === frame.sessionId)?.codingSessionAuthority }))
    }
    const payload = { connectionEpoch: epoch, executorId: f.executorId, observedAt: new Date().toISOString(),
      frames, sessions }
    return exchangeExecutorSessionViews(f.prisma, f.encryption, { ...payload,
      signature: signature('nessie.executor.daemon.session_view.v1', payload) }, new Date(), f.admission)
  }
  const start = async () => {
    const binding = await bind(), commandId = await command(binding), sessionId = randomUUID()
    assert.equal((await poll())?.commandId, commandId)
    await result(commandId, sessionId)
    const summary: ExecutorCodingSessionSummary = { sessionId, ownerKey, title: 'Original managed session',
      agent: 'claude', root: 'nessie', status: 'working', updatedAt: new Date().toISOString() }
    await report([summary])
    return { binding, commandId, sessionId, summary }
  }
  const cleanup = async () => {
    await f.raw.executorCommand.deleteMany({ where: { binding: { executorId: f.executorId } } })
    await f.raw.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `original-custody:${f.executorId}:` } } })
    await f.raw.run.deleteMany({ where: { threadId: thread.id } })
    await f.raw.executorConversationLease.deleteMany({ where: { executorId: f.executorId } })
    await f.raw.executorAvailabilityCandidate.deleteMany({ where: { executorId: f.executorId } })
    await f.raw.message.deleteMany({ where: { threadId: thread.id } })
    await f.raw.thread.delete({ where: { id: thread.id } })
    await f.raw.channel.delete({ where: { id: channel.id } })
    await f.raw.executor.deleteMany({ where: { organizationId: f.organizationId } })
    await f.raw.agent.delete({ where: { id: agent.id } })
    await f.cleanup()
  }
  return { ...f, agentId: agent.id, threadId: thread.id, channelId: channel.id, ownerKey,
    connect, bind, command, poll, result, report, start, cleanup,
    currentEpoch: () => epoch,
    acceptedSource: () => sessionPairingSource!, machinePublicKey,
    machinePrivateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url'),
    signControl: (type: string, payload: unknown) => signature(`nessie.executor.daemon.${type}.v1`, payload) }
}
