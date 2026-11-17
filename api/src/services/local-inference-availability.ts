import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY, type HumanAuthorityAdmission,
  resolveScopedSetting, resolveFromRows } from '@nessie/runtime'
import { personalInferenceHostSourceIsCurrent,
  prepareLocalInferenceBindingActivation, consumeLocalInferenceBindingAuthority,
  personalInferenceAuthorityIsUnavailable, localInferenceTeamShareAllows,
  readAvailabilityPageFacts, projectAvailabilityPageAuthorities, type AvailabilityPageFacts } from '@nessie/team-admin'
import { ExecutorInferenceSourceSchema, PersonalInferencePrincipalSchema, isPersonalInferenceBuiltin,
  isExecutorLocalWeightsSource, ObservedLocalModelSchema, sameExecutorInferenceSource,
  samePersonalInferenceCustodian, type AgentAvailabilityProjection, type PersonalInferencePrincipal } from '@nessie/schemas'

const projection = (availability: AgentAvailabilityProjection['availability'],
  reason: AgentAvailabilityProjection['reason'], revision: number, now: Date,
  inference?: AgentAvailabilityProjection['inference'],
): AgentAvailabilityProjection => ({ availability, reason, revision, serverTime: now.toISOString(),
  validUntil: new Date(now.getTime() + 60_000).toISOString(), ...(inference ? { inference } : {}) })

type AvailabilityInput = {
  agentId: string; organizationId: string; callerUserId?: string | null
  selectedTeamId?: string | null; config?: NessieConfig; humanAuthority?: HumanAuthorityAdmission
}
const agentAvailabilitySelect = {
  id: true, localInferenceBindingId: true, ownerUserId: true, provider: true, model: true,
  teamId: true, visibility: true, systemManaged: true, agentKind: true, systemSlug: true,
} satisfies Prisma.AgentSelect
const builtinGrantSelect = { provider: true, model: true, localInferenceBindingId: true } as const

type AvailabilityAgent = Prisma.AgentGetPayload<{ select: typeof agentAvailabilitySelect }>
type BuiltinGrant = Prisma.ModelSubscriptionAgentGrantGetPayload<{ select: typeof builtinGrantSelect }>
const needsBuiltinGrant = (agent: AvailabilityAgent, input: AvailabilityInput) =>
  agent.systemManaged && isPersonalInferenceBuiltin(agent) && Boolean(input.callerUserId && input.selectedTeamId)

/** The same projection for a single record and an already-entitled page. */
export const projectAgentLocalInferenceAvailability = async (prisma: PrismaClient, input: AvailabilityInput) => {
  const agent = await prisma.agent.findFirst({ where: { id: input.agentId, deletedAt: null,
    OR: [{ organizationId: input.organizationId }, { organizationId: null, systemManaged: true }] },
    select: agentAvailabilitySelect })
  const grant = agent && needsBuiltinGrant(agent, input)
    ? await prisma.modelSubscriptionAgentGrant.findUnique({ where: { organizationId_agentId_scopeUserId: {
      organizationId: input.organizationId, agentId: agent.id, scopeUserId: input.callerUserId!,
    } }, select: builtinGrantSelect }) : null
  return projectAvailability(prisma, input, agent, grant)
}

/** Reuse facts from an entitled page; otherwise read them once. Grants are always reader-specific. */
export const projectAgentLocalInferenceAvailabilities = async (
  prisma: PrismaClient, input: Omit<AvailabilityInput, 'agentId'> & {
    agentIds: string[]; entitledAgents?: AvailabilityAgent[]
  },
): Promise<Record<string, AgentAvailabilityProjection>> => {
  const ids = [...new Set(input.agentIds)]
  if (!ids.length) return {}
  const requested = new Set(ids)
  const agents = input.entitledAgents?.filter(agent => requested.has(agent.id))
    ?? await prisma.agent.findMany({ where: { id: { in: ids }, deletedAt: null,
    OR: [{ organizationId: input.organizationId }, { organizationId: null, systemManaged: true }] },
    select: agentAvailabilitySelect })
  const facts = await readAvailabilityPageFacts(prisma, agents, input)
  const byId = new Map(facts.grants.map(grant => [grant.agentId, grant]))
  // Determine which rows actually reach the existing authority gate. An unshared,
  // paused, revoked or unconfigured row must not ask UOA about its owner.
  const needsAuthority = new Set<string>()
  const empty: PageProjection['authorities'] = new Map()
  await Promise.all(agents.map(agent => projectAvailability(prisma, { ...input, agentId: agent.id },
    agent, byId.get(agent.id) ?? null, { facts, authorities: empty, needsAuthority })))
  const authorityAgents = agents.filter(agent => needsAuthority.has(agent.systemManaged
    ? byId.get(agent.id)?.localInferenceBindingId ?? '' : agent.localInferenceBindingId ?? ''))
  const authorities = await projectAvailabilityPageAuthorities(authorityAgents, facts, input)
  return Object.fromEntries(await Promise.all(agents.map(async agent => [agent.id,
    await projectAvailability(prisma, { ...input, agentId: agent.id }, agent, byId.get(agent.id) ?? null,
      { facts, authorities }),
  ] as const)))
}

type PageProjection = { facts: AvailabilityPageFacts;
  authorities: Awaited<ReturnType<typeof projectAvailabilityPageAuthorities>>; needsAuthority?: Set<string> }

/** Reader-first source availability; built-ins use only this caller's selected-team overlay. */
const projectAvailability = async (
  prisma: PrismaClient, input: AvailabilityInput, agent: AvailabilityAgent | null, grant: BuiltinGrant | null,
  page?: PageProjection,
): Promise<AgentAvailabilityProjection> => {
  const now = new Date()
  let inference: AgentAvailabilityProjection['inference']
  const describe = (availability: AgentAvailabilityProjection['availability'],
    reason: AgentAvailabilityProjection['reason'], revision = 0) =>
    projection(availability, reason, revision, now, inference)
  if (!agent) return describe('offline', 'unconfigured')
  let bindingId = agent.localInferenceBindingId, provider = agent.provider, modelName = agent.model
  let ownerUserId = agent.ownerUserId, teamId = agent.teamId, scopeUserId = ''
  if (agent.systemManaged) {
    if (!isPersonalInferenceBuiltin(agent) || !input.callerUserId || !input.selectedTeamId) {
      return describe('offline', 'unconfigured')
    }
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
  const binding = page ? page.facts.bindings.find(row => row.id === bindingId && row.agentId === agent.id
    && row.scopeUserId === scopeUserId && row.organizationId === input.organizationId)
    : await prisma.agentLocalInferenceBinding.findFirst({ where: { id: bindingId, agentId: agent.id,
    scopeUserId, organizationId: input.organizationId }, select: { healthRevision: true, hostId: true,
      manifestDigest: true, modelName: true, numCtx: true, status: true, inferenceSource: true,
      personalPrincipal: true } })
  if (!binding) return describe('offline', 'needs_reauthorization')
  const revision = binding.healthRevision
  const source = ExecutorInferenceSourceSchema.safeParse(binding.inferenceSource ?? { kind: 'local_weights' })
  if (!source.success || personal !== (source.data.kind === 'chatgpt') || modelName !== binding.modelName) {
    return describe('offline', 'needs_reauthorization', revision)
  }
  const host = page ? page.facts.hosts.find(row => row.id === binding.hostId
    && (personal ? row.role === 'chatgpt' && row.personalTeamId === input.selectedTeamId && row.custodianUserId === ownerUserId
      : ['local_weights', 'local_cli'].includes(row.role)))
    : await prisma.localInferenceHost.findFirst({ where: { id: binding.hostId,
    organizationId: input.organizationId, ...(personal ? { role: 'chatgpt', personalTeamId: input.selectedTeamId,
      custodianUserId: ownerUserId! } : { role: { in: ['local_weights', 'local_cli'] } }) },
    select: { id: true, role: true, displayLabel: true, executorId: true, custodianUserId: true, inventory: true,
      inventoryObservedAt: true, lastSeenAt: true, pausedAt: true, revokedAt: true, inferenceResourceId: true,
      cliEngine: true, cliWithdrawnAt: true, personalProfileId: true } })
  if (!host) return describe('offline', 'needs_reauthorization', revision)
  const ownerViewing = input.callerUserId === ownerUserId && host.custodianUserId === ownerUserId
  // A teammate sees where the model runs only while its owner shares that
  // computer with everyone in the selected team; otherwise it is not theirs to use.
  const teamShared = !personal && !agent.systemManaged && Boolean(input.selectedTeamId)
    && (page ? agent.visibility === 'team' && agent.teamId === input.selectedTeamId
      && Boolean(ownerUserId && ownerUserId === host.custodianUserId && !host.revokedAt
        && page.facts.executors.some(computer => computer.id === host.executorId
          && computer.pairingOwnerUserId === host.custodianUserId && !computer.removedAt && computer.status !== 'revoked'
          && page.facts.shares.some(share => share.executorId === computer.id
            && share.teamId === input.selectedTeamId && share.everyone)))
      : await localInferenceTeamShareAllows(prisma, { agentId: agent.id, hostId: host.id,
        organizationId: input.organizationId, teamId: input.selectedTeamId! }))
  if (!ownerViewing && input.callerUserId && !agent.systemManaged && !teamShared) {
    return describe('offline', 'not_shared', revision)
  }
  if (ownerViewing || teamShared) {
    const computer = page ? page.facts.executors.find(row => row.id === host.executorId
      && row.pairingOwnerUserId === host.custodianUserId && !row.removedAt)
      : host.executorId ? await prisma.executor.findFirst({ where: { id: host.executorId,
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
  // Turned off, signed out or not on the computer: the model is not offered there now.
  if (host.cliWithdrawnAt) return describe('offline', 'model_missing', revision)
  if (!host.lastSeenAt || host.lastSeenAt.getTime() + 60_000 <= now.getTime()) {
    return describe('offline', 'offline', revision)
  }
  if (!host.inventoryObservedAt || host.inventoryObservedAt.getTime() + 60_000 <= now.getTime()) {
    return describe('offline', 'model_missing', revision)
  }
  if (!ownerUserId) return describe('offline', 'needs_reauthorization', revision)
  if (page?.needsAuthority) {
    page.needsAuthority.add(bindingId)
    return describe('unknown', 'entitlement_unavailable', revision)
  }
  let original: { principal?: PersonalInferencePrincipal }
  try {
    const inputScope = { bindingId, organizationId: input.organizationId, editorUserId: ownerUserId,
      teamId, config: input.config, status: 'active' as const }
    if (page) {
      const authority = page.authorities.get(bindingId)
      if (!authority || authority instanceof Error) throw authority ?? new Error('CHATGPT_BINDING_UNAVAILABLE')
      // A page receives no execution grant; it only needs the same original custodian projection.
      original = authority
    } else {
      const authority = await prepareLocalInferenceBindingActivation(prisma, inputScope,
        { humanAuthority: input.humanAuthority })
      original = await consumeLocalInferenceBindingAuthority(prisma, inputScope, authority)
    }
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
  const setting = page ? resolveFromRows<boolean>(LOCAL_INFERENCE_ENABLED_SETTING_KEY,
    page.facts.settings.filter(row => row.scope === 'organization' || row.scope === 'team' && row.teamId === teamId
      || row.scope === 'user' && row.userId === ownerUserId))
    : await resolveScopedSetting<boolean>(prisma, { organizationId: input.organizationId,
      teamId, userId: ownerUserId }, LOCAL_INFERENCE_ENABLED_SETTING_KEY)
  if (setting.value !== true) return describe('offline', 'policy_denied', revision)
  const models = ObservedLocalModelSchema.array().safeParse(host.inventory)
  const model = models.success ? models.data.find(item => item.name === binding.modelName
    && item.manifestDigest === binding.manifestDigest && item.remoteHost === null && item.remoteModel === null
    && (personal ? sameExecutorInferenceSource(item.inferenceSource, source.data) : isExecutorLocalWeightsSource(item))
    && (item.cliEngine ?? null) === host.cliEngine)
    : null
  if (!model) return describe('offline', 'model_changed', revision)
  if (model.cliEngine && model.cliEngineState !== 'ready') return describe('offline', 'model_missing', revision)
  if (personal) {
    if (input.config?.mode === 'hosted') return describe('offline', 'policy_denied', revision)
    const prepared = PersonalInferencePrincipalSchema.safeParse(binding.personalPrincipal)
    if (!input.config || !teamId || !prepared.success || !model.providerModelId || model.numCtxCap !== binding.numCtx
      || !model.maxOutputTokens) return describe('offline', 'needs_reauthorization', revision)
    try {
      const resource = page?.facts.resources.find(row => row.id === host.inferenceResourceId
        && row.organizationId === input.organizationId && row.custodianUserId === ownerUserId)
      const published = ExecutorInferenceSourceSchema.safeParse(resource?.inferenceSource)
      const current = page ? source.data.kind === 'chatgpt' && host.personalProfileId === source.data.profileId && published.success
        && sameExecutorInferenceSource(source.data, published.data)
        : await personalInferenceHostSourceIsCurrent(prisma, { hostId: host.id, organizationId: input.organizationId,
          ownerUserId, source: source.data })
      if (!current) return describe('offline', 'needs_reauthorization', revision)
      const live = original.principal
      if (!live) return describe('offline', 'needs_reauthorization', revision)
      if (!samePersonalInferenceCustodian(live, prepared.data) || live.organizationId !== prepared.data.organizationId
        || live.teamId !== prepared.data.teamId) return describe('offline', 'needs_reauthorization', revision)
    } catch { return describe('unknown', 'entitlement_unavailable', revision) }
  }
  // One generation at a time on most computers: a full one is still online,
  // and a message sent now waits its turn.
  // Physical contention may belong to another organisation: disclose no busy telemetry.
  if (host.inferenceResourceId && host.role !== 'local_weights') {
    const resource = page ? page.facts.resources.find(row => row.id === host.inferenceResourceId)
      : await prisma.localInferenceResource.findUnique({ where: { id: host.inferenceResourceId },
      select: { capacity: true } })
    const occupied = resource ? page ? page.facts.occupied.find(row => row.id === host.inferenceResourceId)?.count ?? 0
      : await prisma.inferenceResourceAdmission.count({ where: {
        resourceId: host.inferenceResourceId, state: { not: 'released' } } }) : 0
    if (resource && occupied >= resource.capacity) return describe('online', 'busy', revision)
  }
  return describe('online', 'ready', revision)
}
