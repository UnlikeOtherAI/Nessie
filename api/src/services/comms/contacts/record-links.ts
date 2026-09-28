import type { CommsContact, CommsCrmAuthority, Prisma } from '@prisma/client'
import type {
  AuthorizedActionContext,
  CommsContactLinkInput,
  CommsContactRecordLink,
  CommsCustomerSummary,
} from '@nessie/schemas'

import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import { withCustomerAuthorityLock } from '../customer-authority-lock.js'
import { contactMerged, ContactActionError, contactNotFound, suggestionNotFound } from './errors.js'
import type { ContactServiceDeps } from './deps.js'
import { contactCrmProvider, contactViewer } from './record-reader.js'
import { contactRecordLinkView } from './read.js'
import { pruneEvidenceForRevokedLink } from './suggestion-rekey.js'
import { evaluateSuggestionsForRecord } from './suggestions.js'

/**
 * A contact's link to its CRM record (contact-identities/identity-model.md §4):
 * one active link per contact and authority. Linking reads the record live
 * first, under the linking person, and every write takes the authority lock
 * so a CRM switch cannot interleave with it.
 */

const customerNotFound = () => new ContactActionError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found')
const authorityChanged = () => new ContactActionError(
  409, 'CRM_AUTHORITY_CHANGED', 'CRM choice changed; search again before linking.')

/** Revoke a contact's active link in an authority, with its activity row. */
export const revokeContactLink = async (
  tx: Prisma.TransactionClient,
  input: {
    link: { id: string; contactId: string; authorityId: string; providerRecordId: string }
    organizationId: string
    actorUserId: string
    reason: string
  },
): Promise<void> => {
  await tx.commsContactRecordLink.update({
    where: { id: input.link.id },
    data: { revokedAt: new Date(), revokedReason: input.reason },
  })
  await tx.commsActivity.create({ data: {
    organizationId: input.organizationId,
    contactId: input.link.contactId,
    actorUserId: input.actorUserId,
    kind: 'contact_record_unlinked',
    detail: { linkId: input.link.id, providerRecordId: input.link.providerRecordId, reason: input.reason },
  } })
  await pruneEvidenceForRevokedLink(tx, {
    contactId: input.link.contactId,
    authorityId: input.link.authorityId,
    providerRecordId: input.link.providerRecordId,
  })
}

const authorityUnchanged = async (tx: Prisma.TransactionClient, authority: CommsCrmAuthority) => {
  const current = await tx.commsCrmAuthority.findUnique({ where: { id: authority.id } })
  return current?.provider === authority.provider && current.connectionRef === authority.connectionRef
}

/** The team authority that owns this key, among those the caller may see. */
export const authorityForKey = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  contact: CommsContact,
  key: CommsContactLinkInput['key'],
): Promise<CommsCrmAuthority> => {
  const authority = (await listVisibleCustomerAuthorities(deps.prisma, actor)).find((row) =>
    row.teamId === contact.teamId
    && row.provider === key.provider
    && (row.externalOrgId ?? row.organizationId) === key.orgId
    && (row.externalTeamId ?? row.teamId) === key.teamId)
  if (!authority) throw customerNotFound()
  return authority
}

export const linkContactRecord = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  contact: CommsContact,
  input: CommsContactLinkInput,
): Promise<CommsContactRecordLink> => {
  if (contact.mergedIntoId) throw contactMerged(contact.mergedIntoId)
  const authority = await authorityForKey(deps, actor, contact, input.key)
  const provider = await contactCrmProvider(deps, authority, contactViewer(actor))
  const record: CommsCustomerSummary | null = await provider.get(input.key.recordId)
  if (!record) throw customerNotFound()
  const providerRecordId = record.key.recordId
  if (input.suggestionId) {
    const suggestion = await deps.prisma.commsContactSuggestion.findFirst({
      where: {
        id: input.suggestionId, kind: 'link', status: 'open', contactId: contact.id,
        authorityId: authority.id, providerRecordId,
      },
      select: { id: true },
    })
    if (!suggestion) throw suggestionNotFound()
  }
  const link = await withCustomerAuthorityLock(deps.prisma, {
    organizationId: contact.organizationId, teamId: contact.teamId,
  }, async (tx) => {
    if (!await authorityUnchanged(tx, authority)) throw authorityChanged()
    const live = await tx.commsContact.findUnique({ where: { id: contact.id }, select: { mergedIntoId: true } })
    if (!live) throw contactNotFound()
    if (live.mergedIntoId) throw contactMerged(live.mergedIntoId)
    const active = await tx.commsContactRecordLink.findFirst({
      where: { contactId: contact.id, authorityId: authority.id, revokedAt: null },
    })
    if (active?.providerRecordId === providerRecordId) return active
    if (active) {
      await revokeContactLink(tx, {
        link: active, organizationId: contact.organizationId,
        actorUserId: actor.actor.actorId, reason: 'replaced',
      })
    }
    const created = await tx.commsContactRecordLink.create({ data: {
      contactId: contact.id,
      authorityId: authority.id,
      recordType: authority.objectType ?? 'contacts',
      providerRecordId,
      source: input.suggestionId ? 'suggestion' : 'manual',
      linkedByUserId: actor.actor.actorId,
    } })
    await tx.commsActivity.create({ data: {
      organizationId: contact.organizationId,
      contactId: contact.id,
      actorUserId: actor.actor.actorId,
      kind: 'contact_record_linked',
      detail: { linkId: created.id, providerRecordId, via: input.suggestionId ? 'suggestion' : 'manual' },
    } })
    // The link this claim proposed now exists, suggested or chosen by hand.
    await tx.commsContactSuggestion.updateMany({
      where: {
        kind: 'link', status: 'open', contactId: contact.id,
        authorityId: authority.id, providerRecordId,
      },
      data: {
        status: 'applied', resolution: 'linked', resolvedAt: new Date(),
        resolvedByUserId: actor.actor.actorId,
      },
    })
    return created
  })
  await evaluateSuggestionsForRecord(deps.prisma, { authority, record, contact })
  const user = await deps.prisma.user.findUnique({
    where: { id: actor.actor.actorId }, select: { displayName: true },
  })
  return contactRecordLinkView(
    { link, authority, read: { status: 'ready', record } },
    new Map([[actor.actor.actorId, user?.displayName ?? '']]),
  )
}

/** Revoke the contact's active link, if it has one. */
export const unlinkContactRecord = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  contact: CommsContact,
): Promise<void> => {
  if (contact.mergedIntoId) throw contactMerged(contact.mergedIntoId)
  const authority = await deps.prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId: contact.organizationId, teamId: contact.teamId } },
  })
  if (!authority) return
  await withCustomerAuthorityLock(deps.prisma, {
    organizationId: contact.organizationId, teamId: contact.teamId,
  }, async (tx) => {
    const active = await tx.commsContactRecordLink.findFirst({
      where: { contactId: contact.id, authorityId: authority.id, revokedAt: null },
    })
    if (!active) return
    await revokeContactLink(tx, {
      link: active, organizationId: contact.organizationId,
      actorUserId: actor.actor.actorId, reason: 'manual',
    })
  })
}
