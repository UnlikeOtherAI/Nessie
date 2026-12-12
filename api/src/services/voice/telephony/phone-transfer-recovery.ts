import { Prisma, type PrismaClient } from '@prisma/client'
import { twilioControlVoiceCall, twilioReadVoiceChildren, type CommsSmsRuntime } from '@nessie/team-admin'
import { phoneBillingGrant } from './phone-paid-admission.js'
import { parsePhoneCallTransfer, phoneTransferColumns, updatePhoneTransfer } from './phone-transfer.js'
import { uoaVoiceBilling } from './uoa-voice-billing.js'
import { terminalPhoneCallStatus, TwilioCallStatus } from './twilio-call-status.js'

/** Receipts always come from Twilio/UOA. Missing callbacks never justify another Dial. */
export const reconcilePhoneTransfer = async (prisma: PrismaClient, sms: CommsSmsRuntime, id: string) => {
  const call = await prisma.phoneCall.findUniqueOrThrow({ where: { transferId: id } })
  let transfer = parsePhoneCallTransfer(call.transfer)
  if (!transfer) throw new Error('Telephone transfer not found')
  if (call.accountSid !== sms.provider.config.accountSid) throw new Error('Telephone provider changed')
  const billing = uoaVoiceBilling()
  let revoked = false
  if (['redirecting', 'dialing', 'uncertain'].includes(transfer.state) && !call.endedAt) {
    try {
      await phoneBillingGrant(prisma, call)
      const grant = transfer.grantId ? await billing.grantRead({ product: 'nessie', grant_id: transfer.grantId }) : null
      revoked = !grant || grant.state !== 'active'
    } catch { revoked = true }
  }
  if (revoked || transfer.deadline.getTime() <= Date.now()) {
    // Read/end only known existing legs. The parent cutoff remains installed throughout redirect.
    for (const sid of [transfer.providerCallSid, call.providerCallSid]) {
      if (sid) await twilioControlVoiceCall(sms.provider, { sid, action: 'end',
        publicOrigin: new URL(sms.publicInboundUrl).origin }).catch(() => undefined)
    }
  }
  if (!transfer.providerCallSid && ['redirecting', 'dialing', 'uncertain', 'completed'].includes(transfer.state)
    && call.providerCallSid) {
    const children = await twilioReadVoiceChildren(sms.provider, call.providerCallSid)
    const matching = children.filter(child => child.from === transfer!.fromNumber && child.to === transfer!.toNumber)
    if (matching.length > 1) throw new Error('Ambiguous telephone transfer receipt')
    if (matching[0]) {
      transfer = (await updatePhoneTransfer(prisma, id, (cur) => ({
        ...cur,
        providerCallSid: matching[0]!.sid,
        providerStatus: matching[0]!.status,
      }))) ?? transfer
    }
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
    await updatePhoneTransfer(prisma, id, (cur) => ({
      ...cur,
      billingState: receipt.state,
      ...(receipt.state === 'settled' ? { state: 'completed', consumedCredits: consumed } : {}),
    }))
    transfer = { ...transfer, billingState: receipt.state }
  } else if (['preparing', 'expired'].includes(transfer.state) && transfer.deadline.getTime() <= Date.now()) {
    const expired = await updatePhoneTransfer(prisma, id, (cur) =>
      cur.state === 'preparing' || cur.state === 'expired' ? { ...cur, state: 'expired' } : null)
    if (!expired) return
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
    await updatePhoneTransfer(prisma, id, (cur) => ({ ...cur, state: 'expired', billingState: 'released' }))
    transfer = { ...transfer, billingState: 'released' }
  }
  if (transfer.grantId && !transfer.grantRevokedAt && ['settled', 'released'].includes(transfer.billingState)) {
    await billing.grantRevoke({ product: 'nessie', grant_id: transfer.grantId })
    await updatePhoneTransfer(prisma, id, (cur) => ({ ...cur, grantRevokedAt: new Date() }))
  }
}

export const recoverPhoneTransfers = async (prisma: PrismaClient, sms: CommsSmsRuntime) => {
  const rows = await prisma.$queryRaw<Array<{ transferId: string }>>`
    SELECT transfer_id::text AS "transferId"
    FROM phone_calls
    WHERE transfer_id IS NOT NULL
      AND (
        transfer_billing_state IS NULL
        OR transfer_billing_state NOT IN ('settled', 'released')
        OR (transfer->>'grantId' IS NOT NULL AND transfer->>'grantRevokedAt' IS NULL)
      )
    ORDER BY transfer_updated_at ASC NULLS FIRST
    LIMIT 10`
  for (const row of rows) {
    await reconcilePhoneTransfer(prisma, sms, row.transferId).catch(() => undefined)
    await prisma.phoneCall.updateMany({
      where: { transferId: row.transferId },
      data: { transferUpdatedAt: new Date() },
    })
  }
}

export const recordPhoneTransferStatus = async (prisma: PrismaClient, input: {
  id: string; accountSid: string; parentSid: string; childSid: string;
  from: string; to: string; status: string; sequence: number; durationSeconds?: number;
}) => prisma.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM phone_calls WHERE transfer_id = ${input.id}::uuid FOR UPDATE`
  const call = await tx.phoneCall.findUnique({ where: { transferId: input.id } })
  const transfer = parsePhoneCallTransfer(call?.transfer)
  if (!call || !transfer || !['dialing', 'uncertain', 'completed'].includes(transfer.state)
    || call.accountSid !== input.accountSid || call.providerCallSid !== input.parentSid
    || transfer.fromNumber !== input.from || transfer.toNumber !== input.to
    || (transfer.providerCallSid && transfer.providerCallSid !== input.childSid)) return false
  const status = TwilioCallStatus.parse(input.status)
  const terminal = transfer.providerStatus && terminalPhoneCallStatus(TwilioCallStatus.parse(transfer.providerStatus))
  const now = new Date()
  if (input.sequence <= transfer.lastProviderSequence) {
    if (terminalPhoneCallStatus(status) && input.durationSeconds !== undefined
      && transfer.durationSeconds === null) {
      await tx.phoneCall.update({
        where: { id: call.id },
        data: phoneTransferColumns({ ...transfer, durationSeconds: input.durationSeconds, updatedAt: now }),
      })
    }
    return true
  }
  const next = {
    ...transfer,
    providerCallSid: input.childSid,
    lastProviderSequence: input.sequence,
    providerStatus: terminal ? transfer.providerStatus : status,
    ...(terminalPhoneCallStatus(status) ? { state: 'completed' } : {}),
    ...(terminalPhoneCallStatus(status) && input.durationSeconds !== undefined
      && transfer.durationSeconds === null ? { durationSeconds: input.durationSeconds } : {}),
    updatedAt: now,
  }
  await tx.phoneCall.update({ where: { id: call.id }, data: phoneTransferColumns(next) })
  return true
})
