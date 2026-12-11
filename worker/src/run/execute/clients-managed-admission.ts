import { isDeepStrictEqual } from 'node:util'
import type { PrismaClient } from '@prisma/client'
import { isJsonRecord, QueueRetryAfterError } from '@nessie/runtime'
import { CLIENTS_REPLY_PURPOSE, CLIENTS_SERVICE_PURPOSE, type AuthorizedActionContext } from '@nessie/schemas'
import {
  CommsSourceAuthorityError, prepareCommsServiceApproverAuthority, prepareCommsServiceGrantAuthority,
  type CommsSourceAuthorityDeps,
} from '@nessie/team-admin'
import { isPersonalGuestBookingPurpose, personalGuestBookingKind } from '@nessie/team-admin/personal-guest'
import { captureRunBillingOrigin } from '@nessie/team-admin/run-billing-origin'

import { personalSmsRunAuthorized } from '../../control/personal-sms-run-authority.js'

type ManagedRun = {
  run: { id: string; threadId: string }
  agent: { id: string }
  channel: { id: string; organizationId: string }
}

type Delivery = {
  id: string; source: string | null; payload: unknown; dedupeKey: string | null
  trigger: { managedSourceKey: string | null; guestBookingAllocationId: string | null; guestBookingKind: string | null }
}

export const isClientsManagedSource = (source: string | null | undefined): boolean =>
  source === CLIENTS_REPLY_PURPOSE || source === CLIENTS_SERVICE_PURPOSE
  || isPersonalGuestBookingPurpose(source ?? undefined)

/** Recheck a managed occurrence against the source's own binding and its current human authority. */
export const clientsManagedRunAdmitted = async (
  prisma: PrismaClient, context: ManagedRun, actor: AuthorizedActionContext, delivery: Delivery,
  deps: CommsSourceAuthorityDeps = {},
): Promise<boolean> => {
  const purpose = actor.actionContext.purpose
  const org = context.channel.organizationId
  const teamId = actor.tenant.teamId
  if (actor.actor.actorType !== 'agent' || actor.actor.actorId !== context.agent.id
    || actor.tenant.organizationId !== org || !teamId || purpose !== delivery.source) return false

  const payload = delivery.payload
  // The reply gate checks the exact conversation, current role and owed message.
  if (purpose === CLIENTS_REPLY_PURPOSE) {
    if (!delivery.trigger.managedSourceKey?.startsWith(`${CLIENTS_REPLY_PURPOSE}:`)) return false
    if (!delivery.dedupeKey?.startsWith('answer:')) return true
    const billing = actor.actionContext.billingOrigin
    return isJsonRecord(payload) && Boolean(billing) && payload.actorId === billing?.userId
      && payload.organizationId === org && payload.teamId === teamId
      && payload.uoaSubject === (billing?.uoaIdentity?.subject ?? null)
  }
  const userId = actor.actionContext.effectiveUserId
  if (!isJsonRecord(payload) || !userId || payload.actorId !== userId
    || payload.organizationId !== org || payload.teamId !== teamId
    || payload.uoaSubject !== (actor.actionContext.uoaIdentity?.subject ?? null)) return false

  if (isPersonalGuestBookingPurpose(purpose)) {
    const operation = await prisma.smsOperation.findFirst({ where: { organizationId: org,
      key: delivery.id, kind: personalGuestBookingKind(purpose), input: { path: ['runId'], equals: context.run.id },
    }, select: { input: true } })
    const transportId = purpose === 'personal_sms.booking_request' ? 'receiptId' : 'callId'
    return delivery.dedupeKey === delivery.id && isJsonRecord(operation?.input)
      && typeof payload[transportId] === 'string' && operation.input[transportId] === payload[transportId]
      && operation.input.allocationId === delivery.trigger.guestBookingAllocationId
      && delivery.trigger.guestBookingKind === (purpose === 'personal_sms.booking_request' ? 'sms' : 'voice')
      && operation.input.responderId === payload.responderId
      && await personalSmsRunAuthorized(prisma, {
        actorContext: actor, runId: context.run.id, agentId: context.agent.id, threadId: context.run.threadId,
      })
  }

  const requestId = actor.actionContext.clientsServiceRequestId
  if (!requestId || payload.serviceRequestId !== requestId || delivery.dedupeKey !== `service:${requestId}`) return false
  const request = await prisma.commsServiceRequest.findFirst({ where: { id: requestId,
    organizationId: org, teamId, agentId: context.agent.id, status: 'running',
    OR: [{ runId: context.run.id }, { runId: null }],
  }, include: { service: { include: { endpoint: true } } } })
  if (!request || payload.endpointId !== request.endpointId
    || request.service.pausedAt || request.service.revision !== request.serviceRevision
    || request.service.endpoint.status === 'disconnected') return false
  const access = await prisma.commsEndpointAgentAccess.findUnique({ where: {
    endpointId_agentId: { endpointId: request.endpointId, agentId: context.agent.id },
  }, select: { id: true } })
  if (!access || delivery.trigger.managedSourceKey !== `clients.service:${access.id}`) return false
  const standingGrant = payload.startedBy === 'grant' && request.service.approval === 'automatic'
    && request.service.grantedByUserId === userId
  const approved = payload.startedBy === 'approval' && request.service.approval === 'ask'
    && request.approvalRequestId
  if (!standingGrant && !approved) return false
  try {
    const billing = await captureRunBillingOrigin(prisma, { organizationId: org, teamId, grantorUserId: userId })
    if (!billing || !isDeepStrictEqual(actor.actionContext.billingOrigin, billing)
      || !isDeepStrictEqual(actor.actionContext.uoaIdentity, billing.uoaIdentity)) return false
    if (approved) {
      const approval = await prepareCommsServiceApproverAuthority(prisma, {
        organizationId: org, teamId, endpointId: request.endpointId, serviceGrantorId: request.service.grantedByUserId,
        approvalRequestId: approved, approverUserId: userId,
      }, deps)
      return approval !== null && await approval(prisma)
    }
    const grant = await prepareCommsServiceGrantAuthority(prisma, { organizationId: org,
      serviceId: request.serviceId, revision: request.serviceRevision }, deps)
    return await grant(prisma)
  } catch (error) {
    if (!(error instanceof CommsSourceAuthorityError)) throw error
    if (error.status === 'unavailable') throw new QueueRetryAfterError('Customer service authority unavailable', 60_000)
    return false
  }
}