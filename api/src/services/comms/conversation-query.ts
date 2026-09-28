import type { Prisma, PrismaClient } from '@prisma/client'
import {
  COMMS_OPEN_STATES,
  type AuthorizedActionContext,
  type CommsConversationCounts,
  type CommsConversationStateFilter,
  type CommsConversationView,
} from '@nessie/schemas'

import { commsEndpointsForTeams, visibleCommsTeamIds } from './access.js'

/**
 * The one definition of "which conversations" in Clients
 * (docs/plans/2026-09-28-comms/dashboard.md §5). The Inbox list, every count
 * the menu and the Dashboard show, and the Dashboard's rows all read through
 * `commsConversationWhere`, so a number can never disagree with the queue it
 * opens.
 */

/** What the caller may see, resolved once per request from entitlement. */
export type CommsConversationScope = {
  organizationId: string
  actorUserId: string
  /** Every team the caller may read in Clients, whatever the session's team. */
  teamIds: string[]
  /** Every Clients account those teams own. */
  endpoints: Array<{ id: string; teamId: string }>
}

export type CommsConversationCriteria = {
  view?: CommsConversationView | undefined
  state?: CommsConversationStateFilter | undefined
  endpointId?: string | undefined
  teamId?: string | undefined
  assignee?: string | undefined
  search?: string | undefined
  /** Only conversations whose streams reached this contact (contact-identities/api.md §2). */
  contact?: string | undefined
}

/**
 * Resolve the caller's Clients scope. A `teamId` outside the teams the caller
 * may see answers null, so the route refuses it with 404 instead of answering
 * an empty page for a team that should not be named at all.
 */
export const resolveCommsConversationScope = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamId?: string,
): Promise<CommsConversationScope | null> => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  if (teamId !== undefined && !teamIds.includes(teamId)) return null
  const organizationId = actor.tenant.organizationId
  return {
    organizationId,
    actorUserId: actor.actor.actorId,
    teamIds,
    endpoints: await commsEndpointsForTeams(prisma, organizationId, teamIds),
  }
}

/** The teams that own at least one Clients account the caller can see. */
export const commsScopeTeamIds = (scope: CommsConversationScope): string[] =>
  [...new Set(scope.endpoints.map((endpoint) => endpoint.teamId))]

export const commsConversationWhere = (
  scope: CommsConversationScope,
  criteria: CommsConversationCriteria,
): Prisma.CommsConversationWhereInput => {
  const visible = scope.endpoints.map((endpoint) => endpoint.id)
  // Every predicate is its own AND term: spreading two conditions on the same
  // column into one object would let the second silently replace the first.
  const and: Prisma.CommsConversationWhereInput[] = [
    { streams: { some: { stream: { endpointId: { in: visible } } } } },
    { streams: { every: { stream: { endpointId: { in: visible } } } } },
  ]
  if (criteria.endpointId) {
    and.push({ streams: { some: { stream: { endpointId: criteria.endpointId } } } })
  }
  if (criteria.teamId) {
    and.push({ streams: { some: { stream: { endpoint: { teamId: criteria.teamId } } } } })
  }
  if (criteria.search) {
    and.push({ OR: [
      { topic: { contains: criteria.search, mode: 'insensitive' } },
      { streams: { some: { stream: { customerAddress: {
        contains: criteria.search, mode: 'insensitive',
      } } } } },
      // The channel identity's own strings: its key, the name it reported and
      // an Instagram username (contact-identities/surfaces.md §7).
      { streams: { some: { stream: { identity: { OR: [
        { senderKey: { contains: criteria.search, mode: 'insensitive' } },
        { senderLabel: { contains: criteria.search, mode: 'insensitive' } },
        { handle: { contains: criteria.search, mode: 'insensitive' } },
      ] } } } } },
    ] })
  }
  if (criteria.contact) {
    and.push({ streams: { some: { stream: { identity: { contactId: criteria.contact } } } } })
  }
  const view = criteria.view ?? 'all'
  if (view === 'mine') and.push({ assignedUserId: scope.actorUserId })
  else if (view === 'unassigned') and.push({ assignedUserId: null })
  else if (view === 'assigned') and.push({ assignedUserId: { not: null } })
  if (criteria.assignee) and.push({ assignedUserId: criteria.assignee })
  if (criteria.state === 'open') and.push({ state: { in: [...COMMS_OPEN_STATES] } })
  else if (criteria.state) and.push({ state: criteria.state })
  return { organizationId: scope.organizationId, AND: and }
}

/** The Inbox order: the oldest outstanding customer reply first, then by id. */
export const COMMS_INBOX_ORDER: Prisma.CommsConversationOrderByWithRelationInput[] = [
  { oldestNeedsReplyAt: { sort: 'asc', nulls: 'last' } },
  { id: 'asc' },
]

/** Open conversations under each Inbox view, optionally inside one team. */
export const countOpenCommsConversations = async (
  prisma: PrismaClient,
  scope: CommsConversationScope,
  teamId?: string,
): Promise<CommsConversationCounts> => {
  const count = (view: CommsConversationView) => prisma.commsConversation.count({
    where: commsConversationWhere(scope, { view, state: 'open', teamId }),
  })
  const [all, mine, assigned, unassigned] = await Promise.all([
    count('all'), count('mine'), count('assigned'), count('unassigned'),
  ])
  return { all, mine, assigned, unassigned }
}
