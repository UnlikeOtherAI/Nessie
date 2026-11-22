import { privateTicketOwnerGrantForActor } from '@nessie/runtime'
import { resolvePrivateTicketWorkAuthority, type PrivateTicketWorkAuthority } from '@nessie/runtime'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/** The durable run owns the scope; model arguments never supply it. */
export const privateTicketAuthorityFor = async (
  context: Pick<BuiltinToolRuntimeContext, 'prisma' | 'agentId' | 'actorContext' | 'run' | 'channel'>,
): Promise<PrivateTicketWorkAuthority | null> => {
  const agent = await context.prisma.agent.findUnique({ where: { id: context.agentId }, select: { visibility: true } })
  if (agent?.visibility !== 'private') return null
  const run = await context.prisma.run.findUnique({ where: { id: context.run.id },
    select: { ticketWorkId: true, ticketWork: { select: { taskId: true } } } })
  if (!run?.ticketWorkId) {
    if (context.actorContext.actionContext.purpose === 'ticket.work') {
      throw new Error('Private ticket work has no admitted run lineage.')
    }
    return null
  }
  const authority = run.ticketWork && await resolvePrivateTicketWorkAuthority(context.prisma, {
    organizationId: context.channel.organizationId, agentId: context.agentId,
    runId: context.run.id, threadId: context.run.threadId, ticketWorkId: run.ticketWorkId,
    taskId: run.ticketWork.taskId, mode: 'read',
  }, { ownerGrant: privateTicketOwnerGrantForActor(context.actorContext) })
  if (!authority) throw new Error('Private ticket work authority is no longer live.')
  return authority
}

export const assertPrivateTicketMoveColumn = async (
  context: BuiltinToolRuntimeContext, columnId: string,
): Promise<void> => {
  const authority = await privateTicketAuthorityFor(context)
  if (authority && !await context.prisma.boardColumn.findFirst({
    where: { id: columnId, boardId: authority.boardId }, select: { id: true },
  })) throw new Error('Column is outside this private ticket work board.')
}
