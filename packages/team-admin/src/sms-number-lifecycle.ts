import { z } from 'zod'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import { SmsDomainError, lockSmsNumber, ownSmsNumber, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { requireSmsNumberOperationTeam } from './sms-domain.js'
import { SmsProviderError } from './sms-provider-request.js'
import { smsReleaseNumber, smsReadOwnedNumber } from './sms-provider-numbers.js'
import { smsReadNumberRouting } from './sms-provider-numbers.js'
import { smsReadServiceMembership, smsReadMessagingService } from './sms-provider-messaging.js'
import { requireSmsAcquisitionApproval } from './sms-number-acquisition.js'
import { retireSmsPrepaidAuthority } from './sms-prepaid-retirement.js'

/** Pausing is local and immediately fences pending dispatches; it is not release. */
export const pauseSmsNumber = async (deps: SmsDomainDeps, actor: SmsActor, input: {
  numberId: string; revision: number; paused: boolean
}) => {
  let verifiedReady = false
  let verifiedRouting = false
  if (!input.paused) {
    await requireSmsAdmin(deps.prisma, actor)
    const number = await ownSmsNumber(deps.prisma, actor, input.numberId)
    if (!number.providerSid || number.accountSid !== deps.provider.config.accountSid) {
      throw new SmsDomainError('NUMBER_UNAVAILABLE')
    }
    const allocation = await deps.prisma.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null } })
    if (!allocation) throw new SmsDomainError('TEAM_REQUIRED')
    if (number.smsCapable) {
      if (!number.serviceSid) throw new SmsDomainError('NUMBER_UNAVAILABLE')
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
    }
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
  const status = input.paused ? 'paused' : (!number.smsCapable || verifiedReady) ? 'active' : 'setup'
  const allocation = await tx.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null } })
  if (allocation) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
    await advanceCommsEndpointFences(tx, allocation.endpointId)
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: {
      status: !number.smsCapable ? 'disconnected' : status === 'active' ? 'active' : 'read_only',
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
const ReleaseRecord = Release.extend({ allocationId: z.string().uuid().nullable().optional() })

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
      await requireSmsNumberOperationTeam(tx, actor, previous)
      const recorded = previous.kind === 'release' ? ReleaseRecord.safeParse(previous.input) : null
      if (!recorded?.success || recorded.data.numberId !== input.numberId
        || recorded.data.revision !== input.revision || recorded.data.idempotencyKey !== input.idempotencyKey) {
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
      await retireSmsPrepaidAuthority(tx, number.id, allocation.id, true)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
      await advanceCommsEndpointFences(tx, allocation.endpointId)
      await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: number.smsCapable ? 'read_only' : 'disconnected' } })
    }
    await tx.smsNumber.update({ where: { id: number.id }, data: { status: 'suspended', revision: { increment: 1 } } })
    const operation = await tx.smsOperation.create({ data: {
      organizationId: actor.organizationId, actorUserId: actor.userId, numberId: number.id,
      key: input.idempotencyKey, kind: 'release', state: 'dispatching',
      input: { ...input, allocationId: allocation?.id ?? null },
    } })
    await smsAudit(tx, actor, 'number.release.claim', number.id)
    return { operation, providerSid: number.providerSid }
  })
  if (!claimed.providerSid) return { id: input.numberId, operationId: claimed.operation.id,
    state: claimed.operation.state }
  try {
    await smsReleaseNumber(deps.provider, claimed.providerSid)
  } catch (error) {
    const uncertain = !(error instanceof SmsProviderError) || error.uncertain
    await deps.prisma.$transaction(async (tx) => {
      await lockSmsNumber(tx, input.numberId)
      const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: claimed.operation.id },
        include: { number: true } })
      if (current.state === 'succeeded' || current.number?.status === 'released') return
      await tx.smsOperation.update({ where: { id: current.id }, data: {
        state: uncertain ? 'uncertain' : 'failed',
          errorCode: error instanceof SmsProviderError ? error.code : 'PROVIDER_UNAVAILABLE',
      } })
      if (!uncertain) await tx.smsNumber.update({ where: { id: input.numberId }, data: { status: 'paused' } })
    })
    const persisted = await deps.prisma.smsOperation.findUniqueOrThrow({ where: { id: claimed.operation.id } })
    return { id: input.numberId, operationId: claimed.operation.id, state: persisted.state }
  }
  await deps.prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, input.numberId)
    await tx.smsNumber.update({ where: { id: input.numberId }, data: { status: 'released', routingReady: false } })
    await tx.smsOperation.update({ where: { id: claimed.operation.id }, data: { state: 'released_billing_pending' } })
    const allocation = await tx.smsAllocation.findFirst({ where: { numberId: input.numberId, endedAt: null } })
    if (allocation) await tx.smsAllocation.update({ where: { id: allocation.id }, data: { endedAt: new Date() } })
    await smsAudit(tx, actor, 'number.release', input.numberId)
  })
  await endReleasedSmsBilling(deps, input.numberId, claimed.operation.id)
  return { id: input.numberId, operationId: claimed.operation.id, state: 'succeeded' }
}

/** Local release proof is durable before cancellation, so outages can recover without another DELETE. */
const endReleasedSmsBilling = async (deps: SmsDomainDeps, numberId: string, releaseOperationId: string) => {
  if (!deps.endNumberBilling) throw new SmsDomainError('BILLING_UNAVAILABLE', 503)
  const acquisition = await deps.prisma.smsOperation.findFirst({ where: {
    numberId, kind: 'acquire', state: 'succeeded',
  } })
  if (!acquisition) throw new SmsDomainError('BILLING_RESOURCE_UNAVAILABLE', 503)
  await deps.endNumberBilling(acquisition.id, 'released')
  await deps.prisma.smsOperation.update({ where: { id: releaseOperationId }, data: { state: 'succeeded' } })
}

/** A crashed DELETE is reconciled by exact provider SID. No second DELETE is issued. */
export const reconcileSmsRelease = async (deps: SmsDomainDeps, actor: SmsActor, operationId: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  const operation = await deps.prisma.smsOperation.findFirst({ where: {
    id: operationId, organizationId: actor.organizationId, kind: 'release',
  }, include: { number: true } })
  if (!operation?.number?.providerSid) throw new SmsDomainError('NOT_FOUND', 404)
  await requireSmsNumberOperationTeam(deps.prisma, actor, operation)
  if (operation.number.accountSid !== deps.provider.config.accountSid) throw new SmsDomainError(
    'PROVIDER_ACCOUNT_CHANGED')
  if (operation.state === 'succeeded') return 'succeeded'
  if (operation.number.status === 'released') {
    await endReleasedSmsBilling(deps, operation.numberId!, operation.id)
    return 'succeeded'
  }
  const providerNumber = await smsReadOwnedNumber(deps.provider, operation.number.providerSid)
  const reconciled = await deps.prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, operation.numberId!)
    const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: operation.id }, include: { number: true } })
    await requireSmsNumberOperationTeam(tx, actor, current)
    if (current.state === 'succeeded' || current.number?.status === 'released') return 'succeeded'
    if (current.state !== operation.state || current.number?.revision !== operation.number!.revision) {
      throw new SmsDomainError('OPERATION_CHANGED')
    }
    // Presence cannot disprove an in-flight DELETE. Only its definitive response can unfence the number.
    if (providerNumber) return current.state
    await tx.smsNumber.update({ where: { id: operation.numberId! }, data: {
      status: 'released', routingReady: false,
      revision: { increment: 1 },
    } })
    await tx.smsOperation.update({ where: { id: operation.id }, data: {
      state: 'released_billing_pending', errorCode: null,
    } })
    if (!providerNumber) await tx.smsAllocation.updateMany({
      where: { numberId: operation.numberId!, endedAt: null }, data: { endedAt: new Date() },
    })
    await smsAudit(tx, actor, 'number.release.reconcile', operation.numberId!)
    return 'succeeded'
  })
  if (reconciled === 'succeeded') await endReleasedSmsBilling(deps, operation.numberId!, operation.id)
  return reconciled
}
