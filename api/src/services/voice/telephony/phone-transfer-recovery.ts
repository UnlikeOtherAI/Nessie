import { Prisma, type PrismaClient } from '@prisma/client'
import { twilioControlVoiceCall, twilioReadVoiceChildren, type CommsSmsRuntime } from '@nessie/team-admin'
import { phoneBillingGrant } from './phone-paid-admission.js'
import { uoaVoiceBilling } from './uoa-voice-billing.js'
import { terminalPhoneCallStatus, TwilioCallStatus } from './twilio-call-status.js'

/** Receipts always come from Twilio/UOA. Missing callbacks never justify another Dial. */
export const reconcilePhoneTransfer = async (prisma: PrismaClient, sms: CommsSmsRuntime, id: string) => {
  let transfer = await prisma.phoneCallTransfer.findUniqueOrThrow({ where: { id }, include: { call: true } })
  if (transfer.call.accountSid !== sms.provider.config.accountSid) throw new Error('Telephone provider changed')
  const billing = uoaVoiceBilling()
  let revoked = false
  if (['redirecting', 'dialing', 'uncertain'].includes(transfer.state) && !transfer.call.endedAt) {
    try {
      await phoneBillingGrant(prisma, transfer.call)
      const grant = transfer.grantId ? await billing.grantRead({ product: 'nessie', grant_id: transfer.grantId }) : null
      revoked = !grant || grant.state !== 'active'
    } catch { revoked = true }
  }
  if (revoked || transfer.deadline.getTime() <= Date.now()) {
    // Read/end only known existing legs. The parent cutoff remains installed throughout redirect.
    for (const sid of [transfer.providerCallSid, transfer.call.providerCallSid]) {
      if (sid) await twilioControlVoiceCall(sms.provider, { sid, action: 'end',
        publicOrigin: new URL(sms.publicInboundUrl).origin }).catch(() => undefined)
    }
  }
  if (!transfer.providerCallSid && ['redirecting', 'dialing', 'uncertain', 'completed'].includes(transfer.state)
    && transfer.call.providerCallSid) {
    const children = await twilioReadVoiceChildren(sms.provider, transfer.call.providerCallSid)
    const matching = children.filter(child => child.from === transfer.fromNumber && child.to === transfer.toNumber)
    if (matching.length > 1) throw new Error('Ambiguous telephone transfer receipt')
    if (matching[0]) transfer = await prisma.phoneCallTransfer.update({ where: { id }, data: {
      providerCallSid: matching[0].sid, providerStatus: matching[0].status,
    }, include: { call: true } })
  }
  if (transfer.reservationId && transfer.providerCallSid) {
    const receipt = await billing.receipt({ product: 'nessie', dispatch_id: transfer.id,
      request_fingerprint: transfer.fingerprint, call_sid: transfer.providerCallSid })
    if (receipt.reservation_id !== transfer.reservationId || receipt.call_sid !== transfer.providerCallSid) {
      throw new Error('Telephone transfer receipt changed')
    }
    if (receipt.state === 'settled' && receipt.consumed_credits === null) {
      throw new Error('Telephone transfer settled without a charge')
    }
    const consumed = receipt.consumed_credits === null ? null : new Prisma.Decimal(receipt.consumed_credits)
    if (transfer.consumedCredits && consumed && !transfer.consumedCredits.equals(consumed)) {
      throw new Error('Telephone transfer settled charge changed')
    }
    await prisma.phoneCallTransfer.update({ where: { id }, data: { billingState: receipt.state,
      ...(receipt.state === 'settled' ? { state: 'completed', consumedCredits: consumed } : {}) } })
    transfer.billingState = receipt.state
  } else if (['preparing', 'expired'].includes(transfer.state) && transfer.deadline.getTime() <= Date.now()) {
    const expired = await prisma.phoneCallTransfer.updateMany({ where: { id, state: { in: ['preparing', 'expired'] } },
      data: { state: 'expired' } })
    if (!expired.count) return
    // No dispatch claim ever occurred. Resolve even an uncertain reservation response by its key.
    if (transfer.reservationRequest) {
      const state = await billing.read({ product: 'nessie', dispatch_id: transfer.id })
      if (state.state !== 'reserved' && state.state !== 'released') throw new Error('Transfer hold remains uncertain')
      if (state.state === 'reserved') {
        const released = await billing.release({ product: 'nessie', dispatch_id: transfer.id,
          request_fingerprint: transfer.fingerprint, proof: 'no_provider_dispatch', dispatch_token: null })
        if (released.state !== 'released') throw new Error('Transfer release unconfirmed')
      }
    } else return // A concurrent preparation may still persist its exact reservation request.
    await prisma.phoneCallTransfer.update({ where: { id }, data: { state: 'expired', billingState: 'released' } })
    transfer.billingState = 'released'
  }
  if (transfer.grantId && !transfer.grantRevokedAt && ['settled', 'released'].includes(transfer.billingState)) {
    await billing.grantRevoke({ product: 'nessie', grant_id: transfer.grantId })
    await prisma.phoneCallTransfer.update({ where: { id }, data: { grantRevokedAt: new Date() } })
  }
}

export const recoverPhoneTransfers = async (prisma: PrismaClient, sms: CommsSmsRuntime) => {
  const transfers = await prisma.phoneCallTransfer.findMany({ where: { OR: [
    { billingState: { notIn: ['settled', 'released'] } }, { grantId: { not: null }, grantRevokedAt: null },
  ] }, orderBy: { updatedAt: 'asc' }, take: 10 })
  for (const transfer of transfers) {
    await reconcilePhoneTransfer(prisma, sms, transfer.id).catch(() => undefined)
    await prisma.phoneCallTransfer.updateMany({ where: { id: transfer.id }, data: { updatedAt: new Date() } })
  }
}

export const recordPhoneTransferStatus = async (prisma: PrismaClient, input: {
  id: string; accountSid: string; parentSid: string; childSid: string;
  from: string; to: string; status: string; sequence: number; durationSeconds?: number;
}) => prisma.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM phone_call_transfers WHERE id = ${input.id}::uuid FOR UPDATE`
  const transfer = await tx.phoneCallTransfer.findUnique({ where: { id: input.id }, include: { call: true } })
  if (!transfer || !['dialing', 'uncertain', 'completed'].includes(transfer.state)
    || transfer.call.accountSid !== input.accountSid || transfer.call.providerCallSid !== input.parentSid
    || transfer.fromNumber !== input.from || transfer.toNumber !== input.to
    || (transfer.providerCallSid && transfer.providerCallSid !== input.childSid)) return false
  const status = TwilioCallStatus.parse(input.status)
  const terminal = transfer.providerStatus && terminalPhoneCallStatus(TwilioCallStatus.parse(transfer.providerStatus))
  if (input.sequence <= transfer.lastProviderSequence) {
    if (terminalPhoneCallStatus(status) && input.durationSeconds !== undefined
      && transfer.durationSeconds === null) await tx.phoneCallTransfer.update({ where: { id: transfer.id },
      data: { durationSeconds: input.durationSeconds } })
    return true
  }
  await tx.phoneCallTransfer.update({ where: { id: transfer.id }, data: {
    providerCallSid: input.childSid, lastProviderSequence: input.sequence,
    providerStatus: terminal ? transfer.providerStatus : status,
    ...(terminalPhoneCallStatus(status) ? { state: 'completed' } : {}),
    ...(terminalPhoneCallStatus(status) && input.durationSeconds !== undefined
      && transfer.durationSeconds === null ? { durationSeconds: input.durationSeconds } : {}),
  } })
  return true
})
