import { readPersonDisplayNames } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import {
  COMMS_OVERVIEW_QUEUE_PAGE_SIZE,
  type AuthorizedActionContext,
  type CommsOverviewQueue,
  type CommsOverviewQueueTab,
  type CommsOverviewTeam,
  type CommsOverviewTeamMember,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import { listActiveUoaTeamMembers } from './access.js'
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

/**
 * Where the admin loads a stored customer picture: its thumbnail, behind the
 * one attachment predicate (`canAccessAttachment`, the Clients picture arm).
 * Null draws the generated face (dashboard.md §6).
 */
export const commsCustomerPictureUrl = (attachmentId: string | null): string | null =>
  attachmentId ? `/api/attachments/${attachmentId}/thumbnail` : null

const TAB_VIEW = { open: 'all', assigned: 'assigned', unassigned: 'unassigned' } as const

/** A page of one Dashboard Inbox tab, in the Inbox's own order. */
export const loadCommsOverviewQueue = async (
  prisma: PrismaClient,
  scope: CommsConversationScope,
  input: { tab: CommsOverviewQueueTab; page: number; teamId?: string | undefined; identity?: UoaSessionIdentity },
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
          customerAddress: true, customerDisplayName: true, customerPictureAttachmentId: true,
          endpoint: { select: { provider: true } },
          identity: { select: { contactId: true } },
        } } },
      },
    },
  })
  const latestMessages = await loadCommsLatestMessages(prisma, conversations.map((row) => row.id))
  const assigneeIds = [...new Set(conversations.flatMap((row) =>
    row.assignedUserId ? [row.assignedUserId] : []))]
  const labels = await readPersonDisplayNames(prisma, { organizationId: scope.organizationId,
    teamId: input.teamId ?? scope.teamIds[0], identity: input.identity, userIds: assigneeIds,
  })
  const contactNames = await contactLabels([...new Set(conversations.flatMap((row) =>
    row.streams[0]?.stream.identity ? [row.streams[0].stream.identity.contactId] : []))])
  return {
    counts: tabCounts,
    page,
    pageCount,
    rows: conversations.map((row) => {
      const stream = row.streams[0]!.stream
      const contactId = stream.identity?.contactId
      // A Meta customer without a contact is named by their provider name, as
      // in the Inbox: their address is a Page-scoped id nobody can read.
      const channelName = stream.customerDisplayName ?? stream.customerAddress
      return {
        id: row.id,
        customerLabel: contactId ? contactNames.get(contactId) ?? channelName : channelName,
        customerSeed: contactId ?? commsCustomerSeed(stream.customerAddress),
        pictureUrl: commsCustomerPictureUrl(stream.customerPictureAttachmentId),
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
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
): Promise<RosterPerson[]> => {
  const organizationId = actor.tenant.organizationId
  const activeMember = { organizationMembers: { some: { organizationId, deactivatedAt: null } } }
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { externalOrgId: true },
  })
  if (!organization?.externalOrgId) {
    const rows = await prisma.teamMember.findMany({
      where: { teamId: { in: teamIds }, user: activeMember },
      select: { userId: true, user: { select: { displayName: true } } },
      orderBy: { userId: 'asc' },
    })
    const people = new Map(rows.map((row) => [row.userId, {
      userId: row.userId, uoaSub: null, label: row.user.displayName ?? '',
    }]))
    return [...people.values()]
  }
  const teams = await prisma.team.findMany({
    where: { id: { in: teamIds }, project: { organizationId } },
    select: { externalOrgId: true, externalTeamId: true },
  })
  const bySubject = new Map<string, { label: string }>()
  for (const team of teams) {
    if (!team.externalTeamId || team.externalOrgId !== organization.externalOrgId) continue
    const members = await listActiveUoaTeamMembers({
      externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId,
    }, actor)
    for (const member of members) {
      bySubject.set(member.uoaSub, {
        label: member.displayName ?? member.email ?? member.uoaSub,
      })
    }
  }
  const users = bySubject.size ? await prisma.user.findMany({
    where: { uoaSub: { in: [...bySubject.keys()] }, ...activeMember },
    select: { id: true, uoaSub: true },
  }) : []
  const localIds = new Map(users.map((user) => [user.uoaSub, user.id]))
  return [...bySubject.entries()].map(([uoaSub, person]) => ({
    userId: localIds.get(uoaSub) ?? null, uoaSub, label: person.label,
  }))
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
