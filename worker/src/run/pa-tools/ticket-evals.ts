import { checkTicketLiveVerification, getTaskEvals, readTicketVerification, writeTaskEvals } from '@nessie/team-admin'
import { EditTaskEvalsBodySchema, LiveVerificationCheckSchema, taskEvalPercent, type TaskEvalsRecord } from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveTicketMember } from './ticket-member.js'
import { announceTicketActivity, refuse, ticketActorFor } from './ticket-comments.js'
import { assertProjectWriteDestination, IdSchema, projectTicketFor, recordProjectRead, result } from './ticket-context.js'

const ReadInput = z.object({ ticketId: IdSchema })
const EditInput = z.object({ ticketId: IdSchema, change: EditTaskEvalsBodySchema })
const VerifyInput = z.object({ ticketId: IdSchema, check: LiveVerificationCheckSchema.default({}) }).strict()

/** The evals as the model reads them: order, tick, id, wording and every link. */
const evalsText = ({ evals, progress }: TaskEvalsRecord): string => progress ? [
  `Evals: ${progress.checked} of ${progress.total} ticked (${taskEvalPercent(progress)}%)`,
  ...evals.map((entry) => [
    `- [${entry.checked ? 'x' : ' '}] ${entry.title} | evalId=${entry.id}`,
    ...(entry.description ? [`  Description: ${entry.description}`] : []),
    ...entry.links.map((link) => `  Link: ${link.label ? `${link.label} — ` : ''}${link.url}`),
    ...(entry.liveVerification ? [`  Live verification: ${JSON.stringify(entry.liveVerification)}`] : []),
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
    destination: { kind: 'ticket_progress', taskId: ticket.id },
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

export const runTicketVerifyLiveTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId, check } = VerifyInput.parse(input)
  const member = await resolveTicketMember(context)
  const ticket = await projectTicketFor(context, member, ticketId)
  await assertProjectWriteDestination(context, {
    organizationId: member.organizationId, projectId: ticket.projectId!,
    taskUserIds: [ticket.assigneeUserId, ticket.ownerUserId],
  })
  const tester = { kind: 'agent' as const, agentId: context.agentId, runId: context.run.id }
  const outcome = await checkTicketLiveVerification(context.prisma, {
    ...check, taskId: ticketId, expectedProjectId: ticket.projectId!, expectedTeamId: member.teamId, tester,
  })
  if (outcome === 'tester_forbidden') throw new Error('A project administrator must assign an independent tester. A ticket writer cannot verify their own work.')
  if (outcome === 'invalid_evidence' || outcome === 'changed') {
    throw new Error('The ticket or deployed revision changed, or the evidence does not match its live Evals. Check the deployment again.')
  }
  recordProjectRead(context, member, ticket.projectId!)
  const current = await readTicketVerification(context.prisma, ticketId)
  if (current?.projectId !== ticket.projectId) throw new Error('Ticket not found.')
  if (outcome === 'failed' || outcome === 'verified' || outcome === 'blocked') {
    await announceTicketActivity(context, { organizationId: member.organizationId, taskId: ticketId,
      projectId: ticket.projectId!, changes: outcome === 'failed' ? ['evals', 'comments'] : ['evals'] })
  }
  return result('ticket_verify_live', `ticketId=${ticketId}`, JSON.stringify({ state: outcome,
    environment: current.target?.url, proof: current.proof }))
}
