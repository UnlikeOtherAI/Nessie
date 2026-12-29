import type { SalesStage } from '@nessie/schemas/sales-lifecycle'
import { lifecycleStageTone } from '../../../../../admin/src/facades/comms/lifecycle-stage'
import { mailProviderOf, type MailProvider } from '../../../../../admin/src/facades/comms/mail-provider'
import {
  compareClientsNames as compareNames, orderMailboxes,
} from '../../../../../admin/src/layouts/admin-shell/clients-menu/mailbox-order'
import { connectedMailSettingsPath } from '../../../../../admin/src/facades/mail/settings-path'
import { counted, type NavigationCopy } from '../copy'
import type { MenuIcon } from '../menu-icons'
import {
  defineMenu, foldCommand, markCurrent, menuFold, menuHeading, menuRow, MOVE_DOWN, MOVE_UP, openCommand, RETRY_COMMAND,
  type MenuCommand, type MenuEntry, type MenuInput, type RowOptions,
} from '../menu-model'
import { sectionAllowed } from '../sections'
import {
  NO_CLIENTS_DATA, PEOPLE_FOLD, peopleExpanded, readClients, type ClientsData, type Mailbox, type Stage,
} from './clients-data'

type Words = NavigationCopy['clients']
type Counted = keyof Words['counts']
type StageKey = keyof Words['stages'] & SalesStage['key']

/** The names the product ships. A team's own name for a stage is shown as the team wrote it. */
const SHIPPED_STAGES: Readonly<Record<StageKey, string>> = {
  uncontacted: 'Uncontacted', cold: 'Contacted · Cold', prospect: 'Prospect', client: 'Client',
  rejected: 'Rejected', cancelled: 'Cancelled', other: 'Other',
}

const stageName = (stage: Stage, words: Words): string => {
  const key = Object.hasOwn(SHIPPED_STAGES, stage.key) ? stage.key as StageKey : null
  return key && SHIPPED_STAGES[key] === stage.label ? words.stages[key] : stage.label
}

export { compareNames }

const inbox = (query: Record<string, string>): string =>
  `/comms/inbox?${new URLSearchParams({ view: 'all', ...query })}`
const customers = (query: Record<string, string>): string => `/comms/customers?${new URLSearchParams(query)}`
const calendar = (query: Record<string, string>): string => `/calendar?${new URLSearchParams(query)}`

/** The service's own mark. One without a mark is a conversation, as in the web's `CommsProviderMark`. */
const PROVIDER_MARKS: Readonly<Record<string, string>> = {
  email: 'envelope', sms: 'sms', facebook: 'messenger', instagram: 'instagram', whatsapp: 'whatsapp',
}
const providerMark = (provider: string): string => PROVIDER_MARKS[provider] ?? 'webChat'

const MAILBOX_MARKS: Readonly<Record<MailProvider, string>> = {
  gmail: 'gmail', outlook: 'outlook', yahoo: 'yahooMail', icloud: 'icloud', other: 'envelope',
}
const mailboxMark = (box: Mailbox): string =>
  MAILBOX_MARKS[mailProviderOf(box.source === 'gmail' ? 'gmail' : 'mailbox', box.address)]

/**
 * The mark a lifecycle stage wears, as the web's `LifecycleStageMark` chooses it: a shipped sales stage's face,
 * else the icon a team gave its own stage, in the stage's colour or its tone.
 */
const STAGE_FACES: Readonly<Record<string, string>> = {
  cancelled: 'annoyed', client: 'laugh', cold: 'meh', other: 'meh', prospect: 'smilePlus', rejected: 'frown',
  uncontacted: 'smile',
}
const STAGE_MARKS: Readonly<Record<string, MenuIcon>> = {
  archive: 'archive', bolt: 'zap', briefcase: 'briefcase', check: 'check', 'circle-check': 'circleCheck',
  clock: 'clock', flag: 'flag', handshake: 'handshake', heart: 'heart', seedling: 'sprout', star: 'star',
  tag: 'pricing', trophy: 'trophy', user: 'person', users: 'users',
}
const stageLook = (stage: Stage): Pick<RowOptions, 'icon' | 'stage'> => {
  const face = stage.mark ? STAGE_FACES[stage.mark] : undefined
  return {
    icon: STAGE_MARKS[stage.icon ?? ''] ?? 'lifecycleStage',
    stage: {
      tone: lifecycleStageTone(stage.key), ...(face ? { face } : {}), ...(stage.color ? { color: stage.color } : {}),
    },
  }
}

class ClientsRows {
  private readonly words: Words
  constructor(private readonly data: ClientsData, private readonly input: MenuInput) {
    this.words = input.copy.clients
  }

  private tally(form: Counted, value: number): RowOptions['count'] {
    return { value, label: counted(this.words.counts[form], value, this.input.locale) }
  }

  private group(id: string, title: string, rows: MenuEntry[], options: {
    startsOpen?: boolean; commands?: MenuCommand[]; kind?: 'fold'
  } = {}): MenuEntry[] {
    return menuFold({ id, title, rows, ...options }, this.input)
  }

  private lifecycle(id: string, rows: MenuEntry[]): MenuEntry[] {
    return rows.length ? this.group(id, this.words.lifecycle, rows, { kind: 'fold' }) : []
  }

  private stageRows(id: string, stages: Stage[], form: Counted, address: (stage: Stage) => string): MenuEntry[] {
    return stages.filter(stage => stage.count > 0).map(stage =>
      menuRow(`${id}:${stage.key}`, stageName(stage, this.words), address(stage),
        { depth: 1, ...stageLook(stage), count: this.tally(form, stage.count) }))
  }

  /** A person's own account is marked, because everything else here belongs to the team. */
  private get onlyYou(): NonNullable<MenuEntry['accessories']> {
    return [{ icon: 'lock', label: this.words.onlyYou }]
  }

  top(): MenuEntry[] {
    const { words } = this
    return [
      ...(sectionAllowed(this.input.me, 'finance')
        ? [menuRow('finance', words.finance, '/finance', { icon: 'credits' })] : []),
      menuRow('dashboard', words.dashboard, '/comms/dashboard', { icon: 'dashboard' }),
      menuRow('tasks', words.tasks, '/comms/tasks', { icon: 'checklist' }),
    ]
  }

  calendars(): MenuEntry[] {
    const { accounts, kept } = this.data.calendars
    return this.group('calendars', this.words.calendars, [
      menuRow('calendar-mine', this.words.calendarMine, '/calendar'),
      menuRow('calendar-team', this.words.calendarTeam, calendar({ tab: 'team' })),
      menuRow('calendar-shifts', this.words.calendarShifts, calendar({ tab: 'shifts' })),
      ...accounts.map(({ id, name }) => menuRow(`calendar-account-${id}`, name,
        calendar({ tab: 'team', account: id, view: 'week', people: this.input.me.user.id }))),
      ...kept.map(({ id, name }) =>
        menuRow(`calendar-${id}`, name || this.words.calendarOwn, calendar({ tab: 'team', calendar: id, view: 'week' }))),
    ], { startsOpen: false })
  }

  outbox(): MenuEntry[] {
    const { counts, stages } = this.data.outbox
    const { outboxViews } = this.words
    const view = (id: keyof typeof outboxViews, icon: MenuIcon, waits: boolean) =>
      menuRow(`outbox:${id}`, outboxViews[id], id === 'to_review' ? '/comms/outbox' : `/comms/outbox?view=${id}`,
        { icon, ...(waits ? { count: this.tally('outboxCount', counts[id] ?? 0) } : {}) })
    const unsent = (counts.to_review ?? 0) + (counts.scheduled ?? 0) + (counts.with_agent ?? 0)
    return this.group('outbox', this.words.outbox, [
      view('to_review', 'eye', true), view('scheduled', 'clock', true), view('with_agent', 'bot', true),
      view('sent', 'check', false), view('skipped', 'x', false),
      ...this.lifecycle('outbox-lifecycle', [
        ...(unsent > 0 ? [menuRow('outbox:unsent', this.words.unsent, '/comms/outbox?unsent=true',
          { depth: 1, icon: 'clock', count: this.tally('outboxCount', unsent) })] : []),
        ...this.stageRows('outbox:stage', stages, 'outboxCount',
          stage => `/comms/outbox?lifecycle=${encodeURIComponent(stage.key)}`),
      ]),
    ])
  }

  /** Where one mailbox is managed: a person's own in their settings, a shared one in the team's connections. */
  private mailboxSettings(box: Mailbox): MenuCommand {
    const label = this.words.mailboxSettings
    const address = connectedMailSettingsPath({
      id: encodeURIComponent(box.id), scope: box.shared ? 'shared' : 'personal',
      // Every account Nessie reaches through a provider's sign-in is kept in one place.
      source: box.source === 'mailbox' ? 'mailbox' : 'gmail',
    })
    return { id: `mailbox-menu:${box.source}:${box.id}`, label, role: 'menu', disabled: false,
      items: [{ id: openCommand(address), label, icon: 'settings', disabled: false }] }
  }

  private accounts(): MenuEntry[] {
    const { accounts, mailboxes, numbers, attention } = this.data
    const held = new Map(accounts.filter(account => account.mailbox).map(account => [account.mailbox, account]))
    const channel = (
      account: ClientsData['accounts'][number], id = `account:${account.id}`, commands: MenuCommand[] = [],
    ) => menuRow(id, account.label, inbox({ endpoint: account.id }), {
      depth: 1, commands, mark: providerMark(account.provider),
      ...(account.personal ? { accessories: this.onlyYou } : {}),
      badge: { value: attention[account.id] ?? 0,
        label: this.words.attentionCount.replace('{{count}}', String(attention[account.id] ?? 0)) },
    })
    const problems: Record<NonNullable<Mailbox['problem']>, string> = {
      reconnect: this.words.mailboxReconnect, off: this.words.mailboxOff, 'no-access': this.words.mailboxNoAccess,
    }
    const listed = new Set<string>()
    // One that cannot be read stays listed with the reason: its page is where that is fixed.
    const boxes = orderMailboxes(mailboxes, this.input.mailboxOrder).map(box => {
      const account = box.shared && box.source === 'mailbox' ? held.get(box.id) : undefined
      const id = `mailbox:${box.source}:${box.id}`
      const commands = [this.mailboxSettings(box)]
      if (account) {
        listed.add(account.id)
        return channel(account, id, commands)
      }
      return menuRow(id, box.label, `/mail/${encodeURIComponent(box.source)}/${encodeURIComponent(box.id)}`, {
        depth: 1, commands, mark: mailboxMark(box),
        ...(box.problem ? { accessories: [{ icon: 'circleAlert', label: problems[box.problem], warning: true }] }
          : box.shared ? {} : { accessories: this.onlyYou }),
      })
    })
    return [
      ...[...accounts].sort((a, b) => compareNames(a.label, b.label)).filter(account => !listed.has(account.id))
        .map(account => channel(account)),
      ...this.movable(boxes),
      ...numbers.map(number => menuRow(`sms:${number.endpointId}`, number.address,
        `/comms/accounts/${encodeURIComponent(number.endpointId)}`,
        { depth: 1, mark: providerMark('sms'), accessories: this.onlyYou })),
    ]
  }

  /** Mailboxes move among themselves, as the web's drag does; one alone has nowhere to go. */
  private movable(rows: MenuEntry[]): MenuEntry[] {
    if (rows.length < 2) return rows
    const { reorderMailbox, reorderPosition, moveUp, moveDown } = this.words
    return rows.map((row, index) => ({ ...row, reorder: {
      label: reorderMailbox.replace('{{label}}', row.title),
      position: reorderPosition.replace('{{label}}', row.title)
        .replace('{{position}}', String(index + 1)).replace('{{total}}', String(rows.length)),
      actions: [
        ...(index > 0 ? [{ label: moveUp, target: MOVE_UP }] : []),
        ...(index < rows.length - 1 ? [{ label: moveDown, target: MOVE_DOWN }] : []),
      ],
    } }))
  }

  inbox(): MenuEntry[] {
    const { words, data } = this
    const view = (id: keyof ClientsData['counts'], title: string, icon: MenuIcon) =>
      menuRow(`view:${id}`, title, inbox({ view: id }), { icon, count: this.tally('openCount', data.counts[id]) })
    const accounts = this.accounts()
    return this.group('inbox', words.inbox, [
      view('all', words.viewAll, 'conversations'), view('mine', words.viewMine, 'person'),
      view('unassigned', words.viewUnassigned, 'unassigned'),
      // One team is the whole Inbox, so a list of one would say nothing new.
      ...(data.teams.length > 1 ? [menuHeading('teams', words.teams),
        ...[...data.teams].sort((a, b) => compareNames(a.name, b.name)).map(team =>
          menuRow(`team:${team.id}`, team.name, inbox({ team: team.id }),
            { icon: 'team', count: this.tally('openCount', data.teamCounts[team.id] ?? 0) }))] : []),
      ...(accounts.length ? this.group('inbox-accounts', words.accounts, accounts, { kind: 'fold' }) : []),
      ...this.lifecycle('inbox-lifecycle', this.stageRows('inbox-stage', data.outbox.inboxStages, 'openCount',
        stage => inbox({ lifecycle: stage.key }))),
    ], { commands: [{ id: openCommand('/compose/clients-channel'), label: words.addChannel, role: 'action',
      icon: 'plus', disabled: false }] })
  }

  sending(): MenuEntry[] {
    const { words } = this
    return [
      ...this.group('newsletter', words.newsletter, [
        menuRow('newsletter:campaigns', words.campaigns, '/comms/newsletter', { icon: 'newsletter' }),
        menuRow('newsletter:performance', words.performance, '/comms/newsletter?tab=performance',
          { icon: 'trendingUp' }),
        menuRow('newsletter:forms', words.signupForms, '/comms/newsletter?tab=forms', { icon: 'checklist' }),
        menuRow('newsletter:settings', words.settings, '/comms/newsletter?tab=settings', { icon: 'settings' }),
      ]),
      ...this.group('outreach', words.outreach, [
        menuRow('outreach:batches', words.batches, '/comms/outreach', { icon: 'announcements' }),
        menuRow('outreach:templates', words.templates, '/comms/outreach?tab=templates', { icon: 'list' }),
      ]),
    ]
  }

  private people(): MenuEntry[] {
    const open = this.input.expanded(PEOPLE_FOLD, false)
    const { words, data } = this
    const row = menuRow('contacts:people', words.people, customers({ view: 'people' }), {
      icon: 'users', commands: [{ id: foldCommand(PEOPLE_FOLD), role: 'disclosure', disabled: false,
        label: open ? words.collapsePeople : words.expandPeople }],
    })
    const entries: MenuEntry[] = [{ ...row, expanded: open }]
    if (!open) return entries
    const { people } = data
    const { stageStatus } = words
    if (people && 'stages' in people) {
      for (const stage of people.stages) {
        entries.push(menuRow(`stage:${stage.key}`, stageName(stage, words),
          customers({ view: 'people', stage: stage.key, team: people.teamId }),
          { depth: 1, ...stageLook(stage), count: this.tally('stageCount', stage.count) }))
      }
      if (people.stages.length && !people.refreshFailed) return entries
    }
    const status = !people ? 'loading' : 'status' in people ? people.status
      : people.refreshFailed ? 'refreshFailed' : 'empty'
    const title = stageStatus[status]
    const retry = status === 'error' || status === 'refreshFailed'
    entries.push({
      id: 'record-stages:status', kind: retry || status === 'denied' ? 'error' : 'note', depth: 1, title,
      ...(retry ? { hint: stageStatus.retry } : {}),
      commands: retry ? [{
        id: RETRY_COMMAND, label: `${title} ${stageStatus.retry}`, role: 'select', disabled: false,
      }] : [],
    })
    return entries
  }

  contacts(): MenuEntry[] {
    const { words, data } = this
    const { unlinked, suggestions } = data.contacts
    const list = ({ id, name, count }: ClientsData['lists'][number]) =>
      menuRow(`list:${id}`, name, customers({ view: 'people', list: id }), {
        icon: 'list', count: this.tally('listCount', count), commands: [{
          id: `list-menu:${id}`, label: words.listMenu.replace('{{name}}', name), role: 'menu', disabled: false,
          items: [{ id: openCommand(`/compose/clients-list?delete=${encodeURIComponent(id)}`),
            label: words.deleteList, icon: 'trash', danger: true, disabled: false }],
        }],
      })
    return this.group('contacts', words.contacts, [
      ...this.people(),
      // Nobody is "not in your CRM yet" until there is one to be in.
      ...(data.hasCrm && unlinked > 0 ? [menuRow('contacts:unlinked', words.unlinked, customers({ view: 'unlinked' }),
        { icon: 'link', count: this.tally('unlinkedCount', unlinked) })] : []),
      menuRow('contacts:forms', words.contactForms, '/comms/contact-forms', { icon: 'message' }),
      ...(data.lists.length ? [menuHeading('lists', words.lists), ...data.lists.map(list)] : []),
      ...(suggestions > 0 ? [menuRow('contacts:suggestions', words.mergeSuggestions,
        customers({ view: 'suggestions' }),
        { icon: 'merge', count: this.tally('suggestionCount', suggestions) })] : []),
    ], { commands: [{ id: 'contacts-add', label: words.contactsMenu, role: 'menu', icon: 'plus', disabled: false,
      items: [
        { id: openCommand('/compose/clients-contacts'), label: words.addContacts, icon: 'users', disabled: false },
        { id: openCommand('/compose/clients-list'), label: words.newList, icon: 'list', disabled: false },
      ] }] })
  }

  places(): MenuEntry[] {
    const { words } = this
    return [
      ...this.group('businesses', words.businesses, [
        menuRow('businesses:all', words.businessesAll, '/comms/businesses', { icon: 'organisation' }),
        menuRow('locations', words.locations, '/comms/locations', { icon: 'organisation' }),
      ]),
      ...(this.data.mailboxes.length ? this.group('mailboxes', words.mailboxes, [
        menuRow('mailboxes:all', words.mailboxesAll, '/mail', { icon: 'mailboxes' }),
      ]) : []),
    ]
  }
}

/** The screen whose row is marked: a list's default view is written into its address first. */
const shownAs = (address: string | null): string | null => {
  if (address === null) return null
  const [path = '', query = ''] = address.split('?', 2)
  const params = new URLSearchParams(query)
  const listed = /^\/comms\/(?:customers$|inbox|conversations)/.test(path)
  if (listed && !params.has('view')) params.set('view', path === '/comms/customers' ? 'people' : 'all')
  const shown = path.startsWith('/comms/conversations/') ? '/comms/inbox' : path
  return params.size ? `${shown}?${params}` : shown
}

/** Clients' destinations, in the order of `buildClientsMenuModel.tsx`. */
export const clientsMenu = defineMenu<ClientsData>({
  id: 'clients',
  root: '/comms',
  read: readClients,
  readOnExpand: (id, input) => (id === PEOPLE_FOLD || id === 'contacts') && peopleExpanded(input),
  draw: (data = NO_CLIENTS_DATA, input) => {
    const rows = new ClientsRows(data, input)
    return { id: 'clients', label: input.copy.clients.title, entries: markCurrent([
      ...rows.top(), ...rows.calendars(), ...rows.outbox(), ...rows.inbox(), ...rows.sending(),
      ...rows.contacts(), ...rows.places(),
    ], shownAs(input.current)) }
  },
})
