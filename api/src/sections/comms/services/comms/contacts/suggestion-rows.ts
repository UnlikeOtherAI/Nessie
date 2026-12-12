import type { CommsContactSuggestion as SuggestionRow, CommsCrmAuthority, Prisma } from '@prisma/client'
import {
  COMMS_CONTACT_EVIDENCE_KINDS,
  CommsContactEvidenceSchema,
  type AuthorizedActionContext,
  type CommsContactEvidence,
  type CommsContactSuggestion,
  type CommsCustomerSummary,
} from '@nessie/schemas'
import { z } from 'zod'

import type { CommsConversationScope } from '../conversation-query.js'
import { contactStandings } from './access.js'
import type { ContactServiceDeps } from './deps.js'
import { loadContactSummaries } from './read.js'

/**
 * Suggestion rows as a viewer sees them (contact-identities/suggestions.md
 * §1, §5; api.md §2). A row is visible iff its team is; both sides of a merge
 * claim are in that team by construction. A link claim is shown with its
 * record read live under the viewer, and withheld — not listed, not counted —
 * when the viewer cannot read that record, because it then drives no decision.
 */

const EvidenceListSchema = z.array(CommsContactEvidenceSchema)

export const suggestionEvidence = (row: Pick<SuggestionRow, 'evidence'>): CommsContactEvidence[] =>
  EvidenceListSchema.parse(row.evidence)

/**
 * Ranking in every list: rows carrying more than one kind of evidence first,
 * then by their strongest kind in the closed list's order (exact equality
 * above a judgement), then newest first.
 */
export const compareSuggestions = (a: SuggestionRow, b: SuggestionRow): number => {
  const shape = (row: SuggestionRow) => {
    const kinds = new Set(suggestionEvidence(row).map((entry) => entry.kind))
    const strongest = Math.min(...[...kinds].map((kind) => COMMS_CONTACT_EVIDENCE_KINDS.indexOf(kind)))
    return { multiple: kinds.size > 1 ? 0 : 1, strongest }
  }
  const left = shape(a)
  const right = shape(b)
  return left.multiple - right.multiple
    || left.strongest - right.strongest
    || b.firstSeenAt.getTime() - a.firstSeenAt.getTime()
    || a.id.localeCompare(b.id)
}

type VisibleSuggestion = { row: SuggestionRow; record: CommsCustomerSummary | null }

/** Rows in the caller's teams, link claims read live, the unreadable withheld, ranked. */
export const loadVisibleSuggestions = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  where: { teamIds: string[]; status: 'open' | 'dismissed'; contactId?: string },
): Promise<VisibleSuggestion[]> => {
  if (where.teamIds.length === 0) return []
  const rows = await deps.prisma.commsContactSuggestion.findMany({
    where: {
      organizationId: actor.tenant.organizationId,
      teamId: { in: where.teamIds },
      status: where.status,
      contact: { mergedIntoId: null },
      AND: [
        { OR: [{ otherContactId: null }, { otherContact: { mergedIntoId: null } }] },
        ...(where.contactId
          ? [{ OR: [{ contactId: where.contactId }, { otherContactId: where.contactId }] }] : []),
      ],
    },
  })
  const authorities = new Map<string, CommsCrmAuthority>((await deps.prisma.commsCrmAuthority.findMany({
    where: { id: { in: [...new Set(rows.flatMap((row) => row.authorityId ? [row.authorityId] : []))] } },
  })).map((authority) => [authority.id, authority]))
  const records = new Map<string, CommsCustomerSummary>()
  for (const authority of authorities.values()) {
    const ids = rows.flatMap((row) => row.authorityId === authority.id && row.providerRecordId
      ? [row.providerRecordId] : [])
    for (const [recordId, read] of await deps.records.read(actor, authority, ids)) {
      if (read.status === 'ready') records.set(`${authority.id}:${recordId}`, read.record)
    }
  }
  const visible: VisibleSuggestion[] = []
  for (const row of rows) {
    if (row.kind === 'merge') {
      visible.push({ row, record: null })
      continue
    }
    const record = records.get(`${row.authorityId}:${row.providerRecordId}`)
    if (record) visible.push({ row, record })
  }
  return visible.sort((a, b) => compareSuggestions(a.row, b.row))
}

/** The wire rows for a page of visible suggestions. */
export const suggestionViews = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  page: VisibleSuggestion[],
): Promise<CommsContactSuggestion[]> => {
  const contactIds = [...new Set(page.flatMap(({ row }) =>
    row.otherContactId ? [row.contactId, row.otherContactId] : [row.contactId]))]
  const contacts = await deps.prisma.commsContact.findMany({ where: { id: { in: contactIds } } })
  const [summaries, standings] = await Promise.all([
    loadContactSummaries(deps, actor, contacts, scope),
    contactStandings(deps.prisma, actor, contactIds),
  ])
  const views: CommsContactSuggestion[] = []
  for (const { row, record } of page) {
    const contact = summaries.get(row.contactId)
    const other = row.otherContactId ? summaries.get(row.otherContactId) : null
    if (!contact || other === undefined) continue
    views.push({
      id: row.id,
      kind: row.kind,
      status: row.status,
      teamId: row.teamId,
      contact,
      other,
      record,
      evidence: suggestionEvidence(row),
      canAct: (standings.get(row.contactId)?.canAct ?? false)
        && (!row.otherContactId || (standings.get(row.otherContactId)?.canAct ?? false)),
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastEvaluatedAt: row.lastEvaluatedAt.toISOString(),
      resolution: row.resolution,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
    })
  }
  return views
}

/** The contacts a claim names: both sides of a merge, the one of a link. */
export const suggestionContactIds = (row: Pick<SuggestionRow, 'contactId' | 'otherContactId'>): string[] =>
  row.otherContactId ? [row.contactId, row.otherContactId] : [row.contactId]

/**
 * Dismiss or reopen a claim: a person's answer, recorded on every contact it
 * names. A dismissed row stays dismissed until someone reopens it here; no
 * evaluation ever reopens it.
 */
export const resolveSuggestion = async (
  tx: Prisma.TransactionClient,
  input: { row: SuggestionRow; actorUserId: string; to: 'dismissed' | 'open' },
): Promise<boolean> => {
  const from = input.to === 'dismissed' ? 'open' : 'dismissed'
  const changed = await tx.commsContactSuggestion.updateMany({
    where: { id: input.row.id, status: from },
    data: input.to === 'dismissed'
      ? { status: 'dismissed', resolution: 'dismissed', resolvedAt: new Date(), resolvedByUserId: input.actorUserId }
      : { status: 'open', resolution: null, resolvedAt: null, resolvedByUserId: null },
  })
  if (changed.count !== 1) return false
  for (const contactId of suggestionContactIds(input.row)) {
    await tx.commsActivity.create({ data: {
      organizationId: input.row.organizationId,
      contactId,
      actorUserId: input.actorUserId,
      kind: input.to === 'dismissed' ? 'suggestion_dismissed' : 'suggestion_reopened',
      detail: { suggestionId: input.row.id, kind: input.row.kind },
    } })
  }
  return true
}
