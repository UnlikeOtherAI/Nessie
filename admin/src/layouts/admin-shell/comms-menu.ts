/**
 * The Clients menu's decisions, kept pure so they can be pinned by tests
 * (docs/plans/2026-09-28-comms/dashboard.md §3): which main section a route
 * belongs to, which sections show their submenu, and whether an Inbox row is
 * the current page.
 */

export type CommsMenuSection = 'dashboard' | 'inbox' | 'contacts' | 'settings'

const under = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`)

export const commsMenuSection = (pathname: string): CommsMenuSection | null => {
  if (under(pathname, '/comms/dashboard')) return 'dashboard'
  if (under(pathname, '/comms/inbox') || under(pathname, '/comms/conversations')
    || under(pathname, '/mail')) return 'inbox'
  if (under(pathname, '/comms/customers')) return 'contacts'
  if (under(pathname, '/comms/accounts') || under(pathname, '/comms/saved-replies')
    || under(pathname, '/comms/crm-settings')) return 'settings'
  return null
}

/**
 * Only the active main section opens its submenu on a wide layout. A phone
 * has no active section until something is opened, so its menu page shows
 * every row at once.
 */
export const commsMenuExpanded = (
  section: CommsMenuSection,
  pathname: string,
  single: boolean,
): boolean => single || commsMenuSection(pathname) === section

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

/**
 * An Inbox row is the current page only when the queue on screen is exactly
 * its queue — the Inbox itself or a conversation opened from it, carrying the
 * same criteria. "Open, assigned to Jakub" is not the All row.
 */
export const isCommsInboxRowActive = (
  row: CommsInboxCriteria,
  pathname: string,
  search: string,
): boolean => {
  if (!under(pathname, '/comms/inbox') && !under(pathname, '/comms/conversations')) return false
  const current = commsInboxCriteria(search)
  const target = commsInboxCriteria(commsInboxPath(row).split('?')[1] ?? '')
  return COMMS_INBOX_CRITERIA.every((key) => (current[key] ?? '') === (target[key] ?? ''))
}
