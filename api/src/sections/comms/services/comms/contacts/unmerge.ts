import type { CommsContact, CommsContactMerge as MergeRow, Prisma } from '@prisma/client'
import type { AuthorizedActionContext, CommsContactUnmergeResult } from '@nessie/schemas'
import { evaluateLocalContactEvidence, mergeSuggestionPairKey } from '@nessie/team-admin'

import { CustomerProviderError } from '../customer-provider.js'
import { combinedStanding } from './access.js'
import type { ContactServiceDeps } from './deps.js'
import { ContactActionError, contactChanged, contactMerged, contactNotFound } from './errors.js'
import { CRM_MERGE_REASON, lockContacts, mergeCrmView, withContactLinkLock } from './merge.js'
import { contactCrmProvider, contactViewer } from './record-reader.js'
import { pruneEvidenceForMovedIdentity } from './suggestion-rekey.js'

/**
 * Undoing a merge (contact-identities/merge.md §7) and moving one identity to
 * a contact of its own (§8). An unmerge restores exactly what the merge
 * moved: the identities that still belong to the survivor go back, and the
 * record links go back where the CRM allows it — never after an irreversible
 * HubSpot merge, and after a DeepCRM one only when DeepCRM restored its
 * records without conflicts.
 */

const forbidden = (missing: Array<{ label: string }>, verb: string) => new ContactActionError(
  403, 'CONTACT_FORBIDDEN',
  `Only a manager of ${missing.map((endpoint) => endpoint.label).join(', ') || 'these channels'} can ${verb}.`,
  { endpoints: missing },
)

type RecordLinkOutcome = CommsContactUnmergeResult['recordLink']

/**
 * Put the merge's links back. A link that moved to the survivor goes home; a
 * link the merge superseded is restored when what superseded it still stands,
 * and otherwise stays revoked and the answer says so.
 */
const restoreMergeLinks = async (
  tx: Prisma.TransactionClient,
  merge: MergeRow,
): Promise<RecordLinkOutcome> => {
  if (!merge.movedLinkId && !merge.supersededLinkId) return { status: 'none' }
  const moved = merge.movedLinkId
    ? await tx.commsContactRecordLink.findUnique({ where: { id: merge.movedLinkId } }) : null
  const superseded = merge.supersededLinkId
    ? await tx.commsContactRecordLink.findUnique({ where: { id: merge.supersededLinkId } }) : null
  // When the survivor kept the merged contact's record, its own link was the
  // one superseded, and it comes back only if that record is still its link.
  const movedStillActive = Boolean(moved && moved.contactId === merge.survivorId && !moved.revokedAt)
  if (moved && moved.contactId === merge.survivorId) {
    await tx.commsContactRecordLink.update({ where: { id: moved.id }, data: { contactId: merge.mergedId } })
  }
  if (!superseded) return movedStillActive ? { status: 'restored' } : { status: 'not_restored', reason: 'survivor_link_changed' }
  const supersededBySurvivor = superseded.contactId === merge.survivorId
  if (supersededBySurvivor && !movedStillActive) return { status: 'not_restored', reason: 'survivor_link_changed' }
  const occupied = await tx.commsContactRecordLink.findFirst({
    where: { contactId: superseded.contactId, authorityId: superseded.authorityId, revokedAt: null },
    select: { id: true },
  })
  if (occupied) return { status: 'not_restored', reason: 'survivor_link_changed' }
  await tx.commsContactRecordLink.update({
    where: { id: superseded.id }, data: { revokedAt: null, revokedReason: null },
  })
  return { status: 'restored' }
}

export const unmergeContacts = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  merge: MergeRow,
): Promise<CommsContactUnmergeResult> => {
  if (merge.unmergedAt) {
    throw new ContactActionError(409, 'MERGE_ALREADY_UNMERGED', 'This merge was already undone')
  }
  const [survivor, merged] = await Promise.all([
    deps.prisma.commsContact.findUnique({ where: { id: merge.survivorId } }),
    deps.prisma.commsContact.findUnique({ where: { id: merge.mergedId } }),
  ])
  if (!survivor || !merged) throw contactNotFound()
  if (merged.mergedIntoId !== survivor.id) throw contactChanged()
  // Standing on both contacts: until the unmerge returns them, the merged
  // contact's identities — and so its endpoints — are the survivor's.
  const standing = await combinedStanding(deps.prisma, actor, [survivor.id])
  if (!standing.canAct) throw forbidden(standing.missing, 'undo this merge')
  const returning = await deps.prisma.commsContactIdentity.findMany({
    where: { id: { in: merge.movedIdentityIds }, contactId: survivor.id }, select: { id: true },
  })
  // Every identity the merge moved has since been moved on: there is no
  // contact left to restore.
  if (returning.length === 0) throw contactChanged()
  const authority = await deps.prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId: survivor.organizationId, teamId: survivor.teamId } },
  })
  const crmMerged = merge.crmState === 'done'
  const linksAfterCrm = crmMerged && authority?.provider === 'deepcrm'

  let recordLink = await withContactLinkLock(deps, survivor, Boolean(authority), async (tx) => {
    await lockContacts(tx, [survivor.id, merged.id])
    const kept = await tx.commsContact.updateMany({
      where: { id: survivor.id, mergedIntoId: null, revision: survivor.revision },
      data: { revision: { increment: 1 } },
    })
    const restored = await tx.commsContact.updateMany({
      where: { id: merged.id, mergedIntoId: survivor.id, revision: merged.revision },
      data: { mergedIntoId: null, revision: { increment: 1 } },
    })
    if (kept.count !== 1 || restored.count !== 1) throw contactChanged()
    const unmerged = await tx.commsContactMerge.updateMany({
      where: { id: merge.id, unmergedAt: null },
      data: { unmergedAt: new Date(), unmergedByUserId: actor.actor.actorId },
    })
    if (unmerged.count !== 1) {
      throw new ContactActionError(409, 'MERGE_ALREADY_UNMERGED', 'This merge was already undone')
    }
    await tx.commsContactIdentity.updateMany({
      where: { id: { in: returning.map((identity) => identity.id) } },
      data: { contactId: merged.id },
    })
    // The person has just said these are not one contact, and the evidence
    // still holds, so an open claim would return at once.
    const pairKey = mergeSuggestionPairKey(survivor.teamId, survivor.id, merged.id)
    await tx.commsContactSuggestion.updateMany({
      where: { pairKey },
      data: {
        status: 'dismissed', resolution: 'unmerged', resolvedAt: new Date(),
        resolvedByUserId: actor.actor.actorId,
      },
    })
    await tx.commsActivity.createMany({ data: [survivor.id, merged.id].map((contactId) => ({
      organizationId: survivor.organizationId, contactId, actorUserId: actor.actor.actorId,
      kind: 'contact_unmerged' as const,
      detail: { mergeId: merge.id, survivorId: survivor.id, restoredId: merged.id },
    })) })
    if (crmMerged && authority?.provider === 'hubspot') {
      return { status: 'not_restored', reason: 'hubspot_merged' } as RecordLinkOutcome
    }
    return linksAfterCrm ? null : restoreMergeLinks(tx, merge)
  })

  let current = await deps.prisma.commsContactMerge.findUniqueOrThrow({ where: { id: merge.id } })
  if (linksAfterCrm && authority) {
    let outcome: Prisma.CommsContactMergeUpdateInput
    try {
      const provider = await contactCrmProvider(deps, authority, contactViewer(actor))
      const undone = await provider.unmergeRecords({ ref: merge.crmMergeRef!, reason: CRM_MERGE_REASON })
      outcome = !undone || undone.state === 'restored'
        ? { unmergeConflicts: [] }
        : { unmergeConflicts: undone.conflicts as Prisma.InputJsonValue }
      if (undone?.state === 'restored') {
        recordLink = await withContactLinkLock(deps, survivor, true, (tx) => restoreMergeLinks(tx, merge))
      } else {
        recordLink = { status: 'not_restored', reason: 'crm_conflicts' }
      }
    } catch (error) {
      if (!(error instanceof CustomerProviderError)) throw error
      // The records stay merged in DeepCRM; so does the restored contact's link.
      outcome = { crmError: error.message }
      recordLink = { status: 'not_restored', reason: 'crm_failed' }
    }
    current = await deps.prisma.commsContactMerge.update({ where: { id: merge.id }, data: outcome })
  }
  return { restoredContactId: merged.id, crm: mergeCrmView(current), recordLink: recordLink! }
}

/**
 * Move one identity to a new contact in the same team — "Move to a new
 * contact" on screen. The only identity of a contact cannot leave it; record
 * links stay with the original contact.
 */
export const splitContactIdentity = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  contact: CommsContact,
  identityId: string,
): Promise<{ contactId: string }> => {
  if (contact.mergedIntoId) throw contactMerged(contact.mergedIntoId)
  const identity = await deps.prisma.commsContactIdentity.findFirst({
    where: { id: identityId, contactId: contact.id }, select: { id: true },
  })
  if (!identity) throw new ContactActionError(404, 'CONTACT_NOT_FOUND', 'Identity not found on this contact')
  const standing = await combinedStanding(deps.prisma, actor, [contact.id])
  if (!standing.canAct) throw forbidden(standing.missing, 'change this contact')
  const created = await deps.prisma.$transaction(async (tx) => {
    const remaining = await tx.commsContactIdentity.count({ where: { contactId: contact.id } })
    if (remaining <= 1) {
      throw new ContactActionError(409, 'CONTACT_LAST_IDENTITY', 'This is the contact’s only identity')
    }
    const touched = await tx.commsContact.updateMany({
      where: { id: contact.id, mergedIntoId: null },
      data: { revision: { increment: 1 } },
    })
    if (touched.count !== 1) throw contactChanged()
    const next = await tx.commsContact.create({
      data: { organizationId: contact.organizationId, teamId: contact.teamId }, select: { id: true },
    })
    await tx.commsContactIdentity.update({
      where: { id: identity.id },
      // Its contact changed, so every pair it answered belongs to another question now.
      data: { contactId: next.id, judgedAt: null },
    })
    await pruneEvidenceForMovedIdentity(tx, { contactId: contact.id, identityId: identity.id })
    await tx.commsActivity.createMany({ data: [contact.id, next.id].map((contactId) => ({
      organizationId: contact.organizationId, contactId, actorUserId: actor.actor.actorId,
      kind: 'identity_moved' as const,
      detail: { identityId: identity.id, fromContactId: contact.id, toContactId: next.id },
    })) })
    return next
  })
  // The local rules again for the moved identity, never against the contact it
  // was just moved out of: the person has said that pair is two people.
  await evaluateLocalContactEvidence(deps.prisma, identity.id, { excludeContactIds: [contact.id] })
  return { contactId: created.id }
}
