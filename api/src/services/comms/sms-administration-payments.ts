import { z } from 'zod'
import {
  assertSmsPurchasePayment, readSmsPurchase,
  cancelSmsNumberPayment, createUoaSmsRuntime, purchaseSmsNumber, SmsDomainError,
  type CommsSmsRuntime, type SmsActor, type SmsPurchaseInput,
} from '@nessie/team-admin'
import { UoaBillingError } from '../uoa-billing-client.js'

export const requireSmsAcquisitionVisibility = async (sms: Pick<CommsSmsRuntime, 'prisma'>, numberId: string | null,
  selectedTeamId?: string) => {
  if (!numberId || !selectedTeamId) return
  const allocatedElsewhere = await sms.prisma.smsAllocation.findFirst({ where: {
    numberId, endedAt: null, endpoint: { teamId: { not: selectedTeamId } },
  }, select: { id: true } })
  if (allocatedElsewhere) throw new SmsDomainError('NOT_FOUND', 404)
}

export const acquireSmsNumber = async (sms: CommsSmsRuntime, actor: SmsActor, input: SmsPurchaseInput,
  selectedTeamId?: string) => {
  if (selectedTeamId) {
    const previous = await sms.prisma.smsOperation.findUnique({ where: {
      organizationId_key: { organizationId: actor.organizationId, key: input.idempotencyKey },
    }, select: { numberId: true } })
    await requireSmsAcquisitionVisibility(sms, previous?.numberId ?? null, selectedTeamId)
  }
  const result = await purchaseSmsNumber(sms, actor, input)
  await requireSmsAcquisitionVisibility(sms, result.id, selectedTeamId)
  return result
}

export type SmsPaymentAction = 'payment-status' | 'continue' | 'cancel-payment'

export const actOnSmsPayment = async (sms: CommsSmsRuntime, actor: SmsActor, operationId: string,
  action: SmsPaymentAction, selectedTeamId?: string) => {
  const persisted = await sms.prisma.smsOperation.findFirst({ where: {
    id: operationId, organizationId: actor.organizationId, kind: 'acquire',
  }, include: { number: { select: { country: true } } } })
  if (!persisted || !actor.billing) throw new SmsDomainError('NOT_FOUND', 404)
  await requireSmsAcquisitionVisibility(sms, persisted.numberId, selectedTeamId)
  if (action === 'cancel-payment') {
    if (!sms.cancelNumberPayment) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
    return cancelSmsNumberPayment(sms, actor, persisted.id, sms.cancelNumberPayment)
  }
  if (action === 'continue') {
    return acquireSmsNumber(sms, actor, readSmsPurchase(persisted.input).request, selectedTeamId)
  }
  const billing = await actor.billing()
  const payment = await billing.numberStatus(persisted.id).catch(async (error: unknown) => {
    if (!(error instanceof UoaBillingError) || error.statusCode !== 404) throw error
    const machine = createUoaSmsRuntime()
    if (!machine) throw new SmsDomainError('PREPAID_UNAVAILABLE', 503)
    const proof = await machine.numberStatus(persisted.id)
    if (proof) throw error // Human visibility refusal is never bypassed with machine data.
    return null
  })
  await requireSmsAcquisitionVisibility(sms, persisted.numberId, selectedTeamId)
  if (!payment) {
    if (persisted.state === 'cancelled') return { id: persisted.numberId, operationId: persisted.id,
      state: 'cancelled', paymentState: 'ended', checkoutUrl: null }
    if (persisted.state !== 'awaiting_payment') throw new SmsDomainError('RECONCILIATION_REQUIRED')
    const frozen = z.object({ number: z.string() }).parse(persisted.input)
    // This only permits replay of the same frozen begin; it never proves cancellation.
    return { id: persisted.numberId, operationId: persisted.id, state: 'payment_not_started',
      checkoutUrl: null, phoneNumber: frozen.number }
  }
  if (!persisted.number) throw new SmsDomainError('PAYMENT_SCOPE_CHANGED')
  assertSmsPurchasePayment(persisted, persisted.number.country, payment)
  return { id: persisted.numberId, operationId: persisted.id, state: persisted.state,
    paymentState: payment.state, checkoutUrl: payment.checkout_url, phoneNumber: payment.phone_number,
    paymentQuote: payment.paymentQuote }
}
