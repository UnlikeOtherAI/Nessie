import type { PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { soleReaderOfChannel, type FileService } from '@nessie/runtime'
import { selectedChartInterval, type AuthorizedActionContext, type InvestigationSelection } from '@nessie/schemas'
import { DashboardAccessError } from '../access.js'
import { resolveDashboardActor } from './dashboard-actor.js'
import { createDashboardMembership } from './dashboard-membership.js'
import { createDashboardDatasetLoader } from './dashboard-dataset-loader.js'
import { assertDashboardAudienceForChannel, resolveEmbedForViewer } from './dashboard-embeds.js'
import { DashboardServiceError } from './dashboard-errors.js'
import { loadWidgetProjection } from './dashboard-widgets.js'

/** Read the same compact projection as the live chart, then release only its selected period. */
export const readChartPeriod = async (prisma: PrismaClient, files: FileService, input: {
  sourceActor: AuthorizedActionContext
  channelId: string
  selection: Extract<InvestigationSelection, { kind: 'chart' }>
}) => {
  const { selection, sourceActor } = input
  const { organizationId, teamId } = sourceActor.tenant
  const userId = sourceActor.actionContext.effectiveUserId
    ?? (sourceActor.actor.actorType === 'user' ? sourceActor.actor.actorId : null)
  if (!userId || !teamId) return null
  const actor = await resolveDashboardActor(prisma, { organizationId, teamId, userId, sourceActor })
  if (!actor) return null
  const context = { actor, prisma,
    membership: createDashboardMembership(prisma, { authority: { sourceActor, teamId } }) }
  try {
    const receipt = await prisma.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.DASHBOARD_EMBED_PLACEMENT,
          scopeId: `message:${selection.messageId}`,
          operationKey: selection.embedId,
        },
      },
      select: { organizationId: true, status: true, payload: true },
    })
    const raw = receipt?.organizationId === organizationId && receipt.status === 'live'
      && receipt.payload && typeof receipt.payload === 'object' && !Array.isArray(receipt.payload)
      ? (receipt.payload as Record<string, unknown>)
      : null
    const placement = raw && typeof raw.widgetId === 'string' ? { widgetId: raw.widgetId } : null
    if (!placement?.widgetId) return null
    const resolved = await resolveEmbedForViewer(context, { embedId: selection.embedId })
    if (!resolved.visible || resolved.widgetId !== placement.widgetId) return null
    const projection = await loadWidgetProjection(context, {
      widgetId: placement.widgetId, loadDataset: createDashboardDatasetLoader(files, organizationId),
    }, { compact: true })
    const interval = selectedChartInterval(projection, selection)
    if (!interval) return null
    const channel = await prisma.channel.findFirst({
      where: { id: input.channelId, organizationId },
      select: { dmKey: true, organizationId: true, systemChannelType: true,
        members: { select: { userId: true }, take: 2 } },
    })
    if (!channel) return null
    await assertDashboardAudienceForChannel(context, {
      dashboardId: projection.dashboardId, channelId: input.channelId,
      allowOwnerPersonalDm: soleReaderOfChannel(channel) === userId,
    })
    return interval
  } catch (error) {
    if (error instanceof DashboardAccessError || error instanceof DashboardServiceError) return null
    throw error
  }
}
