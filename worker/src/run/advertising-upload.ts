import type { Prisma } from '@prisma/client'
import { parseAgentId, parseChannelId, parseTaskId, type RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './execute/types.js'

/** Project the person-only handoff after the controller returns the exact delegated envelope. */
export async function recordAdvertisingHandoff(deps: ExecutionDependencies, context: RunContext,
  payload: RunExecuteJobPayload, args: Record<string, unknown>, authorizationUrl?: string) {
  const actor = context.originalHumanActor?.actor
  const { approvalId, approvalProof } = payload.actorContext.approval ?? {}
  if (!approvalId || !approvalProof || actor?.actorType !== 'user' || !context.channel.owningTeamId) return false
  const toolName = authorizationUrl ? 'adgoes_platform_account_connect' : 'adgoes_asset_upload_begin'
  const where = { id: approvalId, organizationId: context.channel.organizationId, agentId: context.agent.id,
    requiredApproverUserId: actor.actorId, resolverId: actor.actorId, teamId: context.channel.owningTeamId,
    status: 'approved' as const, toolName, proofConsumedAt: { not: null },
    continuationToken: approvalProof,
    resumeState: { path: ['args'], equals: args as Prisma.InputJsonObject } }
  const row = await deps.prisma.approvalRequest.findFirst({ where, select: { context: true } })
  if (!row?.context || Array.isArray(row.context) || typeof row.context !== 'object' ||
      row.context.advertisingHandoffOwner !== actor.actorId ||
      row.context.advertisingHandoffProjectId !== args.projectId) {
    return false
  }
  const handoff = authorizationUrl
    ? { advertisingAuthorizationUrl: authorizationUrl } : { advertisingUploadReady: true }
  const saved = await deps.prisma.approvalRequest.updateMany({
    where: { ...where, context: { equals: row.context as Prisma.InputJsonObject } },
    data: { context: { ...row.context, ...handoff } as Prisma.InputJsonObject },
  })
  if (saved.count !== 1) return false
  await deps.realtimeTransport?.publishWs([{ kind: 'channel', channelId: parseChannelId(context.channel.id) }], {
    event: 'approval.resolved', data: { approvalId, agentId: parseAgentId(context.agent.id),
      taskId: parseTaskId(context.task.id), outcome: 'approved', resolvedAt: new Date().toISOString() },
  })
  return true
}
