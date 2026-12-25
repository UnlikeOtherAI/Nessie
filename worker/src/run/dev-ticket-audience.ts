import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { agentInSelectedTeamWhere, buildTeamReadableAgentWhere, conversableSiteAgentFilter } from '@nessie/db'
import { isTicketAudienceLineage } from '@nessie/mcp-manage'
import type { BasisScope, ConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { projectWideLaunchChannelIds } from './executor-host-output.js'

export const specialistSourceIds = z.array(z.string().uuid()).max(20).optional()
  .transform(ids => [...new Set(ids)].sort())

export const writerQuestionScope = (itemId: string) => ({ scopeType: 'ticket_writer_question', scopeId: itemId })

export type TicketAudienceScope = {
  prisma: Prisma.TransactionClient
  organizationId: string
  teamId: string
  projectId: string
  selfAgentId?: string
  allowedSpecialistAgentIds?: readonly string[]
}

/**
 * Shared team-visible agent documents that may enter a ticket writer brief:
 * - any agent every member of the selected team can read (`buildTeamReadableAgentWhere`), or
 * - the running shared team-visible coordinator/specialist agent itself (whose own
 *   `AGENTS.md` / `personality.md` enter every run it makes) or a cited shared team-visible
 *   specialist on this ticket.
 * Private agents, deleted agents, system agents and agents in other teams are always refused.
 */
async function canShareAgentWithTicketWriter(scope: TicketAudienceScope, agentId: string): Promise<boolean> {
  const { prisma, organizationId, teamId, selfAgentId, allowedSpecialistAgentIds = [] } = scope
  const teamReadable = await prisma.agent.count({
    where: { id: agentId, ...buildTeamReadableAgentWhere({ organizationId, teamId }) },
  })
  if (teamReadable > 0) return true
  if (agentId !== selfAgentId && !allowedSpecialistAgentIds.includes(agentId)) return false
  return (await prisma.agent.count({ where: {
    id: agentId, organizationId, agentKind: 'shared', visibility: 'team',
    systemManaged: false, deletedAt: null, siteAgentInstallation: conversableSiteAgentFilter(),
    AND: [agentInSelectedTeamWhere(teamId, null)],
  } })) > 0
}

export async function stripShareableTicketAgentScopes(scope: TicketAudienceScope, basis: readonly BasisScope[]) {
  const remaining: BasisScope[] = []
  const cache = new Map<string, boolean>()
  for (const source of basis) {
    if (source.scopeType === 'agent') {
      let allowed = cache.get(source.scopeId)
      if (allowed === undefined) {
        allowed = await canShareAgentWithTicketWriter(scope, source.scopeId)
        cache.set(source.scopeId, allowed)
      }
      if (allowed) continue
    }
    remaining.push(source)
  }
  return remaining
}

export async function outgoingTicketLineage(scope: TicketAudienceScope, sources: ConsumedSourceSink | undefined,
  delegationIds: string[] = [], answerItemId?: string) {
  if (!sources) throw new Error('Ticket writer source tracking is unavailable.')
  // A session's log is host output. The agent reads it to correct or replace that session.
  const launchChannels = await projectWideLaunchChannelIds(scope.prisma, scope, sources)
  const rawBasis = sources.list().filter(source => (!answerItemId || source.scopeType !== 'ticket_writer_question'
    || source.scopeId !== answerItemId)
    && !(source.scopeType === 'channel' && launchChannels.has(source.scopeId)))
  const allowedSpecialistAgentIds = delegationIds.length
    ? (await scope.prisma.agentDelegation.findMany({ where: {
      id: { in: delegationIds }, organizationId: scope.organizationId, kind: 'specialist',
      ...(scope.selfAgentId ? { coordinatorAgentId: scope.selfAgentId } : {}),
    }, select: { targetAgentId: true } })).map(row => row.targetAgentId)
    : []
  const basis = await stripShareableTicketAgentScopes({ ...scope, allowedSpecialistAgentIds }, rawBasis)
  const lineage = { basis, privateSources: sources.privateConversationSources(), delegationIds }
  if (!isTicketAudienceLineage(lineage, scope.projectId)) {
    throw new Error('The current sources cannot be shared with the ticket writer.')
  }
  return lineage
}
