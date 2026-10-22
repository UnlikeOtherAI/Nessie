import { prepareRunLocalInferenceSource, deferUnavailablePersonalAuthority } from './local-inference-source-authority.js'
import { localInferenceScopePolicyRefusal } from './local-inference-scope-policy.js'
import {
  ExecutorInferenceSourceSchema, PersonalInferencePrincipalSchema, PersonalInferenceRunSnapshotSchema,
  isPersonalInferenceBuiltin, ObservedLocalModelSchema, personalInferenceAuthorityDecision,
  sameExecutorInferenceSource, type PersonalInferenceAuthority, type PersonalInferenceRunSnapshot,
} from '@nessie/schemas'
import { hashJsonValue, soleReaderOfChannel } from '@nessie/runtime'
import { channelInTeamWhere } from '@nessie/db'
import { personalInferenceCloudPolicyAllows, personalInferenceHostSourceIsCurrent, readPersonalAutomationGrant,
  } from '@nessie/team-admin'
import type { RunLocalInferenceResolution } from './local-inference-binding.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const unavailable = (reason: string): RunLocalInferenceResolution => ({ kind: 'unavailable', reason })

/** Run pins are examined before mutable provider defaults; an obsolete personal pin never falls through. */
export const resolvePersonalInferenceBinding = async (
  deps: ExecutionDependencies, context: RunContext,
): Promise<RunLocalInferenceResolution | null> => {
  const rawPin = context.run.personalInferenceSnapshot ?? context.workerAssignment?.model.personalInference
  const parsedPin = rawPin ? PersonalInferenceRunSnapshotSchema.safeParse(rawPin) : null
  if (parsedPin && !parsedPin.success) return unavailable('The admitted ChatGPT source needs repair')
  const pin = parsedPin?.success ? parsedPin.data : null
  if (!pin && context.agent.provider !== 'executor/chatgpt') return null
  const config = deps.personalInferenceConfig
  const teamId = context.channel.owningTeamId
  const ownerUserId = context.soleReaderUserId
  if (!config || !teamId || !ownerUserId) {
    return unavailable('ChatGPT requires a private owner conversation in this team')
  }
  const agentId = context.workerAssignment?.authorityAgentId ?? context.agent.id
  const agent = await deps.prisma.agent.findFirst({ where: { id: agentId, deletedAt: null,
    OR: [{ organizationId: context.channel.organizationId }, { organizationId: null, systemManaged: true }],
  }, select: { id: true, ownerUserId: true, teamId: true, visibility: true, systemManaged: true,
    agentKind: true, systemSlug: true, localInferenceBindingId: true, provider: true, model: true } })
  if (!agent || (agent.systemManaged ? !isPersonalInferenceBuiltin(agent)
    : agent.visibility !== 'private' || agent.ownerUserId !== ownerUserId || agent.teamId !== teamId)) {
    return unavailable('Only your private agent or private Personal Assistant and Designer can use ChatGPT')
  }
  const scopeUserId = agent.systemManaged ? ownerUserId : ''
  const bindingId = pin?.bindingId ?? context.agent.localInferenceBindingId
  const binding = bindingId ? await deps.prisma.agentLocalInferenceBinding.findFirst({ where: {
    id: bindingId, agentId, scopeUserId, organizationId: context.channel.organizationId, status: 'active',
  } }) : null
  if (!binding) return unavailable('The selected ChatGPT connection needs to be selected again')
  if (agent.systemManaged ? context.agent.provider !== 'executor/chatgpt'
    : agent.provider !== 'executor/chatgpt' || agent.localInferenceBindingId !== binding.id
      || agent.model !== binding.modelName) return unavailable('The selected ChatGPT model changed after admission')
  if (!context.workerAssignment && context.agent.localInferenceBindingId !== binding.id) {
    return unavailable('The selected ChatGPT connection changed after admission')
  }
  let original: Awaited<ReturnType<typeof prepareRunLocalInferenceSource>>
  try {
    original = await prepareRunLocalInferenceSource(deps, context, { bindingId: binding.id, ownerUserId, teamId,
      policyVersion: binding.policyVersion, pin, editorWasBound: Boolean(binding.preparedEditorUoaSubject) })
  } catch (error) {
    deferUnavailablePersonalAuthority(error)
    return unavailable('The original editor, host or run authority needs to be verified again')
  }
  const policyRefusal = await localInferenceScopePolicyRefusal(deps, context, {
    ownerUserId, policyVersion: binding.policyVersion, entitlements: original.entitlements,
  })
  if (policyRefusal) return policyRefusal
  const source = ExecutorInferenceSourceSchema.safeParse(binding.inferenceSource)
  const prepared = PersonalInferencePrincipalSchema.safeParse(binding.personalPrincipal)
  if (!source.success || source.data.kind !== 'chatgpt' || !prepared.success) {
    return unavailable('The personal account source or authority needs repair')
  }
  const host = await deps.prisma.localInferenceHost.findFirst({ where: { id: binding.hostId,
    organizationId: context.channel.organizationId, role: 'chatgpt', pausedAt: null, revokedAt: null,
  }, select: { id: true, connectionEpoch: true, inventory: true, inventoryObservedAt: true, lastSeenAt: true } })
  if (!host || !host.lastSeenAt || !host.inventoryObservedAt || host.lastSeenAt.getTime() + 60_000 <= Date.now()
    || host.inventoryObservedAt.getTime() + 60_000 <= Date.now()) return unavailable('Your ChatGPT computer is offline')
  const models = ObservedLocalModelSchema.array().safeParse(host.inventory)
  const model = models.success ? models.data.find((item) => item.name === binding.modelName
    && item.manifestDigest === binding.manifestDigest
    && sameExecutorInferenceSource(item.inferenceSource, source.data)) : null
  if (!model?.providerModelId || !model.numCtxCap || !model.maxOutputTokens
    || binding.numCtx !== model.numCtxCap) {
    return unavailable('The selected ChatGPT model is no longer verified')
  }
  try {
    if (!await personalInferenceHostSourceIsCurrent(deps.prisma, { hostId: host.id,
      organizationId: context.channel.organizationId, ownerUserId, source: source.data })) {
      return unavailable('Your ChatGPT account changed; select it again')
    }
    const principal = original.principal
    if (!principal) return unavailable('The original host authority is unavailable')
    if (pin && (!personalInferenceAuthorityDecision(pin.personalAuthority, principal,
      model.personalBackgroundConsentRevision ?? null).allowed
      || pin.personalAuthority.agent.id !== agent.id)) return unavailable('The admitted personal authority changed')
    if (Object.keys(principal).some((key) => principal[key as keyof typeof principal]
      !== prepared.data[key as keyof typeof principal])) return unavailable('Your ChatGPT account authority changed')
    if (!await personalInferenceCloudPolicyAllows(deps.prisma, { organizationId: context.channel.organizationId,
      teamId, modelName: model.name, providerModelId: model.providerModelId })) {
      return unavailable('OpenAI cloud processing is not allowed in this team')
    }
    const rootRunId = context.run.goalBudgetRootRunId ?? context.run.delegationRootRunId ?? context.run.id
    if (pin && pin.personalAuthority.rootRunId !== rootRunId) return unavailable('The personal inference root changed')
    const root = await deps.prisma.run.findFirst({ where: { id: rootRunId,
      thread: { channel: channelInTeamWhere(teamId) },
    }, select: { id: true, threadId: true, triggerId: true, triggerMessageId: true,
      thread: { select: { channel: { include: { members: { select: { userId: true }, take: 2 } } } } } } })
    if (!root || !root.thread.channel
      || soleReaderOfChannel(root.thread.channel) !== ownerUserId) {
      return unavailable('ChatGPT requires a private owner request. Background work needs explicit authorization')
    }
    let origin: PersonalInferenceAuthority['origin']
    if (root.triggerId) {
      const grant = await readPersonalAutomationGrant(deps.prisma, { automationId: root.triggerId, principal,
        agentId, rootThreadId: root.threadId, rootChannelId: root.thread.channel.id,
        backgroundConsentRevision: model.personalBackgroundConsentRevision ?? null,
        binding: { inferenceSource: source.data, bindingId: binding.id, bindingRevision: binding.revision,
          hostId: host.id, modelName: model.name, modelDigest: model.manifestDigest } })
      if (!grant) return unavailable('This private automation needs your explicit authorization and local consent')
      origin = { kind: 'background', authorizingUserId: ownerUserId, rootRunId,
        automationId: grant.automationId, authorizationRevision: grant.revision,
        backgroundConsentRevision: grant.backgroundConsentRevision }
    } else {
      if (!root.triggerMessageId) return unavailable('The original private owner request can no longer be verified')
      const originMessage = await deps.prisma.message.findFirst({ where: { id: root.triggerMessageId,
        threadId: root.threadId, userId: ownerUserId, role: 'user', agentId: null, deletedAt: null },
      select: { id: true } })
      if (!originMessage) return unavailable('The original private owner request can no longer be verified')
      origin = { kind: 'interactive', requestingUserId: ownerUserId, rootRunId }
    }
    const authority: PersonalInferenceAuthority = {
      principal, agent: agent.systemManaged ? { kind: 'builtin_private_overlay', id: agent.id,
        scopeUserId: ownerUserId, soleReaderUserId: ownerUserId, teamId }
        : { kind: 'private', id: agent.id, ownerUserId, teamId },
      origin,
      runId: context.run.id, rootRunId, soleReaderUserId: ownerUserId,
    }
    const liveAuthority = personalInferenceAuthorityDecision(authority, principal,
      model.personalBackgroundConsentRevision ?? null)
    if (!liveAuthority.allowed
      || pin && hashJsonValue({ ...pin.personalAuthority, runId: context.run.id }) !== hashJsonValue(authority)) {
      return unavailable('The owner request is not authorized')
    }
    const snapshot: PersonalInferenceRunSnapshot = {
      version: 1, inferenceSource: source.data, personalAuthority: authority, provider: 'executor/chatgpt',
      modelName: model.name, providerModelId: model.providerModelId, modelDigest: model.manifestDigest,
      bindingId: binding.id, bindingRevision: binding.revision, hostId: host.id, hostEpoch: host.connectionEpoch,
      contextWindowTokens: binding.numCtx, naturalMaxOutputTokens: model.maxOutputTokens,
    }
    if (pin && (!sameExecutorInferenceSource(pin.inferenceSource, snapshot.inferenceSource)
      || pin.bindingId !== snapshot.bindingId || pin.bindingRevision !== snapshot.bindingRevision
      || pin.hostId !== snapshot.hostId || pin.hostEpoch !== snapshot.hostEpoch
      || pin.modelDigest !== snapshot.modelDigest
      || pin.modelName !== snapshot.modelName || pin.providerModelId !== snapshot.providerModelId
      || pin.contextWindowTokens !== snapshot.contextWindowTokens
      || pin.naturalMaxOutputTokens !== snapshot.naturalMaxOutputTokens)) {
      return unavailable('The admitted ChatGPT binding changed')
    }
    return { kind: 'local', binding: { lockSourceAuthority: original.lockSourceAuthority,
      sourceStillAuthorized: original.sourceStillAuthorized, bindingId: binding.id, revision: binding.revision,
        hostId: host.id,
      hostEpoch: host.connectionEpoch, modelName: model.name, manifestDigest: model.manifestDigest,
      numCtx: binding.numCtx, maxOutputTokens: model.maxOutputTokens, personalInference: pin ?? snapshot } }
  } catch {
    return unavailable('Your ChatGPT connection or current selected-team access cannot be verified')
  }
}
