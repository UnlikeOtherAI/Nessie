import type { PrismaClient } from '@prisma/client'
import { resolveOrganizationHomeTeamId, selectedTeamIdOf } from '@nessie/db'
import { isUoaDeploymentConfigured } from '@nessie/runtime'
import type { AgentRecord, AuthorizedActionContext } from '@nessie/schemas'
import { readPortableAgentSkillPolicy } from '@nessie/knowledge'
import {
  AGENT_EDIT_AUTHORITY_ERROR_CODES,
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentEditAuthorityError,
  AgentManagementError,
  assertAgentFieldAuthority,
  canEditAgent,
  createAgentRecord,
  isSystemManagedAgent,
  hydrateAgentOwnerRecord,
  listAgentsForUser,
  readAgentRecordForActor,
  readAgentRunLimits,
  resolveAgentEditAuthority,
  stripProtectedAgentToolPolicy,
  updateAgentRecord,
  validateAgentCreateInput,
  type AgentEditActor,
  type AgentOwnerActor,
  type UoaRosterDeps,
} from '@nessie/team-admin'


// Agent creation and the entitlement-scoped agent list are shared with the
// worker (the assistant's `agent_create` and `agent_list` tools); the route
// keeps importing them from here. Edit authority is shared for the same reason:
// the routes and the Designer's future `agent_update` must not be able to
// disagree about who may rewrite an agent.
export {
  AGENT_EDIT_AUTHORITY_ERROR_CODES,
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentEditAuthorityError,
  AgentManagementError,
  assertAgentFieldAuthority,
  canEditAgent,
  createAgentRecord,
  listAgentsForUser,
  readAgentRecordForActor,
  resolveAgentEditAuthority,
  updateAgentRecord,
  validateAgentCreateInput,
}
export type { AgentEditActor }

/** Hydrate a write result's owner only after its transaction has committed. */
export const hydrateAgentOwnerForActor = (
  prisma: PrismaClient,
  record: AgentRecord,
  actorContext: AuthorizedActionContext,
): Promise<AgentRecord> => hydrateAgentOwnerRecord(prisma, record, {
  organizationId: actorContext.tenant.organizationId,
  teamId: selectedTeamIdOf(actorContext.tenant),
  ...(actorContext.actionContext.uoaIdentity
    ? { uoaIdentity: actorContext.actionContext.uoaIdentity }
    : {}),
})

/**
 * A clone belongs to whoever cloned it, not to the source's steward: the copy
 * is that person's to configure and run, and inheriting someone else's
 * ownership would hand them an agent they never asked for (ownership is also
 * the escalation anchor). Consistent with the existing decision that a clone
 * drops `parentAgentId` and is always a root.
 */
export const cloneAgentRecord = async (
  prisma: PrismaClient,
  sourceAgentId: string,
  organizationId: string,
  clonedByUserId?: string,
  core?: { speakingStyle: string; systemPrompt: string },
  ownerActor?: AgentOwnerActor,
  ownerRosterDeps: UoaRosterDeps = {},
): Promise<AgentRecord | null> => {
  const source = await prisma.agent.findFirst({
    where: {
      id: sourceAgentId,
      organizationId,
    },
    select: {
      agentKind: true,
      delegationMode: true,
      effort: true,
      contextStrategy: true,
      model: true,
      name: true,
      organizationId: true,
      provider: true,
      projectId: true,
      role: true,
      runLimits: true,
      defaultRunCreditCap: true,
      speakingStyle: true,
      surfacePolicy: true,
      systemManaged: true,
      systemPrompt: true,
      teamId: true,
      todosEnabled: true,
      toolPolicy: true,
      modelSubscriptionId: true,
      localInferenceBindingId: true,
      visibility: true,
    },
  })
  if (!source || !source.organizationId || isSystemManagedAgent(source)) return null

  // A clone belongs to whoever cloned it, and a personal subscription is not
  // transferable: the copy would otherwise spend the ORIGINAL owner's plan.
  // Both halves of the selection are dropped together so the copy falls back to
  // the deployment default rather than becoming a broken agent.
  const clonesSubscription = source.modelSubscriptionId !== null
  // A local binding includes the original owner's host consent. A copy cannot
  // inherit either the host pointer or the `local/ollama` provider namespace:
  // create would otherwise try to validate it as a cloud model, and a later
  // run could expose the new owner's work to the old owner's computer.
  const clonesLocalInference =
    source.localInferenceBindingId !== null
    || source.provider === 'local/ollama'

  const toolPolicy = await stripProtectedAgentToolPolicy(
    prisma,
    source.toolPolicy,
  )
  let teamId = source.teamId
  if (!teamId && source.organizationId) {
    const organization = await prisma.organization.findUnique({
      where: { id: source.organizationId },
      select: { externalOrgId: true },
    })
    if (organization?.externalOrgId || isUoaDeploymentConfigured()) return null
    teamId = await resolveOrganizationHomeTeamId(prisma, source.organizationId)
  }
  if (!teamId) return null
  // The creation chokepoint keeps a private clone private and provisions its
  // owner-only home atomically instead of silently widening its visibility.
  const cloneInput: Parameters<typeof createAgentRecord>[1] = {
    skillPolicy: await readPortableAgentSkillPolicy(prisma, sourceAgentId),
    effort: source.effort,
    contextStrategy: source.contextStrategy === 'agent_managed' ? 'agent_managed' : 'standard',
    model: clonesSubscription || clonesLocalInference ? undefined : source.model ?? undefined,
    name: `${source.name} (copy)`,
    organizationId: source.organizationId,
    ownerUserId: clonedByUserId,
    ...(ownerActor ? { ownerActor } : {}),
    provider: clonesSubscription || clonesLocalInference ? undefined : source.provider ?? undefined,
    projectId: source.projectId ?? undefined,
    role: source.role,
    runLimits: readAgentRunLimits(source.runLimits),
    defaultRunCreditCap: source.defaultRunCreditCap?.toString() ?? null,
    systemPrompt: core?.systemPrompt ?? source.systemPrompt ?? undefined,
    teamId,
    todosEnabled: source.todosEnabled,
    toolPolicy,
    speakingStyle: core?.speakingStyle ?? source.speakingStyle ?? undefined,
    visibility: source.visibility,
  }
  if (source.organizationId && clonedByUserId) {
    await validateAgentCreateInput(prisma, {
      organizationId: source.organizationId,
      ownerUserId: clonedByUserId,
      visibility: source.visibility === 'private' ? 'private' : 'team',
    }, { teamId, ...(ownerActor ? { actor: ownerActor } : {}), ownerRosterDeps })
  }
  // Clone names are generated by this action. The database decides races;
  // existing names and explicit user-provided names are never changed.
  for (let copy = 1; ; copy += 1) {
    try {
      return await createAgentRecord(prisma, { ...cloneInput,
        name: `${source.name} (copy${copy === 1 ? '' : ` ${copy}`})` }, ownerRosterDeps)
    } catch (error) {
      if (!(error instanceof AgentManagementError)
        || error.code !== AGENT_MANAGEMENT_ERROR_CODES.NAME_CONFLICT || copy >= 100) throw error
    }
  }
}
