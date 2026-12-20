import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { AGENT_CONVERSATION_MOVE_TOOL_ID, SCHEDULE_TIMING_KEYS } from '@nessie/runtime'
import type { TriggerConversationChoice } from '@nessie/schemas'
import { liveTriggerWhere } from '@nessie/team-admin'
import {
  isOrdinaryRoomConversation, loadAgentDirectRoom, triggerReportThreadId, type AgentDirectRoom,
} from '@nessie/team-admin/agent-source-conversation'
import { liveRequesterOf } from './execute/requester-authority.js'
import { resolveRunTeamId } from './pa-tools/access.js'
import { asRecord, type ParsedSchedule } from './schedule-input.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

type Destination = {
  id: string
  targetChannelId: string | null
  targetThreadId: string | null
  reportThreadId: string | null
}

const scheduleTurn = async (
  db: Prisma.TransactionClient, context: BuiltinToolRuntimeContext, userId: string | null,
) => {
  if (!context.run.interactive || !context.channel.dmKey || !context.consumedSources) return null
  const person = liveRequesterOf(context.consumedSources, context.actorContext)
  if (!person || person.userId !== userId) return null
  const room = await loadAgentDirectRoom(db, context.channel.id)
  if (!room || room.agentId !== context.agentId || room.personUserId !== person.userId
    || room.teamId !== resolveRunTeamId(context) || room.organizationId !== context.channel.organizationId) return null
  return { room, person }
}

const moveGuidance = async (
  db: Prisma.TransactionClient, context: BuiltinToolRuntimeContext,
  room: AgentDirectRoom, task: Destination, choice: TriggerConversationChoice,
): Promise<string> => {
  if (task.targetChannelId !== room.channelId
    || !context.resolvedBuiltinToolIds?.has(AGENT_CONVERSATION_MOVE_TOOL_ID)) return ''
  const here = context.run.threadId
  const reportsHere = triggerReportThreadId(task) === here
  if (reportsHere === (choice === 'here')) return ''
  if (choice === 'here' && !await isOrdinaryRoomConversation(db, room, here)) return ''
  const args = { sources: [task.id], to: choice === 'own' ? 'new' : here }
  return ' If the person requested this change, use agent_conversation_move with '
    + JSON.stringify(args) + '. Load it with tool_catalog if needed.'
}

export const amendmentMoveGuidance = async (
  context: BuiltinToolRuntimeContext, userId: string | null, task: Destination, choice: TriggerConversationChoice,
): Promise<string> => {
  const turn = await scheduleTurn(context.prisma, context, userId)
  return turn ? moveGuidance(context.prisma, context, turn.room, task, choice) : ''
}

type Request = {
  userId: string
  teamId: string
  name?: string
  instructions: string
  parsed: ParsedSchedule
  conversation: TriggerConversationChoice
  owned: Prisma.AgentTriggerWhereInput
}

/**
 * A model correcting the reporting destination must not schedule the work a second time.
 * Serialize creates for the same DM message, including a restarted run. Compare the current
 * task fields separately so a later amendment or cancellation releases the original choice.
 */
export const guardScheduleCreation = async (
  tx: Prisma.TransactionClient, context: BuiltinToolRuntimeContext, request: Request,
): Promise<string | null> => {
  const turn = await scheduleTurn(tx, context, request.userId)
  if (!turn || turn.room.teamId !== request.teamId) return null
  const { room, person } = turn

  const key = createHash('sha256').update(JSON.stringify([
    'dm-schedule', room.organizationId, room.teamId, room.channelId, context.run.threadId,
    room.agentId, person.userId, person.messageId,
  ])).digest('hex')
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
  const candidates = await tx.agentTrigger.findMany({
    where: {
      targetChannelId: room.channelId, targetThreadId: context.run.threadId,
      enabled: true, status: 'active', retiredAt: null, type: request.parsed.type, name: request.name ?? null,
      AND: [request.owned, liveTriggerWhere,
        { config: { path: ['scheduleRequestKey'], equals: key } },
        { config: { path: ['prompt'], equals: request.instructions } }],
    },
    select: { id: true, config: true, targetChannelId: true, targetThreadId: true, reportThreadId: true },
  })
  const existing = candidates.find(({ config }) => {
    const current = asRecord(config)
    return SCHEDULE_TIMING_KEYS.every(field => current[field] === request.parsed.config[field])
  })
  if (existing) {
    const guidance = asRecord(existing.config)['skipWhenEmpty']
      ? '' : await moveGuidance(tx, context, room, existing, request.conversation)
    throw new Error(`Task ${existing.id} already exists for this message and reports into thread `
      + `${triggerReportThreadId(existing)}. No second task was created.${guidance}`)
  }
  return key
}
