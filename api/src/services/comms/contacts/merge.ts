import { Prisma, type CommsContact, type CommsContactMerge as MergeRow, type CommsCrmAuthority } from '@prisma/client'
import type {
  AuthorizedActionContext,
  CommsContactMergeCrm,
  CommsContactMergeInput,
  CommsContactMergeResult,
} from '@nessie/schemas'

import { withCustomerAuthorityLock } from '@nessie/team-admin'
import { CustomerProviderError } from '@nessie/team-admin'
import { combinedStanding, loadVisibleContact } from './access.js'
import type { ContactServiceDeps } from './deps.js'
import {
  ContactActionError, contactChanged, contactMerged, contactNotFound, suggestionNotFound,
} from './errors.js'
import { contactCrmProvider, contactViewer } from './record-reader.js'
import { rekeyAfterMerge } from './suggestion-rekey.js'

/**
 * Merging two contacts of one team (contact-identities/merge.md). Always
 * local first: the transaction moves the merged contact's identities and,
 * where §2 says so, its record link onto the survivor, leaves the merged
 * contact as a redirect and records enough to undo it. Only then, and only
 * when both held different records in the team's CRM and the person asked,
 * does the CRM merge its records — so a failure between the two leaves a
 * state the page can name and a person can finish, never a merged CRM record
 * with two contacts in Nessie.
 */

export const CRM_MERGE_REASON = 'Merged from Nessie Clients contacts'

/** Serialize record-link writes with any CRM switch when the team has a CRM. */
export const withContactLinkLock = <T>(
  deps: ContactServiceDeps,
  scope: { organizationId: string; teamId: string },
  hasAuthority: boolean,
  action: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => hasAuthority
  ? withCustomerAuthorityLock(deps.prisma, scope, action)
  : deps.prisma.$transaction(action, { timeout: 15000 })

/**
 * Lock the contacts a change touches, in id order, so two changes of one pair
 * in opposite directions queue behind each other instead of deadlocking; the
 * loser's revision guard then fails and answers 409.
 */
export const lockContacts = (tx: Prisma.TransactionClient, ids: string[]) => tx.$queryRaw(Prisma.sql`
  SELECT id FROM comms_contacts WHERE id = ANY(${[...ids].sort()}::uuid[]) ORDER BY id FOR UPDATE
`)

export const mergeCrmView = (row: Pick<MergeRow, 'crmState' | 'crmError' | 'unmergeConflicts'>): CommsContactMergeCrm => ({
  state: row.crmState,
  error: row.crmError,
  conflicts: Array.isArray(row.unmergeConflicts)
    ? (row.unmergeConflicts as Array<{ kind: string; attribute?: string }>) : null,
})

/** Ask the CRM to merge the records a merge row names, and record its answer. */
export const runCrmMerge = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  merge: MergeRow,
  authority: CommsCrmAuthority,
): Promise<MergeRow> => {
  let data: Prisma.CommsContactMergeUpdateInput
  try {
    const provider = await contactCrmProvider(deps, authority, contactViewer(actor))
    const outcome = await provider.mergeRecords({
      survivorId: merge.crmSurvivorRecordId!, mergedId: merge.crmMergedRecordId!, reason: CRM_MERGE_REASON,
    })
    data = outcome.state === 'done'
      ? { crmState: 'done', crmMergeRef: outcome.ref, crmError: null }
      : { crmState: outcome.state, crmError: outcome.error }
  } catch (error) {
    if (!(error instanceof CustomerProviderError)) throw error
    data = { crmState: 'failed', crmError: error.message }
  }
  return deps.prisma.commsContactMerge.update({ where: { id: merge.id }, data })
}

/**
 * A revision guard failed (merge.md §5): CONTACT_MERGED with its survivor when
 * the contact being merged already redirects, else CONTACT_CHANGED.
 */
const guardFailure = async (
  tx: Prisma.TransactionClient,
  mergedId: string,
): Promise<ContactActionError> => {
  const merged = await tx.commsContact.findUnique({ where: { id: mergedId }, select: { mergedIntoId: true } })
  return merged?.mergedIntoId ? contactMerged(merged.mergedIntoId) : contactChanged()
}

export const mergeContacts = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  survivor: CommsContact,
  input: CommsContactMergeInput,
): Promise<{ result: CommsContactMergeResult; merge: MergeRow }> => {
  const merged = await loadVisibleContact(deps.prisma, actor, input.mergedContactId)
  if (!merged) throw contactNotFound()
  if (merged.id === survivor.id) {
    throw new ContactActionError(400, 'VALIDATION_ERROR', 'Choose another contact to merge')
  }
  if (merged.mergedIntoId) throw contactMerged(merged.mergedIntoId)
  if (survivor.mergedIntoId) throw contactMerged(survivor.mergedIntoId)
  if (merged.teamId !== survivor.teamId) {
    throw new ContactActionError(409, 'CONTACT_SCOPE_MISMATCH', 'Contacts in different teams cannot be merged')
  }
  const standing = await combinedStanding(deps.prisma, actor, [survivor.id, merged.id])
  if (!standing.canAct) {
    throw new ContactActionError(403, 'CONTACT_FORBIDDEN',
      `Only a manager of ${standing.missing.map((endpoint) => endpoint.label).join(', ') || 'these channels'} can merge these contacts.`,
      { endpoints: standing.missing })
  }
  if (input.suggestionId) {
    const suggestion = await deps.prisma.commsContactSuggestion.findFirst({
      where: {
        id: input.suggestionId, kind: 'merge', status: 'open',
        OR: [
          { contactId: survivor.id, otherContactId: merged.id },
          { contactId: merged.id, otherContactId: survivor.id },
        ],
      },
      select: { id: true },
    })
    if (!suggestion) throw suggestionNotFound()
  }
  const authority = await deps.prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId: survivor.organizationId, teamId: survivor.teamId } },
  })
  const activeLink = (contactId: string) => authority ? deps.prisma.commsContactRecordLink.findFirst({
    where: { contactId, authorityId: authority.id, revokedAt: null },
  }) : Promise.resolve(null)
  const [survivorLink, mergedLink] = await Promise.all([activeLink(survivor.id), activeLink(merged.id)])
  const differentRecords = Boolean(survivorLink && mergedLink
    && survivorLink.providerRecordId !== mergedLink.providerRecordId)
  if (differentRecords && !input.crm) {
    throw new ContactActionError(400, 'CRM_CHOICE_REQUIRED',
      'Both contacts are linked to different CRM records; choose which record to keep.')
  }
  const keepMerged = differentRecords && input.crm?.keepRecordOf === 'merged'
  const crmRequested = differentRecords && input.crm?.mergeRecords === true

  const merge = await withContactLinkLock(deps, survivor, Boolean(authority), async (tx) => {
    if (authority && (survivorLink || mergedLink)) {
      const current = await tx.commsCrmAuthority.findUnique({ where: { id: authority.id } })
      if (current?.provider !== authority.provider || current.connectionRef !== authority.connectionRef) {
        throw new ContactActionError(409, 'CRM_AUTHORITY_CHANGED', 'CRM choice changed; review the merge again.')
      }
    }
    await lockContacts(tx, [survivor.id, merged.id])
    const assigned = await tx.commsContactIdentityAssignment.findMany({
      where: { revokedAt: null, identity: { contactId: { in: [survivor.id, merged.id] } } },
      select: { kind: true, authorityId: true, providerRecordId: true },
    })
    const assignedPeople = new Set(assigned.map((row) =>
      row.kind === 'person' ? `${row.authorityId}:${row.providerRecordId}` : row.kind ?? 'unassigned'))
    if (assignedPeople.has('business') || assignedPeople.size > 1) {
      throw new ContactActionError(409, 'CONTACT_ASSIGNMENT_CONFLICT',
        'These addresses have different assignments; move each address before merging contacts')
    }
    const kept = await tx.commsContact.updateMany({
      where: { id: survivor.id, teamId: survivor.teamId, mergedIntoId: null, revision: input.survivorRevision },
      data: { revision: { increment: 1 } },
    })
    if (kept.count !== 1) throw await guardFailure(tx, merged.id)
    const redirected = await tx.commsContact.updateMany({
      where: { id: merged.id, teamId: survivor.teamId, mergedIntoId: null, revision: input.mergedRevision },
      data: { mergedIntoId: survivor.id, revision: { increment: 1 } },
    })
    if (redirected.count !== 1) throw await guardFailure(tx, merged.id)
    const identities = await tx.commsContactIdentity.findMany({
      where: { contactId: merged.id }, select: { id: true },
    })
    await tx.commsContactIdentity.updateMany({ where: { contactId: merged.id }, data: { contactId: survivor.id } })

    let movedLinkId: string | null = null
    let supersededLinkId: string | null = null
    const revoke = (id: string, reason: string) => tx.commsContactRecordLink.update({
      where: { id }, data: { revokedAt: new Date(), revokedReason: reason },
    })
    const move = async (id: string) => {
      await tx.commsContactRecordLink.update({ where: { id }, data: { contactId: survivor.id } })
      await tx.commsActivity.create({ data: {
        organizationId: survivor.organizationId, contactId: survivor.id, actorUserId: actor.actor.actorId,
        kind: 'contact_record_linked', detail: { linkId: id, via: 'merge', mergedId: merged.id },
      } })
      movedLinkId = id
    }
    if (mergedLink && !survivorLink) await move(mergedLink.id)
    else if (mergedLink && survivorLink && !differentRecords) {
      await revoke(mergedLink.id, 'merge_duplicate')
      supersededLinkId = mergedLink.id
    } else if (mergedLink && survivorLink && keepMerged) {
      await revoke(survivorLink.id, 'merge_superseded')
      supersededLinkId = survivorLink.id
      await move(mergedLink.id)
    } else if (mergedLink && survivorLink) {
      await revoke(mergedLink.id, 'merge_superseded')
      supersededLinkId = mergedLink.id
    }
    const survivorLinkedAuthorityIds = new Set(authority && (survivorLink || mergedLink) ? [authority.id] : [])
    await rekeyAfterMerge(tx, {
      teamId: survivor.teamId, survivorId: survivor.id, mergedId: merged.id,
      actorUserId: actor.actor.actorId, survivorLinkedAuthorityIds,
    })
    const row = await tx.commsContactMerge.create({ data: {
      organizationId: survivor.organizationId,
      teamId: survivor.teamId,
      survivorId: survivor.id,
      mergedId: merged.id,
      suggestionId: input.suggestionId ?? null,
      actorUserId: actor.actor.actorId,
      movedIdentityIds: identities.map((identity) => identity.id),
      movedLinkId,
      supersededLinkId,
      crmState: crmRequested ? 'pending' : 'not_requested',
      ...(crmRequested ? {
        crmSurvivorRecordId: keepMerged ? mergedLink!.providerRecordId : survivorLink!.providerRecordId,
        crmMergedRecordId: keepMerged ? survivorLink!.providerRecordId : mergedLink!.providerRecordId,
      } : {}),
    } })
    await tx.commsActivity.createMany({ data: [{
      organizationId: survivor.organizationId, contactId: survivor.id, actorUserId: actor.actor.actorId,
      kind: 'contact_merged',
      detail: {
        mergeId: row.id, mergedId: merged.id, identityIds: row.movedIdentityIds,
        movedLinkId, supersededLinkId, crm: row.crmState,
      },
    }, {
      organizationId: survivor.organizationId, contactId: merged.id, actorUserId: actor.actor.actorId,
      kind: 'contact_merged', detail: { mergeId: row.id, survivorId: survivor.id },
    }] })
    return row
  })
  const settled = merge.crmState === 'pending' && authority
    ? await runCrmMerge(deps, actor, merge, authority) : merge
  return {
    merge: settled,
    result: { mergeId: settled.id, survivorId: survivor.id, crm: mergeCrmView(settled) },
  }
}

/** A merge whose team the caller may see, or null. */
export const loadVisibleMerge = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  mergeId: string,
  teamIds: string[],
): Promise<MergeRow | null> => teamIds.length === 0 ? null : deps.prisma.commsContactMerge.findFirst({
  where: { id: mergeId, organizationId: actor.tenant.organizationId, teamId: { in: teamIds } },
})

/**
 * Finish the CRM step of a merge whose first attempt did not. A merge that is
 * done answers its stored state and asks the CRM nothing.
 */
export const retryCrmMerge = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  merge: MergeRow,
): Promise<MergeRow> => {
  if (merge.crmState === 'done' || merge.crmState === 'not_requested' || merge.unmergedAt) return merge
  const standing = await combinedStanding(deps.prisma, actor, [merge.survivorId])
  if (!standing.canAct) {
    throw new ContactActionError(403, 'CONTACT_FORBIDDEN',
      `Only a manager of ${standing.missing.map((endpoint) => endpoint.label).join(', ') || 'these channels'} can retry this merge.`,
      { endpoints: standing.missing })
  }
  const authority = await deps.prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId: merge.organizationId, teamId: merge.teamId } },
  })
  if (!authority) {
    return deps.prisma.commsContactMerge.update({
      where: { id: merge.id },
      data: { crmState: 'failed', crmError: 'This team no longer has a CRM.' },
    })
  }
  return runCrmMerge(deps, actor, merge, authority)
}
