import type { CommsContactDetail, CommsContactMergeInput } from '@nessie/schemas'

/**
 * The review dialog's decisions (docs/plans/2026-09-28-comms/contact-identities/merge.md
 * §2, §4; surfaces.md §5), pure so the defaults and the body a choice posts
 * are pinned by tests rather than by reading the dialog.
 */

export type ReviewContact = Extract<CommsContactDetail, { status: 'ready' }>['contact']

/**
 * When a contact came into being. The wire carries no creation time, but a
 * contact is created with its first identity, so its earliest sighting is the
 * same moment.
 */
export const contactSince = (contact: Pick<ReviewContact, 'identities' | 'lastSeenAt'>): string =>
  contact.identities.reduce(
    (earliest, identity) => identity.firstSeenAt < earliest ? identity.firstSeenAt : earliest,
    contact.lastSeenAt,
  )

/**
 * Which contact is kept unless the person picks the other: the one linked to
 * a CRM record; when both or neither are, the older (merge.md §2).
 */
export const defaultSurvivorId = (a: ReviewContact, b: ReviewContact): string => {
  const aLinked = a.recordLink !== null
  const bLinked = b.recordLink !== null
  if (aLinked !== bLinked) return aLinked ? a.id : b.id
  return contactSince(b) < contactSince(a) ? b.id : a.id
}

/**
 * The CRM whose two records a merge must decide between: both contacts are
 * linked, to different records, in one authority. Null otherwise — a team has
 * one authority, so two linked contacts of one team share it.
 */
export const recordConflict = (a: ReviewContact, b: ReviewContact): 'deepcrm' | 'hubspot' | null => {
  const left = a.recordLink?.key
  const right = b.recordLink?.key
  if (!left || !right) return null
  if (left.provider !== right.provider || left.teamId !== right.teamId) return null
  return left.recordId === right.recordId ? null : left.provider
}

/**
 * DeepCRM can undo its merge, so writing it through is the default; HubSpot
 * cannot, so it is off until the person ticks it (merge.md §4).
 */
export const defaultMergeRecords = (provider: 'deepcrm' | 'hubspot'): boolean => provider === 'deepcrm'

export type CrmChoice = { keepRecordOf: 'survivor' | 'merged'; mergeRecords: boolean }

/** Exactly what Merge posts for the choice on screen. */
export const mergeRequestBody = (input: {
  crm: CrmChoice | null
  merged: Pick<ReviewContact, 'id' | 'revision'>
  suggestionId?: string | undefined
  survivor: Pick<ReviewContact, 'id' | 'revision'>
}): CommsContactMergeInput => ({
  mergedContactId: input.merged.id,
  survivorRevision: input.survivor.revision,
  mergedRevision: input.merged.revision,
  ...(input.suggestionId ? { suggestionId: input.suggestionId } : {}),
  ...(input.crm ? { crm: { keepRecordOf: input.crm.keepRecordOf, mergeRecords: input.crm.mergeRecords } } : {}),
})

/** A review address names a suggestion, a manual pair, or the picker that starts one. */
export type ReviewTarget =
  | { kind: 'suggestion'; suggestionId: string }
  | { kind: 'pair'; otherId: string }
  | { kind: 'choose' }

export const REVIEW_CHOOSE = 'choose'
const PAIR_PREFIX = 'with:'

export const readReviewTarget = (value: string | null): ReviewTarget | null => {
  if (!value) return null
  if (value === REVIEW_CHOOSE) return { kind: 'choose' }
  if (value.startsWith(PAIR_PREFIX)) {
    const otherId = value.slice(PAIR_PREFIX.length)
    return otherId ? { kind: 'pair', otherId } : null
  }
  return { kind: 'suggestion', suggestionId: value }
}

export const reviewPairValue = (otherId: string): string => `${PAIR_PREFIX}${otherId}`
