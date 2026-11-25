import { z } from 'zod'
import { stableStringify } from '@nessie/db'
import { SmsDomainError, lockSmsNumber, ownSmsNumber, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { requireSmsNumberOperationTeam } from './sms-domain.js'
import { configureSmsNumberRegion } from './sms-provider-region.js'
import { SmsProviderError } from './sms-provider-request.js'
import { smsConfigureNumber, smsReadNumberRouting } from './sms-provider-numbers.js'
import { smsCreateMessagingService, smsFindMessagingService, smsAddServiceNumber, smsReadServiceMembership,
  smsUpdateService, smsReadMessagingService, smsListServiceNumbers } from './sms-provider-messaging.js'
import { requireSmsAcquisitionApproval } from './sms-number-acquisition.js'

const Input = z.object({ numberId: z.string().uuid(), revision: z.number().int().nonnegative(),
  idempotencyKey: z.string().uuid(), settings: z.object({ smartEncoding: z.boolean(),
    validityPeriod: z.number().int().min(1).max(36000) }).strict().optional() }).strict()
const inboundUrl = (deps: SmsDomainDeps, allocationId: string) => `${deps.publicInboundUrl}?allocation=${allocationId}`
const continueRouting = async (deps: SmsDomainDeps, actor: SmsActor,
  numberId: string, revision: number, allocationId: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  const number = await ownSmsNumber(deps.prisma, actor, numberId)
  const current = await deps.prisma.smsAllocation.findFirst({ where: { numberId, endedAt: null } })
  if (number.accountSid !== deps.provider.config.accountSid || number.revision !== revision
    || ['released', 'suspended', 'unacquired'].includes(number.status) || current?.id !== allocationId) {
    throw new SmsDomainError('NUMBER_CHANGED')
  }
}
export const configureSmsNumberRouting = async (deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Input>) => {
  const input = Input.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const number = await ownSmsNumber(deps.prisma, actor, input.numberId)
  if (number.smsCapable === false) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  if (number.accountSid !== deps.provider.config.accountSid) throw new SmsDomainError('NUMBER_PROVIDER_MISMATCH')
  await requireSmsAcquisitionApproval(deps, actor, number.applicationId)
  if (input.settings && number.serviceSid) {
    const members = await smsListServiceNumbers(deps.provider, number.serviceSid)
    if (members.length !== 1 || members[0]!.sid !== number.providerSid) {
      throw new SmsDomainError('SHARED_SERVICE_SETTINGS_UNSUPPORTED')
    }
  }
  const claim = await deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await lockSmsNumber(tx, input.numberId)
    const prior = await tx.smsOperation.findUnique({ where: {
      organizationId_key: { organizationId: actor.organizationId, key: input.idempotencyKey } } })
    if (prior) {
      await requireSmsNumberOperationTeam(tx, actor, prior)
      if (prior.kind !== 'routing' || stableStringify(prior.input) !== stableStringify(
        input)) throw new SmsDomainError('OPERATION_KEY_REUSED')
      return { operation: prior, execute: false, number, allocation: null }
    }
    const current = await ownSmsNumber(tx, actor, input.numberId)
    if (input.settings && !current.serviceSid) throw new SmsDomainError('SERVICE_REQUIRED')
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
    await tx.smsNumber.update({ where: { id: current.id }, data: {
      routingReady: false, status: current.status === 'paused' ? 'paused' : 'setup', ...input.settings,
    } })
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'read_only' } })
    return { operation, execute: true, number: { ...current, ...input.settings }, allocation }
  })
  if (!claim.execute || !claim.allocation) return { id: input.numberId, operationId: claim.operation.id,
    state: claim.operation.state }
  const url = inboundUrl(deps, claim.allocation.id)
  let serviceSid = claim.number.serviceSid
  let serviceCreateAttempted = false
  try {
    await continueRouting(deps, actor, claim.number.id, claim.number.revision, claim.allocation.id)
    await configureSmsNumberRegion(deps.provider, claim.number.number, Boolean(serviceSid))
    if (!serviceSid) {
      await continueRouting(deps, actor, claim.number.id, claim.number.revision, claim.allocation.id)
      serviceCreateAttempted = true
      serviceSid = await smsCreateMessagingService(deps.provider, { name: `Nessie ${claim.operation.id}`,
        inboundUrl: url, statusCallback: deps.publicStatusUrl })
      await deps.prisma.smsNumber.update({ where: { id: input.numberId }, data: { serviceSid } })
      await continueRouting(deps, actor, claim.number.id, claim.number.revision, claim.allocation.id)
      await smsAddServiceNumber(deps.provider, serviceSid, claim.number.providerSid!)
    }
    await continueRouting(deps, actor, claim.number.id, claim.number.revision, claim.allocation.id)
    await smsUpdateService(deps.provider, serviceSid, { smartEncoding: claim.number.smartEncoding,
      validityPeriod: claim.number.validityPeriod })
    await continueRouting(deps, actor, claim.number.id, claim.number.revision, claim.allocation.id)
    await smsConfigureNumber(deps.provider, claim.number.providerSid!, url)
    return { id: input.numberId, operationId: claim.operation.id,
      ...await reconcileSmsNumberRouting(deps, actor, claim.operation.id) }
  } catch (error) {
    // Setting the region is idempotent and read back on a fresh routing attempt. Only a service
    // create may have produced an unknown resource; never strand a pre-service region timeout.
    const state = !serviceSid && (!serviceCreateAttempted
      || error instanceof SmsProviderError && !error.uncertain) ? 'failed' : 'uncertain'
    await deps.prisma.smsOperation.updateMany({ where: { id: claim.operation.id, state: { not: 'succeeded' } },
      data: { state,
        errorCode: error instanceof SmsProviderError ? error.code : 'ROUTING_UNAVAILABLE' } })
    return { id: input.numberId, operationId: claim.operation.id, state }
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
  await requireSmsNumberOperationTeam(deps.prisma, actor, operation)
  if (number.smsCapable === false) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  if (number.accountSid !== deps.provider.config.accountSid) throw new SmsDomainError('NUMBER_PROVIDER_MISMATCH')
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
    await continueRouting(deps, actor, number.id, number.revision, allocation.id)
    await smsAddServiceNumber(deps.provider, serviceSid, number.providerSid)
  }
  const service = await smsReadMessagingService(deps.provider, serviceSid)
  if (!service.use_inbound_webhook_on_number || service.smart_encoding !== number.smartEncoding
    || service.validity_period !== number.validityPeriod) {
    if (Input.parse(operation.input).settings) {
      const members = await smsListServiceNumbers(deps.provider, serviceSid)
      if (members.length !== 1 || members[0]!.sid !== number.providerSid) {
        throw new SmsDomainError('SHARED_SERVICE_SETTINGS_UNSUPPORTED')
      }
    }
    await continueRouting(deps, actor, number.id, number.revision, allocation.id)
    await smsUpdateService(deps.provider, serviceSid, { smartEncoding: number.smartEncoding,
      validityPeriod: number.validityPeriod })
  }
  const routing = await smsReadNumberRouting(deps.provider, number.providerSid)
  if (routing.sms_url !== inboundUrl(deps, allocation.id) || routing.sms_method !== 'POST') {
    await continueRouting(deps, actor, number.id, number.revision, allocation.id)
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
  await requireSmsNumberOperationTeam(deps.prisma, actor, operation)
  if (number.smsCapable === false) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  if (number.accountSid !== deps.provider.config.accountSid) throw new SmsDomainError('NUMBER_PROVIDER_MISMATCH')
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
    const sending = registrationReady && current.status !== 'paused'
    await tx.smsNumber.update({ where: { id: number.id }, data: { serviceSid, routingReady: true,
      registrationReady, status: current.status === 'paused' ? 'paused' : sending ? 'active' : 'setup',
      revision: { increment: 1 } } })
    await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: {
      status: sending ? 'active' : 'read_only' } })
    await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'succeeded', errorCode: null } })
    await smsAudit(tx, actor, 'number.routing', number.id)
    return { state: 'succeeded' }
  })
}
