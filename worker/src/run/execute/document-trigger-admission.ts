import { isDeepStrictEqual } from 'node:util'
import type { PrismaClient } from '@prisma/client'
import {
  DocumentChangedStoredConfigSchema, DocumentTriggerDeliveryPayloadSchema, DocumentTriggerThreadMetadataSchema,
  HumanAuthorizationOriginSchema, documentTriggerWatchesPage, type AuthorizedActionContext,
} from '@nessie/schemas'
import { documentSpaceAudienceRefusal, resolveRunTriggerDelivery } from '@nessie/team-admin'
import { agentPageAccess, loadWatchedPage, scopeFactsOf } from '../../control/document-trigger-facts.js'
import { DOCUMENT_TRIGGER_RUN_SOURCE } from '../../control/document-trigger-run.js'
import { assertTargetChannel } from '../../control/ticket-work.js'
import { TriggerLaunchOriginError } from '../../control/trigger-origin.js'

/** A page review retains the scope of the delivery that opened its thread, including after a queue wait. */
export const revalidateDocumentReview = async (
  prisma: PrismaClient,
  input: { agentId: string; runId: string; channelId: string; organizationId: string; threadId: string },
  actor: AuthorizedActionContext,
): Promise<'admitted' | 'cancelled'> => {
  if (actor.actionContext.purpose !== DOCUMENT_TRIGGER_RUN_SOURCE) return 'admitted'
  const lineage = await resolveRunTriggerDelivery(prisma, input)
  if (!lineage) return 'cancelled'
  const delivery = await prisma.agentTriggerDelivery.findFirst({
    where: { id: lineage.triggerDeliveryId, triggerId: lineage.triggerId, source: 'document', status: 'delivered',
      trigger: { type: 'document_changed', enabled: true, status: 'active', agentId: input.agentId,
        targetChannelId: input.channelId, agent: { organizationId: input.organizationId } } },
    select: { payload: true, trigger: { select: { config: true } } },
  })
  const receipt = DocumentTriggerDeliveryPayloadSchema.safeParse(delivery?.payload)
  const config = DocumentChangedStoredConfigSchema.safeParse(delivery?.trigger.config)
  if (!receipt.success || !config.success || receipt.data.outcome !== 'page_thread'
    || receipt.data.threadId !== input.threadId || config.data.fireOn !== receipt.data.fireOn) return 'cancelled'
  const origin = HumanAuthorizationOriginSchema.safeParse(config.data.authorizerOrigin)
  if (!origin.success || !isDeepStrictEqual(origin.data, actor.actionContext.authorizerOrigin)) return 'cancelled'
  const thread = await prisma.thread.findFirst({ where: { id: input.threadId, channelId: input.channelId,
    agentId: input.agentId }, select: { metadata: true } })
  const metadata = DocumentTriggerThreadMetadataSchema.safeParse(thread?.metadata)
  if (!metadata.success || metadata.data.triggerId !== lineage.triggerId
    || metadata.data.pageId !== receipt.data.pageId) return 'cancelled'
  try {
    await assertTargetChannel(prisma, { agentId: input.agentId, targetChannelId: input.channelId })
  } catch (error) {
    if (error instanceof TriggerLaunchOriginError) return 'cancelled'
    throw error
  }
  const page = await loadWatchedPage(prisma, input.organizationId, receipt.data.pageId)
  if (!page || page.deletedAt || page.status === 'archived' || page.space.deletedAt
    || page.projectId !== receipt.data.projectId || page.spaceId !== receipt.data.spaceId
    || documentSpaceAudienceRefusal(page.space, { label: 'the review channel' })
    || !documentTriggerWatchesPage(config.data, await scopeFactsOf(prisma, page))) return 'cancelled'
  return await agentPageAccess(prisma, { organizationId: input.organizationId, agentId: input.agentId, page }) === 'reads'
    ? 'admitted' : 'cancelled'
}
