import type { Prisma, PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import { isAdminRole, privateAgentHomeKey, TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'

import { resolveLiveEntitlementDecision, type ResolveLiveEntitlementsDeps } from './uoa-live-entitlements.js'

type Client = PrismaClient | Prisma.TransactionClient

export type PrivateTicketBoardAuthority = {
  ownerUserId: string
  organizationId: string
  agentId: string
  teamId: string
  projectId: string
  boardId: string
  channelId: string
}

/** A private home is placement only. The explicit board supplies product work scope. */
export const resolvePrivateTicketBoardAuthority = async (
  prisma: Client,
  input: { organizationId: string; agentId: string; boardId: string; targetChannelId: string },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<PrivateTicketBoardAuthority | null> => {
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId, deletedAt: null,
      visibility: 'private', systemManaged: false },
    select: { ownerUserId: true, teamId: true },
  })
  if (!agent?.ownerUserId || !agent.teamId) return null
  const ownerUserId = agent.ownerUserId
  const decision = await resolveLiveEntitlementDecision(prisma, {
    organizationId: input.organizationId, userId: ownerUserId, allowStoredIdentity: true,
  }, deps)
  if (decision.status !== 'allowed') return null
  let organizationAdmin = false
  if (decision.entitlements.kind === 'uoa') {
    if (!decision.entitlements.teamIds.includes(agent.teamId)) return null
    organizationAdmin = isAdminRole(decision.entitlements.organizationRole)
  } else {
    const membership = await prisma.organizationMember.findFirst({
      where: { organizationId: input.organizationId, userId: ownerUserId, deactivatedAt: null },
      select: { role: true },
    })
    if (!membership || !await prisma.teamMember.count({ where: { teamId: agent.teamId, userId: ownerUserId } })) {
      return null
    }
    organizationAdmin = isAdminRole(membership.role)
  }
  const board = await prisma.board.findFirst({
    where: { id: input.boardId, organizationId: input.organizationId, archivedAt: null,
      project: { deletedAt: null, organizationId: input.organizationId, AND: [projectInTeamWhere(agent.teamId)],
        ...(!organizationAdmin ? { members: { some: { userId: ownerUserId } } } : {}) } },
    select: { projectId: true },
  })
  if (!board) return null
  const channel = await prisma.channel.findFirst({
    where: { id: input.targetChannelId, organizationId: input.organizationId,
      deletedAt: null, archivedAt: null, type: 'dm', visibility: 'private', systemChannelType: null,
      dmKey: privateAgentHomeKey({ agentId: input.agentId, organizationId: input.organizationId, ownerUserId }),
      agentBindings: { some: { agentId: input.agentId } },
      members: { some: { userId: ownerUserId }, every: { userId: ownerUserId } },
      project: { deletedAt: null, AND: [projectInTeamWhere(agent.teamId)] } },
    select: { id: true },
  })
  return channel ? { ...input, ownerUserId, teamId: agent.teamId,
    projectId: board.projectId, channelId: channel.id } : null
}

export type PrivateTicketWorkAuthority = PrivateTicketBoardAuthority & {
  taskId: string
  workId: string
  triggerId: string
  threadId: string
}

/** Live persisted lineage; supplied ids are claims to compare, never authority. */
export const resolvePrivateTicketWorkAuthority = async (
  prisma: Client,
  input: { organizationId: string; agentId: string; runId: string; threadId: string;
    ticketWorkId: string; taskId: string; mode: 'read' | 'mutate' | 'resume' },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<PrivateTicketWorkAuthority | null> => {
  const run = await prisma.run.findFirst({
    where: { id: input.runId, agentId: input.agentId, threadId: input.threadId,
      ticketWorkId: input.ticketWorkId, principalUserId: null, cancelRequestedAt: null,
      status: { in: ['pending', 'running', 'waiting_approval', 'waiting_input',
        ...(input.mode === 'resume' ? ['completed' as const] : [])] } },
    select: { triggerId: true },
  })
  const work = run ? await prisma.agentTicketWork.findFirst({
    where: { id: input.ticketWorkId, organizationId: input.organizationId, agentId: input.agentId,
      taskId: input.taskId, threadId: input.threadId, status: { in: [...TICKET_WORK_LIVE_STATUSES] },
      task: { organizationId: input.organizationId, archivedAt: null, assigneeAgentId: input.agentId },
      trigger: { agentId: input.agentId, type: 'ticket_changed', enabled: true, status: 'active' } },
    select: { projectId: true, triggerId: true,
      task: { select: { projectId: true, boardId: true } },
      thread: { select: { channelId: true } },
      trigger: { select: { scopeBoardId: true, scopeProjectId: true, targetChannelId: true } } },
  }) : null
  if (!work?.trigger || !work.triggerId || run?.triggerId !== work.triggerId
    || !work.trigger.scopeBoardId || work.task.projectId !== work.projectId
    || work.trigger.scopeProjectId !== work.projectId
    || work.trigger.targetChannelId !== work.thread.channelId) return null
  // Task.boardId null is the canonical default home, never a secondary pin.
  const home = await prisma.board.findFirst({ where: { projectId: work.projectId,
    ...(work.task.boardId ? { id: work.task.boardId } : { isDefault: true }) }, select: { id: true } })
  if (home?.id !== work.trigger.scopeBoardId) return null
  const authority = await resolvePrivateTicketBoardAuthority(prisma, {
    organizationId: input.organizationId, agentId: input.agentId, boardId: home.id,
    targetChannelId: work.thread.channelId,
  }, deps)
  return authority?.projectId === work.projectId ? { ...authority, taskId: input.taskId,
    workId: input.ticketWorkId, triggerId: work.triggerId, threadId: input.threadId } : null
}
