import { randomUUID } from 'node:crypto'
import type { PhoneCall, Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'

export const AssistantTelephoneText = z.object({ itemId: z.string().min(1).max(200),
  contentIndex: z.number().int().min(0).max(100), text: z.string().min(1).max(60_000) }).strict()
export type AssistantTelephoneText = z.infer<typeof AssistantTelephoneText>

/** A team manager is not the audience of somebody else's private telephone context. */
export const mayReadPhoneTranscript = (call: Pick<PhoneCall,
  'direction' | 'callerSubject' | 'initiatedBySubject'>, subject: string | null): boolean =>
  Boolean(subject && subject === (call.direction === 'inbound' ? call.callerSubject : call.initiatedBySubject))

type StoredPhoneTranscriptItem = {
  id: string
  itemId: string
  contentIndex: number
  text: string
  receivedAt: string
}

export const readPhoneTranscriptItems = (value: unknown): StoredPhoneTranscriptItem[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is StoredPhoneTranscriptItem =>
      Boolean(entry) && typeof entry === 'object'
      && typeof (entry as Record<string, unknown>).id === 'string'
      && typeof (entry as Record<string, unknown>).itemId === 'string'
      && typeof (entry as Record<string, unknown>).contentIndex === 'number'
      && typeof (entry as Record<string, unknown>).text === 'string'
      && typeof (entry as Record<string, unknown>).receivedAt === 'string')
    : []

/** Provider item identity deduplicates retried output; disagreement never overwrites evidence. */
export const recordPhoneAssistantText = async (prisma: PrismaClient, callId: string,
  value: AssistantTelephoneText) => {
  const item = AssistantTelephoneText.parse(value)
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM phone_calls WHERE id = ${callId}::uuid FOR UPDATE`
    const call = await tx.phoneCall.findUniqueOrThrow({
      where: { id: callId },
      select: { transcriptItems: true },
    })
    const existing = readPhoneTranscriptItems(call.transcriptItems)
    const found = existing.find((entry) => entry.itemId === item.itemId && entry.contentIndex === item.contentIndex)
    if (found) {
      if (found.text !== item.text) throw new Error('Telephone provider transcript changed')
      return
    }
    const next: StoredPhoneTranscriptItem = {
      id: randomUUID(),
      itemId: item.itemId,
      contentIndex: item.contentIndex,
      text: item.text,
      receivedAt: new Date().toISOString(),
    }
    await tx.phoneCall.update({
      where: { id: callId },
      data: { transcriptItems: [...existing, next] as unknown as Prisma.InputJsonValue },
    })
  })
}

/** Mutable allocation ownership cannot prove that an old outbound call was shared.
 * The frozen inbound team-member scope is the only legacy evidence for wider metadata access.
 */
export const phoneCallListWhere = (input: { organizationId: string; teamId: string;
  subject: string | null; canManageTeam: boolean }): Prisma.PhoneCallWhereInput => ({
  organizationId: input.organizationId, teamId: input.teamId,
  OR: [
    ...(input.subject ? [
      { direction: 'inbound', callerSubject: input.subject },
      { direction: 'outbound', initiatedBySubject: input.subject },
    ] : []),
    ...(input.canManageTeam ? [{ direction: 'inbound', callerAccessScope: 'team_member',
      allocation: { personalOwnerSub: null } }] : []),
  ],
})
