import type { PhoneCall, PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { parsePhoneVoiceBinding } from '@nessie/db'
import { lockSmsNumber, SmsDomainError } from './sms-domain.js'
import { assertExternalPhoneDestination } from './phone-call-destination.js'
import { smsDestinationCountry } from './sms-provider-lookup.js'
import { SmsE164, type SmsProviderContext } from './sms-provider-request.js'

const Input = z.object({
  organizationId: z.string().uuid(), teamId: z.string().uuid(), numberId: z.string().uuid(),
  idempotencyKey: z.string().uuid(), destination: SmsE164,
  providerAccountSid: z.string().regex(/^AC[a-fA-F0-9]{32}$/),
  billingReservationId: z.string().trim().min(1).max(200),
  modelProvider: z.enum(['gemini', 'openai', 'inception']),
  modelId: z.string().trim().min(1).max(200), voiceId: z.string().trim().min(1).max(200),
})

type OutboundIntent = z.infer<typeof Input>

type StoredIntent = PhoneCall & { allocation: { numberId: string } }

const sameIntent = (call: StoredIntent, input: OutboundIntent): boolean =>
  call.organizationId === input.organizationId && call.teamId === input.teamId
  && call.allocation.numberId === input.numberId
  && call.accountSid === input.providerAccountSid
  && call.direction === 'outbound' && call.toNumber === input.destination
  && call.billingReservationId === input.billingReservationId
  && call.modelProvider === input.modelProvider && call.modelId === input.modelId
  && call.voiceId === input.voiceId

/**
 * Claim the paid operation before contacting Twilio. A caller must supply a
 * UOA reservation for the Twilio telephone leg and a Ledger-verified
 * model/voice; AI token usage is metered through Ledger's paid receipts.
 * Neither authority is inferred from a phone number or this database row.
 */
export const claimOutboundPhoneCall = async (prisma: PrismaClient, provider: SmsProviderContext,
  raw: OutboundIntent & {
  authorizeTeamCall: () => Promise<boolean>
}): Promise<PhoneCall> => {
  const input = Input.parse(raw)
  if (!await raw.authorizeTeamCall()) throw new SmsDomainError('VOICE_CALL_FORBIDDEN', 403)
  if (provider.config.accountSid !== input.providerAccountSid) {
    throw new SmsDomainError('VOICE_CALL_UNAVAILABLE')
  }
  // Lookup resolves the actual country of shared calling codes such as +1.
  // Fail closed if Twilio cannot establish it; E.164 prefix matching is insufficient.
  const destinationCountry = await smsDestinationCountry(provider, input.destination)
  const claim = async (): Promise<PhoneCall> => prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, input.numberId)
    if (!await raw.authorizeTeamCall()) throw new SmsDomainError('VOICE_CALL_FORBIDDEN', 403)
    await assertExternalPhoneDestination(tx, input.destination)
    const existing = await tx.phoneCall.findUnique({ where: { idempotencyKey: input.idempotencyKey },
      include: { allocation: { select: { numberId: true } } } })
    if (existing) {
      if (!sameIntent(existing, input)) {
        throw new SmsDomainError('VOICE_CALL_KEY_REUSED')
      }
      return existing
    }
    const number = await tx.smsNumber.findFirst({
      where: { id: input.numberId, organizationId: input.organizationId,
        voiceCapable: true, voiceAllowed: true,
        status: { in: ['setup', 'active'] } },
      select: { accountSid: true, number: true, country: true, allocations: {
        where: { endedAt: null, endpoint: {
          organizationId: input.organizationId, teamId: input.teamId,
        } },
        select: {
          id: true,
          voiceBinding: true,
          voiceBindingAgent: { select: { organizationId: true, teamId: true, deletedAt: true,
            visibility: true, agentKind: true, systemManaged: true, executionMode: true } },
        },
      } },
    })
    const allocation = number?.allocations[0]
    const binding = parsePhoneVoiceBinding(allocation?.voiceBinding)
    const agent = allocation?.voiceBindingAgent
    if (!number || number.accountSid !== input.providerAccountSid
      || number.country !== destinationCountry
      || !allocation || !binding?.outboundEnabled || !agent
      || agent.organizationId !== input.organizationId || agent.teamId !== input.teamId
      || agent.deletedAt || agent.visibility !== 'team' || agent.agentKind !== 'shared'
      || agent.systemManaged || agent.executionMode === 'external_mcp') {
      throw new SmsDomainError('VOICE_CALL_UNAVAILABLE')
    }
    return tx.phoneCall.create({ data: {
      organizationId: input.organizationId, teamId: input.teamId,
      allocationId: allocation.id, agentId: binding.agentId,
      bindingRevision: binding.revision, accountSid: number.accountSid,
      idempotencyKey: input.idempotencyKey, direction: 'outbound',
      fromNumber: number.number, toNumber: input.destination,
      billingReservationId: input.billingReservationId, billingState: 'reserved',
      modelProvider: input.modelProvider, modelId: input.modelId, voiceId: input.voiceId,
    } })
  })
  try {
    return await claim()
  } catch (error) {
    // Two requests with the same key can race before either row is visible.
    // The unique constraint chooses the winner; read it without redialing.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      const winner = await prisma.phoneCall.findUnique({ where: { idempotencyKey: input.idempotencyKey },
        include: { allocation: { select: { numberId: true } } } })
      if (winner && sameIntent(winner, input)) return winner
      throw new SmsDomainError('VOICE_CALL_KEY_REUSED')
    }
    throw error
  }
}
