import { z } from 'zod'
import { stableStringify } from '@nessie/db'
import { SmsDomainError, ownSmsApplication, requireSmsAdmin, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { SmsFinalQuoteSchema } from './sms-provider-pricing.js'
import { SmsE164, SmsProviderError } from './sms-provider-request.js'
import { smsAcquireNumber, smsFindAvailableNumber, smsFindOwnedNumber } from './sms-provider-numbers.js'
import { smsReadBundle } from './sms-provider-regulatory.js'
import { smsReadAddress, SmsLegalAddress } from './sms-provider-addresses.js'
import { ensureDomesticVoiceDialing } from './voice-dialing-permissions.js'

const Input = z.object({ applicationId: z.string().uuid(), number: SmsE164,
  name: z.string().trim().min(1).max(120), description: z.string().max(1000),
  quoteId: z.string().min(1), addressId: z.string().uuid().nullable(), idempotencyKey: z.string().uuid(),
  allowCalls: z.boolean().default(false) }).strict()
export type SmsPurchaseInput = z.input<typeof Input>

export const requireSmsAcquisitionApproval = async (deps: SmsDomainDeps, actor: SmsActor, applicationId: string) => {
  const application = await ownSmsApplication(deps.prisma, actor, applicationId)
  // A cancelled application's review may still finish at Twilio; its approval is never used.
  if (application.status === 'cancelled') throw new SmsDomainError('APPROVAL_REQUIRED')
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
    const stored = Input.safeParse(previous.input)
    if (previous.kind !== 'acquire' || !stored.success
      || stableStringify(stored.data) !== stableStringify(input)) {
      throw new SmsDomainError('OPERATION_KEY_REUSED')
    }
    if (previous.state === 'acquisition_billing_pending') {
      if (!deps.endNumberBilling) throw new SmsDomainError('BILLING_UNAVAILABLE', 503)
      await deps.endNumberBilling(previous.id, 'acquisition_unavailable')
      await deps.prisma.$transaction([
        deps.prisma.smsOperation.update({ where: { id: previous.id }, data: { state: 'failed' } }),
        deps.prisma.smsNumber.update({ where: { id: previous.numberId! }, data: { status: 'unacquired' } }),
      ])
      return { id: previous.numberId, operationId: previous.id, state: 'failed' }
    }
    if (previous.state !== 'awaiting_payment') {
      return { id: previous.numberId, operationId: previous.id, state: previous.state }
    }
  }
  if (!actor.billing || !deps.attachNumberBilling || !deps.endNumberBilling) throw new SmsDomainError('BILLING_UNAVAILABLE', 503)
  const billing = await actor.billing()
  const payment = previous ? await billing.beginNumber(previous.id, input.quoteId, input.number) : null
  if (payment && (payment.resource_id !== previous!.id || payment.phone_number !== input.number)) {
    throw new SmsDomainError('PAYMENT_SCOPE_CHANGED')
  }
  if (previous && payment?.state === 'active') {
    return deps.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-purchase:${input.number}`}))`
      const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: previous.id } })
      // Already attached at UOA means an owned provider number, never permission to buy or refund it again.
      if (current.state === 'awaiting_payment') await tx.smsOperation.update({ where: { id: current.id },
        data: { state: 'uncertain' } })
      return { id: current.numberId, operationId: current.id,
        state: current.state === 'awaiting_payment' ? 'uncertain' : current.state }
    })
  }
  if (payment && !payment.acquisition_authorized) return { id: previous!.numberId,
    operationId: previous!.id, state: 'awaiting_payment', paymentState: payment.state,
    checkoutUrl: payment.checkout_url, phoneNumber: payment.phone_number, paymentQuote: payment.paymentQuote }
  const application = await requireSmsAcquisitionApproval(deps, actor, input.applicationId)
  const quote = !previous ? SmsFinalQuoteSchema.parse(await billing.authority.verify({
    organizationId: actor.organizationId, quoteId: input.quoteId, country: application.country, direction: 'monthly',
  })) : null
  if (quote && (quote.id !== input.quoteId || quote.organizationId !== actor.organizationId ||
    quote.country !== application.country
    || quote.direction !== 'monthly' || quote.carrier !== null || quote.mcc !== null || quote.mnc !== null
    || new Date(quote.expiresAt) <= (deps.now?.() ?? new Date()))) throw new SmsDomainError('QUOTE_CHANGED')
  const selected = await smsFindAvailableNumber(deps.provider, application.country, input.number,
    input.allowCalls)
  if (!selected) {
    if (previous && payment?.acquisition_authorized) {
      const fenced = await deps.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-purchase:${input.number}`}))`
        await requireSmsAdmin(tx, actor)
        const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: previous.id } })
        if (current.state !== 'awaiting_payment') return { cancel: false, current }
        await tx.smsOperation.update({ where: { id: current.id }, data: {
          state: 'acquisition_billing_pending', errorCode: 'NUMBER_UNAVAILABLE',
        } })
        return { cancel: true, current }
      })
      if (!fenced.cancel) return { id: fenced.current.numberId,
        operationId: fenced.current.id, state: fenced.current.state }
      await deps.endNumberBilling(previous.id, 'acquisition_unavailable')
      await deps.prisma.$transaction([
        deps.prisma.smsOperation.update({ where: { id: previous.id }, data: { state: 'failed' } }),
        deps.prisma.smsNumber.update({ where: { id: previous.numberId! }, data: { status: 'unacquired' } }),
      ])
      const ended = await billing.numberStatus(previous.id)
      return { id: previous.numberId, operationId: previous.id, state: 'failed', paymentState: ended.state,
        checkoutUrl: null }
    }
    throw new SmsDomainError('NUMBER_UNAVAILABLE')
  }
  if (input.allowCalls) await ensureDomesticVoiceDialing(deps.provider, application.country)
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
      const stored = Input.safeParse(existing.input)
      if (existing.kind !== 'acquire' || !stored.success
        || stableStringify(stored.data) !== stableStringify(input)) {
        throw new SmsDomainError('OPERATION_KEY_REUSED')
      }
      if (existing.state === 'awaiting_payment' && payment?.acquisition_authorized) {
        const current = await ownSmsApplication(tx, actor, input.applicationId)
        if (current.revision !== application.revision) throw new SmsDomainError('APPLICATION_CHANGED')
        await tx.smsOperation.update({ where: { id: existing.id }, data: { state: 'dispatching' } })
        return { ...existing, execute: true }
      }
      return { ...existing, execute: false }
    }
    const current = await ownSmsApplication(tx, actor, input.applicationId)
    if (quote && new Date(quote.expiresAt) <= (deps.now?.() ?? new Date())) throw new SmsDomainError('QUOTE_CHANGED')
    if (current.revision !== application.revision) throw new SmsDomainError('APPLICATION_CHANGED')
    const inUse = await tx.smsNumber.findFirst({ where: {
      accountSid: deps.provider.config.accountSid, number: input.number, status: { notIn: ['released', 'unacquired'] },
    } })
    if (inUse) throw new SmsDomainError('NUMBER_UNAVAILABLE')
    const number = await tx.smsNumber.create({ data: {
      organizationId: actor.organizationId, businessId: current.businessId, applicationId: current.id,
      country: current.country, accountSid: deps.provider.config.accountSid, number: input.number,
      name: input.name, description: input.description, registrationReady: false,
      voiceAllowed: input.allowCalls, voiceCapable: selected.voice,
    } })
    const created = await tx.smsOperation.create({ data: {
      organizationId: actor.organizationId, actorUserId: actor.userId, applicationId: current.id,
      numberId: number.id, key: input.idempotencyKey, kind: 'acquire', state: 'awaiting_payment', input,
    } })
    await smsAudit(tx, actor, 'number.acquire.claim', number.id)
    return { ...created, execute: false }
  })
  if (!operation.execute) {
    if (operation.state !== 'awaiting_payment') return { id: operation.numberId,
      operationId: operation.id, state: operation.state }
    const begun = await billing.beginNumber(operation.id, input.quoteId, input.number)
    return { id: operation.numberId, operationId: operation.id, state: 'awaiting_payment',
      paymentState: begun.state, checkoutUrl: begun.checkout_url, phoneNumber: begun.phone_number,
      paymentQuote: begun.paymentQuote }
  }
  try {
    const result = await smsAcquireNumber(deps.provider, { number: input.number, operationId: operation.id,
      bundleSid: application.bundleSid, addressSid, inboundUrl: deps.publicInboundUrl })
    await deps.prisma.smsNumber.update({ where: { id: operation.numberId! }, data: { providerSid: result.sid } })
    await deps.attachNumberBilling({ resourceId: operation.id, accountSid: result.accountSid, providerSid: result.sid })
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
          state: uncertain ? 'uncertain' : 'acquisition_billing_pending',
          errorCode: error instanceof SmsProviderError ? error.code : 'PROVIDER_UNAVAILABLE',
        } })
      })
    } catch {
      // The pre-dispatch claim is durable even when recording this outcome is unavailable.
      return { id: operation.numberId, operationId: operation.id, state: 'uncertain' }
    }
    if (!uncertain) {
      await deps.endNumberBilling(operation.id, 'acquisition_unavailable')
      await deps.prisma.$transaction([
        deps.prisma.smsOperation.update({ where: { id: operation.id }, data: { state: 'failed' } }),
        deps.prisma.smsNumber.update({ where: { id: operation.numberId! }, data: { status: 'unacquired' } }),
      ])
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
  if (operation.state === 'acquisition_billing_pending') {
    if (!deps.endNumberBilling) throw new SmsDomainError('BILLING_UNAVAILABLE', 503)
    await deps.endNumberBilling(operation.id, 'acquisition_unavailable')
    await deps.prisma.$transaction([
      deps.prisma.smsOperation.update({ where: { id: operation.id }, data: { state: 'failed' } }),
      deps.prisma.smsNumber.update({ where: { id: operation.numberId! }, data: { status: 'unacquired' } }),
    ])
    return 'failed'
  }
  if (operation.state === 'awaiting_payment') return operation.state
  const found = (await smsFindOwnedNumber(deps.provider, operation.number.number)).filter((item) =>
    item.account_sid === operation.number!.accountSid && item.phone_number === operation.number!.number
    && item.friendly_name === `Nessie ${operation.id}`)
  if (found.length !== 1) return 'uncertain'
  if (!deps.attachNumberBilling) throw new SmsDomainError('BILLING_UNAVAILABLE', 503)
  await deps.attachNumberBilling({ resourceId: operation.id, accountSid: found[0]!.account_sid,
    providerSid: found[0]!.sid })
  await deps.prisma.$transaction(async (tx) => {
    await tx.smsNumber.update({ where: { id: operation.numberId! }, data: { providerSid: found[0]!.sid } })
    await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'succeeded' } })
    await smsAudit(tx, actor, 'number.acquire.reconcile', operation.numberId!)
  })
  return 'succeeded'
}
