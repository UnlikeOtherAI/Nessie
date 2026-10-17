import { ExecutorInferenceSourceSchema, type AuthorizedActionContext, type AgentModelOption } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { resolveDirectModelSelection } from '@nessie/runtime'
import { listLiveTeamPeopleWithNames, listSubscriptionModelOptions } from '@nessie/team-admin'
import { parseSubscriptionProviderColumn, findSubscriptionAdapter, type SubscriptionSecretStore } from '@nessie/model-subscriptions'
import { refreshStaleUoaTeamDirectory } from './uoa-directory-refresh.js'
import { readUoaTeamDirectory } from './uoa-directory-cache.js'

/** Attribution is display-only UOA data. It exposes neither a supplier's catalogue nor account label. */
export const fundingDisplayNames = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { supplierUserId: string; teamId: string | null },
  readPeople: typeof listLiveTeamPeopleWithNames = listLiveTeamPeopleWithNames) => {
  const organizationId = actor.tenant.organizationId
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (organization?.externalOrgId) {
    const identity = actor.actionContext.uoaIdentity
    if (!identity) throw new Error('UOA_SESSION_REQUIRED')
    const [people, team] = await Promise.all([
      input.teamId ? readPeople(prisma, { organizationId, teamId: input.teamId,
        userId: actor.actor.actorId, uoaIdentity: identity }) : Promise.resolve([]),
      input.teamId ? prisma.team.findFirst({ where: { id: input.teamId, project: { organizationId } },
        select: { externalTeamId: true } }) : null,
      input.teamId ? refreshStaleUoaTeamDirectory(prisma, {
        organizationId, identity, userId: actor.actor.actorId,
      }) : Promise.resolve(),
    ])
    const ownerName = people.find((person) => person.userId === input.supplierUserId)?.displayName ?? null
    const teamName = readUoaTeamDirectory(actor.actor.actorId)?.entries.find((entry) =>
      entry.teamId === team?.externalTeamId && entry.organizationId === organization.externalOrgId)?.label
    return { fundingOwnerName: ownerName, fundingTeamName: teamName ?? null }
  }
  const [supplier, team] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.supplierUserId }, select: { displayName: true } }),
    input.teamId ? prisma.team.findFirst({ where: { id: input.teamId, project: { organizationId } },
      select: { name: true } }) : null,
  ])
  return { fundingOwnerName: supplier?.displayName, fundingTeamName: team?.name }
}

export const readAgentModelFunding = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { agentId: string; systemManaged: boolean; teamId: string | null;
    modelConfig: Pick<ModelConfig, 'provider' | 'serviceId' | 'modelName'>;
    subscriptionSecrets?: SubscriptionSecretStore | null },
  deps: { readPeople?: typeof listLiveTeamPeopleWithNames;
    readSubscriptionOptions?: typeof listSubscriptionModelOptions } = {}) => {
  const userId = actor.actor.actorId
  const organizationId = actor.tenant.organizationId
  const readPeople = deps.readPeople ?? listLiveTeamPeopleWithNames
  const [grant, options, ownNames, sharedAgent] = await Promise.all([
    prisma.modelSubscriptionAgentGrant.findUnique({ where: { organizationId_agentId_scopeUserId: {
      organizationId, agentId: input.agentId, scopeUserId: input.systemManaged ? userId : '',
    } } }),
    (deps.readSubscriptionOptions ?? listSubscriptionModelOptions)(prisma, { organizationId, userId,
      subscriptionSecrets: input.subscriptionSecrets,
      ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}) }),
    fundingDisplayNames(prisma, actor, { supplierUserId: userId, teamId: input.teamId }, readPeople),
    input.systemManaged ? prisma.agent.findUnique({ where: { id: input.agentId },
      select: { model: true, provider: true } }) : null,
  ])
  // A built-in's private local choice is named by the binding it activated.
  const localBinding = grant?.localInferenceBindingId ? await prisma.agentLocalInferenceBinding.findFirst({
    where: { id: grant.localInferenceBindingId, organizationId, agentId: input.agentId, scopeUserId: userId },
    select: { capabilitySnapshot: true, hostId: true, id: true,
      manifestDigest: true, modelName: true, inferenceSource: true },
  }) : null
  const sharedRoute = sharedAgent ? resolveDirectModelSelection(sharedAgent, input.modelConfig) : null
  const sharedDefault: AgentModelOption | null = sharedRoute ? {
    ...sharedRoute, displayName: sharedRoute.model, providerDisplayName: sharedRoute.provider, source: 'ledger',
  } : null
  const providerKey = grant ? parseSubscriptionProviderColumn(grant.provider) : null
  // A built-in's private Ledger choice: the picker names it from the team's catalogue.
  const subscriptionId = grant?.subscriptionId ?? null
  const parsedSource = ExecutorInferenceSourceSchema.safeParse(localBinding?.inferenceSource)
  const personalSource = parsedSource.success && parsedSource.data.kind === 'chatgpt' ? parsedSource.data : null
  const current: AgentModelOption | null = localBinding ? {
    displayName: localBinding.modelName, model: localBinding.modelName,
    provider: personalSource ? 'executor/chatgpt' : 'local/ollama',
    // Named as the local options name it (local-inference-model-options.ts).
    providerDisplayName: personalSource ? 'ChatGPT'
      : (localBinding.capabilitySnapshot as { identitySource?: unknown } | null)?.identitySource
        === 'owner_configuration' ? 'OpenAI API' : 'Local Ollama',
    localInferenceHostId: localBinding.hostId, localManifestDigest: localBinding.manifestDigest,
    source: personalSource ? 'personal_plan' : 'local',
    ...(personalSource ? { inferenceSource: personalSource } : {}),
  } : grant && !subscriptionId ? {
    displayName: grant.model, model: grant.model, provider: grant.provider,
    providerDisplayName: grant.provider, source: 'ledger',
  } : grant && subscriptionId ? {
    displayName: grant.model, model: grant.model, provider: grant.provider,
    providerDisplayName: providerKey
      ? findSubscriptionAdapter(providerKey)?.displayName ?? grant.provider : grant.provider,
    source: 'subscription', selectionDisabled: !options.some((option) =>
      option.modelSubscriptionId === subscriptionId && option.model === grant.model),
    modelSubscriptionId: subscriptionId,
    ...await fundingDisplayNames(
      prisma,
      actor,
      { supplierUserId: grant.supplierUserId, teamId: input.teamId },
      readPeople,
    ),
  } : null
  return { current, currentLocalBindingId: localBinding?.id ?? null, sharedDefault, version: grant?.version ?? null,
    canRevoke: grant?.supplierUserId === userId,
    options: options.map((option): AgentModelOption => ({ ...option, ...ownNames })) }
}
