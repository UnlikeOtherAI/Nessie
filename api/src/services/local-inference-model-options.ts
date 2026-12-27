import type { HumanAuthorityAdmission } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { resolvePersonalInferenceHostPrincipal,
  personalInferenceHostSourceIsCurrent, localInferenceHostComputers,
  readTeamCodexApproval, teamCodexProfile, teamCodexPairingMatches, isOwnCodexHost,
  readPersonalConnectionModel, personalConnectionModelMatches } from '@nessie/team-admin'
import { isExecutorLocalWeightsSource, ObservedLocalModelSchema, type AgentModelOption } from '@nessie/schemas'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY, resolveScopedSetting } from '@nessie/runtime'
import { localInferenceHostTeamScope } from './local-inference-team-scope.js'
import { modelContext } from './local-inference-model-context.js'

/** In an approved team, an agent's owner may lend it their own Codex plan; so may the person creating one. */
const mayUseOwnCodexForTeam = async (prisma: PrismaClient, input: { organizationId: string; teamId?: string | null
  userId: string; agentId?: string; privateCreate?: boolean }): Promise<boolean> => {
  if (!input.teamId || input.privateCreate) return false
  return !input.agentId || Boolean(await prisma.agent.findFirst({ where: { id: input.agentId, deletedAt: null,
    systemManaged: false, visibility: 'team', organizationId: input.organizationId, teamId: input.teamId,
    ownerUserId: input.userId }, select: { id: true } }))
}

/**
 * The model picker only sees observations from the caller's own live host.
 * A local row is a request to begin the explicit consent flow, not a portable
 * provider endpoint and not a way to borrow a teammate's computer.
 */
export const listLocalInferenceModelOptions = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId?: string | null; userId: string; config?: NessieConfig; agentId?: string;
    privateCreate?: boolean; humanAuthority?: HumanAuthorityAdmission; localInferenceBindingId?: string },
): Promise<AgentModelOption[]> => {
  const enabled = await resolveScopedSetting<boolean>(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.userId,
  }, LOCAL_INFERENCE_ENABLED_SETTING_KEY)
  if (enabled.value !== true) return []

  const freshAfter = new Date(Date.now() - 60_000)
  const hosts = await prisma.localInferenceHost.findMany({
    where: {
      AND: [await localInferenceHostTeamScope(prisma, input.organizationId, input.teamId)],
      custodianUserId: input.userId,
      organizationId: input.organizationId,
      pausedAt: null,
      revokedAt: null,
      inventoryObservedAt: { gt: freshAfter },
      lastSeenAt: { gt: freshAfter },
    },
    orderBy: { createdAt: 'asc' },
    take: 100,
    select: { id: true, inventory: true, transport: true, role: true, personalProfileId: true, personalTeamId: true,
      modelContexts: { select: { modelName: true, contextTokens: true } },
      cliEngine: true, cliProfileId: true, executorId: true, cliWithdrawnAt: true },
  })
  if (!hosts.length) return []
  const cliIds = hosts.filter((host) => host.role === 'local_cli').map((host) => host.id)
  const needsAgent = input.config && input.teamId && hosts.some(host =>
    host.role === 'chatgpt' && host.personalTeamId === input.teamId)
  const [computers, agent, teamApproval, ownsTeamAgent, binding] = await Promise.all([
    cliIds.length ? localInferenceHostComputers(prisma, { hostIds: cliIds, organizationId: input.organizationId })
      : new Map<string, { label: string }>(),
    needsAgent && input.agentId ? prisma.agent.findFirst({ where: {
      id: input.agentId, deletedAt: null,
      OR: [{ organizationId: input.organizationId, ownerUserId: input.userId, visibility: 'private',
        teamId: input.teamId }, { systemManaged: true, AND: [
          { OR: [{ organizationId: input.organizationId }, { organizationId: null }] },
          { OR: [{ agentKind: 'personal_assistant' }, { agentKind: 'shared', systemSlug: 'agent-designer' }] }] }],
    }, select: { id: true } }) : null,
    input.teamId && hosts.some(host => host.cliEngine === 'codex')
      ? readTeamCodexApproval(prisma, { organizationId: input.organizationId, teamId: input.teamId }) : null,
    hosts.some(host => host.cliEngine === 'codex' && !host.cliProfileId) && mayUseOwnCodexForTeam(prisma, input),
    input.agentId && input.localInferenceBindingId ? prisma.agentLocalInferenceBinding.findFirst({
      where: { id: input.localInferenceBindingId, organizationId: input.organizationId, agentId: input.agentId,
        scopeUserId: '', hostId: { in: hosts.map(host => host.id) }, status: 'active' },
      select: { id: true, hostId: true, modelName: true, manifestDigest: true },
    }) : null,
  ])
  const options = await Promise.all(hosts.map(async (host): Promise<AgentModelOption[]> => {
    if (host.role === 'chatgpt') {
      if (!input.config || !input.teamId || (!agent && !input.privateCreate)
        || host.personalTeamId !== input.teamId) return []
      try {
        await resolvePersonalInferenceHostPrincipal(prisma, { config: input.config, hostId: host.id,
          organizationId: input.organizationId, teamId: input.teamId, ownerUserId: input.userId },
            { humanAuthority: input.humanAuthority })
      } catch { return [] }
      const inventory = ObservedLocalModelSchema.array().safeParse(host.inventory)
      if (!inventory.success) return []
      const choice = await readPersonalConnectionModel(prisma, { hostId: host.id,
        organizationId: input.organizationId, ownerUserId: input.userId })
      const allowed = await Promise.all(inventory.data.map(async (model) => ({ model, allowed:
        model.inferenceSource?.kind === 'chatgpt' && Boolean(model.providerModelId)
        && personalConnectionModelMatches(choice, model)
        && await personalInferenceHostSourceIsCurrent(prisma, { hostId: host.id,
          organizationId: input.organizationId, ownerUserId: input.userId, source: model.inferenceSource }) })))
      return allowed.flatMap(({ model, allowed }) => allowed && model.inferenceSource?.kind === 'chatgpt'
        && model.inferenceSource.profileId === host.personalProfileId && model.capabilities.includes('text')
        ? [{ description: 'Processed by OpenAI using your ChatGPT plan. Nessie adds no inference fee.',
          displayName: model.displayName ?? model.name, localInferenceHostId: host.id,
          localManifestDigest: model.manifestDigest, model: model.name, provider: 'executor/chatgpt',
          providerDisplayName: 'ChatGPT', source: 'personal_plan', inferenceSource: model.inferenceSource,
          contextWindowTokens: model.numCtxCap ?? undefined }] : [])
    }
    const inventory = ObservedLocalModelSchema.array().safeParse(host.inventory)
    if (!inventory.success) return []
    if (host.role === 'local_cli') {
      const computer = computers.get(host.id)?.label
      const paired = teamApproval && (host.cliProfileId || ownsTeamAgent) && input.teamId && host.executorId
        && host.cliEngine === 'codex' && await teamCodexPairingMatches(prisma, {
          organizationId: input.organizationId, ownerUserId: input.userId,
          teamId: input.teamId, executorId: host.executorId })
      // Only an engine its computer offers and reports signed in can be chosen.
      return host.cliWithdrawnAt || !computer ? [] : inventory.data.flatMap((model) =>
        model.cliEngine && model.cliEngine === host.cliEngine && model.cliEngineState === 'ready'
          && isExecutorLocalWeightsSource(model) && model.remoteHost === null && model.remoteModel === null
          && model.capabilities.includes('text') ? [{
            displayName: model.displayName ?? model.name, localInferenceHostId: host.id,
            localManifestDigest: model.manifestDigest, model: model.name, provider: 'local/ollama',
            providerDisplayName: model.displayName ?? model.name, source: 'local' as const,
            ...(paired && teamCodexProfile(host, { modelName: model.name, manifestDigest: model.manifestDigest })
              ? { teamCodex: true as const } : {}),
            ...(paired && isOwnCodexHost(host, model.name) ? { ownCodex: true as const } : {}),
            localCliEngine: model.cliEngine, localComputerLabel: computer,
            contextWindowTokens: modelContext(model, new Map()) ?? undefined,
          }] : [])
    }
    const entered = new Map(host.modelContexts.map(row => [row.modelName, row.contextTokens]))
    return inventory.data.flatMap((model) => {
      if (!isExecutorLocalWeightsSource(model) || model.cliEngine || model.remoteHost !== null
        || model.remoteModel !== null || !model.capabilities.includes('text')) return []
      const context = modelContext(model, entered)
      return [{
        description: `Runs on your ${host.transport === 'desktop' ? 'Nessie Desktop' : 'Nessie Computer'}.`,
        localRuntime: host.transport === 'desktop' ? 'nessie_desktop' as const : 'nessie_computer' as const,
        displayName: model.displayName ?? model.providerModelId ?? model.name,
        localInferenceHostId: host.id,
        localManifestDigest: model.manifestDigest,
        model: model.name,
        provider: 'local/ollama',
        providerDisplayName: model.identitySource === 'owner_configuration' ? 'OpenAI API' : 'Local Ollama',
        source: 'local' as const,
        // Unknown context leaves both absent: choosing the model asks its owner to enter it.
        ...(context === null ? {} : { contextWindowTokens: context,
          localContextSource: model.numCtxCap === null ? 'entered' as const : 'reported' as const }),
      }]
    })
  }))
  // Mark only an already offered model. A missing computer never contributes a new catalogue row.
  const available = options.flat()
  if (binding) {
    const saved = available.find(option => option.localInferenceHostId === binding.hostId
      && option.model === binding.modelName && option.localManifestDigest === binding.manifestDigest)
    if (saved) saved.localInferenceBindingId = binding.id
  }
  return available
}
