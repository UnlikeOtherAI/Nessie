import type { CommsContactCounts, CommsEndpoint } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import { CommsProviderMark } from '../../../components/features/comms/CommsProviderMark'
import { commsInboxPath, type CommsInboxCriteria } from '../../../components/features/comms/inbox-criteria'
import { Icon, type IconName } from '../../../components/primitives/icons'
import {
  groupExpansionId,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import type { CommsConversationCounts } from '../../../facades/comms/overview'
import type { CommsTeam } from '../../../facades/comms/teams'
import {
  commsContactsPath,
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

/** The shared menu asks for each section's open/closed state by its group id. */
export const INBOX_EXPANSION_ID = groupExpansionId('inbox')

/** Contacts' section id, likewise. */
export const CONTACTS_EXPANSION_ID = groupExpansionId('contacts')
export const LIFECYCLE_EXPANSION_ID = 'lifecycle'

export type ClientsMenuAccount = Pick<CommsEndpoint, 'id' | 'label' | 'provider'>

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
  onCreateContact: () => void
  pathname: string
  search: string
  t: { comms: TFunction<'comms'> }
  /** Each team's own open conversations; a team whose read has not landed is absent. */
  teamOpenCounts: Readonly<Record<string, number>>
  teams: readonly CommsTeam[]
}

/** Clients' work destinations; configuration lives in Admin's Clients group. */
export const buildClientsMenuModel = ({
  accounts,
  contactCounts,
  counts,
  lifecycle,
  onCreateContact,
  pathname,
  search,
  t,
  teamOpenCounts,
  teams,
}: ClientsMenuInput): SidebarMenuModel => {
  const section = commsMenuSection(pathname)
  const onMail = pathname === '/mail' || pathname.startsWith('/mail/')
  const current = (criteria: CommsInboxCriteria): boolean => isCommsInboxRowActive(criteria, pathname, search)

  // A plain tally, said only when there is something to count.
  const open = (value: number | undefined): SidebarMenuRow['count'] =>
    value && value > 0
      ? { label: t.comms('menu.openCount', { count: value }), text: String(value) }
      : undefined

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
    ...VIEWS.map((view) =>
      queue(`view:${view}`, t.comms(`views.${view}`), { icon: VIEW_ICONS[view] }, { view }, counts?.[view]),
    ),
    // One team is the whole Inbox: a list of one says nothing the Inbox has not.
    ...(teams.length > 1
      ? [
          { id: 'teams', kind: 'heading' as const, label: t.comms('navigation.teams') },
          ...teams.map((team) =>
            queue(
              `team:${team.id}`,
              team.name,
              { icon: 'team' },
              { team: team.id, view: 'all' },
              teamOpenCounts[team.id],
            ),
          ),
        ]
      : []),
    ...(accounts.length > 0
      ? [
          { id: 'accounts', kind: 'heading' as const, label: t.comms('navigation.accounts') },
          ...accounts.map((account) =>
            queue(
              `account:${account.id}`,
              account.label,
              // A network's own mark says whose the account is, and names it for
              // assistive tech: a Page's Facebook and Instagram accounts share its
              // name. Email has no mark of its own and takes the library's envelope.
              account.provider === 'email' ? (
                { icon: 'mail' }
              ) : (
                <CommsProviderMark labelled provider={account.provider} size={16} />
              ),
              { endpoint: account.id, view: 'all' },
            ),
          ),
        ]
      : []),
    page('mailboxes', t.comms('navigation.mailboxes'), 'mailboxes', '/mail', onMail),
  ]

  // Contacts' own lists: everyone, the merge suggestions, and one team's
  // lifecycle stages (contact-identities/surfaces.md §1).
  const contacts = (
    id: string,
    label: string,
    icon: IconName,
    target: CommsContactsRow,
    count?: { label: string; value: number },
  ): SidebarMenuRow => ({
    count: count && count.value > 0 ? { label: count.label, text: String(count.value) } : undefined,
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
    contacts(
      'contacts:all',
      t.comms('navigation.contactsAll'),
      'users',
      { view: 'all' },
      { label: t.comms('menu.contactCount', { count: everyone }), value: everyone },
    ),
    contacts('contacts:records', t.comms('navigation.crmRecords'), 'contacts', { view: 'records' }),
    ...(lifecycle && lifecycle.stages.length > 0
      ? [
          {
            id: LIFECYCLE_EXPANSION_ID,
            kind: 'fold' as const,
            indentChildren: true,
            label: t.comms('navigation.lifecycle'),
            startsOpen: true,
            children: {
              status: 'ready' as const,
              items: lifecycle.stages.map((stage) => ({
                ...contacts(
                  `stage:${stage.key}`,
                  stage.label,
                  'lifecycleStage',
                  { stage: stage.key, team: lifecycle.teamId, view: 'all' },
                  { label: t.comms('menu.stageCount', { count: stage.count }), value: stage.count },
                ),
                leading: (
                  <span className="clients-lifecycle-icon" data-stage={stage.key}>
                    <Icon name="lifecycleStage" />
                  </span>
                ),
              })),
            },
          },
        ]
      : []),
  ]
  const groups: SidebarMenuGroup[] = [
    {
      id: 'top',
      items: {
        items: [
          page(
            'dashboard',
            t.comms('navigation.dashboard'),
            'dashboard',
            '/comms/dashboard',
            section === 'dashboard',
          ),
        ],
        status: 'ready',
      },
    },
    {
      header: { label: t.comms('navigation.inbox') },
      id: 'inbox',
      items: { items: underInbox, status: 'ready' },
    },
    {
      header: {
        action: {
          icon: 'plus',
          id: 'create-contact',
          label: t.comms('menu.addContact'),
          onPress: onCreateContact,
        },
        label: t.comms('navigation.contacts'),
      },
      id: 'contacts',
      items: { items: underContacts, status: 'ready' },
    },
    {
      id: 'businesses',
      items: {
        items: [
          page(
            'businesses',
            t.comms('navigation.businesses'),
            'organisation',
            '/comms/businesses',
            section === 'businesses',
          ),
          page(
            'locations',
            t.comms('navigation.locations'),
            'organisation',
            '/comms/locations',
            pathname === '/comms/locations',
          ),
        ],
        status: 'ready',
      },
    },
    {
      id: 'suggestions',
      items: {
        items: [{
          ...contacts(
            'contacts:suggestions',
            t.comms('navigation.mergeSuggestions'),
            'merge',
            { view: 'suggestions' },
            { label: t.comms('menu.suggestionCount', { count: suggested }), value: suggested },
          ),
          // Keep dismissed history reachable even when there is no open work.
          tone: contactCounts !== undefined && suggested === 0 ? 'quiet' : undefined,
        }],
        status: 'ready',
      },
    },
  ]

  return {
    frame: 'aside',
    groups,
    id: 'clients',
    label: t.comms('navigation.section'),
  }
}
