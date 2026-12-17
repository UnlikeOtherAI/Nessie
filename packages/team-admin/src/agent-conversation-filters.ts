import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole, type AgentConversationListFilter } from '@nessie/schemas'
import type { LiveEntitlements } from '@nessie/runtime'

import { notWorkspaceThreadWhere, reportedIntoThreadWhere } from './agent-reported-conversation.js'
import { listAccessibleProjectIds, type ProjectViewer } from './project-structure.js'
import { ticketWorkspaceAdmissionWhere } from './ticket-workspace-admission.js'

/**
 * What a conversation list narrows to by what its conversations are
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Shared
 * contract"). Every clause is a `where` the selection ANDs inside each arm,
 * before the candidate limit, so a page is whole whatever is filtered.
 *
 * - No `work`: workspace threads are left out. Their doorways are the ticket,
 *   the document, the card, the Tickets tab and the agent's Activity page.
 * - `work`: only that kind of workspace of this agent, by `threads.work_kind`.
 *   `ticket` admits what opening the work thread admits
 *   (`ticketWorkspaceAdmissionWhere`), and `projectId` narrows it to one
 *   project's; documents and event subjects belong to no project, so a
 *   `projectId` beside them lists nothing.
 * - `bound`: `only` the conversations something reports into (Ongoing),
 *   `exclude` the rest. General is the room's own thread and never Ongoing.
 */

/**
 * Whether the reader is an organisation owner or admin. The request's live
 * entitlements decide when it has them: `denied` is never an admin, `uoa` is
 * the role UnlikeOtherAI answered, `local` is the membership row, which must
 * not be deactivated. The caller's own flag counts only without live
 * entitlements; the membership row answers when there is neither.
 */
export const resolveViewerIsOrganizationAdmin = async (
  prisma: Pick<PrismaClient, 'organizationMember'>,
  input: { isOrganizationAdmin?: boolean | undefined; liveEntitlements?: LiveEntitlements | undefined;
    organizationId: string; userId: string },
): Promise<boolean> => {
  const live = input.liveEntitlements
  if (live?.kind === 'denied') return false
  if (live?.kind === 'uoa') return isAdminRole(live.organizationRole)
  if (live === undefined && input.isOrganizationAdmin !== undefined) return input.isOrganizationAdmin
  const member = await prisma.organizationMember.findFirst({
    where: { organizationId: input.organizationId, userId: input.userId, deactivatedAt: null }, select: { role: true },
  })
  return isAdminRole(member?.role)
}

const workWhere = async (
  prisma: Pick<PrismaClient, 'project'>,
  input: { agentId: string; filter: AgentConversationListFilter; viewer: ProjectViewer },
): Promise<Prisma.ThreadWhereInput> => {
  const { work, projectId } = input.filter
  if (work === undefined) return notWorkspaceThreadWhere
  if (work === 'ticket') {
    return { AND: [{ agentId: input.agentId }, await ticketWorkspaceAdmissionWhere(prisma, {
      viewer: input.viewer, agentId: input.agentId, ...(projectId ? { projectId } : {}),
    })] }
  }
  if (projectId !== undefined) return { id: { in: [] } }
  return { agentId: input.agentId, workKind: work }
}

const boundWhere = (bound: AgentConversationListFilter['bound']): Prisma.ThreadWhereInput[] => {
  if (bound === 'only') return [{ agentId: { not: null } }, reportedIntoThreadWhere()]
  // The exact complement of `only`: General (no agent) is always here.
  if (bound === 'exclude') return [{ OR: [{ agentId: null }, { NOT: reportedIntoThreadWhere() }] }]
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
