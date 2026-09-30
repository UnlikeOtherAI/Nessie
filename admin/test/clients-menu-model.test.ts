import assert from 'node:assert/strict'
import test, { before } from 'node:test'

import * as React from 'react'

import i18n from '../src/i18n/i18n.js'
import { CommsProviderMark } from '../src/components/features/comms/CommsProviderMark'
import {
  isSidebarBranch,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../src/components/shared/sidebar-menu/model'
import {
  buildClientsMenuModel,
  type ClientsMenuInput,
} from '../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { initializeTestLocalization } from './support/localization-assertions.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

// Which section a route belongs to and whether an Inbox row is current are
// comms-menu.ts's, tested in comms-menu.test.ts. What is here is what the
// menu holds for the one sidebar menu to draw
// (docs/plans/2026-09-28-comms/dashboard.md §3).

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
    pathname: '/comms/inbox',
    search: '?view=mine',
    t: {
      comms: i18n.getFixedT('en-GB', 'comms'),
      savedReplies: i18n.getFixedT('en-GB', 'commsSavedReplies'),
    },
    teamOpenCounts: { product: 5 },
    teams: [{ id: 'product', name: 'Product' }, { id: 'billing', name: 'Billing' }],
    ...overrides,
  })

const listed = (held: SidebarMenuRow['children'] | SidebarMenuModel['groups'][number]['items']) => {
  assert.ok(held && !isSidebarBranch(held) && held.status === 'ready', 'the list is there to read')
  return held.items
}

const rowsOf = (items: SidebarMenuItem[]): SidebarMenuRow[] =>
  items.filter((item): item is SidebarMenuRow => item.kind === 'row')

const top = (model: SidebarMenuModel): SidebarMenuRow[] => rowsOf(listed(model.groups[0]?.items))

const named = (rows: SidebarMenuRow[], id: string): SidebarMenuRow => {
  const found = rows.find((candidate) => candidate.id === id)
  assert.ok(found, `no row ${id}`)
  return found
}

test('Clients is Dashboard, Inbox, Contacts, Businesses and Settings under no title', () => {
  const model = build()

  assert.equal(model.id, 'clients')
  // The menu is still named for a screen reader; the tab above says it to everyone else.
  assert.equal(model.label, 'Clients')
  assert.equal(model.groups.length, 1, 'nothing is pinned to the foot of the menu')
  assert.equal(model.groups[0]?.header, undefined)
  // Dashboard and Settings cannot be opened, so they are titles: no mark.
  assert.deepEqual(top(model).map((row) => [row.label, row.to, row.leading]), [
    ['Dashboard', '/comms/dashboard', undefined],
    ['Inbox', '/comms/inbox?view=all', { icon: 'inbox' }],
    ['Contacts', '/comms/customers', { icon: 'contacts' }],
    ['Businesses', '/comms/businesses', { icon: 'organisation' }],
    ['Settings', '/comms/accounts', undefined],
  ])
  assert.deepEqual(top(model).map((row) => row.tone), ['title', undefined, undefined, undefined, 'title'])
})

test('Inbox holds the three views, the teams, the accounts and Mailboxes', () => {
  const items = listed(named(top(build()), 'inbox').children)

  const said = (item: SidebarMenuItem) =>
    (item.kind === 'heading' ? `— ${item.label}` : item.kind === 'row' && item.label)
  assert.deepEqual(items.map(said), [
    'All', 'Mine', 'Unassigned',
    '— Teams', 'Product', 'Billing',
    '— Accounts', 'Support', 'Sales line',
    'Mailboxes',
  ])
  assert.deepEqual(rowsOf(items).map((row) => row.to), [
    '/comms/inbox?view=all',
    '/comms/inbox?view=mine',
    '/comms/inbox?view=unassigned',
    '/comms/inbox?view=all&team=product',
    '/comms/inbox?view=all&team=billing',
    '/comms/inbox?view=all&endpoint=support',
    '/comms/inbox?view=all&endpoint=sales',
    '/mail',
  ])
})

test('every row under Inbox carries its mark; a network’s own is a picture', () => {
  const rows = rowsOf(listed(named(top(build()), 'inbox').children))

  assert.deepEqual(rows.slice(0, 6).map((row) => row.leading), [
    { icon: 'conversations' }, { icon: 'person' }, { icon: 'unassigned' },
    { icon: 'team' }, { icon: 'team' },
    // Email has no mark of its own.
    { icon: 'mail' },
  ])
  const network = named(rows, 'account:sales').leading
  assert.ok(React.isValidElement<{ provider: string }>(network))
  assert.equal(network.type, CommsProviderMark)
  assert.equal(network.props.provider, 'whatsapp')
  assert.deepEqual(named(rows, 'mailboxes').leading, { icon: 'mailboxes' })
})

test('a Page’s Facebook and Instagram accounts share its name, so each mark names its network', () => {
  const rows = rowsOf(listed(named(top(build({ accounts: [
    { id: 'page-facebook', label: 'Harbour Books', provider: 'facebook' },
    { id: 'page-instagram', label: 'Harbour Books', provider: 'instagram' },
  ] })), 'inbox').children))

  for (const [id, provider] of [['account:page-facebook', 'facebook'], ['account:page-instagram', 'instagram']]) {
    const mark = named(rows, id).leading
    assert.ok(React.isValidElement<{ labelled?: boolean; provider: string }>(mark), `${id} carries a picture`)
    assert.equal(mark.type, CommsProviderMark)
    assert.equal(mark.props.provider, provider)
    assert.equal(mark.props.labelled, true, `${id} names its network for a screen reader`)
  }
})

test('a queue says how many conversations are open, and nothing when none are', () => {
  const model = build()
  const rows = rowsOf(listed(named(top(model), 'inbox').children))

  assert.deepEqual(named(top(model), 'inbox').count, { label: '7 open conversations', text: '7' })
  assert.deepEqual(named(rows, 'view:mine').count, { label: '3 open conversations', text: '3' })
  assert.equal(named(rows, 'view:unassigned').count, undefined)
  assert.deepEqual(named(rows, 'team:product').count, { label: '5 open conversations', text: '5' })
  // A team whose read has not landed says nothing yet.
  assert.equal(named(rows, 'team:billing').count, undefined)
  assert.equal(named(rows, 'account:support').count, undefined)
  assert.equal(named(top(build({ counts: undefined })), 'inbox').count, undefined)
})

test('one Clients team lists no Teams group, and no account no Accounts group', () => {
  const items = listed(named(top(build({ accounts: [], teams: [{ id: 'product', name: 'Product' }] })), 'inbox')
    .children)

  assert.deepEqual(items.map((item) => item.id), ['view:all', 'view:mine', 'view:unassigned', 'mailboxes'])
})

test('Inbox has a chevron, and starts open on every route', () => {
  const expansion = (overrides: Partial<ClientsMenuInput>) => named(top(build(overrides)), 'inbox').expansion
  const starts = {
    labels: { collapse: 'Collapse Inbox', expand: 'Expand Inbox' },
    mode: 'toggle',
    startsExpanded: true,
  }

  assert.deepEqual(expansion({}), starts)
  assert.deepEqual(expansion({ pathname: '/mail/google/a1', search: '' }), starts)
  assert.deepEqual(expansion({ pathname: '/comms/dashboard', search: '' }), starts)
  assert.deepEqual(expansion({ pathname: '/comms/customers', search: '' }), starts,
    'standing in Contacts does not close the Inbox')
  assert.deepEqual(expansion({ pathname: '/comms', search: '' }), starts)
})

test('the queue on screen is the current row and Inbox its softer parent', () => {
  const at = (pathname: string, search: string) => {
    const rows = top(build({ pathname, search }))
    const inbox = named(rows, 'inbox')
    return {
      current: [...rows, ...rowsOf(listed(inbox.children)), ...rowsOf(listed(named(rows, 'settings').children))]
        .filter((row) => row.selection === 'current').map((row) => row.id),
      inbox: inbox.selection,
    }
  }

  assert.deepEqual(at('/comms/inbox', '?view=mine'), { current: ['view:mine'], inbox: 'ancestor' })
  assert.deepEqual(at('/comms/inbox', '?view=all&team=billing'), { current: ['team:billing'], inbox: 'ancestor' })
  assert.deepEqual(
    at('/comms/conversations/c1', '?view=all&endpoint=sales'),
    { current: ['account:sales'], inbox: 'ancestor' },
  )
  assert.deepEqual(at('/mail/google/a1', ''), { current: ['mailboxes'], inbox: 'ancestor' })
  // A queue no row names — every state, say — leaves Inbox itself current.
  assert.deepEqual(at('/comms/inbox', '?view=all&state=all'), { current: ['inbox'], inbox: 'current' })
  assert.deepEqual(at('/comms/dashboard', ''), { current: ['dashboard'], inbox: undefined })
  assert.deepEqual(at('/comms/customers/hubspot/t/r', ''), { current: ['contacts'], inbox: undefined })
  assert.deepEqual(at('/comms/fields/contacts', ''), { current: ['contacts'], inbox: undefined })
  assert.deepEqual(at('/comms/businesses/hubspot/t/r', ''), { current: ['businesses'], inbox: undefined })
  assert.deepEqual(at('/comms/fields/businesses', ''), { current: ['businesses'], inbox: undefined })
})

test('Settings always shows its two rows, each current on its own page', () => {
  const settings = (pathname: string) => named(top(build({ pathname, search: '' })), 'settings')
  const under = (pathname: string) => rowsOf(listed(settings(pathname).children))

  assert.deepEqual(settings('/comms/dashboard').expansion, { mode: 'open' })
  assert.deepEqual(under('/comms/dashboard').map((row) => [row.label, row.to, row.leading]), [
    ['Saved replies', '/comms/saved-replies', { icon: 'savedReplies' }],
    ['Customer records', '/comms/crm-settings', { icon: 'database' }],
  ])
  assert.equal(settings('/comms/accounts/a1').selection, 'current')
  assert.equal(settings('/comms/saved-replies').selection, undefined)
  assert.deepEqual(
    under('/comms/saved-replies').map((row) => row.selection),
    ['current', undefined],
  )
  assert.deepEqual(
    under('/comms/crm-settings').map((row) => row.selection),
    [undefined, 'current'],
  )
})

// Contacts' own lists (contact-identities/surfaces.md §1; delivery.md §4 case 15).

const LIFECYCLE = {
  stages: [{ count: 7, key: 'lead', label: 'Lead' }, { count: 0, key: 'customer', label: 'Customer' }],
  teamId: 'product',
}

test('Contacts holds All, Merge suggestions and one team’s lifecycle stages, each counted above zero', () => {
  const items = listed(named(top(build({
    contactCounts: { all: 12, suggestions: 3 }, lifecycle: LIFECYCLE, pathname: '/comms/customers', search: '',
  })), 'contacts').children)
  const said = (item: SidebarMenuItem) =>
    (item.kind === 'heading' ? `— ${item.label}` : item.kind === 'row' && item.label)
  assert.deepEqual(items.map(said), ['All', 'CRM records', 'Merge suggestions', '— Lifecycle', 'Lead', 'Customer'])
  const rows = rowsOf(items)
  assert.deepEqual(rows.map((row) => [row.to, row.leading]), [
    ['/comms/customers?view=all', { icon: 'users' }],
    ['/comms/customers?view=records', { icon: 'contacts' }],
    ['/comms/customers?view=suggestions', { icon: 'merge' }],
    ['/comms/customers?view=all&stage=lead&team=product', { icon: 'lifecycleStage' }],
    ['/comms/customers?view=all&stage=customer&team=product', { icon: 'lifecycleStage' }],
  ])
  assert.deepEqual(rows.map((row) => row.count), [
    { label: '12 contacts', text: '12' },
    undefined,
    { label: '3 open merge suggestions', text: '3' },
    { label: '7 customers in this stage', text: '7' },
    undefined,
  ])
})

test('without one team’s stages there is no Lifecycle group, and no counts until they land', () => {
  const items = listed(named(top(build({ lifecycle: null, pathname: '/comms/customers', search: '' })), 'contacts')
    .children)
  assert.deepEqual(items.map((item) => item.id), ['contacts:all', 'contacts:records', 'contacts:suggestions'])
  assert.deepEqual(rowsOf(items).map((row) => row.count), [undefined, undefined, undefined])
})

test('Contacts starts open on every route, beside Inbox, and its chevron says so', () => {
  const expansion = (overrides: Partial<ClientsMenuInput>) => named(top(build(overrides)), 'contacts').expansion
  const toggle = {
    labels: { collapse: 'Collapse Contacts', expand: 'Expand Contacts' }, mode: 'toggle', startsExpanded: true,
  }

  assert.deepEqual(expansion({ pathname: '/comms/customers', search: '' }), toggle)
  assert.deepEqual(expansion({ pathname: '/comms/customers/c1', search: '' }), toggle)
  assert.deepEqual(expansion({ pathname: '/comms/inbox', search: '' }), toggle,
    'standing in the Inbox does not close Contacts')
  assert.deepEqual(expansion({ pathname: '/comms/dashboard', search: '' }), toggle)
  assert.deepEqual(expansion({ pathname: '/comms', search: '' }), toggle)
})

test('the list on screen is the current row and Contacts its softer parent; a contact leaves Contacts current', () => {
  const at = (pathname: string, search: string) => {
    const contacts = named(top(build({ lifecycle: LIFECYCLE, pathname, search })), 'contacts')
    return {
      contacts: contacts.selection,
      current: rowsOf(listed(contacts.children)).filter((row) => row.selection === 'current').map((row) => row.id),
    }
  }

  assert.deepEqual(at('/comms/customers', ''), { contacts: 'ancestor', current: ['contacts:all'] })
  assert.deepEqual(at('/comms/customers', '?view=all&team=billing'),
    { contacts: 'ancestor', current: ['contacts:all'] })
  assert.deepEqual(at('/comms/customers', '?view=records&team=billing'),
    { contacts: 'ancestor', current: ['contacts:records'] })
  assert.deepEqual(at('/comms/customers', '?view=suggestions&status=dismissed'),
    { contacts: 'ancestor', current: ['contacts:suggestions'] })
  assert.deepEqual(at('/comms/customers', '?view=all&stage=lead&team=product'),
    { contacts: 'ancestor', current: ['stage:lead'] })
  assert.deepEqual(at('/comms/customers', '?view=all&stage=lead&team=billing'), { contacts: 'current', current: [] })
  assert.deepEqual(at('/comms/customers/c1', ''), { contacts: 'current', current: [] })
  assert.deepEqual(at('/comms/inbox', '?view=all'), { contacts: undefined, current: [] })
})
