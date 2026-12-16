import type { Prisma } from '@prisma/client'
import { SentryWebhookEventSchema, readSentryWebhookSettings, type SupportReport } from '@nessie/schemas'
import { sentryAnalysisKey, sentryTaskId } from './sentry-webhook-payload.js'
import { SupportUnavailable } from './support-triage-access.js'

// A supplied ID is not proof of a project integration. Require the signed
// webhook's accepted event and the ticket derived from its current routing.
export const requireSupportEvidence = async (tx: Prisma.TransactionClient,
  scope: { organizationId: string; teamId: string; projectId: string; boardId: string },
  evidence: SupportReport['evidence']) => {
  const { organizationId, teamId, projectId, boardId } = scope
  for (const { provider, reference } of evidence ?? []) {
    // PostHog has no server-side event ownership record here.
    if (provider !== 'sentry') throw new SupportUnavailable()
    const deliveries = await tx.agentTriggerDelivery.findMany({
      where: { source: 'sentry:issue', status: 'delivered',
        payload: { path: ['sentry', 'issueId'], equals: reference },
        trigger: { type: 'webhook', enabled: true, retiredAt: null, status: 'active',
          agent: { organizationId, teamId, deletedAt: null, agentKind: 'shared' },
          targetChannel: { organizationId, projectId, deletedAt: null, archivedAt: null } } },
      select: { payload: true, dedupeKey: true, trigger: { select: { config: true } } },
    })
    let verified = false
    for (const delivery of deliveries) {
      const settings = readSentryWebhookSettings(delivery.trigger.config)
      const payload = delivery.payload as Record<string, unknown>
      const event = SentryWebhookEventSchema.safeParse(payload['sentry'])
      if (!event.success || settings?.projectId !== projectId || settings.boardId !== boardId
        || !settings.routes.some(route => route.projectSlug === event.data.projectSlug)) continue
      const id = sentryTaskId({ organizationId, boardId, sentryOrganization: settings.organizationSlug,
        projectSlug: event.data.projectSlug, issueId: reference })
      if (payload['ticketId'] === id && delivery.dedupeKey === sentryAnalysisKey(id, event.data)
        && await tx.task.count({ where: { id, organizationId, boardId, projectId, archivedAt: null } })) {
        verified = true
        break
      }
    }
    if (!verified) throw new SupportUnavailable()
  }
}
