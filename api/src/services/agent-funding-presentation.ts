import { ExecutorInferenceSourceSchema, LOCAL_CLI_ENGINES, LocalCliEngineSchema, type AuthorizedActionContext,
  type AgentModelOption } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { listSubscriptionModelOptions } from '@nessie/team-admin'
import {
  parseSubscriptionProviderColumn, findSubscriptionAdapter, type SubscriptionSecretStore,
} from '@nessie/model-subscriptions'
import type { RouteDeps } from '../routes/types.js'
import { readCurrentUoaTeamDirectory } from './uoa-directory-refresh.js'

type FundingDisplayDeps = Pick<RouteDeps, 'personDisplays' | 'uoaAssuranceResolver'> & {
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
      (deps.readDirectory ?? readCurrentUoaTeamDirectory)(identity, { assuranceResolver: deps.uoaAssuranceResolver }),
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

/** Named as the local options name it (local-inference-model-options.ts), from the binding's snapshot. */
const localProviderName = (snapshot: unknown): string => {
  const facts = snapshot && typeof snapshot === 'object'
    ? snapshot as { identitySource?: unknown; cliEngine?: unknown } : {}
  const engine = LocalCliEngineSchema.safeParse(facts.cliEngine)
  if (engine.success) return LOCAL_CLI_ENGINES[engine.data].label
  return facts.identitySource === 'owner_configuration' ? 'OpenAI API' : 'Local Ollama'
}

/**
 * The names are display-only attribution. A refused or unavailable UOA read
 * leaves them off; it must never hide the reader's own model choice, which is
 * the doorway a broken local or personal choice is repaired from.
 */
const optionalDisplayNames = (...args: Parameters<typeof fundingDisplayNames>) =>
  fundingDisplayNames(...args).catch(() => ({}))

type FundingInput = {
  agentId: string
  systemManaged: boolean
  teamId: string | null
  subscriptionSecrets?: SubscriptionSecretStore | null
}

const readFundingSelection = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: FundingInput, deps: FundingDisplayDeps) => {
  const userId = actor.actor.actorId
  const organizationId = actor.tenant.organizationId
  // Only a displayed subscription needs attribution. The selected plan and the
  // options often name the same person, within this one actor and team.
  const names = new Map<string, ReturnType<typeof optionalDisplayNames>>()
  const namesFor = (supplierUserId: string) => {
    const pending = names.get(supplierUserId)
    if (pending) return pending
    const result = optionalDisplayNames(prisma, actor, { supplierUserId, teamId: input.teamId }, deps)
    names.set(supplierUserId, result)
    return result
  }
  const [grant, options] = await Promise.all([
    prisma.modelSubscriptionAgentGrant.findUnique({ where: { organizationId_agentId_scopeUserId: {
      organizationId, agentId: input.agentId, scopeUserId: input.systemManaged ? userId : '',
    } } }),
    listSubscriptionModelOptions(prisma, { organizationId, userId, subscriptionSecrets: input.subscriptionSecrets }),
  ])
  const ownNames = options.length ? namesFor(userId) : {}
  // A built-in's private local choice is named by the binding it activated.
  const localBinding = grant?.localInferenceBindingId ? await prisma.agentLocalInferenceBinding.findFirst({
    where: { id: grant.localInferenceBindingId, organizationId, agentId: input.agentId, scopeUserId: userId },
    select: { capabilitySnapshot: true, hostId: true, id: true,
      manifestDigest: true, modelName: true, inferenceSource: true },
  }) : null
  // A private tier choice names no model: it is `currentTier`, never `current`.
  const currentTier = grant?.modelTier ?? null
  const named = grant?.provider && grant.model ? { ...grant, model: grant.model, provider: grant.provider } : null
  const providerKey = named ? parseSubscriptionProviderColumn(named.provider) : null
  const subscriptionId = grant?.subscriptionId ?? null
  const parsedSource = ExecutorInferenceSourceSchema.safeParse(localBinding?.inferenceSource)
  const personalSource = parsedSource.success && parsedSource.data.kind === 'chatgpt' ? parsedSource.data : null
  const current: AgentModelOption | null = localBinding ? {
    displayName: localBinding.modelName, model: localBinding.modelName,
    provider: personalSource ? 'executor/chatgpt' : 'local/ollama',
    providerDisplayName: personalSource ? 'ChatGPT' : localProviderName(localBinding.capabilitySnapshot),
    localInferenceHostId: localBinding.hostId, localManifestDigest: localBinding.manifestDigest,
    source: personalSource ? 'personal_plan' : 'local',
    ...(personalSource ? { inferenceSource: personalSource } : {}),
  } : named && subscriptionId ? {
    displayName: named.model, model: named.model, provider: named.provider,
    providerDisplayName: providerKey
      ? findSubscriptionAdapter(providerKey)?.displayName ?? named.provider : named.provider,
    source: 'subscription', selectionDisabled: !options.some((option) =>
      option.modelSubscriptionId === subscriptionId && option.model === named.model),
    modelSubscriptionId: subscriptionId,
    ...await namesFor(named.supplierUserId),
  } : null
  const attribution = await ownNames
  return { current, currentLocalBindingId: localBinding?.id ?? null, currentTier,
    version: grant?.version ?? null,
    canRevoke: grant?.supplierUserId === userId,
    options: options.map((option): AgentModelOption => ({ ...option, ...attribution })) }
}

export const readAgentModelFunding = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: FundingInput, deps: FundingDisplayDeps) => {
  const [selection, sharedAgent] = await Promise.all([
    readFundingSelection(prisma, actor, input, deps),
    input.systemManaged ? prisma.agent.findUnique({ where: { id: input.agentId },
      select: { modelTier: true } }) : null,
  ])
  return { ...selection, sharedTier: sharedAgent?.modelTier ?? null }
}

export const listAgentSubscriptionOptions = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: FundingInput, deps: FundingDisplayDeps): Promise<AgentModelOption[]> => {
  const { current, options } = await readFundingSelection(prisma, actor, input, deps)
  // Keep the disabled exact assignment when the viewer cannot select it.
  if (current?.source === 'subscription' && !options.some((option) =>
    option.modelSubscriptionId === current.modelSubscriptionId && option.model === current.model)) {
    return [...options, current]
  }
  return options
}
