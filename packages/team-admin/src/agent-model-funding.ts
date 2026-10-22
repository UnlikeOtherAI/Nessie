import { personalInferenceAuthorityIsUnavailable, PersonalInferenceAuthorityUnavailableError }
  from './personal-inference-authority-error.js'
import { prepareLocalInferenceBindingActivation, lockLocalInferenceSelectionAuthority } from './personal-inference-binding-authority.js'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { randomUUID } from 'node:crypto'
import { suspendStandingPoliciesForAgentChangeInTransaction } from '@nessie/executor-manage'
import { acquireAgentToolPolicyLock } from './agent-tool-policy-core.js'
import type { PrismaClient } from '@prisma/client'
import type { ModelConfig, NessieConfig } from '@nessie/config'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { selectedTeamIdOf } from '@nessie/db'
import { looksLikeSubscriptionProviderColumn, type SubscriptionSecretStore } from '@nessie/model-subscriptions'
import { buildAgentEntitlementWhere } from './agent-list.js'
import { assertAgentModelSelection, AgentModelSelectionError } from './agent-model-selection.js'
import { activateLocalInferenceBinding } from './local-inference-binding-activation.js'

const LOCAL_PROVIDER = 'local/ollama'

/**
 * Funding is separate from permission to edit an agent's instructions, tools or data.
 *
 * A built-in's private selection may also name a Ledger pair (no
 * `subscriptionId`): the person's own model for their copy of a shared
 * built-in, from what their team allows. Only a built-in takes one, because
 * only a built-in's row is per person; any other agent's Ledger model is its
 * configuration, edited through the agent update path.
 *
 * Or it names a model on the person's own computer: `localInferenceBindingId`
 * is a binding they prepared and their computer approved, activated here for
 * them alone (docs/standards/local-ollama-agents.md).
 */
export const assignAgentModelFunding = async (prisma: PrismaClient, input: {
  actor: AuthorizedActionContext
  agentId: string
  expectedVersion: string | null
  selection: { subscriptionId?: string; localInferenceBindingId?: string; provider: string; model: string } | null
  config: Pick<ModelConfig, 'apiKey' | 'baseUrl'>
  humanAuthority?: HumanAuthorityAdmission
  personalInferenceConfig?: NessieConfig
  ledgerPublicUrl?: string
  requestHeaders?: Record<string, string>
  subscriptionSecrets?: SubscriptionSecretStore | null
  /** The team the picker answered for; it narrows the organisation's Ledger pairs. */
  teamId: string | null
}) => {
  const organizationId = input.actor.tenant.organizationId
  const supplierUserId = input.actor.actor.actorId
  const refused = (message: string) => new AgentModelSelectionError('AGENT_MODEL_FUNDING_REFUSED', message)
  if (input.actor.actor.actorType !== 'user') throw refused('A person must authorize their own AI connection.')
  const live = await resolveLiveEntitlementDecision(prisma, {
    organizationId, userId: supplierUserId, uoaIdentity: input.actor.actionContext.uoaIdentity,
  }, { assuranceResolver: input.humanAuthority?.assuranceResolver })
  if (live.status !== 'allowed') throw refused('Your current membership could not be verified.')
  const localBindingId = input.selection?.localInferenceBindingId ?? null
  const localSelection = localBindingId ? input.selection : null
  if (localSelection && (localSelection.subscriptionId
    || ![LOCAL_PROVIDER, 'executor/chatgpt'].includes(localSelection.provider))) {
    throw refused('A model on your computer runs on its own approval, not on an AI plan.')
  }
  const ledgerSelection = input.selection && !input.selection.subscriptionId && !localSelection
    ? input.selection : null
  if (ledgerSelection) {
    if (looksLikeSubscriptionProviderColumn(ledgerSelection.provider)) {
      throw refused('Choose which of your AI plans this model runs on.')
    }
    const builtIn = await prisma.agent.findFirst({ where: { id: input.agentId, deletedAt: null, systemManaged: true,
      OR: [{ organizationId }, { organizationId: null }] }, select: { id: true } })
    if (!builtIn) throw refused('Only a built-in agent takes a private model choice.')
    const previous = await prisma.modelSubscriptionAgentGrant.findUnique({ where: {
      organizationId_agentId_scopeUserId: { organizationId, agentId: builtIn.id, scopeUserId: supplierUserId },
    } })
    await assertAgentModelSelection(prisma, {
      ...ledgerSelection, modelSubscriptionId: null,
      organizationId, actingUserId: supplierUserId, ownerUserId: supplierUserId,
      config: input.config, teamId: input.teamId,
      ...(input.ledgerPublicUrl ? { ledgerPublicUrl: input.ledgerPublicUrl } : {}),
      ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
      // Keeping a choice the team later switched off is not a new selection.
      ...(previous && !previous.subscriptionId
        ? { previousSelection: { provider: previous.provider, model: previous.model } } : {}),
    })
  } else if (input.selection && !localSelection) await assertAgentModelSelection(prisma, {
    ...input.selection, modelSubscriptionId: input.selection.subscriptionId,
    organizationId, actingUserId: supplierUserId, ownerUserId: supplierUserId,
    config: input.config, subscriptionSecrets: input.subscriptionSecrets,
  })
  const bindingAuthority = localBindingId ? await prepareLocalInferenceBindingActivation(prisma, {
    bindingId: localBindingId, organizationId, editorUserId: supplierUserId, teamId: input.teamId,
    config: input.personalInferenceConfig }, { humanAuthority: input.humanAuthority }).catch(error => {
      if (personalInferenceAuthorityIsUnavailable(error)) throw new PersonalInferenceAuthorityUnavailableError()
      throw refused('The original model selection is no longer available. Select it again.')
    }) : undefined
  return prisma.$transaction(async (tx) => {
    if (bindingAuthority) await lockLocalInferenceSelectionAuthority(tx, bindingAuthority)
    await acquireAgentToolPolicyLock(tx, input.agentId)
    // The agent row serializes first assignment and supplier replacement, even when no grant exists yet.
    await tx.$queryRaw`SELECT id FROM agents WHERE id = ${input.agentId}::uuid FOR UPDATE`
    const agent = await tx.agent.findFirst({ where: { id: input.agentId, deletedAt: null,
      OR: [{ organizationId }, { organizationId: null, systemManaged: true }] } })
    if (!agent || (agent.visibility === 'private' && agent.ownerUserId !== supplierUserId && !agent.systemManaged)) {
      throw refused('That agent is not available for this assignment.')
    }
    const localMembership = live.entitlements.kind === 'local' ? await tx.organizationMember.findFirst({
      where: { organizationId, userId: supplierUserId, deactivatedAt: null }, select: { role: true },
    }) : null
    const entitlements = live.entitlements
    const admin = entitlements.kind === 'uoa'
      ? ['admin', 'owner'].includes(entitlements.organizationRole)
      : ['admin', 'owner'].includes(localMembership?.role ?? '')
    if (!agent.systemManaged && !await tx.agent.findFirst({ where: {
      ...buildAgentEntitlementWhere({ organizationId, teamId: selectedTeamIdOf(input.actor.tenant),
        userId: supplierUserId, includeUnbound: admin }), id: agent.id,
    }, select: { id: true } })) throw refused('That agent is not available for this assignment.')
    if (!agent.systemManaged && agent.teamId && entitlements.kind === 'uoa'
      && !admin && !entitlements.teamIds.includes(agent.teamId)) throw refused('You no longer belong to this team.')
    const scopeUserId = agent.systemManaged ? supplierUserId : ''
    const key = { organizationId, agentId: agent.id, scopeUserId }
    const previous = await tx.modelSubscriptionAgentGrant.findUnique({
      where: { organizationId_agentId_scopeUserId: key },
    })
    if ((previous?.version ?? null) !== input.expectedVersion) throw refused('The model assignment changed. Reload and try again.')
    if (previous && previous.supplierUserId !== supplierUserId && !input.selection) {
      throw refused('Only its supplier can revoke this connection. Replace it with your own connection instead.')
    }
    const version = randomUUID()
    // A built-in's private local choice is that person's active binding; any
    // other choice, or none, ends it.
    const endPrivateLocalChoice = () => agent.systemManaged
      ? tx.agentLocalInferenceBinding.updateMany({
        where: { agentId: agent.id, scopeUserId: supplierUserId, status: 'active' },
        data: { reason: 'replaced', status: 'revoked' },
      }) : null
    if (localSelection) {
      if (!agent.systemManaged) throw refused('Only a built-in agent takes a private model choice.')
      if (!localBindingId || previous?.localInferenceBindingId === localBindingId) return
      const binding = await activateLocalInferenceBinding(tx, { authority: bindingAuthority,
        actor: { organizationId, userId: supplierUserId,
          ...(input.actor.actionContext.uoaIdentity ? { uoaIdentity: input.actor.actionContext.uoaIdentity } : {}) },
        agent, bindingId: localBindingId, organizationId,
        scopeUserId: supplierUserId, teamId: input.teamId, config: input.personalInferenceConfig,
      })
      if (binding.provider !== localSelection.provider || binding.modelName !== localSelection.model) {
        throw refused('The prepared inference source or model changed before Save.')
      }
      const data = { ...key, subscriptionId: null, localInferenceBindingId: binding.id, supplierUserId,
        provider: binding.provider, model: binding.modelName, version }
      await tx.modelSubscriptionAgentGrant.upsert({
        where: { organizationId_agentId_scopeUserId: key }, create: data, update: data,
      })
      return
    }
    await endPrivateLocalChoice()
    if (!input.selection) {
      if (previous) await tx.modelSubscriptionAgentGrant.delete({ where: { id: previous.id } })
      // Keep the personal provider namespace: a revoked purse must never silently spend Ledger credits.
      if (!agent.systemManaged) await tx.agent.update({ where: { id: agent.id }, data: {
        modelSubscriptionId: null, modelFundingVersion: version,
      } })
      if (!agent.systemManaged) await suspendStandingPoliciesForAgentChangeInTransaction(tx, {
        actor: { userId: supplierUserId }, agentId: agent.id,
      })
      return
    }
    if (ledgerSelection) {
      if (!agent.systemManaged) throw refused('Only a built-in agent takes a private model choice.')
      const data = { ...key, subscriptionId: null, localInferenceBindingId: null, supplierUserId,
        provider: ledgerSelection.provider, model: ledgerSelection.model, version }
      await tx.modelSubscriptionAgentGrant.upsert({
        where: { organizationId_agentId_scopeUserId: key }, create: data, update: data,
      })
      return
    }
    const subscription = await tx.modelSubscription.findFirst({ where: {
      id: input.selection.subscriptionId, organizationId, userId: supplierUserId, status: 'active',
    } })
    if (!subscription) throw refused('Your connection is no longer available.')
    const data = { ...key, subscriptionId: subscription.id, localInferenceBindingId: null, supplierUserId,
      provider: input.selection.provider, model: input.selection.model, version }
    await tx.modelSubscriptionAgentGrant.upsert({
      where: { organizationId_agentId_scopeUserId: key }, create: data, update: data,
    })
    if (!agent.systemManaged) await tx.agent.update({ where: { id: agent.id }, data: {
      modelSubscriptionId: subscription.id, provider: input.selection.provider,
      model: input.selection.model, localInferenceBindingId: null, modelFundingVersion: version,
    } })
    if (!agent.systemManaged) await suspendStandingPoliciesForAgentChangeInTransaction(tx, {
      actor: { userId: supplierUserId }, agentId: agent.id,
    })
  })
}
