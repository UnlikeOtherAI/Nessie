import { z } from 'zod'
import { SmsDomainError, requireSmsAdmin, smsAudit, type SmsActor, type SmsDomainDeps } from './sms-domain.js'

/** Fence continuation before canceling the exact accepted purchase. A new quote needs a new operation. */
export const cancelSmsNumberPayment = async (deps: SmsDomainDeps, actor: SmsActor, operationId: string,
  cancel: (resourceId: string) => Promise<{ state: 'ending' | 'ended' | 'refund_required' | 'recovery_required' }>) => {
  await requireSmsAdmin(deps.prisma, actor)
  const operation = await deps.prisma.$transaction(async (tx) => {
    const persisted = await tx.smsOperation.findFirst({ where: {
      id: operationId, organizationId: actor.organizationId, kind: 'acquire' } })
    if (!persisted) throw new SmsDomainError('NOT_FOUND', 404)
    const input = z.object({ number: z.string() }).parse(persisted.input)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-purchase:${input.number}`}))`
    await requireSmsAdmin(tx, actor)
    const current = await tx.smsOperation.findUniqueOrThrow({ where: { id: operationId } })
    if (current.state === 'cancelled') return current
    if (!['awaiting_payment', 'payment_cancellation_pending'].includes(current.state)) {
      throw new SmsDomainError('PAYMENT_CANCELLATION_UNAVAILABLE')
    }
    const number = await tx.smsNumber.findUniqueOrThrow({ where: { id: current.numberId! } })
    if (number.providerSid) throw new SmsDomainError('PAYMENT_CANCELLATION_UNAVAILABLE')
    return tx.smsOperation.update({ where: { id: current.id }, data: { state: 'payment_cancellation_pending' } })
  })
  if (operation.state === 'cancelled') return { id: operation.numberId, operationId, state: 'cancelled' }
  const proof = await cancel(operation.id)
  if (proof.state !== 'ended') return { id: operation.numberId, operationId,
    state: 'payment_cancellation_pending', paymentState: proof.state, checkoutUrl: null }
  await deps.prisma.$transaction(async (tx) => {
    await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'cancelled' } })
    await tx.smsNumber.update({ where: { id: operation.numberId! }, data: { status: 'unacquired' } })
    await smsAudit(tx, actor, 'number.payment.cancel', operation.numberId!)
  })
  return { id: operation.numberId, operationId, state: 'cancelled', paymentState: 'ended', checkoutUrl: null }
}
