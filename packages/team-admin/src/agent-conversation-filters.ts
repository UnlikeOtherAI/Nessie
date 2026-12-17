import { Prisma, type PrismaClient } from '@prisma/client'
import { isAdminRole, type AgentConversationListFilter } from '@nessie/schemas'
import type { LiveEntitlements } from '@nessie/runtime'

import { notWorkspaceThreadWhere, reportedIntoThreadWhere } from './agent-reported-conversation.js'
import { listAccessibleProjectIds, type ProjectViewer } from './project-structure.js'
import { personReadableTaskWhere } from './task-access.js'

/**
 * What a conversation list narrows to by what its conversations are
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Shared
 * contract"). Every clause is a `where` the selection ANDs inside each arm,
 * before the candidate limit, so a page is whole whatever is filtered.
 *
 * - No `work`: workspace threads are left out. Their doorways are the ticket,
 *   the document, the card, the Tickets tab and the agent's Activity page.
 * - `work`: only that kind of workspace of this agent. `ticket` goes through
 *   the ticket read gate (`personReadableTaskWhere`), and `projectId` narrows it
 *   to one project's; documents and event subjects belong to no project, so a
 *   `projectId` beside them lists nothing.
 * - `bound`: `only` the conversations something reports into (Ongoing),
 *   `exclude` the rest. General is the room's own thread and never Ongoing.
 */

/** Whether the reader is an organisation owner or admin, as the list's caller knows it or the entitlement says. */
export const resolveViewerIsOrganizationAdmin = async (
  prisma: Pick<PrismaClient, 'organizationMember'>,
  input: { isOrganizationAdmin?: boolean | undefined; liveEntitlements?: LiveEntitlements | undefined;
    organizationId: string; userId: string },
): Promise<boolean> => {
  if (input.isOrganizationAdmin !== undefined) return input.isOrganizationAdmin
  if (input.liveEntitlements?.kind === 'uoa') return isAdminRole(input.liveEntitlements.organizationRole)
  if (input.liveEntitlements?.kind === 'denied') return false
  const member = await prisma.organizationMember.findFirst({
    where: { organizationId: input.organizationId, userId: input.userId }, select: { role: true },
  })
  return isAdminRole(member?.role)
}

const present = (key: string): Prisma.ThreadWhereInput => ({ metadata: { path: [key], not: Prisma.AnyNull } })

const workWhere = async (
  prisma: Pick<PrismaClient, 'project'>,
  input: { agentId: string; filter: AgentConversationListFilter; viewer: ProjectViewer },
): Promise<Prisma.ThreadWhereInput> => {
  const { work, projectId } = input.filter
  if (work === undefined) return notWorkspaceThreadWhere
  const ofAgent: Prisma.ThreadWhereInput = { agentId: input.agentId }
  if (work === 'ticket') {
    return { AND: [ofAgent, { ticketWork: { some: {
      agentId: input.agentId,
      ...(projectId ? { projectId } : {}),
      task: await personReadableTaskWhere(prisma, input.viewer),
    } } }] }
  }
  if (projectId !== undefined) return { id: { in: [] } }
  if (work === 'document') return { AND: [ofAgent, present('triggerId'), present('pageId')] }
  return { AND: [ofAgent, { OR: [{ internalEventSubjects: { some: {} } }, present('internalEvent')] }] }
}

const boundWhere = (bound: AgentConversationListFilter['bound']): Prisma.ThreadWhereInput[] => {
  if (bound === 'only') return [{ agentId: { not: null } }, reportedIntoThreadWhere()]
  if (bound === 'exclude') return [{ NOT: reportedIntoThreadWhere() }]
  return []
}

/** The clauses `filter` adds to every arm of one list read. */
export const conversationListFilterWhere = async (
  prisma: Pick<PrismaClient, 'project'>,
  input: { agentId: string; filter: AgentConversationListFilter; viewer: ProjectViewer },
): Promise<Prisma.ThreadWhereInput[]> => [
  await workWhere(prisma, input),
  ...boundWhere(input.filter.bound),
]

/**
 * The added search arm: conversations bound to a project this reader may open
 * now, by the project's name — the title the list shows them.
 */
export const boundProjectSearchWhere = async (
  prisma: Pick<PrismaClient, 'project'>,
  input: { search: string; viewer: ProjectViewer },
): Promise<Prisma.ThreadWhereInput | null> => {
  const readable = await listAccessibleProjectIds(prisma, input.viewer)
  if (readable.length === 0) return null
  const matching = await prisma.project.findMany({
    where: { id: { in: readable }, name: { contains: input.search, mode: 'insensitive' } },
    select: { id: true },
  })
  return matching.length === 0 ? null : {
    agentId: { not: null },
    title: null,
    conversationBindings: { some: { kind: 'project', projectId: { in: matching.map((project) => project.id) } } },
  }
}
