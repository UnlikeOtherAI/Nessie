import type { Prisma } from '@prisma/client'

import { enqueueNewsletterConsentWrite } from './newsletter-consent.js'

/** A contact's email addresses written to at most this many times for one STOP. */
const MAX_ADDRESSES = 5

/**
 * A STOP from a number the team knows as a CRM record is that person
 * declining marketing, so the CRM's one consent fact covers their email too
 * (docs/standards/outreach.md → "Consent, opt-out, STOP"). The number's
 * Clients contact names the record (an active record link) and the email
 * addresses it is known by; each is written `declined` through the
 * newsletter's own consent write, the act's moment keeping a late job from
 * undoing a later one. Every fact here is structural — a contact identity, a
 * record link — and nothing is read into what the person wrote. START
 * restores the SMS stop only and never comes here.
 */
export const queueSmsStopConsent = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; number: string; at: Date },
): Promise<number> => {
  const identity = await tx.commsContactIdentity.findUnique({ where: {
    organizationId_teamId_provider_providerScope_senderKey: { organizationId: input.organizationId,
      teamId: input.teamId, provider: 'sms', providerScope: '', senderKey: input.number } },
  select: { contact: { select: { id: true, mergedIntoId: true } } } })
  const contactId = identity?.contact.mergedIntoId ?? identity?.contact.id
  if (!contactId) return 0
  const [record, emails] = await Promise.all([
    tx.commsContactRecordLink.findFirst({ where: { contactId, revokedAt: null }, select: { id: true } }),
    tx.commsContactIdentity.findMany({ where: { contactId, organizationId: input.organizationId,
      provider: 'email', teamId: input.teamId }, orderBy: { lastSeenAt: 'desc' }, select: { senderKey: true },
    take: MAX_ADDRESSES }),
  ])
  if (!record) return 0
  for (const { senderKey } of emails) {
    await enqueueNewsletterConsentWrite(tx, { at: input.at.toISOString(), email: senderKey, source: 'unsubscribe',
      state: 'declined', teamId: input.teamId })
  }
  return emails.length
}
