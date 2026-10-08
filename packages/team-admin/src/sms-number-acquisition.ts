import { z } from 'zod'
import { stableStringify } from '@nessie/db'
import { SmsDomainError, ownSmsApplication, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { SmsFinalQuoteSchema } from './sms-provider-pricing.js'
import { SmsE164, SmsProviderError } from './sms-provider-request.js'
import { smsAcquireNumber, smsMobileInventory, smsFindOwnedNumber } from './sms-provider-numbers.js'
import { smsReadBundle } from './sms-provider-regulatory.js'
import { smsReadAddress, SmsLegalAddress } from './sms-provider-addresses.js'

const Input = z.object({ applicationId: z.string().uuid(), number: SmsE164,
  name: z.string().trim().min(1).max(120), description: z.string().max(1000),
  quoteId: z.string().min(1), addressId: z.string().uuid().nullable(), idempotencyKey: z.string().uuid() }).strict()
export type SmsPurchaseInput = z.infer<typeof Input>

export const requireSmsAcquisitionApproval = async (deps: SmsDomainDeps, actor: SmsActor, applicationId: string) => {
  const application = await ownSmsApplication(deps.prisma, actor, applicationId)
  if (!application.regulationSid && await deps.noBundleRequired(application.country)) return application
  if (!application.bundleSid) throw new SmsDomainError('APPROVAL_REQUIRED')
  const bundle = await smsReadBundle(deps.provider, application.bundleSid)
  if (bundle.account_sid !== deps.provider.config.accountSid || bundle.regulation_sid !== application.regulationSid
    || bundle.status !== 'twilio-approved'
    || (bundle.valid_until && new Date(bundle.valid_until) <= (deps.now?.() ?? new Date()))) {
    throw new SmsDomainError('APPROVAL_REQUIRED')
  }
  return application
}

/** Claim the exact side effect durably; same-key replay never buys a second number. */
export const purchaseSmsNumber = async (deps: SmsDomainDeps, actor: SmsActor, raw: SmsPurchaseInput) => {
  const input = Input.parse(raw)
  await requireSmsAdmin(deps.prisma, actor)
  const previous = await deps.prisma.smsOperation.findUnique({
    where: { organizationId_key: { organizationId: actor.organizationId, key: input.idempotencyKey } },
  })
  if (previous) {
    if (previous.kind !== 'acquire' || stableStringify(previous.input) !== stableStringify(input)) {
      throw new SmsDomainError('OPERATION_KEY_REUSED')
    }
    return { id: previous.numberId, operationId: previous.id, state: previous.state }
  }
  const application = await requireSmsAcquisitionApproval(deps, actor, input.applicationId)
  if (!deps.quoteAuthority) throw new SmsDomainError('QUOTE_AUTHORITY_UNAVAILABLE')
  const quote = SmsFinalQuoteSchema.parse(await deps.quoteAuthority.verify({
    organizationId: actor.organizationId, quoteId: input.quoteId, country: application.country, direction: 'monthly',
  }))
  if (quote.id !== input.quoteId || quote.organizationId !== actor.organizationId ||
    quote.country !== application.country
    || quote.direction !== 'monthly' || quote.carrier !== null || quote.mcc !== null || quote.mnc !== null
    || new Date(quote.expiresAt) <= (deps.now?.() ?? new Date())) throw new SmsDomainError('QUOTE_CHANGED')
  const available = await smsMobileInventory(deps.provider, application.country)
  const selected = available.find((item) => item.number === input.number)
  if (!selected) throw new SmsDomainError('NUMBER_UNAVAILABLE')
  let addressSid: string | null = null
  if (selected.addressRequirements !== 'none') {
    const address = input.addressId ? await deps.prisma.smsAddress.findFirst({ where: {
      id: input.addressId, businessId: application.businessId, accountSid: deps.provider.config.accountSid,
        state: 'ready',
    } }) : null
    if (!address?.providerSid) throw new SmsDomainError('ADDRESS_REQUIRED')
    if ((selected.addressRequirements === 'local' && address.country !== application.country)
      || (selected.addressRequirements === 'foreign' && address.country === application.country)) {
      throw new SmsDomainError('ADDRESS_COUNTRY_MISMATCH')
    }
    const actual = await smsReadAddress(deps.provider, address.providerSid)
    const details = SmsLegalAddress.parse(address.details)
    if (actual.iso_country !== details.country || actual.customer_name !== details.customerName
      || actual.street !== details.street || actual.city !== details.city || actual.region !== details.region
      || actual.postal_code !== details.postalCode) throw new SmsDomainError('ADDRESS_CHANGED')
    addressSid = address.providerSid
  }
  const operation = await deps.prisma.$transaction(async (tx) => {
    await requireSmsAdmin(tx, actor)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-purchase:${input.number}`}))`
    const existing = await tx.smsOperation.findUnique({
      where: { organizationId_key: { organizationId: actor.organizationId, key: input.idempotencyKey } },
    })
    if (existing) {
      if (existing.kind !== 'acquire' || stableStringify(existing.input) !== stableStringify(input)) {
        throw new SmsDomainError('OPERATION_KEY_REUSED')
      }
      return { ...existing, execute: false }
    }
    const current = await ownSmsApplication(tx, actor, input.applicationId)
    if (new Date(quote.expiresAt) <= (deps.now?.() ?? new Date())) throw new SmsDomainError('QUOTE_CHANGED')
    if (current.revision !== application.revision) throw new SmsDomainError('APPLICATION_CHANGED')
    const inUse = await tx.smsNumber.findFirst({ where: {
      accountSid: deps.provider.config.accountSid, number: input.number, status: { notIn: ['released', 'unacquired'] },
    } })
    if (inUse) throw new SmsDomainError('NUMBER_UNAVAILABLE')
    const number = await tx.smsNumber.create({ data: {
      organizationId: actor.organizationId, businessId: current.businessId, applicationId: current.id,
      country: current.country, accountSid: deps.provider.config.accountSid, number: input.number,
      name: input.name, description: input.description, registrationReady: false,
    } })
    const created = await tx.smsOperation.create({ data: {
      organizationId: actor.organizationId, actorUserId: actor.userId, applicationId: current.id,
      numberId: number.id, key: input.idempotencyKey, kind: 'acquire', state: 'dispatching', input,
    } })
    await smsAudit(tx, actor, 'number.acquire.claim', number.id)
    return { ...created, execute: true }
  })
  if (!operation.execute) return { id: operation.numberId, operationId: operation.id, state: operation.state }
  try {
    const result = await smsAcquireNumber(deps.provider, { number: input.number, operationId: operation.id,
      bundleSid: application.bundleSid, addressSid, inboundUrl: deps.publicInboundUrl })
    await deps.prisma.$transaction(async (tx) => {
      await tx.smsNumber.update({ where: { id: operation.numberId! }, data: { providerSid: result.sid } })
      await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'succeeded' } })
      await smsAudit(tx, actor, 'number.acquire', operation.numberId!)
    })
    return { id: operation.numberId, operationId: operation.id, state: 'succeeded' }
  } catch (error) {
    const uncertain = !(error instanceof SmsProviderError) || error.uncertain
    try {
      await deps.prisma.$transaction(async (tx) => {
        await tx.smsOperation.update({ where: { id: operation.id }, data: {
          state: uncertain ? 'uncertain' : 'failed',
          errorCode: error instanceof SmsProviderError ? error.code : 'PROVIDER_UNAVAILABLE',
        } })
        if (!uncertain) await tx.smsNumber.update({ where: { id: operation.numberId! }, data: { status: 'unacquired' } })
      })
    } catch {
      // The pre-dispatch claim is durable even when recording this outcome is unavailable.
      return { id: operation.numberId, operationId: operation.id, state: 'uncertain' }
    }
    return { id: operation.numberId, operationId: operation.id, state: uncertain ? 'uncertain' : 'failed' }
  }
}

/** Read-only reconciliation requires both exact number and the persisted operation marker. */
export const reconcileSmsAcquisition = async (deps: SmsDomainDeps, actor: SmsActor, operationId: string) => {
  await requireSmsAdmin(deps.prisma, actor)
  const operation = await deps.prisma.smsOperation.findFirst({
    where: { id: operationId, organizationId: actor.organizationId, kind: 'acquire' }, include: { number: true },
  })
  if (!operation?.number) throw new SmsDomainError('NOT_FOUND', 404)
  if (operation.state === 'succeeded' || operation.state === 'failed') return operation.state
  const found = (await smsFindOwnedNumber(deps.provider, operation.number.number)).filter((item) =>
    item.account_sid === operation.number!.accountSid && item.phone_number === operation.number!.number
    && item.friendly_name === `Nessie ${operation.id}`)
  if (found.length !== 1) return 'uncertain'
  await deps.prisma.$transaction(async (tx) => {
    await tx.smsNumber.update({ where: { id: operation.numberId! }, data: { providerSid: found[0]!.sid } })
    await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'succeeded' } })
    await smsAudit(tx, actor, 'number.acquire.reconcile', operation.numberId!)
  })
  return 'succeeded'
}
