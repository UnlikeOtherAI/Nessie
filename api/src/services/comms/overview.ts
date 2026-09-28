import type { PrismaClient } from '@prisma/client'
import {
  COMMS_OVERVIEW_PREVIEW_LENGTH,
  COMMS_OVERVIEW_QUEUE_PAGE_SIZE,
  type AuthorizedActionContext,
  type CommsOverviewQueue,
  type CommsOverviewQueueTab,
  type CommsOverviewTeam,
  type CommsOverviewTeamMember,
} from '@nessie/schemas'

import { listActiveUoaTeamMembers } from './access.js'
import {
  COMMS_INBOX_ORDER,
  commsConversationWhere,
  commsScopeTeamIds,
  countOpenCommsConversations,
  type CommsConversationScope,
} from './conversation-query.js'

/**
 * One line of plain text for a list row: whitespace collapsed and cut to the
 * preview limit on a whole character, so a row can never carry a message body.
 */
export const commsMessagePreview = (body: string): string => {
  const text = body.replace(/\s+/gu, ' ').trim()
  if (text.length <= COMMS_OVERVIEW_PREVIEW_LENGTH) return text
  let preview = ''
  for (const character of text) {
    if (preview.length + character.length > COMMS_OVERVIEW_PREVIEW_LENGTH - 1) break
    preview += character
  }
  return `${preview.trimEnd()}…`
}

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
      // Notes are internal: the preview is the latest customer or staff message.
      messages: {
        where: { kind: { in: ['inbound', 'outbound'] } },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { kind: true, body: true, occurredAt: true },
      },
    },
  })
  const assigneeIds = [...new Set(conversations.flatMap((row) =>
    row.assignedUserId ? [row.assignedUserId] : []))]
  const users = assigneeIds.length ? await prisma.user.findMany({
    where: { id: { in: assigneeIds } },
    select: { id: true, displayName: true },
  }) : []
  const labels = new Map(users.map((user) => [user.id, user.displayName]))
  const contactNames = await contactLabels([...new Set(conversations.flatMap((row) =>
    row.streams[0]?.stream.identity ? [row.streams[0].stream.identity.contactId] : []))])
  return {
    counts: tabCounts,
    page,
    pageCount,
    rows: conversations.map((row) => {
      const stream = row.streams[0]!.stream
      const latest = row.messages[0]
      const contactId = stream.identity?.contactId
      return {
        id: row.id,
        customerLabel: contactId ? contactNames.get(contactId) ?? stream.customerAddress : stream.customerAddress,
        customerSeed: contactId ?? commsCustomerSeed(stream.customerAddress),
        provider: stream.endpoint.provider,
        latestMessage: latest && (latest.kind === 'inbound' || latest.kind === 'outbound') ? {
          kind: latest.kind,
          preview: commsMessagePreview(latest.body),
          occurredAt: latest.occurredAt.toISOString(),
        } : null,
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
      userId: row.userId, uoaSub: null, label: row.user.displayName,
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
