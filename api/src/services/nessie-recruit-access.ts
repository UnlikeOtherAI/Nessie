import type { PrismaClient } from '@prisma/client'
import { agentInTeamWhere, agentRealtimeScopes, isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { setAgentExplicitToolAccessEntries } from '@nessie/mcp-manage'
import { isAgentAccessibleToActor } from '@nessie/runtime'
import {
  isAdminActor,
  NESSIE_RECRUIT_ACCESS_GRANTER,
  NESSIE_RECRUIT_ACCESS_TOOLS,
  type AuthorizedActionContext,
  type NessieRecruitAccess,
} from '@nessie/schemas'
import {
  assertAgentEditAuthority,
  AgentEditAuthorityError,
  ensureBuiltinToolRegistered,
  findNessieRecruit,
  NessieRecruitError,
  setAgentToolPolicyKeys,
} from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import { turnAgentMailboxSendingOn, type AgentMailboxSendingDeps } from './agent-mailbox-consent.js'
import { emitAuditEvent } from './audit.js'

/**
 * Granting or taking away one access a hired recruit's job needs
 * (docs/standards/nessie-recruits.md → "Access"), as the person pressing,
 * through the writer that grants those tools by hand:
 *
 * - an explicit-grant tool (calendars, the browser, email) through the one
 *   explicit-grant writer, `setAgentExplicitToolAccessEntries`, and only by an
 *   organisation owner or admin, as its route (`PATCH /api/v1/integrations/mcp/tools/…`)
 *   requires;
 * - a lent board tool (`lists`) through the agent's tool-policy writer, and
 *   only by someone `assertAgentEditAuthority` lets edit the agent, as the
 *   Access tab's switch requires.
 *
 * Nothing here is wider than the hand path: the same person is refused the
 * same way. Each change is one audit entry, the batch grant's action.
 */

export type NessieRecruitAccessDeps = {
  prisma: PrismaClient
  humanAuthority: RouteDeps['humanAuthority']
  realtimeHub?: Pick<RouteDeps['realtimeHub'], 'publishWs'>
  /** Allowing subscriber emails turns the agent's own mailbox on to send, as the person allowing it. */
  mailbox?: Omit<AgentMailboxSendingDeps, 'prisma'>
}

const refused = (access: NessieRecruitAccess): NessieRecruitError => new NessieRecruitError(
  'RECRUIT_ACCESS_REFUSED',
  NESSIE_RECRUIT_ACCESS_GRANTER[access] === 'admin'
    ? 'Only an organisation owner or admin can give an agent this access.'
    : 'Only this agent’s owner or an organisation owner or admin can give it this access.',
)

/** The registry rows of an explicit-grant access, registered first so a new organisation has them. */
const explicitEntryIds = async (
  prisma: PrismaClient,
  organizationId: string,
  toolIds: readonly string[],
): Promise<string[]> => {
  for (const toolId of toolIds) await ensureBuiltinToolRegistered(prisma, organizationId, toolId)
  const rows = await prisma.toolRegistryEntry.findMany({
    select: { id: true, toolId: true },
    where: { handlerKind: 'builtin', organizationId, scopeKey: 'builtin', toolId: { in: [...toolIds] } },
  })
  return toolIds.map((toolId) => {
    const row = rows.find((candidate) => candidate.toolId === toolId)
    if (!row) throw new Error(`${toolId} is not registered`)
    return row.id
  })
}

export const setNessieRecruitAccess = async (
  deps: NessieRecruitAccessDeps,
  actor: AuthorizedActionContext,
  input: { agentId: string; access: NessieRecruitAccess; enabled: boolean },
): Promise<void> => {
  const { prisma } = deps
  const teamId = selectedTeamIdOf(actor.tenant)
  const organizationId = actor.tenant.organizationId
  if (actor.actor.actorType !== 'user' || !isSelectedTeam(teamId)) {
    throw new NessieRecruitError('AGENT_NOT_FOUND', 'Agent not found')
  }
  const agent = await prisma.agent.findFirst({
    select: { id: true, organizationId: true, ownerUserId: true, recruitKey: true, systemManaged: true,
      visibility: true },
    where: { AND: [agentInTeamWhere(teamId, actor.actor.actorId), { deletedAt: null, id: input.agentId, organizationId,
      systemManaged: false }] },
  })
  if (!agent || !(await isAgentAccessibleToActor(prisma, actor, agent.id))) {
    throw new NessieRecruitError('AGENT_NOT_FOUND', 'Agent not found')
  }
  const recruit = agent.recruitKey ? findNessieRecruit(agent.recruitKey) : null
  if (!recruit?.access.includes(input.access)) {
    throw new NessieRecruitError('RECRUIT_ACCESS_NOT_DECLARED', 'This agent’s job does not need that access.')
  }

  const toolIds = NESSIE_RECRUIT_ACCESS_TOOLS[input.access]
  const writer = { actorTeamId: teamId, actorUserId: actor.actor.actorId, agentId: agent.id, organizationId }
  if (NESSIE_RECRUIT_ACCESS_GRANTER[input.access] === 'admin') {
    if (!isAdminActor(actor)) throw refused(input.access)
    // Emails to subscribers go from the agent's own address, so that address
    // is turned on to send first, with this person's consent; without email
    // on this server there is nothing to allow.
    if (input.access === 'email_subscribers' && input.enabled
      && !(deps.mailbox && await turnAgentMailboxSendingOn({ ...deps.mailbox, prisma }, actor, agent.id))) {
      throw new NessieRecruitError('RECRUIT_ACCESS_UNAVAILABLE', 'Email is not available for this agent.')
    }
    await setAgentExplicitToolAccessEntries(prisma, {
      ...writer, enabled: input.enabled, toolRegistryEntryIds: await explicitEntryIds(prisma, organizationId, toolIds),
    })
  } else {
    try {
      await assertAgentEditAuthority(prisma, {
        assuranceResolver: deps.humanAuthority?.assuranceResolver,
        organizationId,
        sourceActor: actor,
        teamId,
        uoaIdentity: actor.actionContext.uoaIdentity,
        userId: actor.actor.actorId,
      }, agent)
    } catch (error) {
      if (error instanceof AgentEditAuthorityError) throw refused(input.access)
      throw error
    }
    await setAgentToolPolicyKeys(prisma, { ...writer, enabled: input.enabled, policyKeys: toolIds })
  }

  await emitAuditEvent(prisma, {
    actorContext: actor,
    action: 'agent.tool_policy.batch_set',
    metadata: { enabled: input.enabled, recruitAccess: input.access, recruitKey: recruit.key, toolIds },
    outcome: 'success',
    resourceId: agent.id,
    resourceType: 'agent',
  })
  await deps.realtimeHub?.publishWs(
    await agentRealtimeScopes(prisma, { agentId: agent.id, organizationId }),
    { data: { agentId: agent.id }, event: 'agent.updated' },
  )
}

/**
 * The access a hire grants with itself: each one the person confirmed that
 * the recruit declares and they may grant. One they may not is left for its
 * setup row, which names who can; a refusal never undoes the hire.
 */
export const grantConfirmedRecruitAccess = async (
  deps: NessieRecruitAccessDeps,
  actor: AuthorizedActionContext,
  input: { agentId: string; access: readonly NessieRecruitAccess[] },
): Promise<void> => {
  for (const access of new Set(input.access)) {
    try {
      await setNessieRecruitAccess(deps, actor, { access, agentId: input.agentId, enabled: true })
    } catch (error) {
      const skipped = error instanceof NessieRecruitError
        && (error.code === 'RECRUIT_ACCESS_REFUSED' || error.code === 'RECRUIT_ACCESS_NOT_DECLARED'
          || error.code === 'RECRUIT_ACCESS_UNAVAILABLE')
      if (!skipped) throw error
    }
  }
}
