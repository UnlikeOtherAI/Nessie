import type { CommsContactRecordLink, CommsCrmAuthority, Prisma, PrismaClient } from '@prisma/client'
import type { CommsContactEvidence, CommsCustomerSummary } from '@nessie/schemas'

import { upsertContactSuggestion } from './comms-contact-identity.js'

/**
 * A contact's link to its CRM record (contact-identities/identity-model.md §4):
 * one active link per contact and authority, written inside the authority
 * lock (`withCustomerAuthorityLock`) so a CRM switch cannot interleave with
 * it. A person's link dialog (the API's `linkContactRecord`) and the website
 * chat's CRM capture (the worker) write through these two functions; the
 * caller decides what happens to a different active link.
 */

type Tx = Prisma.TransactionClient

/** Whether a link may be written now, read under the authority lock. */
export type ContactRecordLinkStanding =
  | { state: 'authority_changed' }
  | { state: 'contact_missing' }
  | { state: 'contact_merged'; survivorId: string }
  | { state: 'ready'; active: CommsContactRecordLink | null }

export const contactRecordLinkStanding = async (
  tx: Tx,
  input: { contactId: string; authority: Pick<CommsCrmAuthority, 'id' | 'provider' | 'connectionRef'> },
): Promise<ContactRecordLinkStanding> => {
  const current = await tx.commsCrmAuthority.findUnique({
    where: { id: input.authority.id }, select: { provider: true, connectionRef: true },
  })
  if (current?.provider !== input.authority.provider || current.connectionRef !== input.authority.connectionRef) {
    return { state: 'authority_changed' }
  }
  const live = await tx.commsContact.findUnique({ where: { id: input.contactId }, select: { mergedIntoId: true } })
  if (!live) return { state: 'contact_missing' }
  if (live.mergedIntoId) return { state: 'contact_merged', survivorId: live.mergedIntoId }
  const active = await tx.commsContactRecordLink.findFirst({
    where: { contactId: input.contactId, authorityId: input.authority.id, revokedAt: null },
  })
  return { state: 'ready', active }
}

/**
 * How a link came about, on its activity row. The link's own `source` keeps
 * its four values: a link nobody suggested is `manual`, as identity assignment
 * records its links, and the activity says which path made it.
 */
export type ContactRecordLinkVia = 'manual' | 'suggestion' | 'website_chat' | 'nessie_support'

/**
 * The new active link, its activity row, and every open link claim it makes
 * true. The caller holds the authority lock and has seen no active link for
 * this contact and authority (`contactRecordLinkStanding`).
 */
export const createContactRecordLink = async (
  tx: Tx,
  input: {
    contact: { id: string; organizationId: string }
    authority: Pick<CommsCrmAuthority, 'id' | 'objectType'>
    providerRecordId: string
    /** The person the link is made by, or in whose name. */
    actorUserId: string
    via: ContactRecordLinkVia
    /** Ids only (a conversation), never a customer value. */
    detail?: Record<string, string>
  },
): Promise<CommsContactRecordLink> => {
  const { contact, authority, providerRecordId, actorUserId } = input
  const created = await tx.commsContactRecordLink.create({ data: {
    contactId: contact.id,
    authorityId: authority.id,
    recordType: authority.objectType ?? 'contacts',
    providerRecordId,
    source: input.via === 'suggestion' ? 'suggestion' : 'manual',
    linkedByUserId: actorUserId,
  } })
  await tx.commsActivity.create({ data: {
    organizationId: contact.organizationId,
    contactId: contact.id,
    actorUserId,
    kind: 'contact_record_linked',
    detail: { linkId: created.id, providerRecordId, via: input.via, ...input.detail },
  } })
  // The link this claim proposed now exists, suggested or chosen.
  await tx.commsContactSuggestion.updateMany({
    where: {
      kind: 'link', status: 'open', contactId: contact.id,
      authorityId: authority.id, providerRecordId,
    },
    data: {
      status: 'applied', resolution: 'linked', resolvedAt: new Date(),
      resolvedByUserId: actorUserId,
    },
  })
  return created
}

/**
 * A record link was created or changed: the record's own emails and phones
 * against every other contact's identities in the team. A link claim other
 * contacts had on this record becomes a merge claim with the linked contact,
 * since one fact never makes both.
 */
export const evaluateSuggestionsForRecord = async (
  prisma: PrismaClient,
  input: {
    authority: Pick<CommsCrmAuthority, 'id'>
    record: Pick<CommsCustomerSummary, 'key' | 'emails' | 'phones'>
    contact: { id: string; organizationId: string; teamId: string }
  },
): Promise<void> => {
  const { authority, record, contact } = input
  const providerRecordId = record.key.recordId
  const keys = [
    ...(record.emails.length ? [{ provider: 'email' as const, senderKey: { in: record.emails } }] : []),
    ...(record.phones.length ? [{ provider: 'whatsapp' as const, senderKey: { in: record.phones } }] : []),
  ]
  const matches = keys.length === 0 ? [] : await prisma.commsContactIdentity.findMany({
    where: {
      organizationId: contact.organizationId,
      teamId: contact.teamId,
      contactId: { not: contact.id },
      contact: { mergedIntoId: null },
      OR: keys,
    },
    select: { id: true, contactId: true, provider: true },
  })
  for (const match of matches) {
    await upsertContactSuggestion(prisma, {
      kind: 'merge', organizationId: contact.organizationId, teamId: contact.teamId,
      contactId: contact.id, otherContactId: match.contactId,
      evidence: [{
        kind: match.provider === 'email' ? 'crm_email' : 'crm_phone',
        identityId: match.id, authorityId: authority.id, providerRecordId,
      }],
    })
  }
  const claims = await prisma.commsContactSuggestion.findMany({
    where: {
      kind: 'link', status: 'open', authorityId: authority.id, providerRecordId,
      contactId: { not: contact.id }, teamId: contact.teamId,
    },
  })
  for (const claim of claims) {
    await upsertContactSuggestion(prisma, {
      kind: 'merge', organizationId: contact.organizationId, teamId: contact.teamId,
      contactId: contact.id, otherContactId: claim.contactId,
      evidence: claim.evidence as CommsContactEvidence[],
    })
    await prisma.commsContactSuggestion.updateMany({
      where: { id: claim.id, status: 'open' },
      data: { status: 'stale', resolution: 'stale', resolvedAt: new Date() },
    })
  }
}
