import { getTaskEvals, writeTaskEvals } from '@nessie/team-admin'
import { EditTaskEvalsBodySchema, taskEvalPercent, type TaskEvalsRecord } from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveTicketMember } from './ticket-member.js'
import { announceTicketActivity, refuse, ticketActorFor } from './ticket-comments.js'
import { assertProjectWriteDestination, IdSchema, projectTicketFor, recordProjectRead, result } from './ticket-context.js'

const ReadInput = z.object({ ticketId: IdSchema })
const EditInput = z.object({ ticketId: IdSchema, change: EditTaskEvalsBodySchema })

/** The evals as the model reads them: order, tick, id, wording and every link. */
const evalsText = ({ evals, progress }: TaskEvalsRecord): string => progress ? [
  `Evals: ${progress.checked} of ${progress.total} ticked (${taskEvalPercent(progress)}%)`,
  ...evals.map((entry) => [
    `- [${entry.checked ? 'x' : ' '}] ${entry.title} | evalId=${entry.id}`,
    ...(entry.description ? [`  Description: ${entry.description}`] : []),
    ...entry.links.map((link) => `  Link: ${link.label ? `${link.label} — ` : ''}${link.url}`),
  ].join('\n')),
].join('\n') : 'This ticket has no evals.'

export const runTicketEvalsReadTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId } = ReadInput.parse(input)
  const member = await resolveTicketMember(context)
  const ticket = await projectTicketFor(context, member, ticketId)
  const outcome = await getTaskEvals(context.prisma, ticketActorFor(context, member), ticket.id)
  if ('error' in outcome) return refuse(outcome)
  recordProjectRead(context, member, ticket.projectId!)
  return result('ticket_evals_read', `ticketId=${ticketId}`, evalsText(outcome.evals))
}

export const runTicketEvalsUpdateTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId, change } = EditInput.parse(input)
  const member = await resolveTicketMember(context)
  const ticket = await projectTicketFor(context, member, ticketId)
  await assertProjectWriteDestination(context, {
    organizationId: member.organizationId, projectId: ticket.projectId!,
    taskUserIds: [ticket.assigneeUserId, ticket.ownerUserId],
  })
  const outcome = await writeTaskEvals(context.prisma, ticketActorFor(context, member), { taskId: ticket.id, change })
  if ('error' in outcome) return refuse(outcome, {
    NOT_FOUND: 'Ticket not found.',
    EVAL_NOT_FOUND: 'Eval not found. Read the evals with ticket_evals_read first.',
    EVAL_ORDER_INVALID: 'List every current evalId once, in the order you want.',
    LIVE_EVAL_REOPEN_REQUIRED: 'Reopen this ticket before changing its live Evals.',
    LIVE_EVAL_PERSON_REQUIRED: 'A signed-in person must change an existing live verification Eval.',
    EVAL_LIMIT: 'A ticket may have at most 100 evals.',
  })
  recordProjectRead(context, member, ticket.projectId!)
  await announceTicketActivity(context, { organizationId: member.organizationId, taskId: ticket.id,
    projectId: outcome.projectId, changes: ['evals'] })
  return result('ticket_evals_update', `ticketId=${ticketId} action=${change.action}`, evalsText(outcome.evals))
}
