import { Prisma, type PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { hashJsonValue, soleReaderOfChannel } from '@nessie/runtime'
import { ExecutorInferenceSourceSchema, ObservedLocalModelSchema, PersonalInferenceAutomationGrantSchema,
  PersonalInferencePrincipalSchema, isPersonalInferenceBuiltin, sameExecutorInferenceSource } from '@nessie/schemas'
import { acquireAgentToolPolicyLock, personalInferenceCloudPolicyAllows, personalInferenceHostSourceIsCurrent,
  personalAutomationDefinitionDigest, personalInferenceScopePolicyRefusal,
  resolvePersonalInferenceHostPrincipal } from '@nessie/team-admin'
import { reconcilePersonalAutomationAttempts } from './personal-automation-reconciliation.js'

export class PersonalAutomationAuthorizationError extends Error {}
function refuse(): never {
  throw new PersonalAutomationAuthorizationError('Personal automation authority unavailable')
}

/** Explicit owner action; never inferred from trigger authorship or a model tool call. */
export const setPersonalAutomationAuthorization = async (prisma: PrismaClient, input: {
  config: NessieConfig; organizationId: string; teamId: string; ownerUserId: string;
  triggerId: string; authorize: boolean; expectedRevision: number;
}) => prisma.$transaction(async tx => {
  const trigger = await tx.agentTrigger.findFirst({ where: { id: input.triggerId,
    agent: { OR: [{ organizationId: input.organizationId }, { organizationId: null, systemManaged: true }] },
  }, include: { agent: true, targetChannel: { include: { members: { select: { userId: true }, take: 2 } } },
    targetThread: { include: { channel: { include: { members: { select: { userId: true }, take: 2 } } } } } } })
  let agent = trigger?.agent
  let channel = trigger?.targetThread?.channel ?? trigger?.targetChannel
  if (!trigger || !agent || !channel || trigger.type !== 'scheduled'
    || channel.organizationId !== input.organizationId || channel.teamId !== input.teamId
    || soleReaderOfChannel(channel) !== input.ownerUserId
    || (agent.systemManaged ? !isPersonalInferenceBuiltin(agent)
      : agent.visibility !== 'private' || agent.ownerUserId !== input.ownerUserId
        || agent.teamId !== input.teamId)) refuse()
  await acquireAgentToolPolicyLock(tx, agent.id)
  await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${trigger.id}::uuid FOR UPDATE`
  const current = await tx.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id },
    include: { agent: true, targetChannel: { include: { members: { select: { userId: true }, take: 2 } } },
      targetThread: { include: { channel: { include: { members: { select: { userId: true }, take: 2 } } } } } } })
  if (current.agentId !== agent.id || (current.targetChannelId && current.targetThread
    && current.targetChannelId !== current.targetThread.channelId)) refuse()
  agent = current.agent
  channel = current.targetThread?.channel ?? current.targetChannel
  if (!agent || !channel || current.type !== 'scheduled'
    || channel.organizationId !== input.organizationId || channel.teamId !== input.teamId
    || soleReaderOfChannel(channel) !== input.ownerUserId
    || (agent.systemManaged ? !isPersonalInferenceBuiltin(agent)
      : agent.visibility !== 'private' || agent.ownerUserId !== input.ownerUserId
        || agent.teamId !== input.teamId)) refuse()
  if (current.personalInferenceAuthorizationRevision !== input.expectedRevision) refuse()
  const revision = input.expectedRevision + 1
  if (!input.authorize) {
    await tx.agentTrigger.update({ where: { id: trigger.id }, data: {
      personalInferenceAuthorization: Prisma.DbNull, personalInferenceAuthorizationRevision: revision,
    } })
    return { revision, authorized: false, grant: null }
  }
  const choice = agent.systemManaged ? await tx.modelSubscriptionAgentGrant.findUnique({ where: {
    organizationId_agentId_scopeUserId: { organizationId: input.organizationId, agentId: agent.id,
      scopeUserId: input.ownerUserId },
  } }) : agent
  if (choice?.provider !== 'executor/chatgpt' || !choice.localInferenceBindingId) refuse()
  const binding = await tx.agentLocalInferenceBinding.findFirst({ where: { id: choice.localInferenceBindingId,
    agentId: agent.id, organizationId: input.organizationId, status: 'active',
    scopeUserId: agent.systemManaged ? input.ownerUserId : '' } })
  if (!binding || binding.modelName !== choice.model) refuse()
  const parsedSource = ExecutorInferenceSourceSchema.options[1].safeParse(binding.inferenceSource)
  const parsedPrincipal = PersonalInferencePrincipalSchema.safeParse(binding.personalPrincipal)
  if (!parsedSource.success || !parsedPrincipal.success) refuse()
  const source = parsedSource.data, prepared = parsedPrincipal.data
  const principal = await resolvePersonalInferenceHostPrincipal(tx, { ...input, hostId: binding.hostId })
  if (hashJsonValue(principal) !== hashJsonValue(prepared)
    || await personalInferenceScopePolicyRefusal(tx, { ...input, policyVersion: binding.policyVersion })
    || !await personalInferenceHostSourceIsCurrent(tx, { ...input, hostId: binding.hostId, source })) refuse()
  const host = await tx.localInferenceHost.findFirst({ where: { id: binding.hostId, pausedAt: null, revokedAt: null } })
  if (!host?.inventoryObservedAt || host.inventoryObservedAt.getTime() + 60_000 <= Date.now()) refuse()
  const inventory = ObservedLocalModelSchema.array().safeParse(host.inventory)
  if (!inventory.success) refuse()
  const model = inventory.data.find(item => item.name === binding.modelName
    && item.manifestDigest === binding.manifestDigest && sameExecutorInferenceSource(item.inferenceSource, source))
  if (!model?.providerModelId || model.personalBackgroundConsentRevision !== source.consentRevision
    || !await personalInferenceCloudPolicyAllows(tx, { ...input, modelName: model.name,
      providerModelId: model.providerModelId })) refuse()
  // Definition hash detects later schedule, target or requested-work edits without storing its prompt again.
  const definitionDigest = personalAutomationDefinitionDigest(current)
  const grant = PersonalInferenceAutomationGrantSchema.parse({ version: 1, automationId: trigger.id, revision,
    agentId: agent.id, principal, inferenceSource: source, bindingId: binding.id, bindingRevision: binding.revision,
    hostId: binding.hostId, modelName: model.name, modelDigest: model.manifestDigest,
    backgroundConsentRevision: model.personalBackgroundConsentRevision, definitionDigest })
  await tx.agentTrigger.update({ where: { id: trigger.id }, data: { personalInferenceAuthorization: grant,
    personalInferenceAuthorizationRevision: revision } })
  return { revision, authorized: true, grant }
}).then(async result => {
  // Never acquire original run locks while the grant writer holds its agent
  // and trigger locks. Durable grant revision covers a crash after this commit.
  await reconcilePersonalAutomationAttempts(prisma, { automationId: input.triggerId })
  return result
})
