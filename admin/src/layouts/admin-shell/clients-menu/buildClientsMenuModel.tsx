import { LifecycleStageMark } from '../../../components/features/comms/LifecycleStageMark'
import type { CommsLifecycleStage } from '@nessie/schemas'
import type { CommsContactCounts, CommsEndpoint, ConnectedMailAccountRecord } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import { CommsProviderMark } from '../../../components/features/comms/CommsProviderMark'
import { commsInboxPath, type CommsInboxCriteria } from '../../../components/features/comms/inbox-criteria'
import { MailProviderMark } from '../../../components/features/mailbox/MailProviderMark'
import { Icon, type IconName } from '../../../components/primitives/icons'
import {
  groupExpansionId,
  type SidebarMenuChildren,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import { mailPath } from '../../../facades/mail/hooks'
import type { CommsConversationCounts } from '../../../facades/comms/overview'
import type { CommsTeam } from '../../../facades/comms/teams'
import { compareClientsNames, mailboxOrderId, orderMailboxes } from './mailbox-order'
import { outboxMenuGroup, type ClientsMenuOutbox } from './outbox-menu-group'
import {
  COMMS_NEWSLETTER_ROWS,
  COMMS_OUTREACH_ROWS,
  commsContactsPath,
  commsMenuSection,
  commsNewsletterPath,
  commsOutreachPath,
  isCommsContactsRowActive,
  isCommsInboxRowActive,
  isCommsNewsletterRowActive,
  isCommsOutreachRowActive,
  type CommsNewsletterRow,
  type CommsOutreachRow,
  type CommsContactsRow,
} from '../comms-menu'

const NEWSLETTER_ICONS: Record<CommsNewsletterRow, IconName> = {
  campaigns: 'newsletter', forms: 'checklist', performance: 'trendingUp', settings: 'settings',
}

const OUTREACH_ICONS: Record<CommsOutreachRow, IconName> = { batches: 'announcements', templates: 'list' }

const VIEWS = ['all', 'mine', 'unassigned'] as const
const VIEW_ICONS: Record<(typeof VIEWS)[number], IconName> = {
  all: 'conversations',
  mine: 'person',
  unassigned: 'unassigned',
}

/** The shared menu asks for each section's open/closed state by its group id. */
export const INBOX_EXPANSION_ID = groupExpansionId('inbox')

/** Newsletter's section id, likewise. */
export const NEWSLETTER_EXPANSION_ID = groupExpansionId('newsletter')

/** Outreach's section id, likewise. */
export const OUTREACH_EXPANSION_ID = groupExpansionId('outreach')

/** The Outbox's section id, likewise. */
export const OUTBOX_EXPANSION_ID = groupExpansionId('outbox')

/** Contacts' section id, likewise. */
export const CONTACTS_EXPANSION_ID = groupExpansionId('contacts')

/** Businesses' section id, likewise. */
export const BUSINESSES_EXPANSION_ID = groupExpansionId('businesses')
export const ACCOUNTS_EXPANSION_ID = 'inbox-accounts'
export const INBOX_LIFECYCLE_EXPANSION_ID = 'inbox-lifecycle'
/**
 * People's lifecycle fold. Its id is the one Records' fold had, so the choice a
 * reader saved before People replaced All and Records still holds.
 */
export const PEOPLE_EXPANSION_ID = 'records'

/** Mailboxes' section id, likewise. */
export const MAILBOXES_EXPANSION_ID = groupExpansionId('mailboxes')

export type ClientsMenuAccount = Pick<CommsEndpoint, 'id' | 'label' | 'provider'> & Partial<Pick<CommsEndpoint, 'teamId' | 'mailboxConnectionId'>>

/**
 * A mailbox connected as the reader. `problem` is why it cannot be read, in the
 * reader's words, so a mailbox that needs reconnecting keeps its doorway to the fix.
 */
export type ClientsMenuMailbox = Pick<ConnectedMailAccountRecord, 'address' | 'id' | 'label' | 'scope' | 'source'> & {
  problem?: string
}

/** One of the team's lists: a named set of contacts for one purpose. */
export type ClientsMenuList = { count: number; id: string; name: string }

/** One team's lifecycle stages, in its CRM's order, with the customers in each. */
export type ClientsMenuLifecycle = {
  stages: ReadonlyArray<{ count?: number | undefined } & CommsLifecycleStage>
  teamId: string
}

/**
 * The Inbox's lifecycle stages: the team's CRM stages in its own order, each
 * with the open conversations in it once that read has landed.
 */
export type ClientsMenuInboxStages = {
  stages: ReadonlyArray<{ count?: number | undefined } & CommsLifecycleStage>
}

export type ClientsMenuStageState =
  (Exclude<SidebarMenuChildren, { status: 'ready' }> & { retainRows?: boolean })
  | { status: 'denied'; message: string }

/** Shared notes can sit beside existing rows when only their refresh failed. */
const stageChildren = (id: string, items: SidebarMenuItem[], state?: ClientsMenuStageState): SidebarMenuChildren =>
  state?.status === 'denied' ? { status: 'ready', items: [{
    id: `${id}:denied`, kind: 'note', tone: 'error', text: state.message,
  }] } : state?.status === 'error' && state.retainRows ? { status: 'ready', items: [...items, {
    id: `${id}:refresh-error`, kind: 'note', tone: 'error', text: state.message,
    action: { label: state.retryLabel, onPress: state.onRetry },
  }] } : state ?? { status: 'ready', items }

const stageMark = (stage: CommsLifecycleStage) => <LifecycleStageMark stage={stage} />

export type ClientsMenuInput = {
  /** The accounts the reader may read, each a queue of its own. */
  accounts: readonly ClientsMenuAccount[]
  accountAttention?: Readonly<Record<string, number>> | undefined
  /** Contacts, those not in the CRM yet and open merge suggestions; absent until the read lands. */
  contactCounts?: CommsContactCounts | undefined
  /**
   * The reader's team keeps its people in a CRM. Without one nobody is "not in
   * it yet", so the row that counts them is not drawn.
   */
  hasCrm?: boolean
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
  /** Keep the disclosure reachable before its first read, including when folded. */
  inboxStageDoorway?: boolean
  inboxStageState?: ClientsMenuStageState | undefined
  recordsStageState?: ClientsMenuStageState | undefined
  /** Mailboxes connected as the reader; absent until the read lands. */
  mailboxes?: readonly ClientsMenuMailbox[] | undefined
  /** The team's lists, oldest first; absent until the read lands. */
  lists?: readonly ClientsMenuList[] | undefined
  mailboxOrder?: readonly string[]
  /**
   * The Outbox section, above the Inbox: messages agents prepared for a person
   * to send (docs/standards/clients-outbox.md). Absent only where a caller draws no Outbox.
   */
  outbox?: ClientsMenuOutbox
  onReorderMailboxes?: (ids: string[]) => void
  onMailboxSettings?: (mailbox: ClientsMenuMailbox) => void
  onConnectMailbox: () => void
  onCreateContact: () => void
  onCreateList: () => void
  onDeleteList: (id: string) => void

  pathname: string
  search: string
  t: { comms: TFunction<'comms'> }
  /** Each team's own open conversations; a team whose read has not landed is absent. */
  teamOpenCounts: Readonly<Record<string, number>>
  teams: readonly CommsTeam[]
}

/**
 * Clients' work destinations; configuration lives in Admin's Clients group.
 * Mailboxes offers the first connection or opens the reader's mailboxes.
 * Merge suggestions appear while there is one to answer, and Locations
 * sit under the Businesses they belong to
 * (dashboard.md §3).
 */
export const buildClientsMenuModel = ({
  accounts,
  accountAttention,
  contactCounts,
  counts,
  hasCrm = false,
  inboxStages,
  inboxStageDoorway,
  inboxStageState,
  recordsStageState,
  lifecycle,
  lists,
  mailboxes,
  mailboxOrder,
  outbox,
  onReorderMailboxes,
  onConnectMailbox,
  onMailboxSettings,
  onCreateContact,
  onCreateList,
  onDeleteList,

  pathname,
  search,
  t,
  teamOpenCounts,
  teams,
}: ClientsMenuInput): SidebarMenuModel => {
  const section = commsMenuSection(pathname)
  const sortedTeams = [...teams].sort((a, b) => compareClientsNames(a.name, b.name) || a.id.localeCompare(b.id))
  const sortedAccounts = [...accounts].sort((a, b) => compareClientsNames(a.label, b.label) || a.id.localeCompare(b.id))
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
  const hasStageDoorway = inboxStageDoorway || inboxStageState || inboxStages?.stages.length
  const stageQueues: SidebarMenuItem[] = hasStageDoorway && accounts.length > 0
    ? [{
        id: INBOX_LIFECYCLE_EXPANSION_ID, kind: 'fold', label: t.comms('navigation.lifecycle'),
        indentChildren: true, startsOpen: true,
        children: stageChildren('inbox-stages', (inboxStages?.stages ?? []).map((stage) =>
          queue(`inbox-stage:${stage.key}`, stage.label, stageMark(stage), { stage: stage.key, view: 'all' },
            stage.count)), inboxStageState),
      }]
    : []

  // Each mailbox is its own door, marked with its service. One that cannot be
  // read stays listed with the reason, so the way to fix it is not hidden.
  // All opens them side by side, with their states and Connect a mailbox.
  const byMailbox = new Map(accounts.filter((account) => account.mailboxConnectionId)
    .map((account) => [account.mailboxConnectionId, account]))
  const teamHint = (account: ClientsMenuAccount | undefined) => {
    const team = teams.find((team) => team.id === account?.teamId)
    return team ? t.comms('menu.sharedMailboxTeam', { team: team.name }) : t.comms('menu.teamMailbox')
  }
  const channelRow = (account: ClientsMenuAccount): SidebarMenuRow => ({
    ...queue(`account:${account.id}`, account.label,
      account.provider === 'email' ? { icon: 'mail' } : (
        <CommsProviderMark labelled provider={account.provider} size={16} />
      ), { endpoint: account.id, view: 'all' }),
    hint: account.provider === 'email' ? teamHint(account) : undefined,
    badge: accountAttention?.[account.id] ? {
      count: accountAttention[account.id]!,
      label: t.comms('menu.attentionCount', { count: accountAttention[account.id] }),
    } : undefined,
  })
  const linkedChannels = new Set<string>()
  const mailboxRows: SidebarMenuRow[] = orderMailboxes(mailboxes ?? [], mailboxOrder).map((mailbox) => {
    const channel = mailbox.scope === 'shared' && mailbox.source === 'mailbox' ? byMailbox.get(mailbox.id) : undefined
    if (channel) linkedChannels.add(channel.id)
    const settings = t.comms('accounts.syncHealth.openMailboxSettings')
    const menu = onMailboxSettings && { label: settings, items: [{
      id: 'mailbox-settings', icon: 'settings' as const, label: settings, onPress: () => onMailboxSettings(mailbox),
    }] }
    if (channel) return { ...channelRow(channel), id: mailboxOrderId(mailbox), menu }

    const to = mailPath({ accountId: mailbox.id, source: mailbox.source })
    return {
      id: mailboxOrderId(mailbox),
      kind: 'row',
      label: mailbox.label,
      hint: mailbox.scope === 'personal' ? t.comms('menu.onlyYou') : teamHint(undefined),
      menu,
      leading: <MailProviderMark address={mailbox.address} labelled source={mailbox.source} />,
      selection: pathname === to || pathname.startsWith(`${to}/`) ? 'current' : undefined,
      to,
      trailing: mailbox.problem ? (
        <span className="text-[color:var(--warning-text)]" title={mailbox.problem}>
          <Icon name="circleAlert" size="sm" />
          <span className="sr-only">{mailbox.problem}</span>
        </span>
      ) : undefined,
    }
  })
  const hasMailboxes = mailboxRows.length > 0

  const accountRows = [
    ...sortedAccounts.filter((account) => !linkedChannels.has(account.id)).map(channelRow),
    ...mailboxRows,
  ]

  const underInbox: SidebarMenuItem[] = [
    ...VIEWS.map((view) =>
      queue(`view:${view}`, t.comms(`views.${view}`), { icon: VIEW_ICONS[view] }, { view }, counts?.[view]),
    ),
    // One team is the whole Inbox: a list of one says nothing the Inbox has not.
    ...(teams.length > 1
      ? [
          { id: 'teams', kind: 'heading' as const, label: t.comms('navigation.teams') },
          ...sortedTeams.map((team) =>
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
    ...(accountRows.length > 0
      ? [{
          id: ACCOUNTS_EXPANSION_ID, kind: 'fold' as const, label: t.comms('navigation.accounts'),
          indentChildren: true, startsOpen: true,
          children: {
            status: 'ready' as const,
            items: accountRows,
            reorder: onReorderMailboxes && mailboxRows.length > 1 ? {
              ids: mailboxRows.map((row) => row.id),
              onReorder: onReorderMailboxes,
              handleLabel: (label: string) => t.comms('menu.reorderMailbox', { label }),
              instructions: t.comms('menu.reorderInstructions'),
              announcement: (label: string, position: number, count: number) =>
                t.comms('menu.reorderPosition', { label, position, total: count }),
              cancelled: (label: string) => t.comms('menu.reorderCancelled', { label }),
            } : undefined,
          },
        }]
      : []),
    // The stage queues come last in the Inbox section, under their own heading.
    ...stageQueues,
  ]

  // Contacts' own lists: the people, one team's lifecycle stages of them, the
  // contacts still to be put in the CRM, the team's lists, and the merge
  // suggestions waiting for an answer (docs/plans/2026-10-16-clients-people-list.md §1).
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
  const unlinked = hasCrm ? contactCounts?.unlinked ?? 0 : 0
  const suggested = contactCounts?.suggestions ?? 0
  const underContacts: SidebarMenuItem[] = [
    // People carries no count: how many there are is not news.
    {
      ...contacts('contacts:people', t.comms('navigation.people'), 'users', { view: 'people' }),
      expansion: { id: PEOPLE_EXPANSION_ID, mode: 'toggle', startsExpanded: false,
        labels: { expand: t.comms('menu.expandPeople'), collapse: t.comms('menu.collapsePeople') } },
      children: stageChildren('record-stages', (lifecycle?.stages ?? []).map((stage) => ({
        ...contacts(`stage:${stage.key}`, stage.label, 'lifecycleStage',
          { stage: stage.key, team: lifecycle!.teamId, view: 'people' },
          stage.count === undefined ? undefined : { label: t.comms('menu.stageCount', { count: stage.count }), value: stage.count }),
        leading: stageMark(stage),
      })), recordsStageState),
    },
    // Who still needs a decision — link them to a person, or create one —
    // while there is anyone, and only where there is a CRM to put them in.
    ...(unlinked > 0
      ? [contacts(
          'contacts:unlinked',
          t.comms('navigation.unlinked'),
          'link',
          { view: 'unlinked' },
          { label: t.comms('menu.unlinkedCount', { count: unlinked }), value: unlinked },
        )]
      : []),
    // The forms on the team's websites that people write in through; each fills a list of its own.
    page('contacts:forms', t.comms('navigation.contactForms'), 'message', '/comms/contact-forms',
      pathname === '/comms/contact-forms' || pathname.startsWith('/comms/contact-forms/')),
    // The team's lists, each a door onto its members. Renaming and deleting
    // are the row's own "⋯", so a list with nothing in it is still one row.
    ...(lists && lists.length > 0
      ? [
          { id: 'lists', kind: 'heading' as const, label: t.comms('navigation.lists') },
          ...lists.map((list): SidebarMenuRow => ({
            ...contacts(
              `list:${list.id}`,
              list.name,
              'list',
              { list: list.id, view: 'people' },
              { label: t.comms('menu.listCount', { count: list.count }), value: list.count },
            ),
            menu: {
              items: [

                {
                  icon: 'trash',
                  id: `delete:${list.id}`,
                  label: t.comms('menu.deleteList'),
                  onPress: () => onDeleteList(list.id),
                  tone: 'danger' as const,
                },
              ],
              label: t.comms('menu.listMenu', { name: list.name }),
            },
          })),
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
          page('tasks', t.comms('navigation.tasks'), 'checklist', '/comms/tasks', pathname.startsWith('/comms/tasks')),
        ],
        status: 'ready',
      },
    },
    // What agents prepared and nobody has sent yet, over what customers wrote.
    ...(outbox ? [outboxMenuGroup(outbox, pathname, search)] : []),
    {
      header: { label: t.comms('navigation.inbox') },
      id: 'inbox',
      items: { items: underInbox, status: 'ready' },
    },
    // What the team sends, after what it receives: the campaigns, how they
    // did, and the few settings that are not one campaign's.
    {
      header: { label: t.comms('navigation.newsletter') },
      id: 'newsletter',
      items: {
        items: COMMS_NEWSLETTER_ROWS.map((row) =>
          page(`newsletter:${row}`, t.comms(`navigation.${row === 'forms' ? 'signupForms' : row}`), NEWSLETTER_ICONS[row],
            commsNewsletterPath(row), isCommsNewsletterRowActive(row, pathname, search))),
        status: 'ready',
      },
    },
    // One short message to many people on a text, email or WhatsApp channel,
    // beside the newsletter it is not.
    {
      header: { label: t.comms('navigation.outreach') },
      id: 'outreach',
      items: {
        items: COMMS_OUTREACH_ROWS.map((row) =>
          page(`outreach:${row}`, t.comms(`navigation.outreachRows.${row}`), OUTREACH_ICONS[row],
            commsOutreachPath(row), isCommsOutreachRowActive(row, pathname, search))),
        status: 'ready',
      },
    },
    {
      // The "+" offers the two things a person makes here: contacts, and a
      // list to keep some of them in.
      header: {
        label: t.comms('navigation.contacts'),
        menu: {
          items: [
            { icon: 'users', id: 'create-contact', label: t.comms('menu.addContacts'), onPress: onCreateContact },
            { icon: 'list', id: 'create-list', label: t.comms('menu.newList'), onPress: onCreateList },
          ],
          label: t.comms('menu.contactsMenu'),
        },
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
    // An empty list offers setup once the read succeeds. Keep that action
    // visible even if the reader previously collapsed their mailbox list.
    ...(mailboxes
      ? [{
          header: {
            action: hasMailboxes ? {
              icon: 'plus' as const,
              id: 'connect-mailbox',
              label: t.comms('navigation.connectMailbox'),
              onPress: onConnectMailbox,
            } : undefined,
            collapsible: hasMailboxes,
            label: t.comms('navigation.mailboxes'),
          },
          id: 'mailboxes',
          items: {
            items: hasMailboxes ? [
              page('mailboxes:all', t.comms('navigation.mailboxesAll'), 'mailboxes', '/mail', pathname === '/mail'),
            ] : [{
              id: 'mailboxes:connect-first',
              kind: 'row' as const,
              label: t.comms('navigation.connectFirstMailbox'),
              leading: { icon: 'plus' as const },
              onSelect: onConnectMailbox,
            }],
            status: 'ready' as const,
          },
        }]
      : []),
  ]

  return {
    frame: 'aside',
    groups,
    id: 'clients',
    label: t.comms('navigation.section'),
  }
}
