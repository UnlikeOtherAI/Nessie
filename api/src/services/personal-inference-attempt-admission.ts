import { PersonalInferenceAuthorityUnavailableError, personalInferenceAuthorityIsUnavailable } from '@nessie/team-admin'
import { consumePreparedPersonalInferenceAttempt, type PreparedPersonalInferenceAttempt } from './personal-inference-attempt-preparation.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { channelInTeamWhere } from '@nessie/db'
import { hashJsonValue, lockLocalInferenceRun, soleReaderOfChannel } from '@nessie/runtime'
import { ExecutorInferenceSourceSchema, GoalOwnerSchema, ObservedLocalModelSchema,
  PersonalInferenceAuthoritySchema, PersonalInferenceDelegationSnapshotSchema, PersonalInferenceInputAuthoritySchema,
  PersonalInferencePrincipalSchema, PersonalInferenceRunSnapshotSchema, isPersonalInferenceBuiltin,
  personalInferenceAuthorityDecision, sameExecutorInferenceSource } from '@nessie/schemas'
import { acquireAgentToolPolicyLock, personalInferenceScopePolicyRefusal,
  lockRootInferenceReservationInTransaction, readRootInferenceReservationState,
  readPersonalAutomationGrant, resolveRunOccurrenceDelivery, rootInferenceInvocationId } from '@nessie/team-admin'
import { personalInputSourcesAreAuthorized } from './personal-inference-input-authority.js'

/**
 * Source admission owns no receipt purpose. Original root/run locks serialize
 * acceptance with interruption; resource then attempt matches namespace settlement.
 */
export const authorizePersonalInferenceAttemptAdmission = async (tx: Prisma.TransactionClient, input: {
  attemptId: string; hostId: string; purpose: 'claim' | 'control'; config?: NessieConfig; prisma: PrismaClient; prepared?: PreparedPersonalInferenceAttempt
}): Promise<boolean> => {
  if (!input.config || !['local', 'selfHosted', 'hosted'].includes(input.config.mode)) return false
  try {
    const original = await tx.localInferenceAttempt.findFirst({ where: { id: input.attemptId, hostId: input.hostId } })
    if (!original || input.purpose === 'claim' && original.acceptedAt !== null) return false
    const source = ExecutorInferenceSourceSchema.safeParse(original.inferenceSource)
    const authority = PersonalInferenceAuthoritySchema.safeParse(original.personalAuthority)
    const delegationPin = PersonalInferenceDelegationSnapshotSchema.safeParse(original.personalDelegationSnapshot)
    const proof = PersonalInferenceInputAuthoritySchema.safeParse(original.personalInputAuthority)
    if (!source.success || source.data.kind !== 'chatgpt' || !authority.success || !delegationPin.success
      || !proof.success || proof.data.requestDigest !== original.requestDigest
      || Buffer.byteLength(JSON.stringify(proof.data), 'utf8') > 512 * 1024) return false
    const principal = authority.data.principal
    if (principal.organizationId !== original.organizationId || authority.data.runId !== original.runId
      || original.rootReservationRunId !== authority.data.rootRunId
      || original.rootReservationInvocationId !== rootInferenceInvocationId(original.runId, original.invocationId)) {
      return false
    }
    await lockRootInferenceReservationInTransaction(tx, original.rootReservationRunId!)
    await lockLocalInferenceRun(tx, original.runId)
    const reservation = await readRootInferenceReservationState(tx, original.rootReservationRunId!,
      original.rootReservationInvocationId!)
    if (reservation !== 'reserved' && !(original.acceptedAt && reservation === 'unknown')) return false
    // All custom/builtin Save writers take this shared agent lock before local policy activation.
    await acquireAgentToolPolicyLock(tx, authority.data.agent.id)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(
      hashtextextended(${`local-inference-policy:${principal.organizationId}`}::text, 0))`
    const route = await tx.localInferenceHost.findFirst({ where: { id: input.hostId,
      role: 'chatgpt', organizationId: principal.organizationId, custodianUserId: principal.ownerUserId,
    }, select: { inferenceResourceId: true } })
    if (!route?.inferenceResourceId) return false
    await tx.$queryRaw`SELECT id FROM local_inference_resources
      WHERE id = ${route.inferenceResourceId}::uuid FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM local_inference_hosts WHERE id = ${input.hostId}::uuid FOR SHARE`
    const resource = await tx.localInferenceResource.findFirst({ where: { id: route.inferenceResourceId,
      organizationId: principal.organizationId, custodianUserId: principal.ownerUserId,
      pausedAt: null, healthReason: null }, select: { inferenceSource: true } })
    const currentSource = ExecutorInferenceSourceSchema.safeParse(resource?.inferenceSource)
    if (!currentSource.success || !sameExecutorInferenceSource(source.data, currentSource.data)) return false
    const run = await tx.run.findFirst({ where: { id: original.runId,
      thread: { channel: { organizationId: principal.organizationId,
        ...channelInTeamWhere(principal.teamId, principal.ownerUserId) } } },
      include: { thread: { include: { channel: { include: { members: { select: { userId: true }, take: 2 } } } } } } })
    const pin = PersonalInferenceRunSnapshotSchema.safeParse(run?.personalInferenceSnapshot)
    if (!run || run.status !== 'running' || run.cancelRequestedAt || run.executorToken !== original.runFence
      || !pin.success
      || soleReaderOfChannel(run.thread.channel) !== principal.ownerUserId
      || pin.data.bindingId !== original.bindingId || pin.data.hostId !== original.hostId
      || pin.data.hostEpoch !== original.hostEpoch || pin.data.modelDigest !== original.modelDigest
      || !sameExecutorInferenceSource(pin.data.inferenceSource, source.data)
      || hashJsonValue({ ...pin.data.personalAuthority, runId: original.runId }) !== hashJsonValue(authority.data)
      || (run.goalBudgetRootRunId ?? run.delegationRootRunId ?? run.id) !== authority.data.rootRunId) return false
    // Save uses the same agent row; the private choice cannot mutate during this admission transaction.
    await tx.$queryRaw`SELECT id FROM agents WHERE id = ${authority.data.agent.id}::uuid FOR SHARE`
    const agent = await tx.agent.findFirst({ where: { id: authority.data.agent.id, deletedAt: null,
      OR: [{ organizationId: principal.organizationId }, { organizationId: null, systemManaged: true }] } })
    if (!agent || (agent.systemManaged ? !isPersonalInferenceBuiltin(agent)
      || authority.data.agent.kind !== 'builtin_private_overlay'
      : authority.data.agent.kind !== 'private' || agent.visibility !== 'private'
        || agent.ownerUserId !== principal.ownerUserId || agent.teamId !== principal.teamId)) return false
    const binding = await tx.agentLocalInferenceBinding.findFirst({ where: { id: original.bindingId,
      organizationId: principal.organizationId, agentId: agent.id, status: 'active',
      scopeUserId: agent.systemManaged ? principal.ownerUserId : '' } })
    const prepared = PersonalInferencePrincipalSchema.safeParse(binding?.personalPrincipal)
    if (!binding || !prepared.success || binding.revision !== pin.data.bindingRevision
      || binding.hostId !== original.hostId || binding.modelName !== pin.data.modelName
      || binding.manifestDigest !== original.modelDigest || binding.numCtx !== pin.data.contextWindowTokens
      || !sameExecutorInferenceSource(ExecutorInferenceSourceSchema.parse(binding.inferenceSource), source.data)
      || hashJsonValue(prepared.data) !== hashJsonValue(principal)) return false
    if (agent.systemManaged) {
      await tx.$queryRaw`SELECT id FROM model_subscription_agent_grants
        WHERE organization_id = ${principal.organizationId}::uuid AND agent_id = ${agent.id}::uuid
          AND scope_user_id = ${principal.ownerUserId} FOR SHARE`
      const grant = await tx.modelSubscriptionAgentGrant.findUnique({ where: { organizationId_agentId_scopeUserId: {
        organizationId: principal.organizationId, agentId: agent.id, scopeUserId: principal.ownerUserId,
      } } })
      if (!grant || grant.provider !== 'executor/chatgpt' || grant.localInferenceBindingId !== binding.id
        || grant.model !== pin.data.modelName) return false
    } else if (agent.provider !== 'executor/chatgpt' || agent.localInferenceBindingId !== binding.id
      || agent.model !== pin.data.modelName) return false
    const host = await tx.localInferenceHost.findFirst({ where: { id: original.hostId,
      inferenceResourceId: route.inferenceResourceId, connectionEpoch: original.hostEpoch, role: 'chatgpt',
      personalProfileId: source.data.profileId, personalTeamId: principal.teamId,
      pausedAt: null, revokedAt: null }, include: { personalDelegation: true } })
    const delegation = host?.personalDelegation
    if (!host || !delegation || host.executorId !== delegationPin.data.executorId
      || delegation.id !== delegationPin.data.delegationId
      || delegation.parentConnectionEpoch.toString() !== delegationPin.data.parentConnectionEpoch
      || host.publicKeyFingerprint !== delegationPin.data.publicKeyFingerprint
      || delegation.publicKeyFingerprint !== delegationPin.data.publicKeyFingerprint
      || delegation.publicKey !== host.publicKey || !host.publicKey
      || !host.lastSeenAt || !host.inventoryObservedAt || host.lastSeenAt.getTime() + 60_000 <= Date.now()
      || host.inventoryObservedAt.getTime() + 60_000 <= Date.now()) return false
    const models = ObservedLocalModelSchema.array().safeParse(host.inventory)
    const model = models.success ? models.data.find(item => item.name === pin.data.modelName
      && item.manifestDigest === original.modelDigest && sameExecutorInferenceSource(item.inferenceSource, source.data))
      : null
    if (!model?.providerModelId || model.providerModelId !== pin.data.providerModelId
      || model.numCtxCap !== pin.data.contextWindowTokens || model.maxOutputTokens !== pin.data.naturalMaxOutputTokens
      || model.remoteHost !== null || model.remoteModel !== null) return false
    const originalSources = await consumePreparedPersonalInferenceAttempt(tx, input)
    const live = originalSources?.principal
    if (!live || !originalSources) return false
    const liveAuthority = personalInferenceAuthorityDecision(authority.data, live,
      model.personalBackgroundConsentRevision ?? null)
    if (!liveAuthority.allowed
      || await personalInferenceScopePolicyRefusal(tx, { organizationId: principal.organizationId,
        teamId: principal.teamId, ownerUserId: principal.ownerUserId,
        entitlements: originalSources.entitlements })) return false
    const root = await tx.run.findFirst({ where: { id: authority.data.rootRunId,
      thread: { channel: { organizationId: principal.organizationId,
        ...channelInTeamWhere(principal.teamId, principal.ownerUserId) } } },
      include: { thread: { include: { channel: { include: { members: { select: { userId: true }, take: 2 } } } } } } })
    if (!root || root.cancelRequestedAt || root.status === 'cancelled'
      || soleReaderOfChannel(root.thread.channel) !== principal.ownerUserId) return false
    if (authority.data.origin.kind === 'background') {
      const origin = authority.data.origin
      if (root.triggerId !== origin.automationId) return false
      // Revocation and acceptance serialize under this transaction, after
      // the shared agent/source locks. A read outside it is no admission proof.
      await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${root.triggerId}::uuid FOR SHARE`
      const grant = await readPersonalAutomationGrant(tx, { automationId: root.triggerId,
        principal: live, agentId: authority.data.agent.id, binding: pin.data,
        rootThreadId: root.threadId, rootChannelId: root.thread.channelId,
        // The receipt through the root's lineage: a continuation holds none of its own (D1).
        rootOccurrence: await resolveRunOccurrenceDelivery(tx, { runId: root.id,
          agentId: authority.data.agent.id, threadId: root.threadId,
          organizationId: principal.organizationId }),
        backgroundConsentRevision: model.personalBackgroundConsentRevision ?? null,
        authorizationRevision: origin.authorizationRevision })
      if (!grant || origin.backgroundConsentRevision !== grant.backgroundConsentRevision) return false
    } else {
      if (root.triggerId || !root.triggerMessageId) return false
      const origin = await tx.message.findFirst({ where: { id: root.triggerMessageId, threadId: root.threadId,
        userId: principal.ownerUserId, role: 'user', agentId: null, deletedAt: null }, select: { id: true } })
      if (!origin) return false
    }
    const goalOwner = GoalOwnerSchema.safeParse({ kind: run.goalOwnerKind ?? root.goalOwnerKind,
      id: run.goalOwnerId ?? root.goalOwnerId })
    return personalInputSourcesAreAuthorized(tx as PrismaClient, { entitlements: originalSources.entitlements,
      actorContext: originalSources.actorContext, proof: proof.data, principal: live,
      runId: run.id, threadId: run.threadId, channelId: run.thread.channelId,
      goalOwner: goalOwner.success ? goalOwner.data : null })
  } catch (error) {
    if (personalInferenceAuthorityIsUnavailable(error)) throw new PersonalInferenceAuthorityUnavailableError()
    // Unreadable/withdrawn source metadata is never permission to decrypt or accept private input.
    return false
  }
}
