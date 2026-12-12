import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { QueueRetryAfterError } from '@nessie/runtime'
import {
  CLIENTS_SERVICE_PURPOSE, COMMS_ATTENTION_ALERT_TOPIC, ClientsServiceStartJobSchema, CommsServiceCapabilitySchema,
  withActionContext,
  type CommsServiceFailureReason, type CommsServiceInput,
} from '@nessie/schemas'
import {
  appendCommsServiceActivity, prepareCommsServiceApproverAuthority, commsServiceHandoverReason,
  CommsSourceAuthorityError,
  ensureCommsServiceRequestThread, lockCommsConversation, prepareCommsServiceGrantAuthority,
  settleCommsServiceRequestInTransaction, type CommsSourceAuthorityDeps,
} from '@nessie/team-admin'
import { captureRunBillingOrigin } from '@nessie/team-admin/run-billing-origin'

import { claimThreadRunOrPend } from '../run/thread-serialization.js'
import { recordManagedMailDelivery } from '@nessie/team-admin'
import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import { renderClientsServicePrompt } from './clients-service-prompt.js'

/*
 * `clients-service-start` (docs/standards/clients-services.md → "The service
 * run"): a request's service run begins. The request writer enqueues it for an
 * `automatic` service (`startedBy: 'grant'`), and Approve on an `ask` service's
 * card does (`startedBy: 'approval'`). In one transaction, under the
 * conversation's locks, the request must still be waiting, its service at the
 * revision it pinned and not paused, the agent still on the channel, and the
 * person the run acts for still standing behind it — the saved grantor, whose
 * grant must still stand (`prepareCommsServiceGrantAuthority`, pinned to the
 * request's revision; losing it pauses the service), or the approver. Then a
 * thread of the request's own in the channel's activity room,
 * a kickoff built from the service and the typed values, and one
 * `clients.service` run as the agent, for that person, holding only the
 * service's capability. A start that finds the request already moved on does
 * nothing, so a redelivered job is harmless.
 */

/**
 * The grantor no longer manages the channel: the service stops until a manager
 * saves it again (docs/standards/capability-health-alerts.md). The conditional
 * update claims the transition, so its managers are alerted exactly once.
 */
const pauseServiceForHealth = async (tx: Prisma.TransactionClient, serviceId: string): Promise<void> => {
  const pausedAt = new Date()
  const paused = await tx.commsEndpointService.updateMany({ where: { id: serviceId, pausedAt: null },
    data: { pausedAt, healthReason: 'grantor_lost_channel' } })
  if (paused.count !== 1) return
  await enqueueQueueJob(tx, { topic: COMMS_ATTENTION_ALERT_TOPIC,
    payload: { reason: 'service_paused', serviceId, pausedAt: pausedAt.toISOString() },
    idempotencyKey: `clients-attention:service:${serviceId}:${pausedAt.getTime()}` })
}

export type ClientsServiceStartOutcome = 'started' | 'pended' | 'settled' | 'skipped'

type Tx = Prisma.TransactionClient

export const startClientsServiceRequest = async (
  prisma: PrismaClient,
  payload: unknown,
  deps: CommsSourceAuthorityDeps = {},
): Promise<ClientsServiceStartOutcome> => {
  const job = ClientsServiceStartJobSchema.parse(payload)
  const request = await prisma.commsServiceRequest.findUnique({ where: { id: job.requestId } })
  const waiting = job.startedBy === 'grant' ? 'proposed' : 'awaiting_approval'
  if (request?.status !== waiting) return 'skipped'
  let authority: ((tx: Tx) => Promise<boolean>) | null = null
  try {
    if (job.startedBy === 'grant') {
      authority = await prepareCommsServiceGrantAuthority(prisma, { organizationId: request.organizationId,
        serviceId: request.serviceId, revision: request.serviceRevision }, deps)
    } else if (request.approvalRequestId) {
      const service = await prisma.commsEndpointService.findUnique({ where: { id: request.serviceId },
        select: { grantedByUserId: true } })
      if (service) authority = await prepareCommsServiceApproverAuthority(prisma, {
        organizationId: request.organizationId, teamId: request.teamId, endpointId: request.endpointId,
        serviceGrantorId: service.grantedByUserId, approvalRequestId: request.approvalRequestId,
        approverUserId: job.approverUserId,
      }, deps)
    }
  } catch (error) {
    if (!(error instanceof CommsSourceAuthorityError)) throw error
    if (error.status === 'unavailable') {
      throw new QueueRetryAfterError('Customer service authority is temporarily unavailable', 60_000)
    }
  }
  return prisma.$transaction(async (tx) => {
    const locked = await lockCommsConversation(tx, request.conversationId)
    if (!locked) return 'skipped'
    const current = await tx.commsServiceRequest.findFirst({ where: { id: request.id, status: waiting },
      include: { service: true } })
    if (!current) return 'skipped'
    const { service } = current
    const fail = async (reason: CommsServiceFailureReason): Promise<'settled'> => {
      await settleCommsServiceRequestInTransaction(tx, { requestId: current.id, from: [waiting], status: 'failed',
        failureReason: reason, handoverReason: commsServiceHandoverReason(service.name, reason),
        actor: { actorType: 'agent', actorId: current.agentId } })
      return 'settled'
    }
    if (service.revision !== current.serviceRevision || service.pausedAt) return fail('revision')
    const capability = CommsServiceCapabilitySchema.safeParse(service.capability)
    if (!capability.success) return fail('revision')

    if (job.startedBy === 'grant') {
      // Only an `automatic` service runs on its standing grant; an `ask` one waits for Approve.
      if (service.approval !== 'automatic' || !authority || !await authority(tx)) {
        if (service.approval === 'automatic') await pauseServiceForHealth(tx, service.id)
        return fail('authority')
      }
    } else {
      if (service.approval !== 'ask' || !current.approvalRequestId
        || current.approvalRequestId !== request.approvalRequestId || !authority || !await authority(tx)) {
        return fail('authority')
      }
    }

    const actingUserId = job.startedBy === 'grant' ? service.grantedByUserId : job.approverUserId
    if (!actingUserId) return fail('authority')
    const [endpoint, access, agent] = await Promise.all([
      tx.commsEndpoint.findFirst({ where: { id: current.endpointId, organizationId: current.organizationId,
        teamId: current.teamId }, select: { id: true, organizationId: true, teamId: true, label: true,
        roomChannelId: true, status: true } }),
      tx.commsEndpointAgentAccess.findUnique({ where: { endpointId_agentId: {
        endpointId: current.endpointId, agentId: current.agentId } }, select: { id: true } }),
      tx.agent.findFirst({ where: { id: current.agentId, organizationId: current.organizationId, deletedAt: null },
        select: { id: true } }),
    ])
    if (!endpoint || endpoint.status === 'disconnected' || !access || !agent) return fail('authority')
    // A calendar service books on one account: the person it acts for must be that account's owner.
    if (capability.data.kind === 'calendar' && await tx.commsConnection.count({ where: {
      id: capability.data.accountId, organizationId: current.organizationId, ownerUserId: actingUserId,
      status: 'active' } }) === 0) return fail('authority')
    const billingOrigin = await captureRunBillingOrigin(tx, { organizationId: current.organizationId,
      teamId: current.teamId, grantorUserId: actingUserId })
    if (!billingOrigin) return fail('authority')

    const { threadId, room } = await ensureCommsServiceRequestThread(tx, { requestId: current.id, endpoint,
      agentId: current.agentId, title: `${service.name} · ${current.customerAddress}` })
    const delivery = await recordManagedMailDelivery(tx, { source: CLIENTS_SERVICE_PURPOSE,
      sourceId: access.id, agentId: current.agentId, channelId: room.id, now: new Date(),
      dedupeKey: `service:${current.id}`, payload: { endpointId: endpoint.id, serviceRequestId: current.id, startedBy: job.startedBy,
        actorId: actingUserId, organizationId: current.organizationId, teamId: current.teamId,
        uoaSubject: billingOrigin.uoaIdentity?.subject ?? null } })
    if (!delivery) return fail('authority')
    const kickoff = await tx.message.create({ data: { threadId, role: 'system',
      content: renderClientsServicePrompt({ serviceName: service.name, procedure: service.procedure,
        channelLabel: endpoint.label, input: current.input as CommsServiceInput, capability: capability.data,
        senderAddress: service.identity === 'sender' ? current.customerAddress : null }),
      metadata: { clientsServiceRequestId: current.id } }, select: { id: true } })
    // As the agent, for the person who stands behind this request; never as the customer.
    const actorContext = withActionContext(buildAgentActorContext({
      agentId: current.agentId, channelId: room.id, effectiveUserId: actingUserId,
      organizationId: current.organizationId, projectId: room.projectId, source: CLIENTS_SERVICE_PURPOSE,
      teamId: room.teamId, threadId, ...(billingOrigin.uoaIdentity ? { uoaIdentity: billingOrigin.uoaIdentity } : {}),
    }), { billingOrigin, clientsServiceRequestId: current.id })
    const claim = await claimThreadRunOrPend(tx, { agentId: current.agentId, threadId,
      pending: { actorContext, channelId: room.id, interactive: false, messageId: kickoff.id, replyPlacement: 'channel', ...delivery } })
    const run = claim === 'claimed' ? await startAgentRun(tx, { ...delivery, actorContext, agentId: current.agentId,
      channelId: room.id, messageId: kickoff.id, organizationId: current.organizationId,
      purpose: `Customer service: ${service.name}`, threadId }) : null
    // A pended kickoff binds its run on the run's first read (`loadClientsServiceRun`).
    await tx.commsServiceRequest.update({ where: { id: current.id },
      data: { status: 'running', ...(run ? { runId: run.runId } : {}) } })
    await appendCommsServiceActivity(tx, current, 'running')
    return run ? 'started' : 'pended'
  }).catch((error: unknown) => {
    if (error instanceof CommsSourceAuthorityError && error.status === 'unavailable') {
      throw new QueueRetryAfterError('Customer service authority is temporarily unavailable', 60_000)
    }
    throw error
  })
}
