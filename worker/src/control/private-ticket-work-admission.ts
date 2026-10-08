import type { Prisma } from '@prisma/client'
import { resolvePrivateTicketBoardAuthority } from '@nessie/runtime'
import type { TicketWorkTrigger } from './ticket-work-seam.js'
import { TriggerLaunchOriginError } from './trigger-origin.js'

/** Null means an ordinary shared worker; private workers require their exact assigned ticket. */
export const privateTicketWorkTarget = async (
  tx: Prisma.TransactionClient,
  trigger: TicketWorkTrigger,
  taskId: string,
): Promise<string | null> => {
  const agent = await tx.agent.findUnique({ where: { id: trigger.agentId }, select: { visibility: true } })
  if (agent?.visibility !== 'private') return null
  const live = await tx.agentTrigger.findFirst({
    where: { id: trigger.id, agentId: trigger.agentId, agent: { organizationId: trigger.organizationId },
      type: 'ticket_changed', enabled: true, status: 'active' },
    select: { scopeBoardId: true, scopeProjectId: true, targetChannelId: true },
  })
  const task = live?.scopeBoardId ? await tx.task.findFirst({
    where: { id: taskId, organizationId: trigger.organizationId, boardId: live.scopeBoardId,
      projectId: live.scopeProjectId, archivedAt: null, assigneeAgentId: trigger.agentId },
    select: { id: true },
  }) : null
  const authority = task && live?.scopeBoardId && live.targetChannelId
    ? await resolvePrivateTicketBoardAuthority(tx, {
        organizationId: trigger.organizationId, agentId: trigger.agentId,
        boardId: live.scopeBoardId, targetChannelId: live.targetChannelId,
      }) : null
  if (!authority || authority.projectId !== live?.scopeProjectId
    || live?.scopeBoardId !== trigger.config.boardId || live.targetChannelId !== trigger.targetChannelId) {
    throw new TriggerLaunchOriginError('agent_channel_access_lost', 'private ticket work authority is no longer live')
  }
  return authority.channelId
}
