import assert from 'node:assert/strict'
import test, { before } from 'node:test'

import * as React from 'react'

import i18n from '../src/i18n/i18n.js'
import { CommsProviderMark } from '../src/components/features/comms/CommsProviderMark'
import { MailProviderMark } from '../src/components/features/mailbox/MailProviderMark'
import {
  isSidebarBranch,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../src/components/shared/sidebar-menu/model'
import {
  buildClientsMenuModel,
  type ClientsMenuInput,
} from '../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { initializeTestLocalization } from './support/localization-assertions.js'

// Node's tsx loader uses the classic JSX transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

before(async () => {
  await initializeTestLocalization()
})

const build = (overrides: Partial<ClientsMenuInput> = {}): SidebarMenuModel =>
  buildClientsMenuModel({
    accounts: [
      { id: 'support', label: 'Support', provider: 'email' },
      { id: 'sales', label: 'Sales line', provider: 'whatsapp' },
    ],
    counts: { all: 7, assigned: 4, mine: 3, unassigned: 0 },
    mailboxes: [{ address: 'me@example.test', id: 'a1', label: 'Me', scope: 'personal', source: 'gmail' }],
    onMailboxSettings: () => undefined,
    onConnectMailbox: () => undefined,
    onCreateContact: () => undefined,
    onCreateList: () => undefined,
    onDeleteList: () => undefined,

    pathname: '/comms/inbox',
    search: '?view=mine',
    t: {
      comms: i18n.getFixedT('en-GB', 'comms'),
    },
    teamOpenCounts: { product: 5 },
    teams: [
      { id: 'product', name: 'Product' },
      { id: 'billing', name: 'Billing' },
    ],
    ...overrides,
  })

const group = (model: SidebarMenuModel, id: string): SidebarMenuGroup => {
  const found = model.groups.find((candidate) => candidate.id === id)
  assert.ok(found, `no group ${id}`)
  return found
}
const items = (model: SidebarMenuModel, id: string): SidebarMenuItem[] => {
  const held = group(model, id).items
  assert.ok(!isSidebarBranch(held) && held.status === 'ready')
  return held.items
}
const rowsOf = (held: SidebarMenuItem[]): SidebarMenuRow[] =>
  held.flatMap((item): SidebarMenuRow[] => {
    if (item.kind === 'row') {
      const children = item.children
      return [item, ...(children && !isSidebarBranch(children) && children.status === 'ready'
        ? rowsOf(children.items) : [])]
    }
    return item.kind === 'fold' && item.children.status === 'ready' ? rowsOf(item.children.items) : []
  })
const rows = (model: SidebarMenuModel, id: string): SidebarMenuRow[] => rowsOf(items(model, id))
const named = (held: SidebarMenuRow[], id: string): SidebarMenuRow => {
  const found = held.find((candidate) => candidate.id === id)
  assert.ok(found, `no row ${id}`)
  return found
}

test('stage doorways survive a folded cold read and labels do not need counts', () => {
  const cold = items(build({ inboxStageDoorway: true }), 'inbox')
    .find((item) => item.id === 'inbox-lifecycle')
  assert.ok(cold?.kind === 'fold')
  assert.equal(cold.children.status, 'ready')
  const model = build({ inboxStages: { stages: [{ key: 'lead', label: 'Lead' }] },
    lifecycle: { teamId: 'product', stages: [{ key: 'lead', label: 'Lead' }] } })
  assert.equal(named(rows(model, 'inbox'), 'inbox-stage:lead').count, undefined)
  assert.equal(named(rows(model, 'contacts'), 'stage:lead').count, undefined)
})

test('stage pending and unavailable states use the shared menu status while other links work', () => {
  const retry = () => undefined
  const unavailable = { status: 'error' as const, message: 'Stages unavailable.', retryLabel: 'Retry', onRetry: retry }
  const model = build({ inboxStageState: { status: 'loading', label: 'Loading stages…' }, recordsStageState: unavailable })
  const fold = items(model, 'inbox').find((item) => item.id === 'inbox-lifecycle')
  assert.ok(fold?.kind === 'fold')
  assert.equal(fold.children.status, 'loading')
  assert.equal(named(rows(model, 'inbox'), 'view:all').to, '/comms/inbox?view=all')
  const people = named(rows(model, 'contacts'), 'contacts:people')
  assert.equal(people.children, unavailable)
  assert.equal(people.to, '/comms/customers?view=people')
})

test('a transient stage refresh keeps links beside Retry, while a refusal replaces them', () => {
  const input = { inboxStages: { stages: [{ key: 'lead', label: 'Lead' }] },
    lifecycle: { teamId: 'product', stages: [{ key: 'lead', label: 'Lead' }] } }
  const error = { status: 'error' as const, message: 'Couldn’t refresh stages.', retryLabel: 'Retry', onRetry: () => undefined }
  const retained = build({ ...input, inboxStageState: { ...error, retainRows: true },
    recordsStageState: { ...error, retainRows: true } })
  assert.ok(named(rows(retained, 'inbox'), 'inbox-stage:lead'))
  assert.ok(named(rows(retained, 'contacts'), 'stage:lead'))
  const refusal = { status: 'denied' as const, message: 'You don’t have access to these stages.' }
  const denied = build({ ...input, inboxStageState: refusal, recordsStageState: refusal })
  assert.equal(rows(denied, 'inbox').some((row) => row.id === 'inbox-stage:lead'), false)
  assert.equal(rows(denied, 'contacts').some((row) => row.id === 'stage:lead'), false)
  const fold = items(denied, 'inbox').find((item) => item.id === 'inbox-lifecycle')
  assert.ok(fold?.kind === 'fold' && fold.children.status === 'ready')
  assert.deepEqual(fold.children.items, [{ id: 'inbox-stages:denied', kind: 'note', tone: 'error', text: refusal.message }])
})

test('Clients keeps work destinations; configuration belongs to Admin', () => {
  const model = build()
  assert.equal(model.id, 'clients')
  assert.equal(model.label, 'Clients')
  assert.deepEqual(model.groups.map((entry) => entry.id),
    ['top', 'inbox', 'newsletter', 'outreach', 'contacts', 'businesses', 'mailboxes'])
  assert.deepEqual(rows(model, 'top').map((row) => [row.label, row.to, row.leading]),
    [['Dashboard', '/comms/dashboard', { icon: 'dashboard' }],
      ['Tasks', '/comms/tasks', { icon: 'checklist' }]])
  const destinations = model.groups.flatMap((entry) => rows(model, entry.id)).map((row) => row.to)
  for (const path of ['/comms/accounts', '/comms/saved-replies', '/comms/crm-settings']) {
    assert.ok(!destinations.includes(path))
  }
  for (const id of ['inbox', 'newsletter', 'outreach', 'contacts', 'businesses', 'mailboxes']) {
    assert.ok(group(model, id).header)
    assert.equal(group(model, id).header?.startsCollapsed, undefined)
  }
})

test('Contacts has a separately actionable plus, including while the section is closed', () => {
  // The plus offers the two things a person makes here, as a short menu.
  const pressed: string[] = []
  const model = build({
    onCreateContact: () => { pressed.push('contact') },
    onCreateList: () => { pressed.push('list') },
  })
  const header = group(model, 'contacts').header
  assert.ok(header?.menu)
  assert.equal(header.action, undefined)
  assert.equal(header.menu.label, 'Add to Contacts')
  assert.deepEqual(header.menu.items.map((item) => [item.id, item.label]),
    [['create-contact', 'Add contacts'], ['create-list', 'New list']])
  for (const item of header.menu.items) item.onPress()
  assert.deepEqual(pressed, ['contact', 'list'])
})

test('the team’s lists stand under People with their counts, each with its own menu', () => {
  const model = build({
    lists: [{ count: 48, id: 'l1', name: 'Spring newsletter' }, { count: 0, id: 'l2', name: 'Trade fair' }],
    pathname: '/comms/customers', search: '?view=people&list=l1',
  })
  const rows = items(model, 'contacts')
  const heading = rows.findIndex((item) => item.kind === 'heading' && item.label === 'Lists')
  assert.ok(heading > rows.findIndex((item) => item.id === 'contacts:people'))
  const first = rows[heading + 1]
  assert.ok(first && first.kind === 'row')
  assert.equal(first.label, 'Spring newsletter')
  assert.equal(first.to, '/comms/customers?view=people&list=l1')
  assert.equal(first.count?.text, '48')
  assert.equal(first.selection, 'current')
  assert.equal(rowsOf(rows).filter((row) => row.selection === 'current').length, 1)
  // A list is renamed by pressing its name on its own page; its row offers only what that page cannot.
  assert.deepEqual(first.menu?.items.map((item) => item.label), ['Delete list'])
  const second = rows[heading + 2]
  assert.ok(second && second.kind === 'row')
  assert.equal(second.count, undefined, 'an empty list draws no count')
  assert.equal(items(build(), 'contacts').some((item) => item.kind === 'heading' && item.label === 'Lists'), false)
})

test('Inbox holds the three views, teams and accounts', () => {
  const held = items(build(), 'inbox')
  const said = (item: SidebarMenuItem) =>
    item.kind === 'heading' ? `— ${item.label}` : (item.kind === 'row' || item.kind === 'fold') && item.label
  assert.deepEqual(held.map(said), [
    'All',
    'Mine',
    'Unassigned',
    '— Teams',
    'Billing',
    'Product',
    'Accounts',
  ])
  assert.deepEqual(
    rowsOf(held).map((row) => row.to),
    [
      '/comms/inbox?view=all',
      '/comms/inbox?view=mine',
      '/comms/inbox?view=unassigned',
      '/comms/inbox?view=all&team=billing',
      '/comms/inbox?view=all&team=product',
      '/comms/inbox?view=all&endpoint=sales',
      '/comms/inbox?view=all&endpoint=support',
      '/mail/gmail/a1',
    ],
  )
})

test('Inbox destinations carry their own marks; each network picture names its provider', () => {
  const held = rows(build(), 'inbox')
  assert.deepEqual(
    held.filter((row) => !row.id.startsWith('mailbox:') && (!row.id.startsWith('account:') || row.id === 'account:support')).map((row) => row.leading),
    [
      { icon: 'conversations' },
      { icon: 'person' },
      { icon: 'unassigned' },
      { icon: 'team' },
      { icon: 'team' },
      { icon: 'mail' },
    ],
  )
  const accounts = [
    { id: 'page-facebook', label: 'Harbour Books', provider: 'facebook' as const },
    { id: 'page-instagram', label: 'Harbour Books', provider: 'instagram' as const },
    { id: 'sales', label: 'Sales line', provider: 'whatsapp' as const },
  ]
  for (const account of accounts) {
    const mark = named(rows(build({ accounts }), 'inbox'), `account:${account.id}`).leading
    assert.ok(React.isValidElement<{ labelled?: boolean; provider: string }>(mark))
    assert.equal(mark.type, CommsProviderMark)
    assert.equal(mark.props.provider, account.provider)
    assert.equal(mark.props.labelled, true)
  }
})

test('Newsletter is a section of its own after Inbox: Campaigns, Performance, Signup forms and Settings', () => {
  const held = rows(build(), 'newsletter')
  assert.deepEqual(held.map((row) => [row.label, row.to, row.leading]), [
    ['Campaigns', '/comms/newsletter', { icon: 'newsletter' }],
    ['Performance', '/comms/newsletter?tab=performance', { icon: 'trendingUp' }],
    ['Signup forms', '/comms/newsletter?tab=forms', { icon: 'checklist' }],
    ['Settings', '/comms/newsletter?tab=settings', { icon: 'settings' }],
  ])
  assert.ok(held.every((row) => row.count === undefined), 'nothing counts: drafts and scheduled are a strip on the page')
  const performance = rows(build({ pathname: '/comms/newsletter', search: '?tab=performance' }), 'newsletter')
  assert.equal(named(performance, 'newsletter:performance').selection, 'current')
  assert.equal(named(performance, 'newsletter:campaigns').selection, undefined)
  const builder = rows(build({ pathname: '/comms/newsletter/campaigns/c1/content', search: '' }), 'newsletter')
  assert.equal(named(builder, 'newsletter:campaigns').selection, 'current', 'a campaign screen keeps Campaigns current')
  assert.equal(named(rows(build(), 'inbox'), 'view:all').selection, undefined)
})

test('Outreach is a section of its own after Newsletter, and a batch keeps Batches current', () => {
  const held = rows(build(), 'outreach')
  assert.deepEqual(held.map((row) => [row.label, row.to, row.leading]), [
    ['Batches', '/comms/outreach', { icon: 'announcements' }],
    ['Templates', '/comms/outreach?tab=templates', { icon: 'list' }],
  ])
  const templates = rows(build({ pathname: '/comms/outreach', search: '?tab=templates' }), 'outreach')
  assert.equal(named(templates, 'outreach:templates').selection, 'current')
  assert.equal(named(templates, 'outreach:batches').selection, undefined)
  const template = rows(build({ pathname: '/comms/outreach/templates/t1', search: '' }), 'outreach')
  assert.equal(named(template, 'outreach:templates').selection, 'current', 'a template keeps Templates current')
  assert.equal(named(held, 'outreach:batches').selection, undefined)
  const home = rows(build({ pathname: '/comms/outreach', search: '' }), 'outreach')
  assert.equal(named(home, 'outreach:batches').selection, 'current')
  const batch = rows(build({ pathname: '/comms/outreach/batches/b1', search: '?show=failed' }), 'outreach')
  assert.equal(named(batch, 'outreach:batches').selection, 'current', 'a batch screen keeps Batches current')
  assert.equal(named(rows(build({ pathname: '/comms/outreach', search: '' }), 'newsletter'), 'newsletter:campaigns')
    .selection, undefined)
})

test('queues count open conversations only above zero, and only once in All', () => {
  const held = rows(build(), 'inbox')
  assert.deepEqual(named(held, 'view:all').count, { label: '7 open conversations', text: '7' })
  assert.deepEqual(named(held, 'view:mine').count, { label: '3 open conversations', text: '3' })
  assert.equal(named(held, 'view:unassigned').count, undefined)
  assert.deepEqual(named(held, 'team:product').count, { label: '5 open conversations', text: '5' })
  assert.equal(named(held, 'team:billing').count, undefined)
  assert.equal(named(held, 'account:support').count, undefined)
  assert.equal(named(rows(build({ counts: undefined }), 'inbox'), 'view:all').count, undefined)
})

test('one team lists no Teams heading, and no account no Accounts heading', () => {
  assert.deepEqual(
    items(build({ accounts: [], mailboxes: [], teams: [{ id: 'product', name: 'Product' }] }), 'inbox').map(
      (item) => item.id,
    ),
    ['view:all', 'view:mine', 'view:unassigned'],
  )
})

test('An empty mailbox list makes the first connection visible and actionable', () => {
  let presses = 0
  const model = build({ mailboxes: [], onConnectMailbox: () => { presses += 1 } })
  assert.equal(model.groups.at(-1)?.id, 'mailboxes')
  const header = group(model, 'mailboxes').header
  assert.equal(header?.collapsible, false)
  assert.equal(header?.action, undefined)
  const [first] = rows(model, 'mailboxes')
  assert.deepEqual(rows(model, 'mailboxes').map((row) => row.label), ['Connect your first mailbox'])
  first?.onSelect?.({} as React.MouseEvent<HTMLElement>)
  assert.equal(presses, 1)
  assert.ok(!build({ mailboxes: undefined }).groups.some((entry) => entry.id === 'mailboxes'))
})

test('Accounts includes each connected mailbox with its scope, service mark and connection problem', () => {
  const model = build({
    mailboxes: [
      { address: 'me@gmail.com', id: 'g1', label: 'Me', scope: 'personal', source: 'gmail' },
      { address: 'ops@team.example', id: 'm1', label: 'Operations', problem: 'Needs reconnecting', scope: 'shared', source: 'mailbox' },
    ],
  })
  const [all] = rows(model, 'mailboxes')
  const held = rows(model, 'inbox').filter((row) => row.id.startsWith('mailbox:'))
  assert.deepEqual([all?.id, all?.label, all?.to, all?.leading], ['mailboxes:all', 'All', '/mail', { icon: 'mailboxes' }])
  assert.deepEqual(held.map((row) => [row.id, row.label, row.to]), [
    ['mailbox:gmail:g1', 'Me', '/mail/gmail/g1'],
    ['mailbox:mailbox:m1', 'Operations', '/mail/mailbox/m1'],
  ])
  for (const [index, row] of held.entries()) {
    assert.ok(React.isValidElement<{ labelled?: boolean; source: string }>(row.leading))
    assert.equal(row.leading.type, MailProviderMark)
    assert.equal(row.leading.props.labelled, true)
    assert.equal(row.leading.props.source, ['gmail', 'mailbox'][index])
  }
  const [readable, unreadable] = held
  assert.equal(readable?.trailing, undefined)
  const trailing = unreadable?.trailing
  assert.ok(React.isValidElement<{ title: string }>(trailing))
  assert.equal(trailing.props.title, 'Needs reconnecting')
})

test('a personal mailbox opens from Accounts with no team channels and never selects a shared queue', () => {
  let settings = ''
  const model = build({ accounts: [], onMailboxSettings: (mailbox) => { settings = mailbox.id } })
  const personal = named(rows(model, 'inbox'), 'mailbox:gmail:a1')
  assert.equal(personal.hint, 'Only you')
  assert.equal(personal.to, '/mail/gmail/a1')
  assert.ok(personal.menu && 'items' in personal.menu)
  personal.menu.items[0]?.onPress()
  assert.equal(settings, 'a1')
  assert.ok(!rows(model, 'mailboxes').some((row) => row.to === personal.to))
})

test('an enrolled mailbox uses the channel once and keeps a separate personal account with the same address', () => {
  const model = build({ accounts: [{ id: 'channel', label: 'Support', provider: 'email', mailboxConnectionId: 'm', teamId: 'product' }],
    mailboxes: [
      { address: 'support@example.test', id: 'm', label: 'Support', scope: 'shared', source: 'mailbox' },
      { address: 'support@example.test', id: 'g', label: 'Support', scope: 'personal', source: 'gmail' },
    ] })
  assert.deepEqual(rows(model, 'inbox').filter((row) => row.label === 'Support').map((row) => [row.to, row.hint]), [
    ['/mail/gmail/g', 'Only you'], ['/comms/inbox?view=all&endpoint=channel', 'Shared with Product'],
  ])
})

test('Mailboxes has a separately actionable plus that opens the connect chooser', () => {
  let presses = 0
  const action = group(build({ onConnectMailbox: () => { presses += 1 } }), 'mailboxes').header?.action
  assert.ok(action)
  assert.equal(action.icon, 'plus')
  assert.equal(action.label, 'Connect a mailbox')
  action.onPress()
  assert.equal(presses, 1)
})

test('only destinations matching the current URL are selected', () => {
  const at = (pathname: string, search: string) =>
    build({ pathname, search })
      .groups.flatMap((entry) => rows(build({ pathname, search }), entry.id))
      .filter((row) => row.selection === 'current')
      .map((row) => row.id)
  assert.deepEqual(at('/comms/inbox', '?view=mine'), ['view:mine'])
  assert.deepEqual(at('/comms/inbox', '?view=all&team=billing'), ['team:billing'])
  assert.deepEqual(at('/comms/conversations/c1', '?view=all&endpoint=sales'), ['account:sales'])
  assert.deepEqual(at('/mail/gmail/a1', ''), ['mailbox:gmail:a1'])
  assert.deepEqual(at('/mail/gmail/a1/threads/t1', ''), ['mailbox:gmail:a1'])
  assert.deepEqual(at('/mail', ''), ['mailboxes:all'])
  assert.deepEqual(at('/comms/inbox', '?view=all&state=all'), [])
  assert.deepEqual(at('/comms/dashboard', ''), ['dashboard'])
  assert.deepEqual(at('/comms/accounts/a1', ''), [])
  assert.deepEqual(at('/comms/saved-replies', ''), [])
  assert.deepEqual(at('/comms/crm-settings', ''), [])
})

const LIFECYCLE = {
  stages: [
    { count: 7, key: 'lead', label: 'Lead' },
    { count: 0, key: 'customer', label: 'Customer' },
  ],
  teamId: 'product',
}

test('People replaces All and Records: one uncounted row that owns the stages, collapsed', () => {
  const model = build({ contactCounts: { all: 12, unlinked: 0, suggestions: 3 }, hasCrm: true, lifecycle: LIFECYCLE })
  const held = items(model, 'contacts')
  assert.deepEqual(held.map((item) => item.id), ['contacts:people', 'contacts:forms', 'contacts:suggestions'])
  const fold = held[0]
  assert.ok(fold?.kind === 'row' && fold.children && 'status' in fold.children && fold.children.status === 'ready')
  assert.equal(fold.label, 'People')
  assert.equal(fold.to, '/comms/customers?view=people')
  assert.equal(fold.count, undefined, 'how many people there are is not news')
  assert.ok(fold.expansion?.mode === 'toggle')
  assert.equal(fold.expansion.startsExpanded, false)
  // The id Records' fold had, so a reader's saved choice still holds.
  assert.equal(fold.expansion.id, 'records')
  assert.deepEqual([fold.expansion.labels.expand, fold.expansion.labels.collapse],
    ['Show lifecycle stages', 'Hide lifecycle stages'])
  const stages = rowsOf(fold.children.items)
  assert.deepEqual(stages.map((row) => [row.to, row.count]), [
    ['/comms/customers?view=people&stage=lead&team=product', { label: '7 customers in this stage', text: '7' }],
    ['/comms/customers?view=people&stage=customer&team=product', undefined],
  ])
  for (const [index, stage] of stages.entries()) {
    assert.ok(React.isValidElement<{ stage: { key: string } }>(stage.leading))
    assert.equal(stage.leading.props.stage.key, LIFECYCLE.stages[index]!.key)
  }
})

const INBOX_STAGES = {
  stages: [
    { count: 2, key: 'lead', label: 'Lead' },
    { count: 0, key: 'customer', label: 'Customer' },
    { key: 'new_trial', label: 'New trial' },
  ],
}

test('the Inbox lists the team’s lifecycle stages as queues under its accounts', () => {
  const held = items(build({ inboxStages: INBOX_STAGES }), 'inbox')
  const said = (item: SidebarMenuItem) =>
    item.kind === 'heading' ? `— ${item.label}` : (item.kind === 'row' || item.kind === 'fold') && item.label
  assert.deepEqual(held.map(said).slice(6), [
    'Accounts', 'Lifecycle',
  ], 'the stage queues close the Inbox section; Mailboxes is a section of its own')
  const stages = rowsOf(held).filter((row) => row.id.startsWith('inbox-stage:'))
  assert.deepEqual(stages.map((row) => [row.to, row.count]), [
    ['/comms/inbox?view=all&stage=lead', { label: '2 open conversations', text: '2' }],
    ['/comms/inbox?view=all&stage=customer', undefined],
    ['/comms/inbox?view=all&stage=new_trial', undefined],
  ], 'open conversations in each stage, said only above zero and once the read has landed')
  for (const stage of stages) {
    assert.ok(React.isValidElement<{ stage: { key: string } }>(stage.leading))
    assert.equal(stage.leading.props.stage.key, stage.id.slice('inbox-stage:'.length),
      'the same tone as the stage’s pill on a row')
  }
  const current = (search: string) => rows(build({ inboxStages: INBOX_STAGES, search }), 'inbox')
    .filter((row) => row.selection === 'current').map((row) => row.id)
  assert.deepEqual(current('?view=all&stage=lead'), ['inbox-stage:lead'], 'a stage is not the whole Inbox')
  assert.deepEqual(current('?view=all&stage=lead&state=all'), [], 'nor is every state in it')
})

test('without stages to list — the Inbox folded, no CRM, or no account — there is no Lifecycle heading', () => {
  const cases: Array<Partial<ClientsMenuInput>> = [
    { inboxStages: null }, { inboxStages: undefined }, { inboxStages: { stages: [] } },
    { accounts: [], inboxStages: INBOX_STAGES },
  ]
  for (const overrides of cases) {
    const ids = items(build(overrides), 'inbox').map((item) => item.id)
    assert.ok(!ids.includes('inbox-lifecycle'), JSON.stringify(overrides))
    assert.ok(!ids.some((id) => id.startsWith('inbox-stage:')))
  }
})

test('merge suggestions stands under Contacts only while there is one to answer', () => {
  const ids = (contactCounts: ClientsMenuInput['contactCounts']) =>
    items(build({ contactCounts }), 'contacts').map((item) => item.id)
  assert.ok(!ids({ all: 12, unlinked: 0, suggestions: 0 }).includes('contacts:suggestions'))
  assert.ok(!ids(undefined).includes('contacts:suggestions'))
  const populated = named(rows(build({ contactCounts: { all: 12, unlinked: 0, suggestions: 3 } }), 'contacts'),
    'contacts:suggestions')
  assert.deepEqual(populated.count, { label: '3 open merge suggestions', text: '3' })
  assert.equal(populated.to, '/comms/customers?view=suggestions')
  assert.equal(ids({ all: 12, unlinked: 0, suggestions: 3 }).at(-1), 'contacts:suggestions')
})

test('Not in your CRM yet stands under People while there is someone to link, where there is a CRM', () => {
  const lists = [{ count: 2, id: 'l1', name: 'Spring newsletter' }]
  const ids = (overrides: Partial<ClientsMenuInput>) =>
    items(build({ lists, ...overrides }), 'contacts').map((item) => item.id)
  const waiting = { all: 12, unlinked: 3, suggestions: 1 }
  assert.deepEqual(ids({ contactCounts: waiting, hasCrm: true }),
    ['contacts:people', 'contacts:unlinked', 'contacts:forms', 'lists', 'list:l1', 'contacts:suggestions'])
  assert.ok(!ids({ contactCounts: { ...waiting, unlinked: 0 }, hasCrm: true }).includes('contacts:unlinked'),
    'nobody to link draws no row')
  assert.ok(!ids({ contactCounts: waiting }).includes('contacts:unlinked'), 'without a CRM nobody is "not in it yet"')
  assert.ok(!ids({ contactCounts: undefined, hasCrm: true }).includes('contacts:unlinked'))
  const row = named(rows(build({ contactCounts: waiting, hasCrm: true }), 'contacts'), 'contacts:unlinked')
  assert.deepEqual([row.label, row.to, row.count, row.leading],
    ['Not in your CRM yet', '/comms/customers?view=unlinked',
      { label: '3 contacts not in your CRM yet', text: '3' }, { icon: 'link' }])
})

test('without one team’s stages People has no children and nothing is counted', () => {
  const held = items(build({ lifecycle: null }), 'contacts')
  assert.deepEqual(held.map((item) => item.id), ['contacts:people', 'contacts:forms'])
  assert.deepEqual(rowsOf(held).map((row) => row.count), [undefined, undefined])
})

test('the visible Contacts list alone is selected; its section header never navigates', () => {
  const at = (pathname: string, search: string) =>
    rows(build({ contactCounts: { all: 12, unlinked: 2, suggestions: 1 }, hasCrm: true, lifecycle: LIFECYCLE,
      pathname, search }), 'contacts')
      .filter((row) => row.selection === 'current')
      .map((row) => row.id)
  assert.deepEqual(at('/comms/customers', ''), ['contacts:people'])
  assert.deepEqual(at('/comms/customers', '?view=people&team=billing'), ['contacts:people'])
  // Saved links and older doorways still spell People as All or Records.
  assert.deepEqual(at('/comms/customers', '?view=all&team=billing'), ['contacts:people'])
  assert.deepEqual(at('/comms/customers', '?view=records&team=billing'), ['contacts:people'])
  assert.deepEqual(at('/comms/customers', '?view=unlinked&q=ada'), ['contacts:unlinked'])
  assert.deepEqual(at('/comms/customers', '?view=suggestions&status=dismissed'), [
    'contacts:suggestions',
  ])
  assert.deepEqual(at('/comms/customers', '?view=people&stage=lead&team=product'), ['stage:lead'])
  assert.deepEqual(at('/comms/customers', '?view=all&stage=lead&team=product'), ['stage:lead'])
  assert.deepEqual(at('/comms/customers', '?view=people&stage=lead&team=billing'), [])
  assert.deepEqual(at('/comms/customers/c1', ''), [])
  assert.deepEqual(at('/comms/inbox', '?view=all'), [])
})

test('Businesses is a section like Contacts: every business, then their locations', () => {
  const at = (pathname: string) => {
    const model = build({ pathname, search: '' })
    assert.equal(group(model, 'businesses').header?.label, 'Businesses')
    return rows(model, 'businesses').map((row) => [row.label, row.to, row.selection])
  }
  assert.deepEqual(at('/comms/businesses'), [['All', '/comms/businesses', 'current'], ['Locations', '/comms/locations', undefined]])
  assert.deepEqual(at('/comms/locations'), [['All', '/comms/businesses', undefined], ['Locations', '/comms/locations', 'current']])
})

test('Accounts and Inbox Lifecycle use independent small folds and actionable news badges', () => {
  const held = items(build({ inboxStages: INBOX_STAGES, accountAttention: { support: 3, sales: 0 } }), 'inbox')
  const folds = held.filter((item) => item.kind === 'fold')
  assert.deepEqual(folds.map((item) => [item.id, item.label, item.startsOpen, item.indentChildren]), [
    ['inbox-accounts', 'Accounts', true, true], ['inbox-lifecycle', 'Lifecycle', true, true],
  ])
  const accounts = rowsOf(held).filter((row) => row.id.startsWith('account:'))
  assert.deepEqual(accounts.map((row) => [row.id, row.badge]), [
    ['account:sales', undefined],
    ['account:support', { count: 3, label: 'New conversations needing attention: 3' }],
  ])
  assert.equal(accounts.find((row) => row.id === 'account:support')?.to, '/comms/inbox?view=all&endpoint=support')
  assert.ok(!accounts.some((row) => row.count), 'news is independent of the ordinary queue count')
})
