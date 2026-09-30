import type { Prisma } from '@prisma/client'
import { ObservedLocalModelSchema } from '@nessie/schemas'
import {
  LOCAL_INFERENCE_ENABLED_SETTING_KEY,
  freshTeamAuthority,
  resolveLiveEntitlementDecision,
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
): boolean => {
  const models = ObservedLocalModelSchema.array().safeParse(inventory)
  return models.success && models.data.some((model) =>
    model.name === modelName
    && model.manifestDigest === manifestDigest
    && model.remoteHost === null
    && model.remoteModel === null
    && model.capabilities.length > 0,
  )
}

/**
 * The Designer's one activation commit.  Preparation, native consent and Save
 * each have different authority; this routine keeps the final compare-and-swap
 * beside the reusable agent writer instead of leaving an API-only back door.
 */
export const activateConsentedLocalInferenceBinding = async (
  tx: Prisma.TransactionClient,
  input: {
    actor: AgentEditActor
    agent: {
      id: string
      teamId: string | null
      ownerUserId: string | null
      systemManaged: boolean
      updatedAt: Date
    }
    bindingId: string
    organizationId: string
  },
): Promise<{ id: string; modelName: string }> => {
  const original = await freshTeamAuthority()
  if (original.scope.authorityKind !== 'human_session' || original.scope.principalKind !== 'user'
    || original.scope.principalId !== input.actor.userId
    || original.scope.organizationId !== input.organizationId || input.actor.organizationId !== input.organizationId
    || original.scope.teamId !== input.agent.teamId) {
    throw new AgentManagementError(AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'Save requires the original editor session and this agent’s Team.')
  }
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
      status: 'consented_pending_activation',
    },
    select: {
      agentEditRevision: true,
      hostAuthorizationRevision: true,
      hostConnectionEpoch: true,
      hostId: true,
      id: true,
      manifestDigest: true,
      modelName: true,
      policyVersion: true,
      preparedEditorTokenVersion: true,
      preparedEditorSessionId: true,
      preparedEditorScopeGeneration: true,
      preparedEditorUoaSubject: true,
      preparedEditorUoaTokenVersion: true,
      preparedEditorUserId: true,
    },
  })
  if (
    !binding || !binding.preparedEditorUserId
    || binding.preparedEditorTokenVersion === null
    || binding.preparedEditorSessionId !== original.scope.authorityRef
    || binding.preparedEditorScopeGeneration === null
    || binding.preparedEditorScopeGeneration.toString() !== original.scope.authorityFence
    || binding.preparedEditorTokenVersion.toString() !== original.scope.subjectVersion
    || binding.hostAuthorizationRevision === null
    || binding.hostConnectionEpoch === null
    || binding.preparedEditorUserId !== input.actor.userId
  ) {
    throw new AgentManagementError(
      AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'The local consent, model, or policy changed before this form was saved.',
    )
  }

  const [host, policy] = await Promise.all([
    tx.localInferenceHost.findFirst({
      where: {
        id: binding.hostId,
        organizationId: input.organizationId,
        teamId: original.scope.teamId,
        pausedAt: null,
        revokedAt: null,
      },
      select: {
        authorizationRevision: true,
        connectionEpoch: true,
        custodianUserId: true,
        inventory: true,
      },
    }),
    tx.localInferencePolicyVersion.upsert({
      where: { organizationId: input.organizationId },
      create: { organizationId: input.organizationId },
      update: {},
      select: { version: true },
    }),
  ])
  const current = await freshTeamAuthority()
  const uoaIdentityMatches = binding.preparedEditorUoaSubject === null
    && binding.preparedEditorUoaTokenVersion === null
    ? current.uoaIdentity === null
    : current.uoaIdentity?.subject === binding.preparedEditorUoaSubject
      && current.uoaIdentity.tokenVersion === binding.preparedEditorUoaTokenVersion
  const setting = input.agent.ownerUserId
    ? await resolveScopedSetting<boolean>(tx, {
      organizationId: input.organizationId,
      teamId: original.scope.teamId,
      userId: input.agent.ownerUserId,
    }, LOCAL_INFERENCE_ENABLED_SETTING_KEY)
    : null
  const entitlement = input.agent.ownerUserId
    ? await resolveLiveEntitlementDecision(tx, {
      organizationId: input.organizationId,
      userId: input.agent.ownerUserId,
    })
    : { status: 'denied' as const }
  if (
    !host
    || !uoaIdentityMatches
    || input.agent.systemManaged || !input.agent.ownerUserId
    || input.agent.ownerUserId !== host.custodianUserId
    || input.agent.updatedAt.getTime() !== binding.agentEditRevision.getTime()
    || host.authorizationRevision !== binding.hostAuthorizationRevision
    || host.connectionEpoch !== binding.hostConnectionEpoch
    || policy.version !== binding.policyVersion
    || setting?.value !== true
    || entitlement.status !== 'allowed'
    || !localModelIsStillEligible(host.inventory, binding.modelName, binding.manifestDigest)
  ) {
    throw new AgentManagementError(
      AGENT_MANAGEMENT_ERROR_CODES.LOCAL_BINDING_CONFLICT,
      'The local consent, model, or policy changed before this form was saved.',
    )
  }

  await freshTeamAuthority()
  await tx.agentLocalInferenceBinding.updateMany({
    where: { agentId: input.agent.id, status: 'active' },
    data: { reason: 'replaced', status: 'revoked' },
  })
  await tx.agentLocalInferenceBinding.update({
    where: { id: binding.id },
    data: { reason: null, status: 'active' },
  })
  await freshTeamAuthority()
  return { id: binding.id, modelName: binding.modelName }
}
