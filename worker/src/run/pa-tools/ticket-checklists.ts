import { getTaskChecklist, writeTaskChecklist } from '@nessie/team-admin'
import { CreateTaskChecklistBodySchema, EditTaskChecklistBodySchema, type TaskChecklistRecord } from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveTicketMember } from './ticket-member.js'
import { announceTicketActivity, refuse, ticketActorFor } from './ticket-comments.js'
import { assertProjectWriteDestination, IdSchema, projectTicketFor, recordProjectRead, result } from './ticket-context.js'

const ReadInput = z.object({ ticketId: IdSchema })
const CreateInput = CreateTaskChecklistBodySchema.extend({ ticketId: IdSchema })
const EditInput = z.object({ ticketId: IdSchema, change: EditTaskChecklistBodySchema })
const checklistText = (checklist: TaskChecklistRecord | null): string => checklist ? [
  `Checklist "${checklist.title}" | checklistId=${checklist.id}`,
  ...checklist.steps.map((step) => [
    `- ${step.title} | stepKey=${step.key} completed=${step.completedAt !== null}`,
    ...(step.instructions ? [`  Instructions: ${step.instructions}`] : []),
    `  Result: ${step.result ?? 'none'}`,
  ].join('\n')),
].join('\n') : 'This ticket has no checklist.'

export const runTicketChecklistReadTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId } = ReadInput.parse(input)
  const member = await resolveTicketMember(context)
  const ticket = await projectTicketFor(context, member, ticketId)
  const outcome = await getTaskChecklist(context.prisma, ticketActorFor(context, member), ticket.id)
  if ('error' in outcome) return refuse(outcome)
  recordProjectRead(context, member, ticket.projectId!)
  return result('ticket_checklist_read', `ticketId=${ticketId}`, checklistText(outcome.checklist))
}

const write = async (
  context: BuiltinToolRuntimeContext, ticketId: string, toolId: string,
  change: Parameters<typeof writeTaskChecklist>[2]['change'],
): Promise<ToolExecutionResult> => {
  const member = await resolveTicketMember(context)
  const ticket = await projectTicketFor(context, member, ticketId)
  await assertProjectWriteDestination(context, {
    destination: { kind: 'ticket_progress', taskId: ticket.id },
    organizationId: member.organizationId, projectId: ticket.projectId!,
    taskUserIds: [ticket.assigneeUserId, ticket.ownerUserId],
  })
  const outcome = await writeTaskChecklist(context.prisma, ticketActorFor(context, member), {
    taskId: ticket.id, change,
  })
  if ('error' in outcome) return refuse(outcome, {
    NOT_FOUND: 'Ticket not found.', CHECKLIST_NOT_FOUND: 'This ticket has no checklist.',
    CHECKLIST_EXISTS: 'This ticket already has a checklist. Read it before editing.',
    CHECKLIST_STEP_NOT_FOUND: 'Checklist step not found. Read Checklist first.',
    CHECKLIST_ORDER_INVALID: 'List every current stepKey once, in the desired order.',
    CHECKLIST_LIMIT: 'A checklist may have at most 200 steps.',
  })
  recordProjectRead(context, member, ticket.projectId!)
  await announceTicketActivity(context, { organizationId: member.organizationId, taskId: ticket.id,
    projectId: outcome.projectId, changes: ['checklist'] })
  return result(toolId, `ticketId=${ticketId} action=${change.action}`, checklistText(outcome.checklist))
}
export const runTicketChecklistApplyTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId, ...body } = CreateInput.parse(input)
  return write(context, ticketId, 'ticket_checklist_apply', { action: 'create', ...body })
}
export const runTicketChecklistStepUpdateTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId, change } = EditInput.parse(input)
  return write(context, ticketId, 'ticket_checklist_step_update', change)
}
