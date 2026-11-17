import type { AgentPageFundingFacts } from './agent-page-funding-facts.js'
import { ExecutorInferenceSourceSchema, LOCAL_CLI_ENGINES, LocalCliEngineSchema, type AuthorizedActionContext,
  DEFAULT_AGENT_MODEL_TIER, type AgentModelOption } from '@nessie/schemas'
import type { Agent, PrismaClient } from '@prisma/client'
import { resolveOrganisationModel, resolveOrganisationModelFrom, deploymentDefaultModel, listSubscriptionModelOptions } from '@nessie/team-admin'
import { parseSubscriptionProviderColumn, findSubscriptionAdapter, type SubscriptionSecretStore } from '@nessie/model-subscriptions'
import type { RouteDeps } from '../routes/types.js'
import { requestUoaReadOf } from './request-uoa-read.js'
import { readCurrentUoaTeamDirectory } from './uoa-directory-refresh.js'

type FundingDisplayDeps = Pick<RouteDeps, 'personDisplays' | 'uoaAssuranceResolver'> & {
  config?: RouteDeps['config']
  readDirectory?: typeof readCurrentUoaTeamDirectory
}

/** Attribution is display-only UOA data. It exposes neither a supplier's catalogue nor account label. */
export const fundingDisplayNames = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { supplierUserId: string; teamId: string | null },
  deps: FundingDisplayDeps) => {
  const organizationId = actor.tenant.organizationId
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (organization?.externalOrgId) {
    const identity = actor.actionContext.uoaIdentity
    if (!identity) throw new Error('UOA_SESSION_REQUIRED')
    const [people, team, directory] = await Promise.all([
      input.teamId ? deps.personDisplays.resolve(prisma, { organizationId, teamId: input.teamId,
        userIds: [input.supplierUserId], identity }) : [],
      input.teamId ? prisma.team.findFirst({ where: { id: input.teamId, project: { organizationId } },
        select: { externalTeamId: true } }) : null,
      (deps.readDirectory ?? readCurrentUoaTeamDirectory)(identity, { assuranceResolver: deps.uoaAssuranceResolver,
        uoaReadScope: requestUoaReadOf(actor) }),
    ])
    const ownerName = people.find(person => person.userId === input.supplierUserId)?.displayName ?? undefined
    const teamName = directory.entries.find((entry) =>
      entry.teamId === team?.externalTeamId && entry.organizationId === organization.externalOrgId)?.label
    return { fundingOwnerName: ownerName, fundingTeamName: teamName }
  }
  const [supplier, team] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.supplierUserId }, select: { displayName: true } }),
    input.teamId ? prisma.team.findFirst({ where: { id: input.teamId, project: { organizationId } },
      select: { name: true } }) : null,
  ])
  return { fundingOwnerName: supplier?.displayName ?? undefined, fundingTeamName: team?.name ?? undefined }
}

/**
 * The names are display-only attribution. A refused or unavailable UOA read
 * leaves them off; it must never hide the reader's own model choice, which is
 * the doorway a broken local or personal choice is repaired from.
 */
/** Named as the local options name it (local-inference-model-options.ts), from the binding's snapshot. */
const localProviderName = (snapshot: unknown): string => {
  const facts = snapshot && typeof snapshot === 'object'
    ? snapshot as { identitySource?: unknown; cliEngine?: unknown } : {}
  const engine = LocalCliEngineSchema.safeParse(facts.cliEngine)
  if (engine.success) return LOCAL_CLI_ENGINES[engine.data].label
  return facts.identitySource === 'owner_configuration' ? 'OpenAI API' : 'Local Ollama'
}

const optionalDisplayNames = (...args: Parameters<typeof fundingDisplayNames>) =>
  fundingDisplayNames(...args).catch(() => ({}))

export const readAgentModelFunding = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { agentId: string; systemManaged: boolean; teamId: string | null;
    agent?: Pick<Agent, 'modelTier' | 'model' | 'provider' | 'modelSubscriptionId'
      | 'localInferenceBindingId' | 'ownerUserId'> | null;
    prepared?: AgentPageFundingFacts;
    subscriptionSecrets?: SubscriptionSecretStore | null; includeOptions?: boolean },
  deps: FundingDisplayDeps) => {
  const userId = actor.actor.actorId
  const organizationId = actor.tenant.organizationId
  const [grant, options, ownNames, sharedAgent] = await Promise.all([
    input.prepared ? Promise.resolve(input.prepared.grant)
      : prisma.modelSubscriptionAgentGrant.findUnique({ where: { organizationId_agentId_scopeUserId: {
      organizationId, agentId: input.agentId, scopeUserId: input.systemManaged ? userId : '',
    } } }),
    input.includeOptions ? listSubscriptionModelOptions(prisma, { organizationId, userId,
      subscriptionSecrets: input.subscriptionSecrets }) : Promise.resolve([]),
    input.includeOptions
      ? optionalDisplayNames(prisma, actor, { supplierUserId: userId, teamId: input.teamId }, deps)
      : Promise.resolve({}),
    !input.includeOptions || input.systemManaged
      ? input.agent !== undefined ? Promise.resolve(input.agent)
        : prisma.agent.findUnique({ where: { id: input.agentId },
        select: { modelTier: true, model: true, provider: true, modelSubscriptionId: true,
          localInferenceBindingId: true, ownerUserId: true } }) : Promise.resolve(null),
  ])
  // A built-in's private local choice is named by the binding it activated.
  const bindingSelect = { capabilitySnapshot: true, hostId: true, id: true,
    manifestDigest: true, modelName: true, inferenceSource: true, numCtx: true } as const
  const currentBinding = grant?.localInferenceBindingId ? input.prepared
    ? input.prepared.bindings.find(row => row.id === grant.localInferenceBindingId
      && row.scopeUserId === userId) ?? null
    : await prisma.agentLocalInferenceBinding.findFirst({
    where: { id: grant.localInferenceBindingId, organizationId, agentId: input.agentId, scopeUserId: userId },
    select: bindingSelect,
  }) : null
  // The shared row's local binding is displayable only to its owner. In particular,
  // reaching a teammate's agent must not reveal a host their catalogue would withhold.
  const localBinding = currentBinding ?? (sharedAgent?.ownerUserId === userId && sharedAgent.localInferenceBindingId
    ? input.prepared ? input.prepared.bindings.find(row => row.id === sharedAgent.localInferenceBindingId
      && row.scopeUserId === '') ?? null : await prisma.agentLocalInferenceBinding.findFirst({ where: { id: sharedAgent.localInferenceBindingId,
      organizationId, agentId: input.agentId, scopeUserId: '' }, select: bindingSelect }) : null)
  // A private tier choice names no model: it is `currentTier`, never `current`.
  const currentTier = grant?.modelTier ?? null
  const named = grant?.provider && grant.model ? { ...grant, model: grant.model, provider: grant.provider } : null
  const providerKey = named ? parseSubscriptionProviderColumn(named.provider) : null
  const subscriptionId = grant?.subscriptionId ?? null
  const parsedSource = ExecutorInferenceSourceSchema.safeParse(localBinding?.inferenceSource)
  const personalSource = parsedSource.success && parsedSource.data.kind === 'chatgpt' ? parsedSource.data : null
  const localDisplay: AgentModelOption | null = localBinding ? {
    displayName: localBinding.modelName, model: localBinding.modelName,
    provider: personalSource ? 'executor/chatgpt' : 'local/ollama',
    providerDisplayName: personalSource ? 'ChatGPT' : localProviderName(localBinding.capabilitySnapshot),
    localInferenceHostId: localBinding.hostId, localManifestDigest: localBinding.manifestDigest,
    source: personalSource ? 'personal_plan' : 'local',
    ...(personalSource ? { inferenceSource: personalSource } : {}),
    ...(localBinding.numCtx ? { contextWindowTokens: localBinding.numCtx, localContextSource: 'entered' as const } : {}),
  } : null
  const current: AgentModelOption | null = currentBinding && localDisplay ? localDisplay
    : named && subscriptionId ? {
    displayName: named.model, model: named.model, provider: named.provider,
    providerDisplayName: providerKey
      ? findSubscriptionAdapter(providerKey)?.displayName ?? named.provider : named.provider,
    source: 'subscription', selectionDisabled: input.includeOptions && !options.some((option) =>
      option.modelSubscriptionId === subscriptionId && option.model === named.model),
    modelSubscriptionId: subscriptionId,
    // Supplier attribution belongs to the opened picker, alongside its options.
    // A cold About read must not consult the UOA roster or directory.
    ...(input.includeOptions ? await optionalDisplayNames(prisma, actor,
      { supplierUserId: named.supplierUserId, teamId: input.teamId }, deps) : {}),
  } : null
  const displayModel = current ?? localDisplay
    ?? (sharedAgent?.provider && sharedAgent.model
      && !['local/ollama', 'executor/chatgpt'].includes(sharedAgent.provider) ? {
    model: sharedAgent.model, provider: sharedAgent.provider, displayName: sharedAgent.model,
    providerDisplayName: sharedAgent.provider, source: sharedAgent.modelSubscriptionId ? 'subscription' as const
      : sharedAgent.provider === 'executor/chatgpt' ? 'personal_plan' as const
      : sharedAgent.provider === 'local/ollama' ? 'local' as const : 'ledger' as const,
    ...(sharedAgent.modelSubscriptionId ? { modelSubscriptionId: sharedAgent.modelSubscriptionId } : {}),
  } : null)
  const tier = currentTier ?? sharedAgent?.modelTier ?? DEFAULT_AGENT_MODEL_TIER
  const resolved = !input.includeOptions && deps.config
    ? input.prepared ? resolveOrganisationModelFrom({ tier,
      residency: input.prepared.residency, ladder: input.prepared.plan.ladders[input.prepared.residency],
      deploymentDefault: deploymentDefaultModel(deps.config.model),
    }) : await resolveOrganisationModel(prisma, {
    organizationId, teamId: input.teamId, tier, config: deps.config.model,
  }) : null
  const displayTier = resolved && resolved.kind !== 'unavailable' ? {
    tier, model: resolved.model, provider: resolved.provider, displayName: resolved.model,
    providerDisplayName: resolved.provider, effort: resolved.kind === 'assigned' ? resolved.effort : 'medium' as const,
    estimate: null,
  } : null
  return { displayModel, displayTier, current,
    currentLocalBindingId: currentBinding?.id ?? null, currentTier,
    sharedTier: input.systemManaged ? sharedAgent?.modelTier ?? null : null, version: grant?.version ?? null,
    canRevoke: grant?.supplierUserId === userId,
    options: input.includeOptions ? options.map((option): AgentModelOption => ({ ...option, ...ownNames })) : [] }
}
