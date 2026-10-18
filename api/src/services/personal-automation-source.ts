import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { hashJsonValue, soleReaderOfChannel, type HumanAuthorityAdmission } from '@nessie/runtime'
import { ExecutorInferenceSourceSchema, ObservedLocalModelSchema, PersonalInferencePrincipalSchema,
  isPersonalInferenceBuiltin, sameExecutorInferenceSource } from '@nessie/schemas'
import { personalAutomationDefinitionDigest, personalInferenceCloudPolicyAllows,
  personalInferenceHostSourceIsCurrent, personalInferenceScopePolicyRefusal,
  prepareLocalInferenceBindingActivation, consumeLocalInferenceBindingAuthority,
  type PreparedLocalInferenceSelectionAuthority } from '@nessie/team-admin'

export type PersonalAutomationScope = {
  humanAuthority?: HumanAuthorityAdmission; config: NessieConfig; organizationId: string; teamId: string;
  ownerUserId: string; triggerId: string;
}
export type PersonalAutomationRefusal = 'not_private' | 'source_unavailable' | 'local_consent_required'
export class PersonalAutomationAuthorizationError extends Error {
  constructor(readonly reason: PersonalAutomationRefusal = 'source_unavailable') {
    super('Personal automation authority unavailable')
  }
}
export function refusePersonalAutomation(reason?: PersonalAutomationRefusal): never {
  throw new PersonalAutomationAuthorizationError(reason)
}
type Client = PrismaClient | Prisma.TransactionClient

/** Shared read model, never a permission grant: writers reload it under their existing locks. */
export const readPrivatePersonalAutomation = async (prisma: Client,
  input: Omit<PersonalAutomationScope, 'config'>) => {
  const trigger = await prisma.agentTrigger.findFirst({ where: { id: input.triggerId,
    agent: { OR: [{ organizationId: input.organizationId }, { organizationId: null, systemManaged: true }] },
  }, include: { agent: true, targetChannel: { include: { members: { select: { userId: true }, take: 2 } } },
    targetThread: { include: { channel: { include: { members: { select: { userId: true }, take: 2 } } } } } } })
  const agent = trigger?.agent, channel = trigger?.targetThread?.channel ?? trigger?.targetChannel
  if (!trigger || !agent || !channel || trigger.type !== 'scheduled'
    || trigger.targetChannelId && trigger.targetThread && trigger.targetChannelId !== trigger.targetThread.channelId
    || channel.organizationId !== input.organizationId || channel.teamId !== input.teamId
    || soleReaderOfChannel(channel) !== input.ownerUserId
    || (agent.systemManaged ? !isPersonalInferenceBuiltin(agent)
      : agent.visibility !== 'private' || agent.ownerUserId !== input.ownerUserId
        || agent.teamId !== input.teamId)) refusePersonalAutomation('not_private')
  return { ...trigger, agent, agentId: agent.id }
}

export const readPersonalAutomationSource = async (prisma: Client, input: PersonalAutomationScope,
  trigger: Awaited<ReturnType<typeof readPrivatePersonalAutomation>>,
  originalAuthority?: PreparedLocalInferenceSelectionAuthority) => {
  const agent = trigger.agent
  const choice = agent.systemManaged ? await prisma.modelSubscriptionAgentGrant.findUnique({ where: {
    organizationId_agentId_scopeUserId: { organizationId: input.organizationId, agentId: agent.id,
      scopeUserId: input.ownerUserId },
  } }) : agent
  if (choice?.provider !== 'executor/chatgpt') return null
  if (!choice.localInferenceBindingId) refusePersonalAutomation()
  const binding = await prisma.agentLocalInferenceBinding.findFirst({ where: { id: choice.localInferenceBindingId,
    agentId: agent.id, organizationId: input.organizationId, status: 'active',
    scopeUserId: agent.systemManaged ? input.ownerUserId : '' } })
  if (!binding || binding.modelName !== choice.model) refusePersonalAutomation()
  const parsedSource = ExecutorInferenceSourceSchema.options[1].safeParse(binding.inferenceSource)
  const parsedPrincipal = PersonalInferencePrincipalSchema.safeParse(binding.personalPrincipal)
  if (!parsedSource.success || !parsedPrincipal.success) refusePersonalAutomation()
  const source = parsedSource.data, prepared = parsedPrincipal.data
  const scope = { bindingId: binding.id, organizationId: input.organizationId, editorUserId: input.ownerUserId,
    teamId: input.teamId, config: input.config, status: 'active' as const }
  const authority = originalAuthority ?? await prepareLocalInferenceBindingActivation(prisma as PrismaClient, scope,
    { humanAuthority: input.humanAuthority }).catch(() => refusePersonalAutomation())
  const live = await consumeLocalInferenceBindingAuthority(prisma, scope,
    authority).catch(() => refusePersonalAutomation())
  const principal = live.principal
  if (!principal) refusePersonalAutomation()
  if (hashJsonValue(principal) !== hashJsonValue(prepared)
    || await personalInferenceScopePolicyRefusal(prisma, { ...input, policyVersion: binding.policyVersion,
      entitlements: live.entitlements })
    || !await personalInferenceHostSourceIsCurrent(prisma, { ...input, hostId: binding.hostId, source })) {
    refusePersonalAutomation()
  }
  const host = await prisma.localInferenceHost.findFirst({ where: {
    id: binding.hostId, pausedAt: null, revokedAt: null } })
  if (!host?.inventoryObservedAt || host.inventoryObservedAt.getTime() + 60_000 <= Date.now()) {
    refusePersonalAutomation()
  }
  const inventory = ObservedLocalModelSchema.array().safeParse(host.inventory)
  if (!inventory.success) refusePersonalAutomation()
  const model = inventory.data.find(item => item.name === binding.modelName
    && item.manifestDigest === binding.manifestDigest && sameExecutorInferenceSource(item.inferenceSource, source))
  if (!model?.providerModelId || !await personalInferenceCloudPolicyAllows(prisma, { ...input,
    modelName: model.name, providerModelId: model.providerModelId })) refusePersonalAutomation()
  if (!model.personalBackgroundConsentRevision) refusePersonalAutomation('local_consent_required')
  return { authority, source, principal, binding, model, definitionDigest: personalAutomationDefinitionDigest(trigger) }
}
