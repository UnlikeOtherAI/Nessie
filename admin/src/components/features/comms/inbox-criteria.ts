import {
  CommsConversationStateFilterSchema,
  CommsConversationViewSchema,
  type CommsConversationSort,
  type CommsConversationStateFilter,
  type CommsConversationView,
} from '@nessie/schemas'

/**
 * The Inbox's URL criteria (docs/plans/2026-09-28-comms/dashboard.md §5): the
 * one spelling the Inbox reads, the Clients menu links with, and every
 * Dashboard count opens — so a doorway and the queue it opens agree.
 */

/** The URL criteria an Inbox queue is addressed by, in a stable order. */
export const COMMS_INBOX_CRITERIA = [
  'view', 'state', 'unreplied', 'endpoint', 'team', 'assignee', 'contact', 'stage', 'lifecycle', 'search',
] as const
export type CommsInboxCriterion = (typeof COMMS_INBOX_CRITERIA)[number]
export type CommsInboxCriteria = Partial<Record<CommsInboxCriterion, string>>

/**
 * The Inbox's state criterion. No `state` is the open queue, so a menu count
 * equals the rows it opens (docs/plans/2026-09-28-comms/inbox.md §1); every
 * state at once is the explicit `all`.
 */
export type CommsInboxState = CommsConversationStateFilter | 'all'
export const COMMS_INBOX_ALL_STATES = 'all'

/** The criteria a search string names; `view` defaults to `all`, as the Inbox reads it. */
export const commsInboxCriteria = (search: string): CommsInboxCriteria => {
  const params = new URLSearchParams(search)
  const criteria: CommsInboxCriteria = { view: params.get('view') || 'all' }
  for (const key of COMMS_INBOX_CRITERIA) {
    const value = params.get(key)
    // `open` is the default, spelled the one way a default is: absent.
    if (key !== 'view' && value && !(key === 'state' && value === 'open')) criteria[key] = value
  }
  return criteria
}

/** The criteria as the Inbox's one address; the open default is spelled by leaving it out. */
export const commsInboxPath = (criteria: CommsInboxCriteria): string => {
  const params = new URLSearchParams()
  for (const key of COMMS_INBOX_CRITERIA) {
    const value = criteria[key]
    if (value && !(key === 'state' && value === 'open')) params.set(key, value)
  }
  return `/comms/inbox?${params.toString()}`
}

export const readInboxView = (value: string | undefined): CommsConversationView => {
  const parsed = CommsConversationViewSchema.safeParse(value)
  return parsed.success ? parsed.data : 'all'
}

/** An unknown state reads as the default, the open queue. */
export const readInboxState = (value: string | undefined): CommsInboxState => {
  if (value === COMMS_INBOX_ALL_STATES) return COMMS_INBOX_ALL_STATES
  const parsed = CommsConversationStateFilterSchema.safeParse(value)
  return parsed.success ? parsed.data : 'open'
}

/**
 * The list request an Inbox URL stands for, in the chosen order. The open
 * default is sent as `state=open` and `all` as no state at all: the API's own
 * default is every state, and the Inbox's is not.
 */
export const commsInboxListFilters = (
  criteria: CommsInboxCriteria,
  sort: CommsConversationSort,
): Record<string, string> => {
  const state = readInboxState(criteria.state)
  return {
    view: readInboxView(criteria.view),
    sort,
    ...(state === COMMS_INBOX_ALL_STATES ? {} : { state }),
    ...(criteria.unreplied === 'true' ? { onlyUnreplied: 'true' } : {}),
    ...(criteria.endpoint ? { endpointId: criteria.endpoint } : {}),
    ...(criteria.team ? { teamId: criteria.team } : {}),
    ...(criteria.assignee ? { assignee: criteria.assignee } : {}),
    ...(criteria.contact ? { contact: criteria.contact } : {}),
    // A lifecycle stage key of the selected team's CRM (inbox.md §2).
    ...(criteria.stage ? { stage: criteria.stage } : {}),
    ...(criteria.lifecycle ? { lifecycle: criteria.lifecycle } : {}),
    ...(criteria.search ? { search: criteria.search } : {}),
  }
}
