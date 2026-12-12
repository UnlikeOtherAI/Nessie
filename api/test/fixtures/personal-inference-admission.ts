import type { HumanAuthorityAdmission } from '@nessie/runtime'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import type { TestContext } from 'node:test'
import { loadConfig } from '@nessie/config'
import { initialGoalBudget, reserveRootInferenceInTransaction, rootInferenceInvocationId } from '@nessie/team-admin'
import { hashJsonValue, LOCAL_INFERENCE_ENABLED_SETTING_KEY, sealLocalInferenceAttempt } from '@nessie/runtime'
import { LocalInferenceAttemptRequestSchema, ObservedLocalModelSchema, PersonalInferenceRunSnapshotSchema,
  privateAgentHomeKey } from '@nessie/schemas'
import { signLocalInferenceEnvelope } from '@nessie/local-inference-host'
import { barrierClient, createRun, seedLiveness } from '../../../packages/db/test/run-liveness-fixture.js'
import { createConsumedSourceSink } from '../../../worker/src/run/execute/disclosure-basis.js'
import { sourceReceiptFromSink } from '../../../worker/src/run/execute/context-source-receipt.js'
import { coverProviderInputComponent, finalizeProvenancedProviderInput, retainPersonalProviderInputAuthority }
  from '../../../worker/src/run/execute/provenanced-provider-input.js'
import { answerLocalInferenceDaemonRequest } from '../../src/services/local-inference-daemon-requests.js'
import { authenticateLocalInferenceDaemonEnvelope } from '../../src/services/local-inference-daemon-intake.js'

const key = () => {
  const pair = generateKeyPairSync('ed25519')
  const publicDer = pair.publicKey.export({ format: 'der', type: 'spki' })
  return { publicKey: publicDer.toString('base64url'),
    privateKey: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
    fingerprint: `sha256:${createHash('sha256').update(publicDer).digest('hex')}` }
}

/** Actual DB authority and signed daemon requests; no provider call or readiness assertion. */
export const personalAdmissionFixture = async (t: TestContext, builtin?: 'personal_assistant' | 'agent-designer') => {
  const prisma = barrierClient(), seed = await seedLiveness(prisma)
  const extraUserIds: string[] = [], extraThreadIds: string[] = [], extraChannelIds: string[] = []
  const ownerId = randomUUID(), hostId = randomUUID(), executorId = randomUUID(), bindingId = randomUUID()
  t.after(async () => {
    await prisma.localInferenceAttempt.deleteMany({ where: { organizationId: seed.organizationId } })
    await prisma.inferenceResourceAdmission.deleteMany({ where: { resource: { organizationId: seed.organizationId } } })
    await prisma.agent.updateMany({ where: { id: seed.agentId }, data: { localInferenceBindingId: null } })
    await prisma.modelSubscriptionAgentGrant.deleteMany({ where: { organizationId: seed.organizationId } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: seed.organizationId } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId: seed.organizationId } })
    await prisma.executorPersonalInferenceDelegation.deleteMany({ where: { organizationId: seed.organizationId } })
    await prisma.localInferenceResource.deleteMany({ where: { organizationId: seed.organizationId } })
    await prisma.executor.deleteMany({ where: { id: executorId } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId: seed.organizationId } })
    await prisma.systemCursor.deleteMany({ where: { namespace: 'local_inference_policy_version', scopeKey: seed.organizationId } })
    await prisma.run.deleteMany({ where: { threadId: { in: extraThreadIds } } })
    await prisma.thread.deleteMany({ where: { id: { in: extraThreadIds } } })
    await prisma.channel.deleteMany({ where: { id: { in: extraChannelIds } } })
    await seed.cleanup()
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, ...extraUserIds] } } })
    await prisma.$disconnect()
  })
  const owner = await prisma.user.create({ data: { id: ownerId,
    email: `${ownerId}@personal-admission-fixture.test`, displayName: 'Local admission fixture' } })
  await prisma.organizationMember.create({ data: { organizationId: seed.organizationId, userId: owner.id } })
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: seed.threadId }, include: { channel: true } })
  const teamId = thread.channel.teamId!
  await prisma.teamMember.create({ data: { teamId, userId: owner.id } })
  await prisma.channel.update({ where: { id: thread.channelId }, data: { dmKey: privateAgentHomeKey({
    organizationId: seed.organizationId, agentId: seed.agentId, ownerUserId: owner.id }) } })
  await prisma.channelMember.create({ data: { channelId: thread.channelId, userId: owner.id } })
  const parent = key(), companion = key(), coordinator = key()
  const source = { kind: 'chatgpt' as const, processing: 'openai_cloud' as const,
    billingSource: 'personal_plan' as const, profileId: randomUUID(), accountGeneration: 1, consentRevision: 1 }
  const principal = { organizationId: seed.organizationId, teamId, ownerUserId: owner.id,
    ownerSubject: `local:${owner.id}`, serverOrigin: 'https://admission.example',
    identityIssuer: 'https://admission.example/.well-known/nessie-local-identity' }
  await prisma.executor.create({ data: { id: executorId, organizationId: seed.organizationId,
    scopeKind: 'private', pairingOwnerUserId: owner.id, pairingTeamId: teamId, label: 'Admission parent',
    status: 'online', activeConnectionEpoch: 1n, lastSeenAt: new Date(), machinePublicKey: parent.publicKey,
    machineKeyFingerprint: parent.fingerprint } })
  const delegation = await prisma.executorPersonalInferenceDelegation.create({ data: { ...principal,
    executorId, profileId: source.profileId, publicKey: companion.publicKey,
    publicKeyFingerprint: companion.fingerprint,
    parentConnectionEpoch: 1n, expiresAt: new Date(Date.now() + 600_000) } })
  const model = ObservedLocalModelSchema.parse({ name: `chatgpt:${source.profileId}:gpt-6.1-sol`,
    displayName: 'GPT-6.1 Sol', providerModelId: 'gpt-6.1-sol', manifestDigest: 'a'.repeat(64),
    inferenceSource: source, capabilities: ['text', 'tools', 'thinking'], numCtxCap: 1_050_000,
    maxOutputTokens: 128_000, remoteHost: null, remoteModel: null, sizeBytes: null,
    reportedAt: new Date().toISOString() })
  const resource = await prisma.localInferenceResource.create({ data: { organizationId: seed.organizationId,
    custodianUserId: owner.id, inferenceSource: source, publicKey: coordinator.publicKey,
    publicKeyFingerprint: coordinator.fingerprint } })
  const host = await prisma.localInferenceHost.create({ data: { id: hostId, organizationId: seed.organizationId,
    custodianUserId: owner.id, role: 'chatgpt', transport: 'executor', executorId, displayLabel: 'Personal admission',
    connectionEpoch: 1, personalProfileId: source.profileId, personalTeamId: teamId,
    personalDelegationId: delegation.id, publicKey: companion.publicKey, publicKeyFingerprint: companion.fingerprint,
    inferenceResourceId: resource.id, inventory: [model], inventoryObservedAt: new Date(), lastSeenAt: new Date() } })
  await prisma.agent.update({ where: { id: seed.agentId }, data: { ownerUserId: builtin ? null : owner.id,
    visibility: builtin ? 'team' : 'private', organizationId: seed.organizationId,
    teamId: builtin ? null : teamId, provider: builtin ? null : 'executor/chatgpt',
    model: builtin ? null : model.name, systemManaged: Boolean(builtin),
    agentKind: builtin === 'personal_assistant' ? 'personal_assistant' : 'shared',
    surfacePolicy: builtin === 'personal_assistant' ? 'dm_only' : 'shared',
    delegationMode: builtin ? 'act_as_requesting_user' : 'none',
    systemSlug: builtin === 'agent-designer' ? 'agent-designer' : null } })
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: seed.agentId } })
  const binding = await prisma.agentLocalInferenceBinding.create({ data: { id: bindingId,
    organizationId: seed.organizationId, agentId: agent.id, scopeUserId: builtin ? owner.id : '',
    hostId: host.id, inferenceSource: source, personalPrincipal: principal, modelName: model.name,
    manifestDigest: model.manifestDigest, capabilitySnapshot: model, numCtx: model.numCtxCap!,
    agentEditRevision: agent.updatedAt, policyVersion: 0, status: 'active', preparedEditorUserId: owner.id,
    preparedEditorTokenVersion: owner.tokenVersion, hostAuthorizationRevision: 1, hostConnectionEpoch: 1 } })
  if (builtin) await prisma.modelSubscriptionAgentGrant.create({ data: { organizationId: seed.organizationId,
    agentId: agent.id, scopeUserId: owner.id, supplierUserId: owner.id, provider: 'executor/chatgpt',
    model: model.name, localInferenceBindingId: binding.id } })
  else await prisma.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: binding.id } })
  await prisma.scopedSetting.create({ data: { organizationId: seed.organizationId, scope: 'organization',
    key: LOCAL_INFERENCE_ENABLED_SETTING_KEY, value: true, updatedByUserId: owner.id } })
  await prisma.systemCursor.create({ data: { namespace: 'local_inference_policy_version', scopeKey: seed.organizationId, valueBigInt: 0n } })
  const runFence = randomUUID()
  const runId = await createRun(prisma, seed, { status: 'running', executorToken: runFence })
  const origin = await prisma.message.create({ data: { threadId: thread.id, userId: owner.id,
    role: 'user', content: 'Soukromě to prověř pls.' } })
  const authority = { principal, runId, rootRunId: runId, soleReaderUserId: owner.id,
    agent: builtin ? { kind: 'builtin_private_overlay', id: agent.id, scopeUserId: owner.id,
      soleReaderUserId: owner.id, teamId } : { kind: 'private', id: agent.id, ownerUserId: owner.id, teamId },
    origin: { kind: 'interactive', requestingUserId: owner.id, rootRunId: runId } }
  const pin = PersonalInferenceRunSnapshotSchema.parse({ version: 1, provider: 'executor/chatgpt',
    personalAuthority: authority, inferenceSource: source, bindingId: binding.id, bindingRevision: binding.revision,
    hostId: host.id, hostEpoch: 1, modelName: model.name, modelDigest: model.manifestDigest,
    providerModelId: model.providerModelId, contextWindowTokens: model.numCtxCap, naturalMaxOutputTokens: 128_000 })
  await prisma.run.update({ where: { id: runId }, data: { personalInferenceSnapshot: pin,
    triggerMessageId: origin.id, localInferenceBindingId: binding.id, localInferenceBindingRevision: binding.revision,
    goalBudgetState: initialGoalBudget() } })
  const sink = createConsumedSourceSink()
  sink.add({ scopeType: 'channel', scopeId: thread.channelId })
  sink.addPrivateConversationSource({ sourceAuthorUserId: owner.id, sourceChannelId: thread.channelId })
  sink.recordAdmittedVersion?.({ kind: 'message', id: origin.id, version: '1', hash: hashJsonValue(origin.content) })
  const receipt = sourceReceiptFromSink(`run-source:${runId}`, sink)
  assert.equal(receipt.source.hash, hashJsonValue({ basis: receipt.basis, privateSources: receipt.privateSources,
    versions: receipt.versions, sharedScopes: receipt.sharedScopes }))
  const messages = [coverProviderInputComponent({ role: 'user' as const, content: origin.content },
    'conversation', [receipt])]
  const sealed = finalizeProvenancedProviderInput(messages)
  assert.equal(sealed.kind, 'ready')
  if (sealed.kind !== 'ready') throw new Error('Trusted fixture input must finalize')
  const invocationId = randomUUID(), reservationId = rootInferenceInvocationId(runId, invocationId)
  await prisma.$transaction(tx => reserveRootInferenceInTransaction(tx, { rootRunId: runId,
    invocationId: reservationId, inputTokens: 20 }))
  const request = LocalInferenceAttemptRequestSchema.parse({ protocolVersion: 1, attemptId: randomUUID(),
    ...pin, personalAuthority: authority, runId, runFence, invocationId, bindingRevision: binding.revision,
    modelName: model.name, modelDigest: model.manifestDigest, numCtx: pin.contextWindowTokens,
    deadlineAt: new Date(Date.now() + 600_000).toISOString(), messages, tools: [] })
  const requestDigest = 'b'.repeat(64)
  const proof = retainPersonalProviderInputAuthority(sealed.providerInput, requestDigest, request.messages, receipt)
  assert.ok(proof)
  const ring = { activeVersion: 'fixture', keys: { fixture: 'fixture-personal-admission-secret' } }
  const attempt = await prisma.localInferenceAttempt.create({ data: { id: request.attemptId,
    runId, hostId: host.id, hostEpoch: 1, bindingId: binding.id, organizationId: seed.organizationId,
    modelDigest: model.manifestDigest, requestDigest, invocationId, runFence,
    deadlineAt: new Date(request.deadlineAt),
    encryptedRequest: Uint8Array.from(sealLocalInferenceAttempt(ring, request)),
    inferenceSource: source, personalAuthority: pin.personalAuthority, personalInputAuthority: proof,
    personalDelegationSnapshot: { delegationId: delegation.id, executorId,
      parentConnectionEpoch: '1', publicKeyFingerprint: companion.fingerprint },
    rootReservationRunId: runId, rootReservationInvocationId: reservationId } })
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  let sequence = 0
  const invoke = async (purpose: 'claim' | 'accept', body: unknown, tx?: Prisma.TransactionClient,
    humanAuthority?: HumanAuthorityAdmission) => {
    const wirePurpose = purpose === 'claim' ? 'poll' : 'control'
    const envelope = signLocalInferenceEnvelope({ body, machinePrivateKey: companion.privateKey,
      header: { purpose: wirePurpose, hostId: host.id, organizationId: seed.organizationId, connectionEpoch: '1',
        executorConnectionEpoch: '1', protocolVersion: 1, sequence: ++sequence, sentAt: new Date().toISOString() } })
    const daemon = await authenticateLocalInferenceDaemonEnvelope(prisma, { config, envelope, body,
      purpose: wirePurpose })
    if (!daemon) return { code: 'LIVE_AUTH_REFUSED' }
    const authorization = daemon.authorization
    const requestPrisma = tx ? new Proxy(prisma, { get(target, property) {
      if (property === '$transaction') return (run: (client: Prisma.TransactionClient) => Promise<unknown>) => run(tx)
      return Reflect.get(target, property)
    } }) : prisma
    return answerLocalInferenceDaemonRequest({ authorization, config, envelope, encryptionKeyRing: ring, humanAuthority,
      prisma: requestPrisma,
      resourceId: () => resource.id, setResourceId: () => undefined, track: () => undefined, untrack: () => undefined,
    }, purpose, body, sequence)
  }
  return { prisma, seed, owner, host, binding, resource, attempt, source, pin, invoke, config,
    ring, origin, teamId, executorId, delegation, thread, companion, extraUserIds, extraThreadIds, extraChannelIds }
}
