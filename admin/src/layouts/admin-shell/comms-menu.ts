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
import {
  OUTREACH_HOME_PATH,
  OUTREACH_HOME_TABS,
  outreachHomePath,
  type OutreachHomeTab,
} from '../../components/features/comms/outreach/outreach-model'

export type CommsMenuSection =
  | 'dashboard' | 'inbox' | 'newsletter' | 'outreach' | 'contacts' | 'businesses' | 'locations'

/** Outreach's rows are its home's tabs, so the menu and the page never disagree about what is there. */
export const COMMS_OUTREACH_ROWS = OUTREACH_HOME_TABS
export type CommsOutreachRow = OutreachHomeTab
export const commsOutreachPath = outreachHomePath

/**
 * An Outreach row is current when its page is on screen: Batches on the
 * home's default tab and on every batch opened from it, any other row on its
 * own tab and on the pages opened from it.
 */
export const isCommsOutreachRowActive = (row: CommsOutreachRow, pathname: string, search: string): boolean => {
  if (pathname !== OUTREACH_HOME_PATH && !pathname.startsWith(`${OUTREACH_HOME_PATH}/`)) return false
  if (pathname.startsWith(`${OUTREACH_HOME_PATH}/batches/`)) return row === 'batches'
  if (pathname !== OUTREACH_HOME_PATH) return pathname.startsWith(`${OUTREACH_HOME_PATH}/${row}/`)
  const tab = new URLSearchParams(search).get('tab')
  return (COMMS_OUTREACH_ROWS.find((value) => value === tab) ?? 'batches') === row
}

/** Newsletter's rows: the campaigns, how they did, the signup forms that fill its lists, and its settings. */
export const COMMS_NEWSLETTER_ROWS = ['campaigns', 'performance', 'forms', 'settings'] as const
export type CommsNewsletterRow = (typeof COMMS_NEWSLETTER_ROWS)[number]

export const commsNewsletterPath = (row: CommsNewsletterRow): string =>
  row === 'campaigns' ? '/comms/newsletter' : `/comms/newsletter?tab=${row}`

/**
 * A Newsletter row is current when its page is on screen: Campaigns on the
 * home's default tab and on every campaign screen opened from it, Signup
 * forms on its tab and on every form's page, the other two on their own tab.
 */
export const isCommsNewsletterRowActive = (row: CommsNewsletterRow, pathname: string, search: string): boolean => {
  if (pathname !== '/comms/newsletter' && !pathname.startsWith('/comms/newsletter/')) return false
  if (pathname.startsWith('/comms/newsletter/forms/')) return row === 'forms'
  if (pathname !== '/comms/newsletter') return row === 'campaigns'
  const tab = new URLSearchParams(search).get('tab')
  return (tab === 'performance' || tab === 'settings' || tab === 'forms' ? tab : 'campaigns') === row
}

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
  if (under(pathname, '/comms/newsletter')) return 'newsletter'
  if (under(pathname, OUTREACH_HOME_PATH)) return 'outreach'
  if (under(pathname, '/comms/inbox') || under(pathname, '/comms/conversations') || under(pathname, '/mail'))
    return 'inbox'
  if (under(pathname, '/comms/businesses') || pathname === '/comms/fields/businesses') return 'businesses'
  if (pathname === '/comms/fields/contacts') return 'contacts'
  if (under(pathname, '/comms/contact-forms')) return 'contacts'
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

/**
 * The list a Contacts address shows (docs/plans/2026-10-16-clients-people-list.md
 * §1): People, the contacts not in the CRM yet, or Merge suggestions. `all`
 * and `records` are the older spellings of People that saved links and the
 * Dashboard still carry, so every view this does not name reads as People.
 */
export type CommsContactsView = 'people' | 'unlinked' | 'suggestions'

export const commsContactsView = (search: string): CommsContactsView => {
  const view = new URLSearchParams(search).get('view')
  return view === 'unlinked' || view === 'suggestions' ? view : 'people'
}

/** What a Contacts destination opens: People, a lifecycle stage of it, a list, the unlinked, or suggestions. */
export type CommsContactsRow = {
  view: CommsContactsView
  /** One of the team's lists, narrowing People to its members. */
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
 * the same team. People and Merge suggestions stay current under the list's
 * own team filter, which narrows them rather than naming another row. A
 * contact's page is none of these lists, so no list destination is current there.
 */
export const isCommsContactsRowActive = (
  row: CommsContactsRow,
  pathname: string,
  search: string,
): boolean => {
  if (pathname !== '/comms/customers') return false
  const params = new URLSearchParams(search)
  const view = commsContactsView(search)
  const stage = view === 'people' ? (params.get('stage') ?? '') : ''
  if (view !== row.view || stage !== (row.stage ?? '')) return false
  if ((params.get('list') ?? '') !== (row.list ?? '')) return false
  return !row.stage || (params.get('team') ?? '') === (row.team ?? '')
}
