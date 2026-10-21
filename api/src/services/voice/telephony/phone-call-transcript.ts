import type { PhoneCall, PrismaClient } from '@prisma/client'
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
  const saved = await prisma.phoneCallTranscript.upsert({ where: { callId_itemId_contentIndex: {
    callId, itemId: item.itemId, contentIndex: item.contentIndex,
  } }, create: { callId, ...item }, update: {} })
  if (saved.text !== item.text) throw new Error('Telephone provider transcript changed')
}
