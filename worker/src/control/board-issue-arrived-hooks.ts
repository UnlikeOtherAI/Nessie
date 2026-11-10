import { createUoaHumanAdmission } from '@nessie/runtime'
import { BoardIssueArrivedPayloadSchema, ScheduledTriggerLaunchOriginSchema } from '@nessie/schemas'

import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import { TriggerLaunchOriginError } from './trigger-origin.js'
import { assertTargetChannel } from './ticket-work.js'
import type { InternalEventFireHooks } from './internal-event-hooks.js'

export const boardIssueArrivedFireHooks: InternalEventFireHooks = {
  recheck: async (tx, { trigger, fire, humanAuthorityAdmission }) => {
    const payload = BoardIssueArrivedPayloadSchema.parse(fire.payload)
    const saved = await tx.agentTrigger.findUnique({ where: { id: trigger.id }, select: { createdAt: true } })
    if (!saved || new Date(payload.createdAt) <= saved.createdAt) return { kind: 'skip', reason: 'backlog' }
    const source = await tx.boardSource.findFirst({
      where: { id: payload.sourceId, organizationId: trigger.organizationId, provider: 'github',
        writeMode: 'read_write', board: { archivedAt: null }, project: { deletedAt: null } },
      select: { healthState: true, boardId: true, projectId: true, project: { select: { teamId: true } } },
    })
    if (!source || source.healthState === 'paused' || trigger.config['sourceId'] !== payload.sourceId
      || trigger.config['projectId'] !== source.projectId) {
      return { kind: 'pause', reason: 'internal_event_scope_gone', message: 'This GitHub source is no longer writable and active.' }
    }
    const origin = ScheduledTriggerLaunchOriginSchema.safeParse(trigger.config['authorizerOrigin'])
    if (!origin.success || origin.data.userId !== trigger.installedByUserId
      || origin.data.organizationId !== trigger.organizationId || origin.data.teamId !== source.project.teamId) {
      return { kind: 'pause', reason: 'internal_event_authority_lost', message: 'Issue triage needs its original team authorization.' }
    }
    const decision = await (humanAuthorityAdmission ?? createUoaHumanAdmission(tx))(origin.data)
    if (decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
    if (decision.status !== 'allowed') {
      return { kind: 'pause', reason: 'internal_event_authority_lost', message: 'The person who authorized issue triage no longer has access.' }
    }
    const channel = await tx.channel.findFirst({
      where: { id: trigger.targetChannelId, organizationId: trigger.organizationId, projectId: source.projectId },
      select: { id: true },
    })
    if (!channel) return { kind: 'pause', reason: 'agent_channel_access_lost', message: 'Issue triage must stay in the source’s project.' }
    try {
      await assertTargetChannel(tx, { agentId: trigger.agentId, targetChannelId: trigger.targetChannelId })
    } catch (error) {
      if (!(error instanceof TriggerLaunchOriginError)) throw error
      return { kind: 'pause', reason: error.reason, message: error.message }
    }
    const issue = await tx.taskExternalLink.findFirst({
      where: { taskId: payload.taskId, sourceId: payload.sourceId, remoteDeletedAt: null,
        task: { projectId: source.projectId, boardId: source.boardId, archivedAt: null,
          status: { notIn: ['done', 'cancelled'] } } },
      select: { taskId: true },
    })
    return issue ? { kind: 'ok', facts: { taskId: issue.taskId } } : { kind: 'skip', reason: 'issue_unavailable' }
  },
}
