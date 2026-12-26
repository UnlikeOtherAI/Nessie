import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import { LIVE_PROGRESS_ACTIVE_MAX, LIVE_PROGRESS_TICKETS_MAX } from '@nessie/schemas'
import { personReadableTaskWhere, startLiveProgress, stopLiveProgress, type LiveProgressSource,
  type StartLiveProgressResult } from '@nessie/team-admin'
import { z } from 'zod'

import { resolveActingMember, type ActingMember } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

/**
 * `live_progress_start` and `live_progress_stop` (docs/standards/live-progress.md).
 *
 * They act for the person whose message this turn answers, and for nobody
 * else: a scheduled or ticket run has nobody asking, and no agent puts
 * anything on the phone of a person who did not ask. Nothing about the work
 * is returned, so a room never learns what only the person may read.
 */

const StartSchema = z.object({
  todoId: z.string().uuid().optional(),
  ticketIds: z.array(z.string().uuid()).min(1).max(LIVE_PROGRESS_TICKETS_MAX).optional(),
}).strict().refine((input) => (input.todoId === undefined) !== (input.ticketIds === undefined),
  { message: 'Give todoId, your checklist for this work, or ticketIds; one of them, not both.' })

const StopSchema = z.object({ id: z.string().uuid().optional() }).strict()

const requireAskingPerson = async (context: BuiltinToolRuntimeContext, toolName: string): Promise<ActingMember> => {
  if (context.run.interactive !== true || context.actorContext.actor.actorType !== 'user') {
    throw new Error(`${toolName} works only while the person is asking for it, and nobody is behind this turn.`)
  }
  const member = await resolveActingMember(context)
  if (member.userId !== context.actorContext.actor.actorId) {
    throw new Error(`${toolName} works only for the person who asked.`)
  }
  return member
}

const findTodo = async (
  context: BuiltinToolRuntimeContext, member: ActingMember, todoId: string,
): Promise<LiveProgressSource> => {
  const todo = await context.prisma.agentTodo.findFirst({
    where: { id: todoId, agentId: context.agentId, organizationId: member.organizationId, teamId: member.teamId,
      OR: [{ principalUserId: null }, { principalUserId: member.userId }] },
    select: { status: true },
  })
  if (!todo) throw new Error('No checklist of yours with that todoId. todo_start one for this work first.')
  if (todo.status === 'completed' || todo.status === 'cancelled') {
    throw new Error('That checklist is over, so there is nothing left to follow.')
  }
  return { todoId }
}

const findTickets = async (
  context: BuiltinToolRuntimeContext, member: ActingMember, ticketIds: readonly string[],
): Promise<LiveProgressSource> => {
  const wanted = [...new Set(ticketIds)]
  const tickets = await context.prisma.task.findMany({
    where: { AND: [await personReadableTaskWhere(context.prisma, member), { id: { in: wanted } }] },
    select: { id: true, runId: true, status: true },
  })
  const readable = await Promise.all(tickets.map((ticket) => canUserReadRunDerivedRecord(context.prisma, {
    organizationId: member.organizationId, runId: ticket.runId, userId: member.userId,
    uoaIdentity: context.actorContext.actionContext.uoaIdentity })))
  const found = tickets.filter((_, index) => readable[index])
  const missing = wanted.filter((id) => !found.some((ticket) => ticket.id === id))
  if (missing.length) {
    throw new Error(`The person asking can open no ticket with these ids: ${missing.join(', ')}. Find them again first.`)
  }
  if (found.every((ticket) => ticket.status === 'done' || ticket.status === 'cancelled')) {
    throw new Error('Those tickets are finished, so there is nothing left to follow.')
  }
  return { ticketIds: wanted }
}

const outcomeText = (outcome: StartLiveProgressResult, source: LiveProgressSource): string => {
  switch (outcome.kind) {
    case 'switched_off':
      return 'Not started: this person switched live progress or notifications off in Settings › Notifications. '
        + 'Say so, and tell them how the work goes here instead.'
    case 'no_device':
      return 'Not started: no phone of theirs can show it. It needs the Nessie app (iOS 17.2 or later, or Android) '
        + 'signed in to this team with notifications allowed. Say so, and tell them how the work goes here instead.'
    case 'limit':
      return `Not started: they already follow ${LIVE_PROGRESS_ACTIVE_MAX} pieces of work, the most a phone shows. `
        + 'Ask which one to stop.'
    default:
      return `${outcome.kind === 'started' ? 'Live progress is on their phone now' : 'It is on their phone already'}`
        + ` | id=${outcome.id} | phones=${outcome.devices}\n`
        + ('todoId' in source
          ? 'It follows your checklist. Keep the steps and counts current with todo_step_update; '
            + 'it ends when the checklist does.'
          : 'Nessie follows the tickets itself; it ends when they are done.')
        + ' Post no progress updates for it.'
  }
}

export const runLiveProgressStartTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const parsed = StartSchema.safeParse(args)
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Give todoId or ticketIds.')
  const { todoId, ticketIds } = parsed.data
  const member = await requireAskingPerson(context, 'live_progress_start')
  const source = todoId ? await findTodo(context, member, todoId) : await findTickets(context, member, ticketIds ?? [])
  const outcome = await startLiveProgress(context.prisma, { organizationId: member.organizationId,
    teamId: member.teamId, userId: member.userId, agentId: context.agentId, channelId: context.channel.id,
    threadId: context.run.threadId, source })
  return { toolName: 'live_progress_start', inputSummary: todoId ? `todoId=${todoId}` : `tickets=${ticketIds?.length}`,
    outputPreview: outcomeText(outcome, source) }
}

export const runLiveProgressStopTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { id } = StopSchema.parse(args)
  const member = await requireAskingPerson(context, 'live_progress_stop')
  const stopped = await stopLiveProgress(context.prisma, member, { agentId: context.agentId, ...(id ? { id } : {}) })
  return { toolName: 'live_progress_stop', inputSummary: id ?? 'all',
    outputPreview: stopped ? `Taken off their phone (${stopped}).` : 'Nothing of yours is on their phone.' }
}

export const LIVE_PROGRESS_TOOL_RUNNERS: Readonly<Record<string,
  (context: BuiltinToolRuntimeContext, args: Record<string, unknown>) => Promise<ToolExecutionResult>>> = {
  live_progress_start: runLiveProgressStartTool,
  live_progress_stop: runLiveProgressStopTool,
}
