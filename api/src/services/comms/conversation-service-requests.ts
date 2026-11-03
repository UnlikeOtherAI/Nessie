import type { PrismaClient } from '@prisma/client'
import {
  COMMS_CONVERSATION_SERVICE_REQUESTS_LIMIT,
  CommsServiceRequestActivityDetailSchema,
  type AuthorizedActionContext,
  type CommsConversationServiceRequest,
  type CommsServiceRequestActivityDetail,
} from '@nessie/schemas'

import { loadCommsConversationAccess } from './access.js'

// A request writes one activity when it is proposed and one when it settles,
// and perhaps one between; this window holds every request the list can show.
const ACTIVITY_WINDOW = COMMS_CONVERSATION_SERVICE_REQUESTS_LIMIT * 4

/**
 * The service requests of one conversation, as the Inbox draws them under the
 * customer message each answers (docs/standards/clients-services.md → "Admin
 * surface"). `CommsActivity` is append-only, so the newest `service_request`
 * row of a request is its status; the request row adds the service's name, the
 * message and, once a run carries it out, the run's thread in the channel's
 * activity room. Null when the reader may not read the conversation, which
 * the route answers as not found.
 */
export const listConversationServiceRequests = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
): Promise<CommsConversationServiceRequest[] | null> => {
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access) return null
  const activities = await prisma.commsActivity.findMany({
    where: { organizationId: actor.tenant.organizationId, conversationId, kind: 'service_request' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: ACTIVITY_WINDOW,
    select: { detail: true, createdAt: true },
  })
  const latest = new Map<string, { detail: CommsServiceRequestActivityDetail; at: Date }>()
  for (const activity of activities) {
    const detail = CommsServiceRequestActivityDetailSchema.safeParse(activity.detail)
    if (!detail.success || latest.has(detail.data.requestId)) continue
    if (latest.size === COMMS_CONVERSATION_SERVICE_REQUESTS_LIMIT) break
    latest.set(detail.data.requestId, { detail: detail.data, at: activity.createdAt })
  }
  if (latest.size === 0) return []
  const requests = await prisma.commsServiceRequest.findMany({
    where: { id: { in: [...latest.keys()] }, conversationId, organizationId: actor.tenant.organizationId },
    select: {
      id: true, serviceId: true, endpointId: true, inboundMessageId: true, runId: true, createdAt: true,
      service: { select: { name: true } },
    },
  })
  const runIds = requests.flatMap((request) => request.runId ? [request.runId] : [])
  const runs = runIds.length === 0 ? [] : await prisma.run.findMany({
    where: { id: { in: runIds } }, select: { id: true, threadId: true },
  })
  const threadByRun = new Map(runs.map((run) => [run.id, run.threadId]))
  return requests
    .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id))
    .map((request) => {
      const { detail, at } = latest.get(request.id)!
      return {
        requestId: request.id,
        serviceId: request.serviceId,
        serviceName: request.service.name,
        inboundMessageId: request.inboundMessageId,
        status: detail.status,
        at: at.toISOString(),
        activity: {
          endpointId: request.endpointId,
          threadId: request.runId ? threadByRun.get(request.runId) ?? null : null,
        },
      }
    })
}
