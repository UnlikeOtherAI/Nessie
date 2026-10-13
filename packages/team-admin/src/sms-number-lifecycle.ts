import { stableStringify } from '@nessie/db'
import { z } from 'zod'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import { SmsDomainError, lockSmsNumber, ownSmsNumber, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { dispatchSmsReleaseOperation, reconcileSmsReleaseOperation } from './sms-release-operation.js'
import { smsReadNumberRouting } from './sms-provider-numbers.js'
import { smsReadServiceMembership, smsReadMessagingService } from './sms-provider-messaging.js'
import { requireSmsAcquisitionApproval } from './sms-number-acquisition.js'

/** Pausing is local and immediately fences pending dispatches; it is not release. */
export const pauseSmsNumber = async (deps: SmsDomainDeps, actor: SmsActor, input: {
  numberId: string; revision: number; paused: boolean
}) => {
  let verifiedReady = false
  let verifiedRouting = false
  if (!input.paused) {
    await requireSmsAdmin(deps.prisma, actor)
    const number = await ownSmsNumber(deps.prisma, actor, input.numberId)
    if (!number.providerSid || !number.serviceSid || number.accountSid !== deps.provider.config.accountSid) {
      throw new SmsDomainError('NUMBER_UNAVAILABLE')
    }
    const allocation = await deps.prisma.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null } })
    if (!allocation) throw new SmsDomainError('TEAM_REQUIRED')
    const routing = await smsReadNumberRouting(deps.provider, number.providerSid)
    const membership = await smsReadServiceMembership(deps.provider, number.serviceSid, number.providerSid)
    const service = await smsReadMessagingService(deps.provider, number.serviceSid)
    verifiedRouting = routing.sms_url === `${deps.publicInboundUrl}?allocation=${allocation.id}` &&
      routing.sms_method === 'POST'
      && membership.phone_number === number.number && routing.phone_number === number.number
      && service.use_inbound_webhook_on_number && service.smart_encoding === number.smartEncoding
      && service.validity_period === number.validityPeriod
    verifiedReady = verifiedRouting && (await deps.verifySenderReadiness?.({
        numberId: number.id, country: number.country, providerSid: number.providerSid, serviceSid: number.serviceSid,
      }) ?? false)
    await requireSmsAcquisitionApproval(deps, actor, number.applicationId)
  }
  return deps.prisma.$transaction(async (tx) => {
  await requireSmsAdmin(tx, actor)
  await lockSmsNumber(tx, input.numberId)
  const number = await ownSmsNumber(tx, actor, input.numberId)
  if (number.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
  if (['released', 'suspended', 'unacquired'].includes(number.status) || !number.providerSid) {
    throw new SmsDomainError('NUMBER_UNAVAILABLE')
  }
  const status = input.paused ? 'paused' : verifiedReady ? 'active' : 'setup'
  const allocation = await tx.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null } })
  if (allocation) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
    await advanceCommsEndpointFences(tx, allocation.endpointId)
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: {
      status: status === 'active' ? 'active' : 'read_only',
    } })
  }
  const updated = await tx.smsNumber.update({ where: { id: number.id }, data: { status, revision: { increment: 1 },
    ...(!input.paused ? { registrationReady: verifiedReady, routingReady: verifiedRouting } : {}),
  } })
  await smsAudit(tx, actor, input.paused ? 'number.pause' : 'number.resume', number.id)
  return updated
  })
}

const Release = z.object({ numberId: z.string().uuid(), revision: z.number().int().nonnegative(),
  idempotencyKey: z.string().uuid() }).strict()

/** Release is claimed and fencing is committed before the destructive provider call. */
export const releaseSmsNumber = async (deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Release>) => {
  const input = Release.parse(raw)
  if (!deps.endNumberBilling) throw new SmsDomainError('BILLING_UNAVAILABLE', 503)
  const claimed = await deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await lockSmsNumber(tx, input.numberId)
    const previous = await tx.smsOperation.findUnique({
      where: { organizationId_key: { organizationId: actor.organizationId, key: input.idempotencyKey } },
    })
    if (previous) {
      if (previous.kind !== 'release' || stableStringify(previous.input) !== stableStringify(input)) {
        throw new SmsDomainError('OPERATION_KEY_REUSED')
      }
      return { operation: previous, providerSid: null }
    }
    const number = await ownSmsNumber(tx, actor, input.numberId)
    if (number.accountSid !== deps.provider.config.accountSid) throw new SmsDomainError('PROVIDER_ACCOUNT_CHANGED')
    if (number.revision !== input.revision) throw new SmsDomainError('REVISION_CHANGED')
    if (!number.providerSid || number.status === 'released' || number.status === 'suspended') {
      throw new SmsDomainError('NUMBER_UNAVAILABLE')
    }
    const allocation = await tx.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null } })
    if (allocation) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
      await advanceCommsEndpointFences(tx, allocation.endpointId)
      await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'read_only' } })
    }
    await tx.smsNumber.update({ where: { id: number.id }, data: { status: 'suspended', revision: { increment: 1 } } })
    const operation = await tx.smsOperation.create({ data: {
      organizationId: actor.organizationId, actorUserId: actor.userId, numberId: number.id,
      key: input.idempotencyKey, kind: 'release', state: 'dispatching', input,
    } })
    await smsAudit(tx, actor, 'number.release.claim', number.id)
    return { operation, providerSid: number.providerSid }
  })
  if (!claimed.providerSid) return { id: input.numberId, operationId: claimed.operation.id,
    state: claimed.operation.state }
  const state = await dispatchSmsReleaseOperation({ ...deps,
    audit: (tx, action, numberId) => smsAudit(tx, actor, action, numberId),
  }, { numberId: input.numberId, operationId: claimed.operation.id, providerSid: claimed.providerSid })
  return { id: input.numberId, operationId: claimed.operation.id, state }
}

/** The human route and commercial worker use the same exact provider reconciliation. */
export const reconcileSmsRelease = async (deps: SmsDomainDeps, actor: SmsActor, operationId: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  return reconcileSmsReleaseOperation({ ...deps,
    audit: (tx, action, numberId) => smsAudit(tx, actor, action, numberId),
  }, actor.organizationId, operationId)
}
