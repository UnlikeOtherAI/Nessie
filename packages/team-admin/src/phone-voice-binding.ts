import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere, parsePhoneVoiceBinding, serializePhoneVoiceBinding } from '@nessie/db'

import { lockSmsNumber, SmsDomainError, smsAudit } from './sms-domain.js'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { smsReadOwnedNumber } from './sms-provider-numbers.js'
import { ensureDomesticVoiceDialing } from './voice-dialing-permissions.js'

type VoiceAgentScope = { organizationId: string; teamId: string; userId: string }

const voiceAgentWhere = (scope: VoiceAgentScope): Prisma.AgentWhereInput => ({
  AND: [buildVisibleAgentWhere(scope), { organizationId: scope.organizationId, teamId: scope.teamId,
    visibility: 'team', agentKind: 'shared', systemManaged: false, deletedAt: null,
    executionMode: { not: 'external_mcp' } }],
})

export const listPhoneVoiceAgentCandidates = async (prisma: PrismaClient, scope: VoiceAgentScope) => {
  const agents = await prisma.agent.findMany({ where: voiceAgentWhere(scope),
    orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, visibility: true } })
  return { agents: agents.map(({ id, name, visibility }) => ({ agentId: id, name, visibility })) }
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
    const allocation = await tx.smsAllocation.findFirst({
      where: { numberId: number.id, endedAt: null, endpoint: {
        teamId: input.teamId, organizationId: actor.organizationId,
      } }, select: { id: true, personalOwnerSub: true, voiceBinding: true },
    })
    if (!allocation) throw new SmsDomainError('NOT_FOUND', 404)
    const existingBinding = parsePhoneVoiceBinding(allocation.voiceBinding)
    if (input.allowed && !input.agentId && !allocation.personalOwnerSub) {
      throw new SmsDomainError(existingBinding ? 'PERSONAL_OWNER_REQUIRED' : 'VOICE_DESTINATION_REQUIRED')
    }
    if (input.agentId) {
      const agent = await tx.agent.findFirst({ where: {
        ...voiceAgentWhere({ organizationId: actor.organizationId, teamId: input.teamId, userId: actor.userId }),
        id: input.agentId,
      }, select: { id: true } })
      if (!agent) throw new SmsDomainError('AGENT_NOT_ELIGIBLE')
      // Retrying grant or webhook setup must reuse the saved binding and its grant key.
      if (current.voiceAllowed && existingBinding?.agentId === agent.id
        && existingBinding.inboundEnabled && existingBinding.outboundEnabled) return
      const now = new Date()
      await tx.smsAllocation.update({
        where: { id: allocation.id },
        data: {
          voiceBindingAgentId: agent.id,
          voiceBinding: serializePhoneVoiceBinding({
            id: existingBinding?.id || randomUUID(),
            agentId: agent.id,
            revision: existingBinding ? existingBinding.revision + 1 : 0,
            inboundEnabled: true,
            outboundEnabled: true,
            transferNumber: existingBinding?.transferNumber ?? null,
            providerVerifiedAt: now,
            createdAt: existingBinding?.createdAt ?? now,
            updatedAt: now,
          }),
        },
      })
    } else {
      if (current.voiceAllowed === input.allowed && !existingBinding) return
      await tx.smsAllocation.update({
        where: { id: allocation.id },
        data: { voiceBindingAgentId: null, voiceBinding: Prisma.DbNull },
      })
    }
    await tx.smsNumber.update({ where: { id: number.id }, data: {
      voiceAllowed: input.allowed,
      ...(owned ? { voiceCapable: true, voiceCapabilityCheckedAt: new Date() } : {}),
      revision: { increment: 1 },
    } })
    await smsAudit(tx, actor, 'number.voice_agent', number.id)
  })
}
