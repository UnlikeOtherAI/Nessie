/**
 * The Inbox's URL criteria (docs/plans/2026-09-28-comms/dashboard.md §5): the
 * one spelling the Inbox reads, the Clients menu links with, and every
 * Dashboard count opens — so a doorway and the queue it opens agree.
 */

/** The URL criteria an Inbox queue is addressed by, in a stable order. */
export const COMMS_INBOX_CRITERIA = ['view', 'state', 'endpoint', 'team', 'assignee', 'search'] as const
export type CommsInboxCriterion = (typeof COMMS_INBOX_CRITERIA)[number]
export type CommsInboxCriteria = Partial<Record<CommsInboxCriterion, string>>

/** The criteria a search string names; `view` defaults to `all`, as the Inbox reads it. */
export const commsInboxCriteria = (search: string): CommsInboxCriteria => {
  const params = new URLSearchParams(search)
  const criteria: CommsInboxCriteria = { view: params.get('view') || 'all' }
  for (const key of COMMS_INBOX_CRITERIA) {
    const value = params.get(key)
    if (key !== 'view' && value) criteria[key] = value
  }
  return criteria
}

export const commsInboxPath = (criteria: CommsInboxCriteria): string => {
  const params = new URLSearchParams()
  for (const key of COMMS_INBOX_CRITERIA) {
    const value = criteria[key]
    if (value) params.set(key, value)
  }
  return `/comms/inbox?${params.toString()}`
}
