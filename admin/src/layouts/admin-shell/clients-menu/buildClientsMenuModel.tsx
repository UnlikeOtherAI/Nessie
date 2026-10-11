import type { CommsContactCounts, CommsEndpoint } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import { CommsProviderMark } from '../../../components/features/comms/CommsProviderMark'
import { commsInboxPath, type CommsInboxCriteria } from '../../../components/features/comms/inbox-criteria'
import { lifecycleStageTone } from '../../../components/features/comms/lifecycle-stage'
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

/** Businesses' section id, likewise. */
export const BUSINESSES_EXPANSION_ID = groupExpansionId('businesses')
export const LIFECYCLE_EXPANSION_ID = 'lifecycle'

export type ClientsMenuAccount = Pick<CommsEndpoint, 'id' | 'label' | 'provider'>

/** One team's lifecycle stages, in its CRM's order, with the customers in each. */
export type ClientsMenuLifecycle = {
  stages: ReadonlyArray<{ count: number; key: string; label: string }>
  teamId: string
}

/**
 * The Inbox's lifecycle stages: the team's CRM stages in its own order, each
 * with the open conversations in it once that read has landed.
 */
export type ClientsMenuInboxStages = {
  stages: ReadonlyArray<{ count?: number | undefined; key: string; label: string }>
}

/** A stage's mark, in its stage's tone, wherever the menu lists stages. */
const stageMark = (key: string) => (
  <span className="clients-lifecycle-icon" data-stage-tone={lifecycleStageTone(key)}>
    <Icon name="lifecycleStage" />
  </span>
)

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
  /**
   * The Inbox's stage queues, while the Inbox is open and the selected team
   * has a CRM; nothing otherwise (inbox.md §2).
   */
  inboxStages?: ClientsMenuInboxStages | null
  /** Mailboxes connected as the reader that they may read; absent until the read lands. */
  mailboxes?: number | undefined
  onCreateContact: () => void
  pathname: string
  search: string
  t: { comms: TFunction<'comms'> }
  /** Each team's own open conversations; a team whose read has not landed is absent. */
  teamOpenCounts: Readonly<Record<string, number>>
  teams: readonly CommsTeam[]
}

/**
 * Clients' work destinations; configuration lives in Admin's Clients group.
 * A row is drawn only where it opens onto something: Mailboxes once the
 * reader has a mailbox of their own, Merge suggestions while there is one to
 * answer, Locations under the Businesses they belong to (dashboard.md §3).
 */
export const buildClientsMenuModel = ({
  accounts,
  contactCounts,
  counts,
  inboxStages,
  lifecycle,
  mailboxes,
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

  // Lifecycle stages as queues, as Respond.io's Inbox has them: one row per
  // stage of the team's CRM, counting the open conversations it opens, under
  // the accounts. Without an account no conversation can be in a stage, so
  // the rows would open onto nothing.
  const stageQueues: SidebarMenuItem[] = inboxStages && inboxStages.stages.length > 0 && accounts.length > 0
    ? [
        { id: 'inbox-lifecycle', kind: 'heading' as const, label: t.comms('navigation.lifecycle') },
        ...inboxStages.stages.map((stage) =>
          queue(`inbox-stage:${stage.key}`, stage.label, stageMark(stage.key), { stage: stage.key, view: 'all' },
            stage.count),
        ),
      ]
    : []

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
    // A mailbox read as oneself is a door only for somebody who has one; for
    // everyone else the row opened onto "nothing is connected".
    ...(mailboxes && mailboxes > 0
      ? [page('mailboxes', t.comms('navigation.mailboxes'), 'mailboxes', '/mail', onMail)]
      : []),
    // Last, under its own heading, so Mailboxes never reads as a stage.
    ...stageQueues,
  ]

  // Contacts' own lists: everyone, the CRM's records, one team's lifecycle
  // stages, and the merge suggestions waiting for an answer
  // (contact-identities/surfaces.md §1).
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
                leading: stageMark(stage.key),
              })),
            },
          },
        ]
      : []),
    // News, not furniture: the row stands while there is a suggestion to
    // answer, and its count is the reason to open it.
    ...(suggested > 0
      ? [contacts(
          'contacts:suggestions',
          t.comms('navigation.mergeSuggestions'),
          'merge',
          { view: 'suggestions' },
          { label: t.comms('menu.suggestionCount', { count: suggested }), value: suggested },
        )]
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
    // Businesses mirrors Contacts: its own header, every business, and the
    // places they have. A location is a business's, so its list hangs here.
    {
      header: { label: t.comms('navigation.businesses') },
      id: 'businesses',
      items: {
        items: [
          page(
            'businesses',
            t.comms('navigation.businessesAll'),
            'organisation',
            '/comms/businesses',
            section === 'businesses' && pathname !== '/comms/locations',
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
  ]

  return {
    frame: 'aside',
    groups,
    id: 'clients',
    label: t.comms('navigation.section'),
  }
}
