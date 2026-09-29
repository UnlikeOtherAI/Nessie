import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import { commsContactKeys } from '../src/facades/comms-contacts/keys.js'
import { commsCrmKeys } from '../src/facades/comms-crm/keys.js'
import { customerCommsKeys } from '../src/facades/comms/keys.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { CommsSidebarNav } from '../src/layouts/admin-shell/CommsSidebarNav.js'
import { commsInboxPath } from '../src/components/features/comms/inbox-criteria.js'
import {
  commsContactsPath,
  commsMenuExpanded,
  commsMenuSection,
  isCommsContactsRowActive,
  isCommsInboxRowActive,
} from '../src/layouts/admin-shell/comms-menu.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()

// docs/plans/2026-09-28-comms/dashboard.md §3.

test('each route belongs to one main section of the Clients menu', () => {
  assert.equal(commsMenuSection('/comms/dashboard'), 'dashboard')
  assert.equal(commsMenuSection('/comms/inbox'), 'inbox')
  assert.equal(commsMenuSection('/comms/conversations/c1'), 'inbox')
  assert.equal(commsMenuSection('/comms/conversations/c1/client'), 'inbox')
  assert.equal(commsMenuSection('/mail/google/a1'), 'inbox')
  assert.equal(commsMenuSection('/comms/customers/hubspot/t/r'), 'contacts')
  assert.equal(commsMenuSection('/comms/crm-settings'), 'settings')
  assert.equal(commsMenuSection('/comms'), null)
})

test('a wide layout opens only the active section; a phone opens every one', () => {
  assert.equal(commsMenuExpanded('inbox', '/comms/inbox', false), true)
  assert.equal(commsMenuExpanded('inbox', '/comms/dashboard', false), false)
  assert.equal(commsMenuExpanded('inbox', '/comms/customers', false), false)
  assert.equal(commsMenuExpanded('dashboard', '/comms/inbox', false), false)
  assert.equal(commsMenuExpanded('inbox', '/comms', true), true)
  assert.equal(commsMenuExpanded('inbox', '/comms/dashboard', true), true)
})

test('an Inbox row is current only when the queue on screen is exactly its queue', () => {
  const all = { view: 'all' }
  const mine = { view: 'mine' }
  assert.equal(isCommsInboxRowActive(all, '/comms/inbox', '?view=all'), true)
  assert.equal(isCommsInboxRowActive(all, '/comms/inbox', ''), true, 'no view is the All view')
  assert.equal(isCommsInboxRowActive(mine, '/comms/inbox', '?view=all'), false)
  assert.equal(isCommsInboxRowActive(mine, '/comms/conversations/c1', '?view=mine'), true,
    'a conversation opened from Mine keeps Mine current')
  assert.equal(isCommsInboxRowActive(all, '/comms/inbox', '?view=all&state=open'), true,
    'the Inbox opens on the open queue, so an explicit Open is still the All row')
  assert.equal(isCommsInboxRowActive(all, '/comms/inbox', '?view=all&state=all'), false,
    'every state is not the queue the All row counts')
  assert.equal(isCommsInboxRowActive({ view: 'all', team: 't1' }, '/comms/inbox', '?view=all&team=t1'), true)
  assert.equal(isCommsInboxRowActive({ view: 'all', team: 't1' }, '/comms/inbox', '?view=all&team=t2'), false)
  assert.equal(isCommsInboxRowActive({ view: 'all', endpoint: 'e1' }, '/comms/inbox', '?endpoint=e1&view=all'), true)
  assert.equal(isCommsInboxRowActive(all, '/comms/dashboard', '?view=all'), false)
  assert.equal(commsInboxPath({ view: 'all', team: 't1' }), '/comms/inbox?view=all&team=t1')
})

const TEAM_A = '00000000-0000-4000-8000-00000000000a'
const TEAM_B = '00000000-0000-4000-8000-00000000000b'
const endpoint = (id: string, teamId: string, label: string, provider: 'email' | 'whatsapp') => ({
  id, label, provider, teamId, address: `${label}@example.test`, mailboxConnectionId: null,
  status: 'active', canRead: true, canReply: true, canSync: false, canManage: false,
  historyComplete: true, historyTruncated: false, activatedAt: null, health: 'healthy',
  syncHealthCode: 'healthy', lastSyncAttemptAt: null, lastSyncedAt: null,
})

const renderMenu = (path: string, teams: number) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  client.setQueryData(customerCommsKeys.counts(''), { all: 148, mine: 3, assigned: 104, unassigned: 44 })
  client.setQueryData(customerCommsKeys.counts(TEAM_A), { all: 101, mine: 3, assigned: 80, unassigned: 21 })
  client.setQueryData(customerCommsKeys.counts(TEAM_B), { all: 0, mine: 0, assigned: 0, unassigned: 0 })
  client.setQueryData(customerCommsKeys.endpoints(), {
    endpoints: [
      endpoint('00000000-0000-4000-8000-0000000000e1', TEAM_A, 'Help email', 'email'),
      endpoint('00000000-0000-4000-8000-0000000000e2', TEAM_B, 'Support WhatsApp', 'whatsapp'),
    ].slice(0, teams),
    availableMailboxes: [],
  })
  client.setQueryData(commsContactKeys.counts(''), { all: 12, suggestions: 3 })
  client.setQueryData(customerCommsKeys.overviewLifecycle(''), {
    state: 'ready', teamId: TEAM_A, provider: 'hubspot', total: 7,
    stages: [{ key: 'lead', label: 'Lead', count: 7 }, { key: 'customer', label: 'Customer', count: 0 }],
  })
  client.setQueryData(customerCommsKeys.overviewLifecycle(TEAM_A), {
    state: 'ready', teamId: TEAM_A, provider: 'hubspot', total: 7,
    stages: [{ key: 'lead', label: 'Lead', count: 7 }, { key: 'customer', label: 'Customer', count: 0 }],
  })
  client.setQueryData(commsCrmKeys.authorities, {
    catalogEntryId: 'deepcrm',
    teams: [
      { id: TEAM_A, name: 'CS', externalOrgId: null, externalTeamId: null, canConfigure: false },
      { id: TEAM_B, name: 'Sales', externalOrgId: null, externalTeamId: null, canConfigure: false },
    ],
    authorities: [],
  })
  return renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(ApiClientProvider, { client: {} as never },
      createElement(I18nextProvider, { i18n },
        createElement(MemoryRouter, { initialEntries: [path] }, createElement(CommsSidebarNav))))))
}

test('the phone menu page shows every section with its open counts', () => {
  const markup = renderMenu('/comms', 2)
  for (const label of ['Dashboard', 'Inbox', 'All', 'Mine', 'Unassigned', 'Teams', 'CS', 'Sales',
    'Accounts', 'Help email', 'Support WhatsApp', 'Mailboxes', 'Contacts', 'Settings']) {
    assert.ok(markup.includes(`>${label}<`), `${label} is listed`)
  }
  assert.match(markup, /href="\/comms\/inbox\?view=all&amp;team=00000000-0000-4000-8000-00000000000a"/)
  assert.match(markup, />148</, 'the Inbox counts every open conversation')
  assert.match(markup, />101</, 'a team row counts its own queue')
  assert.doesNotMatch(markup, /AI Agents/)
})

test('one Clients team lists no Teams group', () => {
  const markup = renderMenu('/comms', 1)
  assert.ok(!markup.includes('>Teams<'))
  assert.ok(markup.includes('>Help email<'))
})

// contact-identities/surfaces.md §1, delivery.md §4 case 15.

test('Contacts opens its submenu only as the active section on a wide layout, and always on a phone', () => {
  assert.equal(commsMenuSection('/comms/customers/c1'), 'contacts')
  assert.equal(commsMenuExpanded('contacts', '/comms/customers', false), true)
  assert.equal(commsMenuExpanded('contacts', '/comms/customers/c1', false), true)
  assert.equal(commsMenuExpanded('contacts', '/comms/customers/hubspot/t/r', false), true)
  assert.equal(commsMenuExpanded('contacts', '/comms/inbox', false), false)
  assert.equal(commsMenuExpanded('contacts', '/comms/dashboard', false), false)
  assert.equal(commsMenuExpanded('inbox', '/comms/customers', false), false,
    'opening Contacts closes the Inbox submenu')
  assert.equal(commsMenuExpanded('contacts', '/comms', true), true)
})

test('a Contacts row is current only when the list on screen is its list', () => {
  const all = { view: 'all' as const }
  const suggestions = { view: 'suggestions' as const }
  const lead = { view: 'all' as const, stage: 'lead', team: TEAM_A }
  assert.equal(isCommsContactsRowActive(all, '/comms/customers', ''), true, 'no view is the All view')
  assert.equal(isCommsContactsRowActive(all, '/comms/customers', '?view=all&q=ada'), true)
  assert.equal(isCommsContactsRowActive(all, '/comms/customers', `?view=all&team=${TEAM_B}`), true,
    'the list\'s own team filter narrows All rather than naming another row')
  assert.equal(isCommsContactsRowActive(all, '/comms/customers', '?view=suggestions'), false)
  assert.equal(isCommsContactsRowActive(suggestions, '/comms/customers', '?view=suggestions&status=dismissed'), true)
  assert.equal(isCommsContactsRowActive(all, '/comms/customers', `?stage=lead&team=${TEAM_A}`), false,
    'a stage is not the whole list')
  assert.equal(isCommsContactsRowActive(lead, '/comms/customers', `?view=all&stage=lead&team=${TEAM_A}`), true)
  assert.equal(isCommsContactsRowActive(lead, '/comms/customers', `?view=all&stage=lead&team=${TEAM_B}`), false,
    'a stage belongs to one team\'s CRM')
  assert.equal(isCommsContactsRowActive(all, '/comms/customers/c1', ''), false, 'a contact\'s page is none of the rows')
  assert.equal(commsContactsPath(lead), `/comms/customers?view=all&stage=lead&team=${TEAM_A}`)
})

test('the Contacts submenu lists All, Merge suggestions and the lifecycle stages, the current one marked', () => {
  const markup = renderMenu('/comms/customers?view=suggestions', 2)
  assert.match(markup, /aria-current="page"[^>]*href="\/comms\/customers\?view=suggestions"/,
    'Merge suggestions is the current row')
  assert.doesNotMatch(markup, /aria-current="page"[^>]*href="\/comms\/customers\?view=all"/)
  assert.match(markup, /class="admin-sb-item active-parent"[^>]*href="\/comms\/customers"/,
    'Contacts is the open section, not the current row')
  for (const label of ['All', 'Merge suggestions', 'Lifecycle', 'Lead', 'Customer']) {
    assert.ok(markup.includes(`>${label}<`), `${label} is listed`)
  }
  assert.match(markup, />12</, 'All counts every contact')
  assert.match(markup, />3</, 'Merge suggestions counts the open ones')
  assert.match(markup, new RegExp(`href="/comms/customers\\?view=all&amp;stage=lead&amp;team=${TEAM_A}"`))
  const stage = renderMenu(`/comms/customers?view=all&stage=lead&team=${TEAM_A}`, 2)
  assert.match(stage, new RegExp(`aria-current="page"[^>]*href="/comms/customers\\?view=all&amp;stage=lead&amp;team=${TEAM_A}"`))
})
