import { z } from 'zod'
import { stableStringify } from '@nessie/db'
import { SmsDomainError, lockSmsNumber, ownSmsNumber, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { SmsProviderError } from './sms-provider-request.js'
import { smsConfigureNumber, smsReadNumberRouting } from './sms-provider-numbers.js'
import { smsCreateMessagingService, smsFindMessagingService, smsAddServiceNumber, smsReadServiceMembership,
  smsUpdateService, smsReadMessagingService } from './sms-provider-messaging.js'
import { requireSmsAcquisitionApproval } from './sms-number-acquisition.js'

const Input = z.object({ numberId: z.string().uuid(), revision: z.number().int().nonnegative(),
  idempotencyKey: z.string().uuid() }).strict()
const inboundUrl = (deps: SmsDomainDeps, allocationId: string) => `${deps.publicInboundUrl}?allocation=${allocationId}`
export const configureSmsNumberRouting = async (deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Input>) => {
  const input = Input.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const number = await ownSmsNumber(deps.prisma, actor, input.numberId)
  await requireSmsAcquisitionApproval(deps, actor, number.applicationId)
  const claim = await deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await lockSmsNumber(tx, input.numberId)
    const prior = await tx.smsOperation.findUnique({ where: {
      organizationId_key: { organizationId: actor.organizationId, key: input.idempotencyKey } } })
    if (prior) {
      if (prior.kind !== 'routing' || stableStringify(prior.input) !== stableStringify(
        input)) throw new SmsDomainError('OPERATION_KEY_REUSED')
      return { operation: prior, execute: false, number, allocation: null }
    }
    const current = await ownSmsNumber(tx, actor, input.numberId)
    if (current.revision !== input.revision || !current.providerSid || ['released', 'suspended',
      'unacquired'].includes(current.status)) {
      throw new SmsDomainError('NUMBER_UNAVAILABLE')
    }
    if (await tx.smsOperation.count({ where: { numberId: current.id, kind: 'routing',
      state: { in: ['dispatching', 'uncertain'] } } })) throw new SmsDomainError('ROUTING_PENDING')
    const allocation = await tx.smsAllocation.findFirst({ where: { numberId: current.id, endedAt: null } })
    if (!allocation) throw new SmsDomainError('TEAM_REQUIRED')
    const operation = await tx.smsOperation.create({ data: { organizationId: actor.organizationId,
      actorUserId: actor.userId, numberId: current.id, key: input.idempotencyKey, kind: 'routing',
        state: 'dispatching', input } })
    await tx.smsNumber.update({ where: { id: current.id }, data: { routingReady: false, status: 'setup' } })
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'read_only' } })
    return { operation, execute: true, number: current, allocation }
  })
  if (!claim.execute || !claim.allocation) return { state: claim.operation.state }
  const url = inboundUrl(deps, claim.allocation.id)
  let serviceSid = claim.number.serviceSid
  try {
    if (!serviceSid) {
      serviceSid = await smsCreateMessagingService(deps.provider, { name: `Nessie ${claim.operation.id}`,
        inboundUrl: url, statusCallback: deps.publicStatusUrl })
      await deps.prisma.smsNumber.update({ where: { id: input.numberId }, data: { serviceSid } })
      await smsAddServiceNumber(deps.provider, serviceSid, claim.number.providerSid!)
    }
    await smsUpdateService(deps.provider, serviceSid, { smartEncoding: claim.number.smartEncoding,
      validityPeriod: claim.number.validityPeriod })
    await smsConfigureNumber(deps.provider, claim.number.providerSid!, url)
    return await reconcileSmsNumberRouting(deps, actor, claim.operation.id)
  } catch (error) {
    await deps.prisma.smsOperation.updateMany({ where: { id: claim.operation.id, state: { not: 'succeeded' } },
      data: { state: !serviceSid && error instanceof SmsProviderError && !error.uncertain ? 'failed' : 'uncertain',
        errorCode: error instanceof SmsProviderError ? error.code : 'ROUTING_UNAVAILABLE' } })
    throw new SmsDomainError('ROUTING_UNCERTAIN')
  }
}

/** Resume proven subresources of this exact operation; service creation itself is never replayed. */
export const resumeSmsNumberRouting = async (deps: SmsDomainDeps, actor: SmsActor, operationId: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  const operation = await deps.prisma.smsOperation.findFirst({ where: { id: operationId,
    organizationId: actor.organizationId, kind: 'routing' }, include: { number: { include: {
      allocations: { where: { endedAt: null } },
    } } } })
  const number = operation?.number, allocation = number?.allocations[0]
  if (!operation || !number?.providerSid || !allocation) throw new SmsDomainError('NOT_FOUND', 404)
  if (operation.state === 'succeeded') return { state: 'succeeded' }
  if (['released', 'suspended', 'unacquired'].includes(number.status)) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  const services = number.serviceSid ? [] : await smsFindMessagingService(deps.provider, `Nessie ${operation.id}`)
  const serviceSid = number.serviceSid ?? (services.length === 1 ? services[0]!.sid : null)
  if (!serviceSid) throw new SmsDomainError('ROUTING_UNCERTAIN')
  await smsReadMessagingService(deps.provider, serviceSid)
  await deps.prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, number.id)
    const current = await ownSmsNumber(tx, actor, number.id)
    if (current.revision !== number.revision || ['released', 'suspended', 'unacquired'].includes(current.status)) {
      throw new SmsDomainError('NUMBER_CHANGED')
    }
    await tx.smsNumber.update({ where: { id: number.id }, data: { serviceSid } })
  })
  try {
    await smsReadServiceMembership(deps.provider, serviceSid, number.providerSid)
  } catch (error) {
    if (!(error instanceof SmsProviderError) || error.code !== 'TWILIO_20404') throw error
    // Membership is unique for the proven PN SID; a lost response is resolved by this read.
    await smsAddServiceNumber(deps.provider, serviceSid, number.providerSid)
  }
  const service = await smsReadMessagingService(deps.provider, serviceSid)
  if (!service.use_inbound_webhook_on_number || service.smart_encoding !== number.smartEncoding
    || service.validity_period !== number.validityPeriod) {
    await smsUpdateService(deps.provider, serviceSid, { smartEncoding: number.smartEncoding,
      validityPeriod: number.validityPeriod })
  }
  const routing = await smsReadNumberRouting(deps.provider, number.providerSid)
  if (routing.sms_url !== inboundUrl(deps, allocation.id) || routing.sms_method !== 'POST') {
    await smsConfigureNumber(deps.provider, number.providerSid, inboundUrl(deps, allocation.id))
  }
  return reconcileSmsNumberRouting(deps, actor, operationId)
}

/** Read every persisted dependency; never create a second service after an uncertain response. */
export const reconcileSmsNumberRouting = async (deps: SmsDomainDeps, actor: SmsActor, operationId: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  const operation = await deps.prisma.smsOperation.findFirst({ where: { id: operationId,
    organizationId: actor.organizationId, kind: 'routing' }, include: { number: { include: {
      allocations: { where: { endedAt: null } },
    } } } })
  const number = operation?.number, allocation = number?.allocations[0]
  if (!operation || !number?.providerSid || !allocation) throw new SmsDomainError('NOT_FOUND', 404)
  if (operation.state === 'succeeded') return { state: 'succeeded' }
  const services = await smsFindMessagingService(deps.provider, `Nessie ${operation.id}`)
  const serviceSid = number.serviceSid ?? (services.length === 1 ? services[0]!.sid : null)
  if (!serviceSid) throw new SmsDomainError('ROUTING_UNCERTAIN')
  const service = await smsReadMessagingService(deps.provider, serviceSid)
  if (!service.use_inbound_webhook_on_number || service.smart_encoding !== number.smartEncoding
    || service.validity_period !== number.validityPeriod) throw new SmsDomainError('ROUTING_UNCERTAIN')
  const membership = await smsReadServiceMembership(deps.provider, serviceSid, number.providerSid)
  const routing = await smsReadNumberRouting(deps.provider, number.providerSid)
  if (membership.phone_number !== number.number || routing.phone_number !== number.number
    || routing.sms_url !== inboundUrl(deps, allocation.id) ||
      routing.sms_method !== 'POST') throw new SmsDomainError('ROUTING_UNCERTAIN')
  await requireSmsAcquisitionApproval(deps, actor, number.applicationId)
  const registrationReady = await deps.verifySenderReadiness?.({ numberId: number.id, country: number.country,
    providerSid: number.providerSid, serviceSid }) ?? false
  return deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await lockSmsNumber(tx, number.id)
    const current = await ownSmsNumber(tx, actor, number.id)
    const active = await tx.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null } })
    if (current.revision !== number.revision || ['released', 'suspended', 'unacquired'].includes(current.status)
      || active?.id !== allocation.id) throw new SmsDomainError('NUMBER_CHANGED')
    await tx.smsNumber.update({ where: { id: number.id }, data: { serviceSid, routingReady: true,
      registrationReady, status: registrationReady ? 'active' : 'setup', revision: { increment: 1 } } })
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: {
      status: registrationReady ? 'active' : 'read_only' } })
    await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'succeeded', errorCode: null } })
    await smsAudit(tx, actor, 'number.routing', number.id)
    return { state: 'succeeded' }
  })
}
