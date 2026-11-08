import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY, type HumanAuthorityAdmission,
  resolveScopedSetting } from '@nessie/runtime'
import { personalInferenceCloudPolicyAllows, personalInferenceHostSourceIsCurrent,
  prepareLocalInferenceBindingActivation, consumeLocalInferenceBindingAuthority,
  personalInferenceAuthorityIsUnavailable, localInferenceTeamShareAllows,
  localCliHostEngine, localCliHostRefusal, readLocalCliComputer, type LocalCliHostRefusal } from '@nessie/team-admin'
import { ExecutorInferenceSourceSchema, PersonalInferencePrincipalSchema, isPersonalInferenceBuiltin,
  isExecutorLocalWeightsSource, ObservedLocalModelSchema, sameExecutorInferenceSource,
  samePersonalInferenceCustodian, type AgentAvailabilityView } from '@nessie/schemas'

/** Claude Code or Codex that cannot answer, as the availability reason that says why. */
const CLI_REASONS: Readonly<Record<LocalCliHostRefusal, AgentAvailabilityView['reason']>> = {
  offline: 'offline', paused: 'paused', turned_off: 'turned_off', not_installed: 'model_missing',
  signed_out: 'signed_out',
}

const projection = (availability: AgentAvailabilityView['availability'],
  reason: AgentAvailabilityView['reason'], revision: number, now: Date,
  inference?: AgentAvailabilityView['inference'],
): AgentAvailabilityView => ({ availability, reason, revision, serverTime: now.toISOString(),
  validUntil: new Date(now.getTime() + 60_000).toISOString(), ...(inference ? { inference } : {}) })

/** Reader-first source availability; a global builtin is resolved only through this caller's selected-team overlay. */
export const projectAgentLocalInferenceAvailability = async (prisma: PrismaClient, input: {
  agentId: string; organizationId: string; callerUserId?: string | null
  selectedTeamId?: string | null; config?: NessieConfig; humanAuthority?: HumanAuthorityAdmission
}): Promise<AgentAvailabilityView> => {
  const now = new Date()
  let inference: AgentAvailabilityView['inference']
  const describe = (availability: AgentAvailabilityView['availability'],
    reason: AgentAvailabilityView['reason'], revision = 0) =>
    projection(availability, reason, revision, now, inference)
  const agent = await prisma.agent.findFirst({ where: { id: input.agentId, deletedAt: null,
    OR: [{ organizationId: input.organizationId }, { organizationId: null, systemManaged: true }] },
    select: { id: true, localInferenceBindingId: true, ownerUserId: true, provider: true, model: true,
      teamId: true, visibility: true, systemManaged: true, agentKind: true, systemSlug: true } })
  if (!agent) return describe('offline', 'unconfigured')
  let bindingId = agent.localInferenceBindingId, provider = agent.provider, modelName = agent.model
  let ownerUserId = agent.ownerUserId, teamId = agent.teamId, scopeUserId = ''
  if (agent.systemManaged) {
    if (!isPersonalInferenceBuiltin(agent) || !input.callerUserId || !input.selectedTeamId) {
      return describe('offline', 'unconfigured')
    }
    const grant = await prisma.modelSubscriptionAgentGrant.findUnique({ where: { organizationId_agentId_scopeUserId: {
      organizationId: input.organizationId, agentId: agent.id, scopeUserId: input.callerUserId,
    } }, select: { provider: true, model: true, localInferenceBindingId: true } })
    bindingId = grant?.localInferenceBindingId ?? null
    provider = grant?.provider ?? null; modelName = grant?.model ?? null
    ownerUserId = input.callerUserId; teamId = input.selectedTeamId; scopeUserId = input.callerUserId
  }
  if (!bindingId || provider !== 'local/ollama' && provider !== 'executor/chatgpt') {
    return describe('offline', 'unconfigured')
  }
  const personal = provider === 'executor/chatgpt'
  if (personal && (!ownerUserId || input.callerUserId !== ownerUserId || !input.selectedTeamId
    || teamId !== input.selectedTeamId || !agent.systemManaged && agent.visibility !== 'private')) {
    return describe('offline', 'policy_denied')
  }
  const binding = await prisma.agentLocalInferenceBinding.findFirst({ where: { id: bindingId, agentId: agent.id,
    scopeUserId, organizationId: input.organizationId }, select: { healthRevision: true, hostId: true,
      manifestDigest: true, modelName: true, numCtx: true, status: true, inferenceSource: true,
      personalPrincipal: true } })
  if (!binding) return describe('offline', 'needs_reauthorization')
  const revision = binding.healthRevision
  const source = ExecutorInferenceSourceSchema.safeParse(binding.inferenceSource ?? { kind: 'local_weights' })
  if (!source.success || personal !== (source.data.kind === 'chatgpt') || modelName !== binding.modelName) {
    return describe('offline', 'needs_reauthorization', revision)
  }
  const host = await prisma.localInferenceHost.findFirst({ where: { id: binding.hostId,
    organizationId: input.organizationId, ...(personal ? { role: 'chatgpt', personalTeamId: input.selectedTeamId,
      custodianUserId: ownerUserId! } : { role: { in: ['local_weights', 'local_cli'] } }) },
    select: { id: true, displayLabel: true, executorId: true, custodianUserId: true, inventory: true,
      inventoryObservedAt: true, lastSeenAt: true, pausedAt: true, revokedAt: true, inferenceResourceId: true,
      role: true, cliEngine: true, organizationId: true, withdrawnAt: true, withdrawnReason: true } })
  if (!host) return describe('offline', 'needs_reauthorization', revision)
  const ownerViewing = input.callerUserId === ownerUserId && host.custodianUserId === ownerUserId
  // A teammate sees where the model runs only while its owner shares that
  // computer with everyone in the selected team; otherwise it is not theirs to use.
  const teamShared = !personal && !agent.systemManaged && Boolean(input.selectedTeamId)
    && await localInferenceTeamShareAllows(prisma, { agentId: agent.id, hostId: host.id,
      organizationId: input.organizationId, teamId: input.selectedTeamId! })
  if (!ownerViewing && input.callerUserId && !agent.systemManaged && !teamShared) {
    return describe('offline', 'not_shared', revision)
  }
  if (ownerViewing || teamShared) {
    const computer = host.executorId ? await prisma.executor.findFirst({ where: { id: host.executorId,
      organizationId: input.organizationId, pairingOwnerUserId: host.custodianUserId, removedAt: null },
      select: { label: true } })
      : null
    inference = { provider, source: source.data, hostId: host.id, executorId: host.executorId,
      computerLabel: computer?.label ?? host.displayLabel, modelName: binding.modelName,
      ...(personal ? {} : { sharedWithTeam: teamShared }) }
  }
  if (binding.status === 'needs_rebinding') return describe('offline', 'needs_reauthorization', revision)
  if (binding.status === 'revoked' || host.revokedAt) return describe('offline', 'revoked', revision)
  if (binding.status !== 'active') return describe('offline', 'needs_reauthorization', revision)
  if (host.pausedAt) return describe('offline', 'paused', revision)
  // Claude Code or Codex: paused or turned off on the computer, gone, or signed out.
  const cliEngine = host.role === 'local_cli' ? localCliHostEngine(host) : null
  if (host.role === 'local_cli') {
    const refusal = cliEngine
      ? localCliHostRefusal(host, await readLocalCliComputer(prisma, host), binding.modelName, now) : 'not_installed'
    if (refusal) return describe('offline', CLI_REASONS[refusal], revision)
  }
  if (!host.lastSeenAt || host.lastSeenAt.getTime() + 60_000 <= now.getTime()) {
    return describe('offline', 'offline', revision)
  }
  if (!host.inventoryObservedAt || host.inventoryObservedAt.getTime() + 60_000 <= now.getTime()) {
    return describe('offline', 'model_missing', revision)
  }
  if (!ownerUserId) return describe('offline', 'needs_reauthorization', revision)
  let original: Awaited<ReturnType<typeof consumeLocalInferenceBindingAuthority>>
  try {
    const inputScope = { bindingId, organizationId: input.organizationId, editorUserId: ownerUserId,
      teamId, config: input.config, status: 'active' as const }
    const authority = await prepareLocalInferenceBindingActivation(prisma, inputScope,
      { humanAuthority: input.humanAuthority })
    original = await consumeLocalInferenceBindingAuthority(prisma, inputScope, authority)
  } catch (error) {
    // The saved choice stands until its owner changes it. An outage, or an
    // owner with no open sign-in UOA accepts in this team, leaves the answer
    // unknown and heals when they sign in; it is never "choose again".
    return personalInferenceAuthorityIsUnavailable(error)
      || (error instanceof Error && error.message === 'LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED')
      ? describe('unknown', 'entitlement_unavailable', revision)
      : describe('offline', 'needs_reauthorization', revision)
  }
  // The live setting decides; the policy version only serializes Save.
  const setting = await resolveScopedSetting<boolean>(prisma, { organizationId: input.organizationId,
    teamId, userId: ownerUserId }, LOCAL_INFERENCE_ENABLED_SETTING_KEY)
  if (setting.value !== true) return describe('offline', 'policy_denied', revision)
  const models = ObservedLocalModelSchema.array().safeParse(host.inventory)
  const model = models.success ? models.data.find(item => item.name === binding.modelName
    && item.manifestDigest === binding.manifestDigest && item.remoteHost === null && item.remoteModel === null
    && (personal ? sameExecutorInferenceSource(item.inferenceSource, source.data) : isExecutorLocalWeightsSource(item)))
    : null
  if (!model) return describe('offline', 'model_changed', revision)
  if (personal) {
    if (input.config?.mode === 'hosted') return describe('offline', 'policy_denied', revision)
    const prepared = PersonalInferencePrincipalSchema.safeParse(binding.personalPrincipal)
    if (!input.config || !teamId || !prepared.success || !model.providerModelId || model.numCtxCap !== binding.numCtx
      || !model.maxOutputTokens) return describe('offline', 'needs_reauthorization', revision)
    try {
      if (!await personalInferenceHostSourceIsCurrent(prisma, { hostId: host.id, organizationId: input.organizationId,
        ownerUserId, source: source.data })) return describe('offline', 'needs_reauthorization', revision)
      const live = original.principal
      if (!live) return describe('offline', 'needs_reauthorization', revision)
      if (!samePersonalInferenceCustodian(live, prepared.data) || live.organizationId !== prepared.data.organizationId
        || live.teamId !== prepared.data.teamId) return describe('offline', 'needs_reauthorization', revision)
      if (!await personalInferenceCloudPolicyAllows(prisma, { organizationId: input.organizationId, teamId,
        modelName: model.name, providerModelId: model.providerModelId })) {
        return describe('offline', 'policy_denied', revision)
      }
    } catch { return describe('unknown', 'entitlement_unavailable', revision) }
  }
  // One generation at a time on most computers: a full one is still online,
  // and a message sent now waits its turn.
  if (host.inferenceResourceId) {
    const resource = await prisma.localInferenceResource.findUnique({ where: { id: host.inferenceResourceId },
      select: { capacity: true } })
    const occupied = resource ? await prisma.inferenceResourceAdmission.count({ where: {
      resourceId: host.inferenceResourceId, state: { not: 'released' } } }) : 0
    if (resource && occupied >= resource.capacity) return describe('online', 'busy', revision)
  }
  return describe('online', 'ready', revision)
}
