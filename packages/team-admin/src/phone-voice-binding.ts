import { buildVisibleAgentWhere } from '@nessie/db'

import { lockSmsNumber, requireSmsAdmin, SmsDomainError, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { smsReadOwnedNumber } from './sms-provider-numbers.js'
import { ensureDomesticVoiceDialing } from './voice-dialing-permissions.js'

/** Number-level permission can be switched without changing SMS routing or the assigned agent. */
export const setPhoneVoiceAllowed = async (deps: SmsDomainDeps, actor: SmsActor, input: {
  numberId: string; revision: number; allowed: boolean
}): Promise<void> => {
  await requireSmsAdmin(deps.prisma, actor)
  const number = await deps.prisma.smsNumber.findFirst({ where: {
    id: input.numberId, organizationId: actor.organizationId,
  }, select: { id: true, accountSid: true, providerSid: true, number: true, country: true } })
  if (!number?.providerSid || number.accountSid !== deps.provider.config.accountSid) {
    throw new SmsDomainError('NUMBER_UNAVAILABLE')
  }
  const owned = input.allowed ? await smsReadOwnedNumber(deps.provider, number.providerSid) : null
  if (input.allowed && (!owned || owned.phone_number !== number.number
    || owned.capabilities.voice !== true)) throw new SmsDomainError('VOICE_CAPABILITY_UNAVAILABLE')
  if (input.allowed) await ensureDomesticVoiceDialing(deps.provider, number.country)
  await deps.prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, number.id)
    await requireSmsAdmin(tx, actor)
    const current = await tx.smsNumber.findFirst({ where: {
      id: number.id, organizationId: actor.organizationId, providerSid: number.providerSid,
      revision: input.revision, status: { notIn: ['released', 'suspended', 'unacquired'] },
    } })
    if (!current) throw new SmsDomainError('REVISION_CHANGED')
    await tx.smsNumber.update({ where: { id: number.id }, data: {
      voiceAllowed: input.allowed,
      ...(owned ? { voiceCapable: true, voiceCapabilityCheckedAt: new Date() } : {}),
      revision: { increment: 1 },
    } })
    await smsAudit(tx, actor, 'number.voice_allowed', number.id)
  })
}

/** Assign voice independently of the SMS responder on the same allocation. */
export const setPhoneVoiceAgent = async (deps: SmsDomainDeps, actor: SmsActor, input: {
  numberId: string; teamId: string; revision: number; agentId: string | null; allowed: boolean
  authorizeTeamManagement: () => Promise<boolean>
}): Promise<void> => {
  if (!input.allowed && input.agentId) throw new SmsDomainError('INVALID_VOICE_DESTINATION')
  if (!await input.authorizeTeamManagement()) throw new SmsDomainError('NOT_FOUND', 404)
  const number = await deps.prisma.smsNumber.findFirst({
    where: { id: input.numberId, organizationId: actor.organizationId },
    select: { id: true, accountSid: true, providerSid: true, number: true, country: true },
  })
  if (!number?.providerSid || number.accountSid !== deps.provider.config.accountSid) {
    throw new SmsDomainError('NUMBER_UNAVAILABLE')
  }
  const owned = input.allowed ? await smsReadOwnedNumber(deps.provider, number.providerSid) : null
  if (input.allowed && (!owned || owned.phone_number !== number.number
    || owned.capabilities.voice !== true)) {
    throw new SmsDomainError('VOICE_CAPABILITY_UNAVAILABLE')
  }
  if (input.allowed) await ensureDomesticVoiceDialing(deps.provider, number.country)
  await deps.prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, number.id)
    if (!await input.authorizeTeamManagement()) throw new SmsDomainError('NOT_FOUND', 404)
    const current = await tx.smsNumber.findFirst({
      where: { id: number.id, organizationId: actor.organizationId, revision: input.revision,
        providerSid: number.providerSid, status: { notIn: ['released', 'suspended', 'unacquired'] } },
    })
    if (!current) throw new SmsDomainError('REVISION_CHANGED')
    if (input.allowed) {
      const destination = await tx.smsAllocation.findFirst({ where: {
        numberId: number.id, endedAt: null,
      }, select: { personalOwnerSub: true, voiceBinding: { select: { agentId: true } } } })
      if (!destination?.personalOwnerSub && !destination?.voiceBinding && !input.agentId) {
        throw new SmsDomainError('VOICE_DESTINATION_REQUIRED')
      }
    }
    const allocation = await tx.smsAllocation.findFirst({
      where: { numberId: number.id, endedAt: null, endpoint: {
        teamId: input.teamId, organizationId: actor.organizationId,
      } }, select: { id: true, personalOwnerSub: true },
    })
    if (!allocation) throw new SmsDomainError('NOT_FOUND', 404)
    if (input.allowed && !input.agentId && !allocation.personalOwnerSub) {
      throw new SmsDomainError('PERSONAL_OWNER_REQUIRED')
    }
    if (input.agentId) {
      const agent = await tx.agent.findFirst({ where: { AND: [
        buildVisibleAgentWhere({ organizationId: actor.organizationId, teamId: input.teamId,
          userId: actor.userId }),
        { id: input.agentId, organizationId: actor.organizationId, visibility: 'team',
          agentKind: 'shared', systemManaged: false, deletedAt: null,
          executionMode: { not: 'external_mcp' } },
      ] }, select: { id: true } })
      if (!agent) throw new SmsDomainError('AGENT_NOT_ELIGIBLE')
      await tx.phoneVoiceBinding.upsert({
        where: { allocationId: allocation.id },
        create: { allocationId: allocation.id, agentId: agent.id, inboundEnabled: true,
          outboundEnabled: true, providerVerifiedAt: new Date() },
        update: { agentId: agent.id, inboundEnabled: true, outboundEnabled: true,
          providerVerifiedAt: new Date(), revision: { increment: 1 } },
      })
    } else {
      await tx.phoneVoiceBinding.deleteMany({ where: { allocationId: allocation.id } })
    }
    await tx.smsNumber.update({ where: { id: number.id }, data: {
      voiceAllowed: input.allowed,
      ...(owned ? { voiceCapable: true, voiceCapabilityCheckedAt: new Date() } : {}),
      revision: { increment: 1 },
    } })
    await smsAudit(tx, actor, 'number.voice_agent', number.id)
  })
}
