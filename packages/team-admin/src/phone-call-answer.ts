import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { SmsE164, smsSid } from './sms-provider-request.js'

export const TwilioPhoneAnswer = z.object({
  AccountSid: smsSid('AC'), CallSid: smsSid('CA'), From: SmsE164, To: SmsE164,
}).passthrough()

/** The signed answer is another identity receipt, never a routing grant. */
export const admitOutboundPhoneAnswer = async (prisma: PrismaClient, input: {
  callId: string; accountSid: string; fields: Record<string, string>
}): Promise<boolean> => {
  const answer = TwilioPhoneAnswer.parse(input.fields)
  const callId = z.string().uuid().parse(input.callId)
  if (answer.AccountSid !== input.accountSid) return false
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM phone_calls WHERE id = ${callId}::uuid FOR UPDATE`
    if (locked.length !== 1) return false
    const call = await tx.phoneCall.findUnique({ where: { id: callId } })
    if (!call || call.accountSid !== input.accountSid || call.direction !== 'outbound'
      || call.fromNumber !== answer.From || call.toNumber !== answer.To
      || call.billingState !== 'reserved' || call.dispatchState === 'pending'
      || call.endedAt || (call.providerCallSid && call.providerCallSid !== answer.CallSid)) return false
    await tx.phoneCall.update({ where: { id: call.id }, data: {
      providerCallSid: call.providerCallSid ?? answer.CallSid,
      dispatchState: 'accepted',
    } })
    return true
  })
}
