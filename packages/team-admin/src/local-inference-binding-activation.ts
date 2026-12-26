import { ownCodexAllowsTeam, teamCodexGrantsMatch, teamCodexPairingMatches } from './team-codex.js'
import { consumeLocalInferenceSelectionAuthority, lockLocalInferenceSelectionAuthority, type PreparedLocalInferenceSelectionAuthority } from './personal-inference-binding-authority.js'
import { readPersonalConnectionModel, personalConnectionModelMatches } from './personal-inference-model-choice.js'
import type { Prisma } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { personalInferenceHostSourceIsCurrent } from './personal-inference-host-authority.js'
import { isExecutorLocalWeightsSource, localInferenceOwnerUserId, ObservedLocalModelSchema,
  ExecutorInferenceSourceSchema, PersonalInferencePrincipalSchema, sameExecutorInferenceSource,
  UoaSessionIdentitySchema, isPersonalInferenceBuiltin } from '@nessie/schemas'
import {
  LOCAL_INFERENCE_ENABLED_SETTING_KEY,
  resolveScopedSetting,
} from '@nessie/runtime'

import {
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentManagementError,
} from './agent-create.js'
import type { AgentEditActor } from './agent-edit-authority.js'

const localModelIsStillEligible = (
  inventory: unknown,
  modelName: string,
  manifestDigest: string,
  inferenceSource: unknown,
  /** A `local_cli` host's engine: only that engine, signed in, is still its model. */
  cliEngine: string | null,
): boolean => {
  const models = ObservedLocalModelSchema.array().safeParse(inventory)
  return models.success && models.data.some((model) =>
    model.name === modelName
    && (model.cliEngine ?? null) === cliEngine
    && (cliEngine === null || model.cliEngineState === 'ready')
    && (inferenceSource ? (() => {
      const source = ExecutorInferenceSourceSchema.safeParse(inferenceSource)
      return source.success && sameExecutorInferenceSource(source.data, model.inferenceSource)
    })() : isExecutorLocalWeightsSource(model))
    && model.manifestDigest === manifestDigest
    && model.remoteHost === null
    && model.remoteModel === null
    && model.capabilities.length > 0,
  )
}

/**
 * The Designer's one activation commit. The host's custodian prepares the
 * exact binding and the same person's Save activates it; there is no
 * machine-side approval. This routine keeps the final compare-and-swap beside
 * the reusable agent writer instead of leaving an API-only back door, and it
 * re-proves owner-host-only: the saving person is the computer's custodian
 * and the agent's owner (on a built-in, the person whose private choice it is).
 *
 * On a built-in the binding is one person's private choice (`scopeUserId`):
 * activating it replaces only their own earlier binding on that agent.
 */
export const activateLocalInferenceBinding = async (
  tx: Prisma.TransactionClient,
  input: {
    actor: AgentEditActor
    config?: NessieConfig
    agent: {
      id: string
      ownerUserId: string | null
      systemManaged: boolean
      updatedAt: Date
      visibility?: 'private' | 'team'
      teamId?: string | null
      agentKind?: string
      systemSlug?: string | null
    }
    bindingId: string
    authority?: PreparedLocalInferenceSelectionAuthority
    organizationId: string
    /** Empty for a person-owned agent; the person whose private choice this is on a built-in. */
    scopeUserId: string
    /** The team the local-model setting is read for when the agent has none of its own. */
    teamId?: string | null
  },
): Promise<{ id: string; modelName: string; provider: 'local/ollama' | 'executor/chatgpt' }> => {
  if (input.authority) await lockLocalInferenceSelectionAuthority(tx, input.authority)
  const ownerUserId = localInferenceOwnerUserId(input.agent, input.scopeUserId)
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(
      hashtextextended(${`local-inference-policy:${input.organizationId}`}::text, 0)
    )
  `
  const binding = await tx.agentLocalInferenceBinding.findFirst({
    where: {
      agentId: input.agent.id,
      id: input.bindingId,
      organizationId: input.organizationId,
      scopeUserId: input.scopeUserId,
      status: 'pending',
    },
    select: {
      agentEditRevision: true, inferenceSource: true, personalPrincipal: true, capabilitySnapshot: true,
      hostAuthorizationRevision: true,
      hostConnectionEpoch: true,
      hostId: true,
      id: true,
      manifestDigest: true,
      modelName: true,
      policyVersion: true,
      preparedEditorTokenVersion: true,
      preparedEditorUoaIdentity: true,
      preparedEditorUoaSubject: true,
      preparedEditorUoaTokenVersion: true,
      preparedEditorUserId: true,
    },
  })
  if (
    !binding || !binding.preparedEditorUserId
    || binding.preparedEditorTokenVersion === null
    || binding.hostAuthorizationRevision === null
    || binding.hostConnectionEpoch === null
    || binding.preparedEditorUserId !== input.actor.userId
  ) {
    throw new AgentManagementError(
      AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'The local computer, model, or policy changed before this form was saved.',
    )
  }

  const originalEditor = UoaSessionIdentitySchema.safeParse(binding.preparedEditorUoaIdentity)
  let originalAuthority: Awaited<ReturnType<typeof consumeLocalInferenceSelectionAuthority>>
  try {
    if (!input.authority) throw new Error('CHATGPT_AUTHORITY_PREPARATION_REQUIRED')
    originalAuthority = await consumeLocalInferenceSelectionAuthority(tx, { bindingId: binding.id,
      organizationId: input.organizationId, teamId: input.teamId ?? input.agent.teamId,
        editorUserId: input.actor.userId,
      hostId: binding.hostId, modelName: binding.modelName, manifestDigest: binding.manifestDigest,
        config: input.config,
      ...(originalEditor.success ? { editorUoaIdentity: originalEditor.data } : {}) }, input.authority)
  } catch {
    throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'The original editor or computer authority changed; select the model again.')
  }
  const [host, policy, editor] = await Promise.all([
    tx.localInferenceHost.findFirst({
      where: {
        id: binding.hostId,
        organizationId: input.organizationId,
        pausedAt: null,
        revokedAt: null,
      },
      select: {
        authorizationRevision: true,
        connectionEpoch: true,
        custodianUserId: true,
        inventory: true, inventoryObservedAt: true, lastSeenAt: true, role: true, personalProfileId: true,
        cliEngine: true, cliProfileId: true, executorId: true, cliWithdrawnAt: true,
      },
    }),
    tx.localInferencePolicyVersion.upsert({
      where: { organizationId: input.organizationId },
      create: { organizationId: input.organizationId },
      update: {},
      select: { version: true },
    }),
    tx.user.findUnique({
      where: { id: input.actor.userId },
      select: { tokenVersion: true },
    }),
  ])
  const source = binding.inferenceSource ? ExecutorInferenceSourceSchema.safeParse(binding.inferenceSource) : null
  if (source && !source.success) throw new AgentManagementError(
    AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT, 'The inference source needs to be selected again.')
  const personal = source?.success && source.data.kind === 'chatgpt' ? source.data : null
  if (personal) {
    const prepared = PersonalInferencePrincipalSchema.safeParse(binding.personalPrincipal)
    if (input.agent.systemManaged && !isPersonalInferenceBuiltin(input.agent)
      || !input.config || !input.teamId || !prepared.success || !host || host.role !== 'chatgpt'
      || host.personalProfileId !== personal.profileId || !host.lastSeenAt || !host.inventoryObservedAt
      || host.lastSeenAt.getTime() + 60_000 <= Date.now() || host.inventoryObservedAt.getTime() + 60_000 <= Date.now()
      || (!input.agent.systemManaged
        && (input.agent.visibility !== 'private' || input.agent.teamId !== input.teamId))) {
      throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
        'ChatGPT requires your private agent and a live connection in this team.')
    }
    if (!await personalInferenceHostSourceIsCurrent(tx, { hostId: binding.hostId,
      organizationId: input.organizationId, ownerUserId: input.actor.userId, source: personal,
    })) throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'The ChatGPT account changed before Save; select it again.')
    const inventory = ObservedLocalModelSchema.array().safeParse(host.inventory)
    const model = inventory.success ? inventory.data.find(item => item.name === binding.modelName
      && item.manifestDigest === binding.manifestDigest
      && sameExecutorInferenceSource(item.inferenceSource, personal)) : null
    if (!model || !personalConnectionModelMatches(await readPersonalConnectionModel(tx, {
      hostId: binding.hostId, organizationId: input.organizationId, ownerUserId: input.actor.userId,
    }), model)) throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'The model chosen on this ChatGPT connection changed; refresh and choose again.')
    const live = originalAuthority.principal
    if (!live) throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'The original computer authority is unavailable.')
    for (const key of Object.keys(live) as Array<keyof typeof live>) {
      if (live[key] !== prepared.data[key]) throw new AgentManagementError(
        AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT, 'The personal account authority changed before Save.')
    }
  } else if (host?.role === 'chatgpt') {
    throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'A cloud connection cannot activate a physical local model binding.')
  }
  if (host?.role === 'local_cli' && !input.agent.systemManaged && input.agent.visibility !== 'private'
    && (input.actor.sourceActor?.actor.actorType !== 'user' || input.actor.sourceActor.actor.actorId !== ownerUserId
      || !input.teamId || input.agent.teamId !== input.teamId || !host.executorId
      || !(ownCodexAllowsTeam(host, binding, originalAuthority.teamApproval)
        || teamCodexGrantsMatch(host, binding, originalAuthority.teamApproval))
      || !await teamCodexPairingMatches(tx, { organizationId: input.organizationId, teamId: input.teamId,
        ownerUserId: input.actor.userId, executorId: host.executorId }))) {
    throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'This Codex connection is not approved for this team.')
  }
  const uoaIdentityMatches = binding.preparedEditorUoaSubject === null
    && binding.preparedEditorUoaTokenVersion === null
    ? input.actor.uoaIdentity === undefined
    : input.actor.uoaIdentity?.subject === binding.preparedEditorUoaSubject
      && input.actor.uoaIdentity.tokenVersion === binding.preparedEditorUoaTokenVersion
  const setting = ownerUserId
    ? await resolveScopedSetting<boolean>(tx, {
      organizationId: input.organizationId,
      ...(input.teamId ? { teamId: input.teamId } : {}),
      userId: ownerUserId,
    }, LOCAL_INFERENCE_ENABLED_SETTING_KEY)
    : null
  if (
    !host || !editor || editor.tokenVersion !== binding.preparedEditorTokenVersion
    || !uoaIdentityMatches
    || !ownerUserId || ownerUserId !== host.custodianUserId
    || input.actor.userId !== host.custodianUserId
    || input.agent.updatedAt.getTime() !== binding.agentEditRevision.getTime()
    || host.authorizationRevision !== binding.hostAuthorizationRevision
    || host.connectionEpoch !== binding.hostConnectionEpoch
    || policy.version !== binding.policyVersion
    || setting?.value !== true
    || host.cliWithdrawnAt !== null
    || !localModelIsStillEligible(host.inventory, binding.modelName, binding.manifestDigest, binding.inferenceSource,
      host.cliEngine)
  ) {
    throw new AgentManagementError(
      AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'The local computer, model, or policy changed before this form was saved.',
    )
  }

  await tx.agentLocalInferenceBinding.updateMany({
    where: { agentId: input.agent.id, scopeUserId: input.scopeUserId, status: 'active' },
    data: { reason: 'replaced', status: 'revoked' },
  })
  await tx.agentLocalInferenceBinding.update({
    where: { id: binding.id },
    data: { reason: null, status: 'active' },
  })
  return { id: binding.id, modelName: binding.modelName, provider: personal ? 'executor/chatgpt' : 'local/ollama' }
}
