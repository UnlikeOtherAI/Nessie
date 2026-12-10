import type { Prisma } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { resolveDisclosureViewer, viewerSatisfiesBasis, type DeepWaterBriefRun,
  type PreparedSavedActorAuthority } from '@nessie/runtime'
import { DEEP_WATER_DELIVERY_PURPOSE, type DeepWaterDeliveryKind } from '@nessie/schemas'
import { buildViewerThreadWhere } from '@nessie/team-admin'

export const deepWaterWakeTriggerKey = (runId: string, agentId: string) =>
  `${DEEP_WATER_DELIVERY_PURPOSE}:${runId}:${agentId}`

export const deepWaterWakeDeliveryPayload = (
  run: DeepWaterBriefRun, kickoffId: string, kind: DeepWaterDeliveryKind, turnId: string | null,
) => ({
  briefId: run.id, kickoffId, kind, turnId, requestedByUserId: run.requestedByUserId,
  sourceTeamId: run.teamId, originRunId: run.originRunId,
})

/** Source standing and the live thread and disclosure rights are separate checks. */
export const deepWaterWakePlacement = async (
  tx: Prisma.TransactionClient, run: DeepWaterBriefRun, agentId: string,
  authority: PreparedSavedActorAuthority,
) => {
  if (!run.channelId || !run.threadId || !run.requestedByUserId || !authority.actorContext) return null
  const standing = await authority.consume(tx, run.authorityActorContext)
  if (standing.status !== 'allowed') return null
  const teamId = await resolveChannelOwningTeamId(tx, {
    channelId: run.channelId, organizationId: run.organizationId,
  })
  if (!teamId || teamId !== run.teamId) return null
  const [thread, agent, binding, viewer] = await Promise.all([
    tx.thread.findFirst({
      where: { id: run.threadId, channelId: run.channelId,
        ...buildViewerThreadWhere(run.requestedByUserId, run.organizationId, teamId) },
      select: { channel: { select: { projectId: true } } },
    }),
    tx.agent.findFirst({
      where: { id: agentId, organizationId: run.organizationId, deletedAt: null },
      select: { agentKind: true },
    }),
    tx.agentBinding.findFirst({ where: { agentId, channelId: run.channelId }, select: { id: true } }),
    resolveDisclosureViewer(tx, run.organizationId, run.requestedByUserId, {
      teamId: run.teamId, liveEntitlements: standing.entitlements, requiredScopes: run.sourceScopes,
    }),
  ])
  if (!thread || !agent || (agent.agentKind !== 'personal_assistant' && !binding)
    || !viewerSatisfiesBasis(run.sourceScopes, viewer)) return null
  return thread.channel
}
