import type { PhoneCall, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { lockSmsNumber } from './sms-domain.js'
import { SmsE164, smsSid } from './sms-provider-request.js'

export const TwilioIncomingPhone = z.object({
  AccountSid: smsSid('AC'), CallSid: smsSid('CA'), To: SmsE164,
  From: z.string().trim().min(1).max(80),
}).passthrough()

/** A signed Twilio inbound call is pinned to the number's current allocation before identity lookup. */
export const admitIncomingPhoneCall = async (prisma: PrismaClient, raw: {
  accountSid: string; fields: Record<string, string>
}): Promise<PhoneCall | null> => {
  const input = TwilioIncomingPhone.parse(raw.fields)
  if (input.AccountSid !== raw.accountSid) return null
  const number = await prisma.smsNumber.findFirst({ where: {
    accountSid: raw.accountSid, number: input.To, status: 'active',
    voiceCapable: true, voiceAllowed: true, providerSid: { not: null },
  }, select: { id: true } })
  if (!number) return null
  return prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, number.id)
    const current = await tx.smsNumber.findFirst({ where: {
      id: number.id, accountSid: raw.accountSid, number: input.To,
      status: 'active', voiceCapable: true, voiceAllowed: true,
      providerSid: { not: null },
    }, select: { organizationId: true, allocations: { where: { endedAt: null },
      select: { id: true, endpoint: { select: { teamId: true, status: true } },
        voiceBinding: { select: { agentId: true, revision: true,
          inboundEnabled: true } } } } } })
    const allocation = current?.allocations[0]
    if (!current || current.allocations.length !== 1 || !allocation
      || allocation.endpoint.status !== 'active') return null
    const existing = await tx.phoneCall.findUnique({ where: { providerCallSid: input.CallSid } })
    if (existing) return existing.accountSid === input.AccountSid
      && existing.organizationId === current.organizationId
      && existing.teamId === allocation.endpoint.teamId
      && existing.allocationId === allocation.id && existing.direction === 'inbound'
      && existing.fromNumber === input.From && existing.toNumber === input.To
      && !existing.endedAt ? existing : null
    const binding = allocation.voiceBinding
    return tx.phoneCall.create({ data: {
      organizationId: current.organizationId, teamId: allocation.endpoint.teamId,
      allocationId: allocation.id,
      ...(binding?.inboundEnabled ? { agentId: binding.agentId } : {}),
      bindingRevision: binding?.inboundEnabled ? binding.revision : 0,
      accountSid: input.AccountSid, providerCallSid: input.CallSid,
      direction: 'inbound', fromNumber: input.From, toNumber: input.To,
      status: 'in-progress', dispatchState: 'accepted', answeredAt: new Date(),
    } })
  })
}
