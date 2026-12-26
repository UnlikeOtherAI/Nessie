import type { PrismaClient } from '@prisma/client'
import {
  COMMS_OVERVIEW_QUEUE_PAGE_SIZE,
  type AuthorizedActionContext,
  type CommsOverviewQueue,
  type CommsOverviewQueueTab,
  type CommsOverviewTeam,
  type CommsOverviewTeamMember,
} from '@nessie/schemas'

import { eligibleCommsAssignees } from './access.js'
import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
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
  input: { tab: CommsOverviewQueueTab; page: number; teamId?: string | undefined },
  /** Contacts' display names, read as the Inbox reads them. */
  contactLabels: (contactIds: string[]) => Promise<Map<string, string>>,
  viewer?: { actor: AuthorizedActionContext; personDisplays: LivePersonDisplayResolver },
): Promise<CommsOverviewQueue> => {
  const queryPage = (pageNumber: number) => prisma.commsConversation.findMany({
    where: commsConversationWhere(scope, {
      view: TAB_VIEW[input.tab], state: 'open', teamId: input.teamId,
    }),
    orderBy: COMMS_INBOX_ORDER,
    skip: (pageNumber - 1) * COMMS_OVERVIEW_QUEUE_PAGE_SIZE,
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
  let counts: Awaited<ReturnType<typeof countOpenCommsConversations>>
  let conversations: Awaited<ReturnType<typeof queryPage>>
  let pageCount: number
  let page: number
  if (input.page <= 1) {
    ;[counts, conversations] = await Promise.all([
      countOpenCommsConversations(prisma, scope, input.teamId),
      queryPage(1),
    ])
    const tabCountsFirst = { open: counts.all, assigned: counts.assigned, unassigned: counts.unassigned }
    pageCount = Math.max(1, Math.ceil(tabCountsFirst[input.tab] / COMMS_OVERVIEW_QUEUE_PAGE_SIZE))
    page = 1
  } else {
    counts = await countOpenCommsConversations(prisma, scope, input.teamId)
    const tabCountsNext = { open: counts.all, assigned: counts.assigned, unassigned: counts.unassigned }
    pageCount = Math.max(1, Math.ceil(tabCountsNext[input.tab] / COMMS_OVERVIEW_QUEUE_PAGE_SIZE))
    page = Math.min(input.page, pageCount)
    conversations = await queryPage(page)
  }
  const tabCounts = { open: counts.all, assigned: counts.assigned, unassigned: counts.unassigned }
  if (conversations.length === 0) {
    return { counts: tabCounts, page, pageCount, rows: [] }
  }
  const assigneeIds = [...new Set(conversations.flatMap((row) =>
    row.assignedUserId ? [row.assignedUserId] : []))]
  const contactIds = [...new Set(conversations.flatMap((row) =>
    row.streams[0]?.stream.identity ? [row.streams[0].stream.identity.contactId] : []))]
  const [latestMessages, people, contactNames] = await Promise.all([
    loadCommsLatestMessages(prisma, conversations.map((row) => row.id)),
    assigneeIds.length > 0 && viewer?.actor.tenant.teamId
      ? viewer.personDisplays.resolve(prisma, {
          organizationId: viewer.actor.tenant.organizationId, teamId: viewer.actor.tenant.teamId,
          userIds: assigneeIds, identity: viewer.actor.actionContext.uoaIdentity,
        })
      : Promise.resolve([]),
    contactIds.length > 0 ? contactLabels(contactIds) : Promise.resolve(new Map<string, string>()),
  ])
  const labels = new Map(people.map(person => [person.userId, person.displayName]))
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
          label: labels.get(row.assignedUserId) ?? null,
        } : null,
      }
    }),
  }
}

type RosterPerson = Omit<CommsOverviewTeamMember, 'openAssigned'>

/**
 * The people of the caller's Clients teams. A bound organisation reads names
 * and subjects from UOA as the caller and keeps no copy; an install with no
 * IdP reads its own TeamMember rows. Stable local references are materialized
 * without duplicating UOA membership or profile fields.
 */
const loadCommsRoster = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamIds: string[],
  directory?: UoaIdentityDirectory,
): Promise<RosterPerson[]> => {
  const people = await eligibleCommsAssignees(prisma, actor, teamIds, directory)
  return people.map(person => ({ userId: person.id, uoaSub: null, label: person.displayName }))
}

/** Team members with the open conversations assigned to each. */
export const loadCommsOverviewTeam = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  teamId?: string,
  directory?: UoaIdentityDirectory,
): Promise<CommsOverviewTeam> => {
  const teamIds = teamId ? [teamId] : commsScopeTeamIds(scope)
  if (teamIds.length === 0) return { members: [] }
  const [roster, grouped] = await Promise.all([
    loadCommsRoster(prisma, actor, teamIds, directory),
    prisma.commsConversation.groupBy({
      by: ['assignedUserId'],
      where: commsConversationWhere(scope, { view: 'assigned', state: 'open', teamId }),
      _count: { _all: true },
    }),
  ])
  const open = new Map(grouped.map((row) => [row.assignedUserId, row._count._all]))
  return {
    members: roster
      .map((person) => ({
        ...person,
        openAssigned: person.userId ? open.get(person.userId) ?? 0 : 0,
      }))
      .sort((a, b) => b.openAssigned - a.openAssigned || (a.label ?? '').localeCompare(b.label ?? '')),
  }
}
