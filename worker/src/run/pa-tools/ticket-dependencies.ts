import {
  changeTaskDependencies, personReadableTaskWhere, readTaskDependencies,
  type DependencyReader, type ProjectTaskRecord,
} from '@nessie/team-admin'
import {
  DependsOnTaskIdsSchema, isTaskDependencyErrorCode, taskDependencyRefusalSentence, type TaskDependencyTicket,
} from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { privateTicketAuthorityFor } from './private-ticket-authority.js'
import { announceTicketActivity, refuse, ticketActorFor } from './ticket-comments.js'
import {
  assertProjectWriteDestination, canTicketMemberReadRunDerived, IdSchema, projectTicketFor, recordProjectRead, result,
} from './ticket-context.js'
import { parentReadableFor } from './ticket-hierarchy-lines.js'
import { resolveTicketMember, type TicketMember } from './ticket-member.js'

/**
 * Whose dependencies a run may read: a shared agent stays in its channel's
 * project, as every ticket tool of its does; the Personal Assistant reads what
 * its person can across the team.
 */
const dependencyReaderFor = async (
  context: BuiltinToolRuntimeContext, member: TicketMember, projectId: string,
): Promise<DependencyReader> => ({
  visible: context.agentKind === 'shared' || member.userId === null
    ? { organizationId: member.organizationId, projectId }
    : await personReadableTaskWhere(context.prisma, { ...member, userId: member.userId }),
  isReadable: (row) => canTicketMemberReadRunDerived(context, member, row.runId),
})

const ticketLine = (ticket: TaskDependencyTicket): string =>
  `- ${ticket.key ? `${ticket.key} ` : ''}${ticket.type ? `[${ticket.type.name}] ` : ''}${ticket.title ?? 'Untitled'}`
  + ` | ticketId=${ticket.id} status=${ticket.status}`

/** What a ticket waits for and what waits for it, for `ticket_read` and after a change. */
export const ticketDependencyLines = async (
  context: BuiltinToolRuntimeContext, member: TicketMember, ticket: Pick<ProjectTaskRecord, 'id' | 'projectId'>,
): Promise<string[]> => {
  // Private work sees its one ticket and no other.
  if (!ticket.projectId || await privateTicketAuthorityFor(context)) return []
  const { dependencies, blocking } = await readTaskDependencies(
    context.prisma, ticket.id, await dependencyReaderFor(context, member, ticket.projectId))
  for (const { projectId } of [...dependencies, ...blocking]) {
    if (projectId) recordProjectRead(context, member, projectId)
  }
  return [
    ...(dependencies.length ? ['Depends on:', ...dependencies.map(ticketLine)] : ['Depends on: nothing']),
    ...(blocking.length ? ['Tickets that depend on it:', ...blocking.map(ticketLine)] : []),
  ]
}

const UpdateInput = z.object({
  ticketId: IdSchema,
  addTicketIds: DependsOnTaskIdsSchema.optional(),
  removeTicketIds: DependsOnTaskIdsSchema.optional(),
}).refine((input) => Boolean(input.addTicketIds?.length || input.removeTicketIds?.length), {
  message: 'Name at least one ticket in addTicketIds or removeTicketIds.',
})

export const runTicketDependenciesUpdateTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId, addTicketIds, removeTicketIds } = UpdateInput.parse(input)
  const member = await resolveTicketMember(context)
  const ticket = await projectTicketFor(context, member, ticketId)
  await assertProjectWriteDestination(context, {
    organizationId: member.organizationId, projectId: ticket.projectId!,
    taskUserIds: [ticket.assigneeUserId, ticket.ownerUserId],
  })
  const outcome = await changeTaskDependencies(context.prisma, ticketActorFor(context, member), {
    taskId: ticket.id, add: addTicketIds, remove: removeTicketIds,
  }, { readable: parentReadableFor(context, member) })
  if ('error' in outcome) {
    if (isTaskDependencyErrorCode(outcome.error)) {
      throw new Error(taskDependencyRefusalSentence({ ...outcome, error: outcome.error }))
    }
    return refuse(outcome)
  }
  recordProjectRead(context, member, ticket.projectId!)
  if (outcome.added.length + outcome.removed.length > 0) {
    await announceTicketActivity(context, { organizationId: member.organizationId, taskId: ticket.id,
      projectId: outcome.projectId, changes: ['dependencies'] })
  }
  return result('ticket_dependencies_update',
    `ticketId=${ticketId} added=${outcome.added.length} removed=${outcome.removed.length}`,
    (await ticketDependencyLines(context, member, ticket)).join('\n'))
}
