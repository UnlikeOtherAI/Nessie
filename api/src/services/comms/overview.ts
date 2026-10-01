import { freshTeamAuthority, readCurrentTeamDirectory } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import {
  COMMS_OVERVIEW_QUEUE_PAGE_SIZE,
  type AuthorizedActionContext,
  type CommsOverviewQueue,
  type CommsOverviewQueueTab,
  type CommsOverviewTeam,
  type CommsOverviewTeamMember,
} from '@nessie/schemas'

import {
  COMMS_INBOX_ORDER,
  commsConversationWhere,
  commsScopeTeamIds,
  countOpenCommsConversations,
  type CommsConversationScope,
} from './conversation-query.js'
import { loadCommsLatestMessages } from './message-preview.js'

/**
 * The generated avatar's seed for a stream that reached no contact: the
 * customer's address, normalised. A stream with a contact seeds with the
 * contact id (contact-identities/identity-model.md §3).
 */
export const commsCustomerSeed = (address: string): string => address.trim().toLowerCase()

const TAB_VIEW = { open: 'all', assigned: 'assigned', unassigned: 'unassigned' } as const

/** A page of one Dashboard Inbox tab, in the Inbox's own order. */
export const loadCommsOverviewQueue = async (
  prisma: PrismaClient,
  scope: CommsConversationScope,
  input: { tab: CommsOverviewQueueTab; page: number; teamId?: string | undefined },
  /** Contacts' display names, read as the Inbox reads them. */
  contactLabels: (contactIds: string[]) => Promise<Map<string, string>>,
): Promise<CommsOverviewQueue> => {
  const counts = await countOpenCommsConversations(prisma, scope, input.teamId)
  const tabCounts = { open: counts.all, assigned: counts.assigned, unassigned: counts.unassigned }
  const pageCount = Math.max(1, Math.ceil(tabCounts[input.tab] / COMMS_OVERVIEW_QUEUE_PAGE_SIZE))
  const page = Math.min(input.page, pageCount)
  const conversations = await prisma.commsConversation.findMany({
    where: commsConversationWhere(scope, {
      view: TAB_VIEW[input.tab], state: 'open', teamId: input.teamId,
    }),
    orderBy: COMMS_INBOX_ORDER,
    skip: (page - 1) * COMMS_OVERVIEW_QUEUE_PAGE_SIZE,
    take: COMMS_OVERVIEW_QUEUE_PAGE_SIZE,
    select: {
      id: true,
      assignedUserId: true,
      oldestNeedsReplyAt: true,
      latestMessageAt: true,
      streams: {
        orderBy: { streamId: 'asc' },
        take: 1,
        select: { stream: { select: {
          customerAddress: true, endpoint: { select: { provider: true } },
          identity: { select: { contactId: true } },
        } } },
      },
    },
  })
  const latestMessages = await loadCommsLatestMessages(prisma, conversations.map((row) => row.id))
  const assigneeIds = [...new Set(conversations.flatMap((row) =>
    row.assignedUserId ? [row.assignedUserId] : []))]
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== scope.organizationId || original.scope.principalKind !== 'user'
    || original.scope.principalId !== scope.actorUserId) throw new TeamScopeError()
  const users = assigneeIds.length ? await readCurrentTeamDirectory() : []
  const labels = new Map(users.map((user) => [user.userId, user.displayName]))
  const contactNames = await contactLabels([...new Set(conversations.flatMap((row) =>
    row.streams[0]?.stream.identity ? [row.streams[0].stream.identity.contactId] : []))])
  await original.refresh()
  return {
    counts: tabCounts,
    page,
    pageCount,
    rows: conversations.map((row) => {
      const stream = row.streams[0]!.stream
      const contactId = stream.identity?.contactId
      return {
        id: row.id,
        customerLabel: contactId ? contactNames.get(contactId) ?? stream.customerAddress : stream.customerAddress,
        customerSeed: contactId ?? commsCustomerSeed(stream.customerAddress),
        provider: stream.endpoint.provider,
        latestMessage: latestMessages.get(row.id) ?? null,
        oldestNeedsReplyAt: row.oldestNeedsReplyAt?.toISOString() ?? null,
        latestMessageAt: row.latestMessageAt?.toISOString() ?? null,
        assignee: row.assignedUserId ? {
          userId: row.assignedUserId,
          label: labels.get(row.assignedUserId) ?? '',
        } : null,
      }
    }),
  }
}

type RosterPerson = Omit<CommsOverviewTeamMember, 'openAssigned'>

/**
 * The people of the caller's Clients teams. A bound organisation reads names
 * and subjects from UOA as the caller and keeps no copy; an install with no
 * IdP reads its own TeamMember rows. Either way only active organisation
 * members are listed.
 */
const loadCommsRoster = async (
  _prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
): Promise<RosterPerson[]> => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== actor.tenant.organizationId || original.scope.principalKind !== 'user'
    || original.scope.principalId !== actor.actor.actorId) throw new TeamScopeError()
  if (teamIds.some((id) => id !== original.scope.teamId)) return []
  const members = await readCurrentTeamDirectory()
  await original.refresh()
  return members.map((member) => ({ userId: member.userId, uoaSub: member.uoaSubject, label: member.displayName }))
}

/** Team members with the open conversations assigned to each. */
export const loadCommsOverviewTeam = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  teamId?: string,
): Promise<CommsOverviewTeam> => {
  const teamIds = teamId ? [teamId] : commsScopeTeamIds(scope)
  if (teamIds.length === 0) return { members: [] }
  const roster = await loadCommsRoster(prisma, actor, teamIds)
  const grouped = await prisma.commsConversation.groupBy({
    by: ['assignedUserId'],
    where: commsConversationWhere(scope, { view: 'assigned', state: 'open', teamId }),
    _count: { _all: true },
  })
  const open = new Map(grouped.map((row) => [row.assignedUserId, row._count._all]))
  return {
    members: roster
      .map((person) => ({
        ...person,
        openAssigned: person.userId ? open.get(person.userId) ?? 0 : 0,
      }))
      .sort((a, b) => b.openAssigned - a.openAssigned || a.label.localeCompare(b.label)),
  }
}
