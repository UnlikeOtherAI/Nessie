import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolvePersonalVoiceGuest, PERSONAL_VOICE_BOOKING_PURPOSE } from '@nessie/team-admin/personal-guest'
import { z } from 'zod'

const Binding = z.object({ callId: z.string().uuid(), callerSubject: z.string(),
  callerTokenVersion: z.number().int().nonnegative(), ownerSubject: z.string(), bindingRevision: z.number().int(),
  responderId: z.string().uuid(), allocationId: z.string().uuid(), agentId: z.string().uuid(),
  threadId: z.string().uuid() })

export const personalVoiceBookingAuthorized = async (prisma: PrismaClient, input: {
  actorContext: AuthorizedActionContext; runId: string; agentId: string; threadId: string
}): Promise<boolean> => {
  if (input.actorContext.actionContext.purpose !== PERSONAL_VOICE_BOOKING_PURPOSE) return true
  const operation = await prisma.smsOperation.findFirst({ where: {
    organizationId: input.actorContext.tenant.organizationId, kind: 'personal_voice_booking',
    input: { path: ['runId'], equals: input.runId } } })
  const parsed = Binding.safeParse(operation?.input)
  if (!parsed.success || parsed.data.agentId !== input.agentId || parsed.data.threadId !== input.threadId
    || !input.actorContext.tenant.teamId) return false
  const authority = await resolvePersonalVoiceGuest(prisma, {
    organizationId: input.actorContext.tenant.organizationId, teamId: input.actorContext.tenant.teamId,
    binding: parsed.data, active: false,
  })
  return !!authority && input.agentId === authority.home.agentId
    && input.actorContext.actionContext.effectiveUserId === authority.home.ownerUserId
    && input.actorContext.actionContext.uoaIdentity?.subject === authority.ownerIdentity.subject
    && input.actorContext.actionContext.uoaIdentity?.tokenVersion === authority.ownerIdentity.tokenVersion
}
