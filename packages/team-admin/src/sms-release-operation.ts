import type { Prisma, PrismaClient } from '@prisma/client'
import { SmsDomainError, lockSmsNumber } from './sms-domain.js'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import { retireSmsPrepaidAuthority } from './sms-prepaid-retirement.js'
import { smsReadOwnedNumber, smsReleaseNumber } from './sms-provider-numbers.js'
import { SmsProviderError, type SmsProviderContext } from './sms-provider-request.js'

export type SmsReleaseOperationDeps = {
  prisma: PrismaClient; provider: SmsProviderContext
  endNumberBilling?: (resourceId: string, reason: 'released' | 'acquisition_unavailable') => Promise<void>
  audit: (tx: Prisma.TransactionClient, action: string, numberId: string) => Promise<unknown>
  /** Exact authority-bound resource for background release; never another acquisition on the same number. */
  billingResourceId?: string
  readNumber?: typeof smsReadOwnedNumber; releaseNumber?: typeof smsReleaseNumber
  /** Failure here proves no provider egress. Never interpreted as an uncertain DELETE. */
  beforeDispatch?: () => Promise<void>
  restoreDefiniteFailure?: (tx: Prisma.TransactionClient, numberId: string) => Promise<void>
}

export const endReleasedSmsBilling = async (
  deps: SmsReleaseOperationDeps, numberId: string, operationId: string,
): Promise<void> => {
  if (!deps.endNumberBilling) throw new SmsDomainError('BILLING_UNAVAILABLE', 503)
  const acquisition = await deps.prisma.smsOperation.findFirst({ where: {
    numberId, kind: 'acquire', state: 'succeeded', ...(deps.billingResourceId ? { id: deps.billingResourceId } : {}),
  } })
  if (!acquisition) throw new SmsDomainError('BILLING_RESOURCE_UNAVAILABLE', 503)
  await deps.endNumberBilling(acquisition.id, 'released')
  await deps.prisma.smsOperation.update({ where: { id: operationId }, data: { state: 'succeeded' } })
}

/** One proof commit for every release entry point, including recovery of a lost success response. */
const recordReleased = async (
  deps: SmsReleaseOperationDeps, tx: Prisma.TransactionClient, numberId: string, operationId: string,
): Promise<void> => {
  const allocation = await tx.smsAllocation.findFirst({ where: { numberId, endedAt: null } })
  if (allocation) {
    await retireSmsPrepaidAuthority(tx, numberId, allocation.id, true)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
    await advanceCommsEndpointFences(tx, allocation.endpointId)
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'read_only' } })
    await tx.smsAllocation.update({ where: { id: allocation.id }, data: { endedAt: new Date() } })
  }
  await tx.smsNumber.update({ where: { id: numberId }, data: {
    status: 'released', routingReady: false, revision: { increment: 1 },
  } })
  await tx.smsOperation.update({ where: { id: operationId }, data: { state: 'released_billing_pending', errorCode: null } })
  await deps.audit(tx, 'number.release', numberId)
}

/** A durable claim/fence precedes egress. Unknown provider outcome retains that fence. */
export const dispatchSmsReleaseOperation = async (
  deps: SmsReleaseOperationDeps, input: { numberId: string; operationId: string; providerSid: string },
): Promise<string> => {
  let dispatched = false
  try {
    await deps.beforeDispatch?.()
    dispatched = true
    await (deps.releaseNumber ?? smsReleaseNumber)(deps.provider, input.providerSid)
  } catch (error) {
    const uncertain = dispatched && (!(error instanceof SmsProviderError) || error.uncertain)
    await deps.prisma.$transaction(async tx => {
      await lockSmsNumber(tx, input.numberId)
      const current = await tx.smsOperation.findUniqueOrThrow({
        where: { id: input.operationId }, include: { number: true },
      })
      if (current.state === 'succeeded' || current.number?.status === 'released') return
      await tx.smsOperation.update({ where: { id: current.id }, data: {
        state: uncertain ? 'uncertain' : 'failed',
        errorCode: error instanceof SmsProviderError ? error.code : dispatched ? 'PROVIDER_UNAVAILABLE' : 'NO_PROVIDER_DISPATCH',
      } })
      if (!uncertain) {
        if (deps.restoreDefiniteFailure) await deps.restoreDefiniteFailure(tx, input.numberId)
        else await tx.smsNumber.update({ where: { id: input.numberId }, data: { status: 'paused' } })
      }
      await deps.audit(tx, uncertain ? 'number.release.uncertain' : 'number.release.refused', input.numberId)
    })
    return (await deps.prisma.smsOperation.findUniqueOrThrow({ where: { id: input.operationId } })).state
  }
  await deps.prisma.$transaction(async tx => {
    await lockSmsNumber(tx, input.numberId)
    await recordReleased(deps, tx, input.numberId, input.operationId)
  })
  await endReleasedSmsBilling(deps, input.numberId, input.operationId)
  return 'succeeded'
}

/** Presence cannot disprove an in-flight DELETE; only definitive response or exact absence can settle it. */
export const reconcileSmsReleaseOperation = async (
  deps: SmsReleaseOperationDeps, organizationId: string, operationId: string,
): Promise<string> => {
  const operation = await deps.prisma.smsOperation.findFirst({ where: {
    id: operationId, organizationId, kind: 'release',
  }, include: { number: true } })
  if (!operation?.number?.providerSid) throw new SmsDomainError('NOT_FOUND', 404)
  if (operation.number.accountSid !== deps.provider.config.accountSid) throw new SmsDomainError('PROVIDER_ACCOUNT_CHANGED')
  if (operation.state === 'succeeded') return 'succeeded'
  if (operation.number.status === 'released' || operation.state === 'released_billing_pending') {
    await endReleasedSmsBilling(deps, operation.numberId!, operation.id)
    return 'succeeded'
  }
  const providerNumber = await (deps.readNumber ?? smsReadOwnedNumber)(deps.provider, operation.number.providerSid)
  if (providerNumber && providerNumber.phone_number !== operation.number.number) throw new SmsDomainError('PROVIDER_BINDING_CHANGED')
  const state = await deps.prisma.$transaction(async tx => {
    await lockSmsNumber(tx, operation.numberId!)
    const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: operation.id }, include: { number: true } })
    if (current.state === 'succeeded' || current.number?.status === 'released') return 'succeeded'
    if (current.state !== operation.state || current.number?.revision !== operation.number!.revision) {
      throw new SmsDomainError('OPERATION_CHANGED')
    }
    if (providerNumber) {
      await tx.smsOperation.update({ where: { id: current.id }, data: { updatedAt: new Date() } })
      return current.state
    }
    await recordReleased(deps, tx, operation.numberId!, operation.id)
    return 'succeeded'
  })
  if (state === 'succeeded') await endReleasedSmsBilling(deps, operation.numberId!, operation.id)
  return state
}
