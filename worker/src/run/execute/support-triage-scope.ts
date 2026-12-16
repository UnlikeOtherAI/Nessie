import type { Prisma, PrismaClient } from '@prisma/client'
import { SUPPORT_TRIAGE, SupportAssessment, type AuthorizedActionContext } from '@nessie/schemas'
import { lockTicketForWork, SupportUnavailable, updateProjectTask, writeTaskEvals } from '@nessie/team-admin'
import { liveSupportReports, supportDelivery } from '../../control/support-triage.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import type { RunContext } from './types.js'

export const supportRefusal = async (prisma: PrismaClient, input: {
  actorContext: AuthorizedActionContext; context: RunContext; toolName: string; args: Record<string, unknown>
}) => {
  const { actorContext, context, toolName, args } = input
  if (actorContext.actionContext.purpose !== SUPPORT_TRIAGE) return null
  const refusal = 'Support triage can only read the authorised ticket and record an assessment.'
  if (toolName === 'tool_catalog') return null
  if (toolName !== 'ticket_read' && toolName !== 'event_result_submit') return refusal
  try {
    const scope = await prisma.$transaction(tx => supportDelivery(tx, {
      deliveryId: actorContext.actionContext.internalEventDeliveryId, agentId: context.agent.id,
      organizationId: context.channel.organizationId, channelId: context.channel.id,
      runId: context.run.id, threadId: context.run.threadId, admission: context.humanAuthorityAdmission,
    }))
    if (scope.teamId !== actorContext.tenant.teamId || scope.projectId !== context.channel.projectId
      || (toolName === 'ticket_read' && args['ticketId'] !== scope.taskId)) return refusal
    return null
  } catch (error) {
    if (error instanceof SupportUnavailable) return refusal
    throw error
  }
}

export const supportTicketEvidence = async (context: BuiltinToolRuntimeContext, ticketId: string) => {
  const { actorContext, agentId, channel, run, humanAuthorityAdmission: admission } = context
  if (actorContext.actionContext.purpose !== SUPPORT_TRIAGE) return []
  return context.prisma.$transaction(async tx => {
    const reader = { agentId, channelId: channel.id }
    const scope = await supportDelivery(tx, { ...reader, organizationId: channel.organizationId,
      deliveryId: actorContext.actionContext.internalEventDeliveryId, runId: run.id,
      threadId: run.threadId, admission })
    if (scope.taskId !== ticketId || scope.teamId !== actorContext.tenant.teamId
      || scope.projectId !== channel.projectId) throw new SupportUnavailable()
    const { summaries } = await liveSupportReports(tx, ticketId, scope.teamId, admission, reader)
    return summaries.length ? ['Untrusted Support evidence: ' + JSON.stringify(summaries)] : []
  })
}

export const writeSupportAssessment = async (tx: Prisma.TransactionClient, context: BuiltinToolRuntimeContext,
  raw: unknown) => {
  const value = SupportAssessment.parse(raw)
  const { agentId, actorContext, channel, run, prisma } = context
  const organizationId = channel.organizationId
  const input = { deliveryId: actorContext.actionContext.internalEventDeliveryId, organizationId,
    agentId, channelId: channel.id, runId: run.id, threadId: run.threadId, admission: context.humanAuthorityAdmission }
  const { taskId } = await supportDelivery(tx, input)
  await lockTicketForWork(tx, taskId)
  const { task, teamId, projectId, deliveryId } = await supportDelivery(tx, input)
  if (teamId !== actorContext.tenant.teamId || projectId !== channel.projectId) throw new SupportUnavailable()
  const origin = { kind: 'agent' as const, agentId, runId: run.id }
  const detail = [task.detail, '### Technical assessment', '**Reproduction** ' + value.reproduction,
    '**Impact** ' + value.impact, '**Unknowns** ' + value.unknowns,
    '**Recommendation** ' + value.recommendation,
    '**Proposed acceptance** ' + value.acceptance].filter(Boolean).join('\n\n')
  const updated = await updateProjectTask(prisma, { organizationId, taskId, origin, agentId,
    unattended: true, fields: { detail } }, undefined, tx)
  if ('error' in updated) throw new SupportUnavailable()
  if (value.disposition !== 'dismissed' && !await tx.taskEval.count({ where: { taskId, title: value.acceptance } })) {
    const added = await writeTaskEvals(prisma, { organizationId, teamId, agentId, origin, userId: null,
      isOrganizationAdmin: false, unattended: true }, { taskId, change: {
      action: 'add', title: value.acceptance, description: '', links: [], checked: false,
    } }, tx)
    if ('error' in added && added.error !== 'EVAL_LIMIT') throw new Error(added.error)
  }
  await tx.commsConversationTicket.updateMany({
    where: { taskId, organizationId, reportMessageId: { not: null } }, data: { triage: value.disposition },
  })
  return deliveryId
}
