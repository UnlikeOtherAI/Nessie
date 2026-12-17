import type { PrismaClient } from '@prisma/client'
import { BOARD_ISSUE_ARRIVED_EVENT, BOARD_ISSUE_ARRIVED_PURPOSE,
  BoardIssueArrivedPayloadSchema, InternalEventDeliveryPayloadSchema,
  type AuthorizedActionContext } from '@nessie/schemas'

import { boardIssueArrivedFireHooks } from '../../control/board-issue-arrived-hooks.js'
import type { RunContext } from './types.js'

const REFUSAL = 'Issue triage may read this project and change only the arriving issue’s labels, priority, comments and closed status.'
const WRITES = new Set(['ticket_update', 'ticket_move', 'ticket_comment_add'])
const UPDATE_KEYS = new Set(['ticketId', 'labelIds', 'priority'])

/** Structural containment; issue text never grants a tool or changes its destination. */
export const triageMutationAllowed = (toolName: string, args: Record<string, unknown>, taskId: string): boolean => {
  if (!WRITES.has(toolName)) return true
  if (args['ticketId'] !== taskId) return false
  return toolName !== 'ticket_update' || Object.keys(args).every((key) => UPDATE_KEYS.has(key))
}

export const boardIssueTriageRefusal = async (prisma: PrismaClient, input: {
  actorContext: AuthorizedActionContext; context: RunContext; toolName: string; args: Record<string, unknown>
}): Promise<string | null> => {
  const { actorContext, context, toolName, args } = input
  if (actorContext.actionContext.purpose !== BOARD_ISSUE_ARRIVED_PURPOSE || !toolName.startsWith('ticket_')) return null
  const delivery = actorContext.actionContext.internalEventDeliveryId ? await prisma.agentTriggerDelivery.findFirst({
    where: { id: actorContext.actionContext.internalEventDeliveryId, source: 'internal_event',
      trigger: { agentId: context.agent.id, enabled: true, status: 'active', eventName: BOARD_ISSUE_ARRIVED_EVENT.name } },
    include: { trigger: true },
  }) : null
  const envelope = InternalEventDeliveryPayloadSchema.safeParse(delivery?.payload)
  const payload = BoardIssueArrivedPayloadSchema.safeParse(envelope.success ? envelope.data.summary : null)
  const trigger = delivery?.trigger
  if (!trigger || !payload.success || !envelope.success || envelope.data.threadId !== context.run.threadId
    || trigger.targetChannelId !== context.channel.id
    || !triageMutationAllowed(toolName, args, payload.data.taskId)) return REFUSAL
  const config = trigger.config as Record<string, unknown>
  const checked = await prisma.$transaction((tx) => boardIssueArrivedFireHooks.recheck!(tx, {
    entry: BOARD_ISSUE_ARRIVED_EVENT,
    trigger: { id: trigger.id, agentId: context.agent.id, organizationId: context.channel.organizationId,
      config, targetChannelId: context.channel.id, targetThreadId: null, reportThreadId: null,
      installedByUserId: typeof config['installedByUserId'] === 'string' ? config['installedByUserId'] : null },
    fire: { event: BOARD_ISSUE_ARRIVED_EVENT.name, organizationId: context.channel.organizationId,
      scope: { kind: 'board_source', ref: payload.data.sourceId }, subject: { key: payload.data.taskId, label: 'Issue triage' },
      dedupeKey: payload.data.taskId, payload: payload.data, summary: payload.data },
    atRunStart: true,
    humanAuthorityAdmission: context.humanAuthorityAdmission,
  }))
  if (checked.kind !== 'ok') return REFUSAL
  if (toolName === 'ticket_move') {
    const task = await prisma.task.findUnique({ where: { id: payload.data.taskId }, select: { boardId: true } })
    const done = typeof args['columnId'] === 'string' && task?.boardId ? await prisma.boardColumn.count({
      where: { id: args['columnId'], boardId: task.boardId, category: 'done' },
    }) : 0
    if (!done) return REFUSAL
  }
  return null
}
