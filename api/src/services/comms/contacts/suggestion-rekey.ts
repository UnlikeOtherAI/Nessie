import type { Prisma } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import type { CommsContactEvidence } from '@nessie/schemas'
import {
  linkSuggestionPairKey,
  mergeContactEvidence,
  mergeSuggestionPairKey,
} from '@nessie/team-admin'

import { suggestionEvidence } from './suggestion-rows.js'

/**
 * Keeping claims true when identities and links move
 * (contact-identities/merge.md §3, suggestions.md §4). A claim whose last
 * piece of evidence disappears becomes `stale`; one that survives keeps its
 * status, so a dismissal outlives every move.
 */

const staleData = { status: 'stale' as const, resolution: 'stale', resolvedAt: new Date() }

/** Drop evidence entries from open claims naming `contactId`; a claim left with none is stale. */
const pruneEvidence = async (
  tx: Prisma.TransactionClient,
  contactId: string,
  drop: (entry: CommsContactEvidence) => boolean,
): Promise<void> => {
  const rows = await tx.commsContactSuggestion.findMany({
    where: { status: 'open', OR: [{ contactId }, { otherContactId: contactId }] },
  })
  for (const row of rows) {
    const evidence = suggestionEvidence(row)
    const kept = evidence.filter((entry) => !drop(entry))
    if (kept.length === evidence.length) continue
    await tx.commsContactSuggestion.update({
      where: { id: row.id },
      data: kept.length === 0 ? staleData : { evidence: kept as Prisma.InputJsonValue },
    })
  }
}

const namesIdentity = (entry: CommsContactEvidence, identityId: string): boolean =>
  ('identityIds' in entry && entry.identityIds.includes(identityId))
  || ('identityId' in entry && entry.identityId === identityId)

/** An identity left `contactId`: evidence it carried no longer speaks for that contact. */
export const pruneEvidenceForMovedIdentity = (
  tx: Prisma.TransactionClient,
  input: { contactId: string; identityId: string },
): Promise<void> => pruneEvidence(tx, input.contactId, (entry) => namesIdentity(entry, input.identityId))

/**
 * `contactId`'s link to a record was revoked: CRM evidence that another
 * contact's identity matched that record no longer points at this contact.
 */
export const pruneEvidenceForRevokedLink = async (
  tx: Prisma.TransactionClient,
  input: { contactId: string; authorityId: string; providerRecordId: string },
): Promise<void> => {
  const own = new Set((await tx.commsContactIdentity.findMany({
    where: { contactId: input.contactId }, select: { id: true },
  })).map((identity) => identity.id))
  await pruneEvidence(tx, input.contactId, (entry) =>
    (entry.kind === 'crm_email' || entry.kind === 'crm_phone')
    && entry.authorityId === input.authorityId
    && entry.providerRecordId === input.providerRecordId
    && !own.has(entry.identityId))
}

/**
 * After merging `mergedId` into `survivorId`: the pair's own claim is applied,
 * every other open or dismissed claim naming the merged contact is re-keyed to
 * the survivor (an existing claim for the new pair keeps its status and gains
 * the evidence), link claims move unless the survivor already holds a link in
 * that authority, and judgements are re-keyed as history.
 */
export const rekeyAfterMerge = async (
  tx: Prisma.TransactionClient,
  input: {
    teamId: string
    survivorId: string
    mergedId: string
    actorUserId: string
    survivorLinkedAuthorityIds: Set<string>
  },
): Promise<void> => {
  const { teamId, survivorId, mergedId } = input
  const pairKey = mergeSuggestionPairKey(teamId, survivorId, mergedId)
  await tx.commsContactSuggestion.updateMany({
    where: { pairKey, status: { in: ['open', 'dismissed', 'stale'] } },
    data: {
      status: 'applied', resolution: 'merged', resolvedAt: new Date(), resolvedByUserId: input.actorUserId,
    },
  })
  const rows = await tx.commsContactSuggestion.findMany({
    where: {
      status: { in: ['open', 'dismissed'] },
      pairKey: { not: pairKey },
      OR: [{ contactId: mergedId }, { otherContactId: mergedId }],
    },
  })
  for (const row of rows) {
    if (row.kind === 'link' && row.authorityId && input.survivorLinkedAuthorityIds.has(row.authorityId)) {
      await tx.commsContactSuggestion.update({ where: { id: row.id }, data: staleData })
      continue
    }
    const other = row.contactId === mergedId ? row.otherContactId : row.contactId
    const nextKey = row.kind === 'merge'
      ? mergeSuggestionPairKey(teamId, survivorId, other!)
      : linkSuggestionPairKey(teamId, survivorId, row.authorityId!, row.providerRecordId!)
    const existing = await tx.commsContactSuggestion.findUnique({ where: { pairKey: nextKey } })
    if (existing) {
      await tx.commsContactSuggestion.update({
        where: { id: existing.id },
        data: {
          evidence: mergeContactEvidence(
            suggestionEvidence(existing), suggestionEvidence(row),
          ) as Prisma.InputJsonValue,
        },
      })
      await tx.commsContactSuggestion.delete({ where: { id: row.id } })
      continue
    }
    const [low, high] = row.kind === 'merge'
      ? (survivorId < other! ? [survivorId, other!] : [other!, survivorId]) : [survivorId, null]
    await tx.commsContactSuggestion.update({
      where: { id: row.id },
      data: { pairKey: nextKey, contactId: low, otherContactId: high },
    })
  }
  const judgements = await tx.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CONTACT_JUDGEMENT,
      OR: [
        { payload: { path: ['contactId'], equals: mergedId } },
        { payload: { path: ['otherContactId'], equals: mergedId } },
      ],
    },
  })
  for (const judgement of judgements) {
    const payload = (judgement.payload && typeof judgement.payload === 'object' && !Array.isArray(judgement.payload))
      ? judgement.payload as Record<string, unknown>
      : {}
    const contactId = typeof payload.contactId === 'string' ? payload.contactId : ''
    const otherContactId = typeof payload.otherContactId === 'string' ? payload.otherContactId : ''
    const other = contactId === mergedId ? otherContactId : contactId
    // The merge is the person's own answer for this pair; its verdict stays as it was.
    if (!other || other === survivorId) continue
    const nextKey = mergeSuggestionPairKey(teamId, survivorId, other)
    const clash = await tx.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CONTACT_JUDGEMENT,
          scopeId: nextKey,
          operationKey: judgement.operationKey,
        },
      },
      select: { id: true },
    })
    if (clash) {
      await tx.operationReceipt.delete({
        where: {
          scopeKind_scopeId_operationKey: {
            scopeKind: judgement.scopeKind,
            scopeId: judgement.scopeId,
            operationKey: judgement.operationKey,
          },
        },
      })
      continue
    }
    const [low, high] = survivorId < other ? [survivorId, other] : [other, survivorId]
    await tx.operationReceipt.update({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: judgement.scopeKind,
          scopeId: judgement.scopeId,
          operationKey: judgement.operationKey,
        },
      },
      data: {
        scopeId: nextKey,
        payload: { ...payload, contactId: low, otherContactId: high } as Prisma.InputJsonValue,
      },
    })
  }
}
