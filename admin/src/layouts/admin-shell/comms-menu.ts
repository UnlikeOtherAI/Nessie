/**
 * The Clients menu's decisions, kept pure so they can be pinned by tests
 * (docs/plans/2026-09-28-comms/dashboard.md §3): which main section a route
 * belongs to, and whether an Inbox or Contacts row is the current page.
 */

import {
  COMMS_INBOX_CRITERIA,
  commsInboxCriteria,
  commsInboxPath,
  type CommsInboxCriteria,
} from '../../components/features/comms/inbox-criteria'

export type CommsMenuSection = 'dashboard' | 'inbox' | 'contacts' | 'businesses' | 'locations'

const under = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`)

export const commsMenuSection = (pathname: string): CommsMenuSection | null => {
  if (under(pathname, '/comms/locations')) return 'locations'
  if (
    under(pathname, '/comms/profile-model') ||
    under(pathname, '/comms/objects') ||
    under(pathname, '/comms/records') ||
    pathname === '/comms/fields/objects'
  )
    return 'businesses'
  if (under(pathname, '/comms/dashboard')) return 'dashboard'
  if (under(pathname, '/comms/inbox') || under(pathname, '/comms/conversations') || under(pathname, '/mail'))
    return 'inbox'
  if (under(pathname, '/comms/businesses') || pathname === '/comms/fields/businesses') return 'businesses'
  if (pathname === '/comms/fields/contacts') return 'contacts'
  if (under(pathname, '/comms/customers')) return 'contacts'
  return null
}

/**
 * An Inbox row is the current page only when the queue on screen is exactly
 * its queue — the Inbox itself or a conversation opened from it, carrying the
 * same criteria. "Open, assigned to Jakub" is not the All row.
 */
export const isCommsInboxRowActive = (row: CommsInboxCriteria, pathname: string, search: string): boolean => {
  if (!under(pathname, '/comms/inbox') && !under(pathname, '/comms/conversations')) return false
  const current = commsInboxCriteria(search)
  const target = commsInboxCriteria(commsInboxPath(row).split('?')[1] ?? '')
  return COMMS_INBOX_CRITERIA.every((key) => (current[key] ?? '') === (target[key] ?? ''))
}

/** What a Contacts destination opens: All, CRM records, Merge suggestions, or a lifecycle stage. */
export type CommsContactsRow = {
  view: 'all' | 'records' | 'suggestions'
  /** One of the reader's own lists, narrowing All to its members. */
  list?: string
  stage?: string
  team?: string
}

export const commsContactsPath = (row: CommsContactsRow): string => {
  const params = new URLSearchParams({ view: row.view })
  if (row.list) params.set('list', row.list)
  if (row.stage) params.set('stage', row.stage)
  if (row.team) params.set('team', row.team)
  return `/comms/customers?${params.toString()}`
}

/**
 * A Contacts row is the current page when the list on screen is its list: the
 * same view and stage, and — for a stage, which belongs to one team's CRM —
 * the same team. All and Merge suggestions stay current under the list's own
 * team filter, which narrows them rather than naming another row. A contact's
 * page is none of these lists, so no list destination is current there.
 */
export const isCommsContactsRowActive = (
  row: CommsContactsRow,
  pathname: string,
  search: string,
): boolean => {
  if (pathname !== '/comms/customers') return false
  const params = new URLSearchParams(search)
  const view =
    params.get('view') === 'suggestions'
      ? 'suggestions'
      : params.get('view') === 'records'
        ? 'records'
        : 'all'
  const stage = view === 'all' ? (params.get('stage') ?? '') : ''
  if (view !== row.view || stage !== (row.stage ?? '')) return false
  if ((params.get('list') ?? '') !== (row.list ?? '')) return false
  return !row.stage || (params.get('team') ?? '') === (row.team ?? '')
}
