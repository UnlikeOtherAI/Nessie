import { projectTicketActors, type ProjectTaskRecord } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { TicketMember } from './ticket-member.js'
import { ticketLine } from './ticket-context.js'

/** Tool summaries use stable person references, so they need no profile copy or display-name cache. */
export const ticketDisplayViewer = (member: TicketMember) => ({
  organizationId: member.organizationId,
  teamId: member.teamId,
  viewerUserId: member.userId,
  personNames: async () => new Map<string, string>(),
})

export const ticketLineFor = async (
  context: BuiltinToolRuntimeContext, member: TicketMember, task: ProjectTaskRecord,
): Promise<string> => (await ticketLinesFor(context, member, [task]))[0]!

export const ticketLinesFor = async (
  context: BuiltinToolRuntimeContext, member: TicketMember, tasks: readonly ProjectTaskRecord[],
): Promise<string[]> => {
  const projected = await projectTicketActors(context.prisma, tasks, ticketDisplayViewer(member))
  return projected.map((task) => ticketLine(task.assigneeDelegated ? { ...task,
    assigneeName: `person userId=${task.assigneeUserId} (delegated)`,
  } : task))
}
