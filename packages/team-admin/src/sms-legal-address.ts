import { z } from 'zod'
import { stableStringify } from '@nessie/db'
import { SmsDomainError, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { SmsProviderError } from './sms-provider-request.js'
import { SmsLegalAddress, smsCreateAddress, smsFindAddress } from './sms-provider-addresses.js'

const Input = z.object({ businessId: z.string().uuid(), idempotencyKey: z.string().uuid(),
  details: SmsLegalAddress }).strict()
export const createSmsLegalAddress = async (deps: SmsDomainDeps, actor: SmsActor, raw: z.infer<typeof Input>) => {
  const input = Input.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const claim = await deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-address:${actor.organizationId}:${input.idempotencyKey}`}))`
    const prior = await tx.smsOperation.findUnique({ where: {
      organizationId_key: { organizationId: actor.organizationId, key: input.idempotencyKey },
    } })
    if (prior) {
      if (prior.kind !== 'address' || stableStringify(prior.input) !== stableStringify(input)) {
        throw new SmsDomainError('OPERATION_KEY_REUSED')
      }
      return { operation: prior, address: await tx.smsAddress.findUniqueOrThrow(
        { where: { operationId: prior.id } }), execute: false }
    }
    const business = await tx.smsBusiness.findFirst({ where: {
      id: input.businessId, organizationId: actor.organizationId, archived: false,
    } })
    if (!business) throw new SmsDomainError('NOT_FOUND', 404)
    const operation = await tx.smsOperation.create({ data: { organizationId: actor.organizationId,
      actorUserId: actor.userId, key: input.idempotencyKey, kind: 'address', state: 'dispatching', input } })
    const address = await tx.smsAddress.create({ data: { businessId: business.id, operationId: operation.id,
      accountSid: deps.provider.config.accountSid, country: input.details.country, details: input.details } })
    await smsAudit(tx, actor, 'address.claim', address.id)
    return { operation, address, execute: true }
  })
  if (!claim.execute) return claim.address
  try {
    const result = await smsCreateAddress(deps.provider, input.details, claim.operation.id)
    return await deps.prisma.$transaction(async (tx) => {
      const address = await tx.smsAddress.update({ where: { id: claim.address.id },
        data: { providerSid: result.sid, state: 'ready' } })
      await tx.smsOperation.update({ where: { id: claim.operation.id }, data: { state: 'succeeded' } })
      return address
    })
  } catch (error) {
    const uncertain = !(error instanceof SmsProviderError) || error.uncertain
    await deps.prisma.$transaction(async (tx) => {
      await tx.smsAddress.update({ where: { id: claim.address.id },
        data: { state: uncertain ? 'uncertain' : 'failed' } })
      await tx.smsOperation.update({ where: { id: claim.operation.id },
        data: { state: uncertain ? 'uncertain' : 'failed',
        errorCode: error instanceof SmsProviderError ? error.code : 'PROVIDER_UNAVAILABLE' } })
    })
    throw new SmsDomainError(uncertain ? 'ADDRESS_UNCERTAIN' : 'ADDRESS_REFUSED')
  }
}
export const reconcileSmsLegalAddress = async (deps: SmsDomainDeps, actor: SmsActor, id: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  const address = await deps.prisma.smsAddress.findFirst({ where: { id,
    business: { organizationId: actor.organizationId } } })
  if (!address) throw new SmsDomainError('NOT_FOUND', 404)
  if (address.state === 'ready' || address.state === 'failed') return address
  const found = await smsFindAddress(deps.provider, address.operationId, SmsLegalAddress.parse(address.details))
  if (found.length !== 1) throw new SmsDomainError('ADDRESS_UNCERTAIN')
  return deps.prisma.$transaction(async (tx) => {
    await tx.smsOperation.update({ where: { id: address.operationId }, data: { state: 'succeeded' } })
    return tx.smsAddress.update({ where: { id }, data: { state: 'ready', providerSid: found[0]!.sid } })
  })
}
