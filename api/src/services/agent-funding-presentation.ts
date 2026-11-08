import { ExecutorInferenceSourceSchema, LOCAL_CLI_CONTEXT_TOKENS, LOCAL_CLI_ENGINES, localCliEngineOfModelName,
  type AuthorizedActionContext, type AgentModelOption } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { resolveDirectModelSelection } from '@nessie/runtime'
import { listSubscriptionModelOptions, readLocalCliComputer } from '@nessie/team-admin'
import { parseSubscriptionProviderColumn, findSubscriptionAdapter, type SubscriptionSecretStore } from '@nessie/model-subscriptions'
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

/**
 * The names are display-only attribution. A refused or unavailable UOA read
 * leaves them off; it must never hide the reader's own model choice, which is
 * the doorway a broken local or personal choice is repaired from.
 */
const optionalDisplayNames = (...args: Parameters<typeof fundingDisplayNames>) =>
  fundingDisplayNames(...args).catch(() => ({}))

export const readAgentModelFunding = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { agentId: string; systemManaged: boolean; teamId: string | null;
    modelConfig: Pick<ModelConfig, 'provider' | 'serviceId' | 'modelName'>;
    subscriptionSecrets?: SubscriptionSecretStore | null },
  deps: FundingDisplayDeps) => {
  const userId = actor.actor.actorId
  const organizationId = actor.tenant.organizationId
  const [grant, options, ownNames, sharedAgent] = await Promise.all([
    prisma.modelSubscriptionAgentGrant.findUnique({ where: { organizationId_agentId_scopeUserId: {
      organizationId, agentId: input.agentId, scopeUserId: input.systemManaged ? userId : '',
    } } }),
    listSubscriptionModelOptions(prisma, { organizationId, userId, subscriptionSecrets: input.subscriptionSecrets }),
    optionalDisplayNames(prisma, actor, { supplierUserId: userId, teamId: input.teamId }, deps),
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
  // Claude Code or Codex on the person's computer, named as its picker option names it.
  const cliEngine = localBinding ? localCliEngineOfModelName(localBinding.modelName) : null
  const cliHost = cliEngine && localBinding ? await prisma.localInferenceHost.findFirst({
    where: { id: localBinding.hostId, organizationId, custodianUserId: userId, role: 'local_cli' },
    select: { executorId: true, organizationId: true, custodianUserId: true } }) : null
  const cliComputer = cliHost ? await readLocalCliComputer(prisma, cliHost) : null
  const current: AgentModelOption | null = localBinding ? {
    displayName: localBinding.modelName, model: localBinding.modelName,
    provider: personalSource ? 'executor/chatgpt' : 'local/ollama',
    // Named as the local options name it (local-inference-model-options.ts).
    providerDisplayName: personalSource ? 'ChatGPT' : cliEngine ? LOCAL_CLI_ENGINES[cliEngine].label
      : (localBinding.capabilitySnapshot as { identitySource?: unknown } | null)?.identitySource
        === 'owner_configuration' ? 'OpenAI API' : 'Local Ollama',
    localInferenceHostId: localBinding.hostId, localManifestDigest: localBinding.manifestDigest,
    source: personalSource ? 'personal_plan' : 'local',
    ...(personalSource ? { inferenceSource: personalSource } : {}),
    ...(cliEngine ? { displayName: LOCAL_CLI_ENGINES[cliEngine].label, localCliEngine: cliEngine,
      contextWindowTokens: LOCAL_CLI_CONTEXT_TOKENS,
      ...(cliComputer ? { localComputerLabel: cliComputer.label } : {}) } : {}),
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
    ...await optionalDisplayNames(prisma, actor, { supplierUserId: grant.supplierUserId, teamId: input.teamId }, deps),
  } : null
  return { current, currentLocalBindingId: localBinding?.id ?? null, sharedDefault, version: grant?.version ?? null,
    canRevoke: grant?.supplierUserId === userId,
    options: options.map((option): AgentModelOption => ({ ...option, ...ownNames })) }
}
