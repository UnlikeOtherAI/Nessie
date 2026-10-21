import type { PhoneCall, Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'

export const AssistantTelephoneText = z.object({ itemId: z.string().min(1).max(200),
  contentIndex: z.number().int().min(0).max(100), text: z.string().min(1).max(60_000) }).strict()
export type AssistantTelephoneText = z.infer<typeof AssistantTelephoneText>

/** A team manager is not the audience of somebody else's private telephone context. */
export const mayReadPhoneTranscript = (call: Pick<PhoneCall,
  'direction' | 'callerSubject' | 'initiatedBySubject'>, subject: string | null): boolean =>
  Boolean(subject && subject === (call.direction === 'inbound' ? call.callerSubject : call.initiatedBySubject))

/** Provider item identity deduplicates retried output; disagreement never overwrites evidence. */
export const recordPhoneAssistantText = async (prisma: PrismaClient, callId: string,
  value: AssistantTelephoneText) => {
  const item = AssistantTelephoneText.parse(value)
  // Prisma's empty-update upsert can race as a read then create. The database resolves
  // concurrent replays with its unique key before we compare the immutable text.
  await prisma.phoneCallTranscript.createMany({ data: [{ callId, ...item }], skipDuplicates: true })
  const saved = await prisma.phoneCallTranscript.findUniqueOrThrow({ where: { callId_itemId_contentIndex: {
    callId, itemId: item.itemId, contentIndex: item.contentIndex,
  } } })
  if (saved.text !== item.text) throw new Error('Telephone provider transcript changed')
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
