import type { CommsEndpoint } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import { CommsProviderMark } from '../../../components/features/comms/CommsProviderMark'
import {
  commsInboxPath,
  type CommsInboxCriteria,
} from '../../../components/features/comms/inbox-criteria'
import type { IconName } from '../../../components/primitives/icons'
import type {
  SidebarMenuItem,
  SidebarMenuModel,
  SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import type { CommsContactCounts } from '@nessie/schemas'
import type { CommsConversationCounts } from '../../../facades/comms/overview'
import type { CommsTeam } from '../../../facades/comms/teams'
import {
  commsContactsPath,
  commsMenuExpanded,
  commsMenuSection,
  isCommsContactsRowActive,
  isCommsInboxRowActive,
  type CommsContactsRow,
} from '../comms-menu'

const VIEWS = ['all', 'mine', 'unassigned'] as const
const VIEW_ICONS: Record<(typeof VIEWS)[number], IconName> = {
  all: 'conversations',
  mine: 'person',
  unassigned: 'unassigned',
}

/** Inbox's row id, which is also the id its open/closed state is asked by. */
export const INBOX_EXPANSION_ID = 'inbox'

/** Contacts' row id, likewise. */
export const CONTACTS_EXPANSION_ID = 'contacts'

export type ClientsMenuAccount =Pick<CommsEndpoint, 'id' | 'label' | 'provider'>

/** One team's lifecycle stages, in its CRM's order, with the customers in each. */
export type ClientsMenuLifecycle = {
  stages: ReadonlyArray<{ count: number; key: string; label: string }>
  teamId: string
}

export type ClientsMenuInput = {
  /** The accounts the reader may read, each a queue of its own. */
  accounts: readonly ClientsMenuAccount[]
  /** Contacts and open merge suggestions the reader may see; absent until the read lands. */
  contactCounts?: CommsContactCounts | undefined
  /**
   * The stages of the one team a stage count can be read for, or nothing: a
   * count across two CRMs is not one number (contact-identities/surfaces.md §1).
   */
  lifecycle?: ClientsMenuLifecycle | null
  /** Open conversations per Inbox view; absent until the read lands. */
  counts: CommsConversationCounts | undefined
  pathname: string
  search: string
  /** The single-column layout, where this menu is the Clients tab's page. */
  single: boolean
  t: { comms: TFunction<'comms'>; savedReplies: TFunction<'commsSavedReplies'> }
  /** Each team's own open conversations; a team whose read has not landed is absent. */
  teamOpenCounts: Readonly<Record<string, number>>
  teams: readonly CommsTeam[]
}

/**
 * What the Clients menu holds (docs/plans/2026-09-28-comms/dashboard.md §3):
 * Dashboard, Inbox, Contacts and Settings, one after another — nothing is
 * pinned to the foot of the menu, where a row is a long way from the rows it
 * belongs with — and under no title, because the tab above already says
 * Clients. Every row carries its mark, the rows under Inbox and Settings
 * included. A wide layout starts Inbox open only on its own routes; on a phone
 * this menu is the Clients tab's page, and every row shows at once. Inbox's
 * chevron opens and closes it either way.
 */
export const buildClientsMenuModel = ({
  accounts,
  contactCounts,
  counts,
  lifecycle,
  pathname,
  search,
  single,
  t,
  teamOpenCounts,
  teams,
}: ClientsMenuInput): SidebarMenuModel => {
  const section = commsMenuSection(pathname)
  const onMail = pathname === '/mail' || pathname.startsWith('/mail/')
  const current = (criteria: CommsInboxCriteria): boolean => isCommsInboxRowActive(criteria, pathname, search)

  // A plain tally, said only when there is something to count.
  const open = (value: number | undefined): SidebarMenuRow['count'] =>
    (value && value > 0
      ? { label: t.comms('menu.openCount', { count: value }), text: String(value) }
      : undefined)

  const queue = (
    id: string,
    label: string,
    leading: SidebarMenuRow['leading'],
    criteria: CommsInboxCriteria,
    count?: number,
  ): SidebarMenuRow => ({
    count: open(count),
    id,
    kind: 'row',
    label,
    leading,
    selection: current(criteria) ? 'current' : undefined,
    to: commsInboxPath(criteria),
  })

  const page = (
    id: string,
    label: string,
    icon: IconName,
    to: string,
    selected: boolean,
  ): SidebarMenuRow => ({
    id,
    kind: 'row',
    label,
    leading: { icon },
    selection: selected ? 'current' : undefined,
    to,
  })

  const underInbox: SidebarMenuItem[] = [
    ...VIEWS.map((view) => queue(`view:${view}`, t.comms(`views.${view}`), { icon: VIEW_ICONS[view] },
      { view }, counts?.[view])),
    // One team is the whole Inbox: a list of one says nothing the Inbox has not.
    ...(teams.length > 1
      ? [
        { id: 'teams', kind: 'heading' as const, label: t.comms('navigation.teams') },
        ...teams.map((team) => queue(`team:${team.id}`, team.name, { icon: 'team' },
          { team: team.id, view: 'all' }, teamOpenCounts[team.id])),
      ]
      : []),
    ...(accounts.length > 0
      ? [
        { id: 'accounts', kind: 'heading' as const, label: t.comms('navigation.accounts') },
        ...accounts.map((account) => queue(
          `account:${account.id}`,
          account.label,
          // A network's own mark says whose the account is, and names it for
          // assistive tech: a Page's Facebook and Instagram accounts share its
          // name. Email has no mark of its own and takes the library's envelope.
          account.provider === 'email'
            ? { icon: 'mail' }
            : <CommsProviderMark labelled provider={account.provider} size={16} />,
          { endpoint: account.id, view: 'all' },
        )),
      ]
      : []),
    page('mailboxes', t.comms('navigation.mailboxes'), 'mailboxes', '/mail', onMail),
  ]
  const inboxRowCurrent = underInbox.some((item) => item.kind === 'row' && item.selection === 'current')

  // Contacts' own lists: everyone, the merge suggestions, and one team's
  // lifecycle stages (contact-identities/surfaces.md §1).
  const contacts = (id: string, label: string, icon: IconName, target: CommsContactsRow,
    count: { label: string; value: number }): SidebarMenuRow => ({
    count: count.value > 0 ? { label: count.label, text: String(count.value) } : undefined,
    id,
    kind: 'row',
    label,
    leading: { icon },
    selection: isCommsContactsRowActive(target, pathname, search) ? 'current' : undefined,
    to: commsContactsPath(target),
  })
  const everyone = contactCounts?.all ?? 0
  const suggested = contactCounts?.suggestions ?? 0
  const underContacts: SidebarMenuItem[] = [
    contacts('contacts:all', t.comms('navigation.contactsAll'), 'users', { view: 'all' },
      { label: t.comms('menu.contactCount', { count: everyone }), value: everyone }),
    contacts('contacts:suggestions', t.comms('navigation.mergeSuggestions'), 'merge', { view: 'suggestions' },
      { label: t.comms('menu.suggestionCount', { count: suggested }), value: suggested }),
    ...(lifecycle && lifecycle.stages.length > 0
      ? [
        { id: 'lifecycle', kind: 'heading' as const, label: t.comms('navigation.lifecycle') },
        ...lifecycle.stages.map((stage) => contacts(`stage:${stage.key}`, stage.label, 'lifecycleStage',
          { stage: stage.key, team: lifecycle.teamId, view: 'all' },
          { label: t.comms('menu.stageCount', { count: stage.count }), value: stage.count })),
      ]
      : []),
  ]
  const contactsRowCurrent = underContacts.some((item) => item.kind === 'row' && item.selection === 'current')

  return {
    frame: 'aside',
    groups: [{
      // No title: the tab above already says Clients.
      id: 'clients',
      items: {
        items: [
          {
            ...page('dashboard', t.comms('navigation.dashboard'), 'dashboard', '/comms/dashboard',
              section === 'dashboard'),
            leading: undefined,
            tone: 'title',
          },
          {
            ...queue(INBOX_EXPANSION_ID, t.comms('navigation.inbox'), { icon: 'inbox' }, { view: 'all' },
              counts?.all),
            children: { items: underInbox, status: 'ready' },
            // Open on its own routes, and always on a phone, until the reader
            // presses the chevron (useClientsMenuExpansion).
            expansion: {
              labels: {
                collapse: t.comms('menu.collapse', { name: t.comms('navigation.inbox') }),
                expand: t.comms('menu.expand', { name: t.comms('navigation.inbox') }),
              },
              mode: 'toggle',
              startsExpanded: commsMenuExpanded('inbox', pathname, single),
            },
            // While a row beneath it is the page on screen, Inbox is the softer
            // parent and `aria-current` stays with that row.
            selection: section === 'inbox' ? (inboxRowCurrent ? 'ancestor' : 'current') : undefined,
          },
          {
            ...page(CONTACTS_EXPANSION_ID, t.comms('navigation.contacts'), 'contacts', '/comms/customers', false),
            children: { items: underContacts, status: 'ready' },
            // Open on its own routes, and always on a phone, until the reader
            // presses the chevron, as Inbox is (useClientsMenuExpansion).
            expansion: {
              labels: {
                collapse: t.comms('menu.collapse', { name: t.comms('navigation.contacts') }),
                expand: t.comms('menu.expand', { name: t.comms('navigation.contacts') }),
              },
              mode: 'toggle',
              startsExpanded: commsMenuExpanded('contacts', pathname, single),
            },
            // A contact's page is none of the lists: Contacts itself is current there.
            selection: section === 'contacts' ? (contactsRowCurrent ? 'ancestor' : 'current') : undefined,
          },
          {
            ...page('settings', t.comms('navigation.settings'), 'settings', '/comms/accounts',
              pathname.startsWith('/comms/accounts')),
            leading: undefined,
            tone: 'title',
            children: {
              items: [
                page('saved-replies', t.savedReplies('title'), 'savedReplies', '/comms/saved-replies',
                  pathname === '/comms/saved-replies'),
                page('customer-records', t.comms('navigation.crmSettings'), 'database',
                  '/comms/crm-settings', pathname === '/comms/crm-settings'),
              ],
              status: 'ready',
            },
            expansion: { mode: 'open' },
          },
        ],
        status: 'ready',
      },
    }],
    id: 'clients',
    label: t.comms('navigation.section'),
  }
}
