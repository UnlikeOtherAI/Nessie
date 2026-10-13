import type { Prisma } from '@prisma/client'
import { isExecutorLocalWeightsSource, localInferenceOwnerUserId, ObservedLocalModelSchema } from '@nessie/schemas'
import {
  LOCAL_INFERENCE_ENABLED_SETTING_KEY,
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
    && isExecutorLocalWeightsSource(model)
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
    agent: {
      id: string
      ownerUserId: string | null
      systemManaged: boolean
      updatedAt: Date
    }
    bindingId: string
    organizationId: string
    /** Empty for a person-owned agent; the person whose private choice this is on a built-in. */
    scopeUserId: string
    /** The team the local-model setting is read for when the agent has none of its own. */
    teamId?: string | null
  },
): Promise<{ id: string; modelName: string }> => {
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
      agentEditRevision: true,
      hostAuthorizationRevision: true,
      hostConnectionEpoch: true,
      hostId: true,
      id: true,
      manifestDigest: true,
      modelName: true,
      policyVersion: true,
      preparedEditorTokenVersion: true,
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
        inventory: true,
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
  const uoaIdentityMatches = binding.preparedEditorUoaSubject === null
    && binding.preparedEditorUoaTokenVersion === null
    ? input.actor.uoaIdentity === undefined
    : input.actor.uoaIdentity?.subject === binding.preparedEditorUoaSubject
      && input.actor.uoaIdentity.tokenVersion === binding.preparedEditorUoaTokenVersion
  const uoaLink = binding.preparedEditorUoaSubject !== null
    && binding.preparedEditorUoaTokenVersion !== null
    ? await tx.productAccountLink.findUnique({
      where: {
        organizationId_userId_productSlug: {
          organizationId: input.organizationId,
          productSlug: 'nessie',
          userId: input.actor.userId,
        },
      },
      select: { status: true, uoaSub: true, uoaTokenVersion: true },
    })
    : null
  const setting = ownerUserId
    ? await resolveScopedSetting<boolean>(tx, {
      organizationId: input.organizationId,
      ...(input.teamId ? { teamId: input.teamId } : {}),
      userId: ownerUserId,
    }, LOCAL_INFERENCE_ENABLED_SETTING_KEY)
    : null
  const entitlement = ownerUserId
    ? await resolveLiveEntitlementDecision(tx, {
      allowStoredIdentity: true,
      organizationId: input.organizationId,
      userId: ownerUserId,
    })
    : { status: 'denied' as const }
  if (
    !host || !editor || editor.tokenVersion !== binding.preparedEditorTokenVersion
    || !uoaIdentityMatches
    || (binding.preparedEditorUoaSubject !== null && (
      uoaLink?.status !== 'linked'
      || uoaLink.uoaSub !== binding.preparedEditorUoaSubject
      || uoaLink.uoaTokenVersion !== binding.preparedEditorUoaTokenVersion
    ))
    || !ownerUserId || ownerUserId !== host.custodianUserId
    || input.actor.userId !== host.custodianUserId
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
  return { id: binding.id, modelName: binding.modelName }
}
