import assert from 'node:assert/strict'
import test, { before } from 'node:test'

import * as React from 'react'

import i18n from '../src/i18n/i18n.js'
import { CommsProviderMark } from '../src/components/features/comms/CommsProviderMark'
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
    onCreateContact: () => undefined,
    pathname: '/comms/inbox',
    search: '?view=mine',
    t: {
      comms: i18n.getFixedT('en-GB', 'comms'),
      savedReplies: i18n.getFixedT('en-GB', 'commsSavedReplies'),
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
  held.filter((item): item is SidebarMenuRow => item.kind === 'row')
const rows = (model: SidebarMenuModel, id: string): SidebarMenuRow[] => rowsOf(items(model, id))
const named = (held: SidebarMenuRow[], id: string): SidebarMenuRow => {
  const found = held.find((candidate) => candidate.id === id)
  assert.ok(found, `no row ${id}`)
  return found
}

test('Dashboard and Channels are ordinary destinations; Inbox and Contacts only fold their sections', () => {
  const model = build()
  assert.equal(model.id, 'clients')
  assert.equal(model.label, 'Clients')
  assert.deepEqual(
    model.groups.map((entry) => entry.id),
    ['top', 'inbox', 'contacts', 'businesses', 'settings'],
  )
  assert.equal(group(model, 'top').header, undefined)
  assert.equal(group(model, 'settings').header, undefined)
  for (const id of ['inbox', 'contacts']) {
    const header = group(model, id).header
    assert.ok(header)
    assert.equal(header.collapsible, undefined, 'the shared section header folds by default')
    assert.equal(header.startsCollapsed, undefined, 'both sections start open')
    assert.equal(header.icon, undefined, 'headers use the Channels section style')
  }
  assert.deepEqual(
    rows(model, 'top').map((row) => [row.label, row.to, row.leading]),
    [['Dashboard', '/comms/dashboard', { icon: 'dashboard' }]],
  )
  assert.deepEqual(
    rows(model, 'settings').map((row) => [row.label, row.to, row.leading]),
    [
      ['Channels', '/comms/accounts', { icon: 'channel' }],
      ['Saved replies', '/comms/saved-replies', { icon: 'savedReplies' }],
      ['Customer records', '/comms/crm-settings', { icon: 'database' }],
    ],
  )
  for (const row of [...rows(model, 'top'), ...rows(model, 'settings')]) {
    assert.equal(row.children, undefined)
    assert.equal(row.tone, undefined)
  }
})

test('Contacts has a separately actionable plus, including while the section is closed', () => {
  let presses = 0
  const model = build({
    onCreateContact: () => {
      presses += 1
    },
  })
  const action = group(model, 'contacts').header?.action
  assert.ok(action)
  assert.equal(action.icon, 'plus')
  assert.equal(action.label, 'Add contact')
  action.onPress()
  assert.equal(presses, 1)
})

test('Inbox holds the three views, teams, accounts and Mailboxes', () => {
  const held = items(build(), 'inbox')
  const said = (item: SidebarMenuItem) =>
    item.kind === 'heading' ? `— ${item.label}` : item.kind === 'row' && item.label
  assert.deepEqual(held.map(said), [
    'All',
    'Mine',
    'Unassigned',
    '— Teams',
    'Product',
    'Billing',
    '— Accounts',
    'Support',
    'Sales line',
    'Mailboxes',
  ])
  assert.deepEqual(
    rowsOf(held).map((row) => row.to),
    [
      '/comms/inbox?view=all',
      '/comms/inbox?view=mine',
      '/comms/inbox?view=unassigned',
      '/comms/inbox?view=all&team=product',
      '/comms/inbox?view=all&team=billing',
      '/comms/inbox?view=all&endpoint=support',
      '/comms/inbox?view=all&endpoint=sales',
      '/mail',
    ],
  )
})

test('Inbox destinations carry their own marks; each network picture names its provider', () => {
  const held = rows(build(), 'inbox')
  assert.deepEqual(
    held.slice(0, 6).map((row) => row.leading),
    [
      { icon: 'conversations' },
      { icon: 'person' },
      { icon: 'unassigned' },
      { icon: 'team' },
      { icon: 'team' },
      { icon: 'mail' },
    ],
  )
  assert.deepEqual(named(held, 'mailboxes').leading, { icon: 'mailboxes' })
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
    items(build({ accounts: [], teams: [{ id: 'product', name: 'Product' }] }), 'inbox').map(
      (item) => item.id,
    ),
    ['view:all', 'view:mine', 'view:unassigned', 'mailboxes'],
  )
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
  assert.deepEqual(at('/mail/google/a1', ''), ['mailboxes'])
  assert.deepEqual(at('/comms/inbox', '?view=all&state=all'), [])
  assert.deepEqual(at('/comms/dashboard', ''), ['dashboard'])
  assert.deepEqual(at('/comms/accounts/a1', ''), ['channels'])
  assert.deepEqual(at('/comms/saved-replies', ''), ['saved-replies'])
  assert.deepEqual(at('/comms/crm-settings', ''), ['customer-records'])
})

const LIFECYCLE = {
  stages: [
    { count: 7, key: 'lead', label: 'Lead' },
    { count: 0, key: 'customer', label: 'Customer' },
  ],
  teamId: 'product',
}

test('Contacts holds All, CRM records, Merge suggestions and one team’s lifecycle stages with their counts', () => {
  const held = items(
    build({ contactCounts: { all: 12, suggestions: 3 }, lifecycle: LIFECYCLE }),
    'contacts',
  )
  assert.deepEqual(
    held.map((item) => item.id),
    [
      'contacts:all',
      'contacts:records',
      'contacts:suggestions',
      'lifecycle',
      'stage:lead',
      'stage:customer',
    ],
  )
  assert.deepEqual(
    rowsOf(held).map((row) => [row.to, row.leading, row.count]),
    [
      ['/comms/customers?view=all', { icon: 'users' }, { label: '12 contacts', text: '12' }],
      ['/comms/customers?view=records', { icon: 'contacts' }, undefined],
      [
        '/comms/customers?view=suggestions',
        { icon: 'merge' },
        { label: '3 open merge suggestions', text: '3' },
      ],
      [
        '/comms/customers?view=all&stage=lead&team=product',
        { icon: 'lifecycleStage' },
        { label: '7 customers in this stage', text: '7' },
      ],
      [
        '/comms/customers?view=all&stage=customer&team=product',
        { icon: 'lifecycleStage' },
        undefined,
      ],
    ],
  )
})

test('without one team’s stages there is no Lifecycle heading or counts', () => {
  const held = items(build({ lifecycle: null }), 'contacts')
  assert.deepEqual(
    held.map((item) => item.id),
    ['contacts:all', 'contacts:records', 'contacts:suggestions'],
  )
  assert.deepEqual(
    rowsOf(held).map((row) => row.count),
    [undefined, undefined, undefined],
  )
})

test('the visible Contacts list alone is selected; its section header never navigates', () => {
  const at = (pathname: string, search: string) =>
    rows(build({ lifecycle: LIFECYCLE, pathname, search }), 'contacts')
      .filter((row) => row.selection === 'current')
      .map((row) => row.id)
  assert.deepEqual(at('/comms/customers', ''), ['contacts:all'])
  assert.deepEqual(at('/comms/customers', '?view=all&team=billing'), ['contacts:all'])
  assert.deepEqual(at('/comms/customers', '?view=records&team=billing'), ['contacts:records'])
  assert.deepEqual(at('/comms/customers', '?view=suggestions&status=dismissed'), [
    'contacts:suggestions',
  ])
  assert.deepEqual(at('/comms/customers', '?view=all&stage=lead&team=product'), ['stage:lead'])
  assert.deepEqual(at('/comms/customers', '?view=all&stage=lead&team=billing'), [])
  assert.deepEqual(at('/comms/customers/c1', ''), [])
  assert.deepEqual(at('/comms/inbox', '?view=all'), [])
})

test('the Businesses doorway remains available beside the contact section', () => {
  const held = rows(build({ pathname: '/comms/businesses', search: '' }), 'businesses')
  assert.deepEqual(
    held.map((row) => [row.to, row.selection]),
    [
      ['/comms/businesses', 'current'],
      ['/comms/locations', undefined],
    ],
  )
})
