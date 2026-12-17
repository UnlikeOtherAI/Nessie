import { selectedTeamIdOf, teamOrOrganizationScope } from '@nessie/db'
import { parseAgentId, parseChannelId, parseTaskId, type AuthorizedActionContext } from '@nessie/schemas'
import type { mapApprovalRequest } from '@nessie/team-admin'
import type { FastifyBaseLogger } from 'fastify'
import type { RouteDeps } from '../routes/types.js'
import { lazyOutreachServices } from './comms/outreach/create-services.js'
import { lazyClientRecordEffects } from './comms/clients-record-effect.js'

export const approvalEffects = (deps: RouteDeps, logger: FastifyBaseLogger) => ({
  outreach: lazyOutreachServices(deps, { logger, sms: null }),
  clientRecords: lazyClientRecordEffects(deps),
})

export const announceApprovalResolution = (
  realtimeHub: RouteDeps['realtimeHub'], actorContext: AuthorizedActionContext,
  approval: ReturnType<typeof mapApprovalRequest>, outcome: 'approved' | 'rejected' | 'expired',
) => realtimeHub.publishWs([
  teamOrOrganizationScope({
    organizationId: actorContext.tenant.organizationId, teamId: selectedTeamIdOf(actorContext.tenant),
  }),
  ...(approval.channelId ? [{ kind: 'channel' as const, channelId: parseChannelId(approval.channelId) }] : []),
], {
  data: {
    approvalId: approval.id,
    taskId: parseTaskId(approval.taskId ?? '00000000-0000-4000-8000-000000000000'),
    ...(approval.agentId ? { agentId: parseAgentId(approval.agentId) } : {}),
    outcome,
    resolverId: actorContext.actor.actorId,
    resolvedAt: new Date().toISOString(),
  },
  event: 'approval.resolved',
})
