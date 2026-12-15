import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import { makeMe } from '../e2e/live-entitlements/data.js'
import { commsContactKeys } from '../src/facades/comms-contacts/keys.js'
import { commsCrmKeys } from '../src/facades/comms-crm/keys.js'
import { customerCommsKeys } from '../src/facades/comms/keys.js'
import { connectedMailKeys } from '../src/facades/mail/keys.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { CommsSidebarNav } from '../src/layouts/admin-shell/CommsSidebarNav.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { commsInboxPath } from '../src/facades/comms/inbox-criteria.js'
import {
  commsContactsPath,
  commsContactsView,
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
  assert.equal(commsMenuSection('/comms/newsletter'), 'newsletter', 'what the team sends is a section of its own')
  assert.equal(commsMenuSection('/comms/newsletter/campaigns/c1/content'), 'newsletter')
  assert.equal(commsMenuSection('/comms/outreach'), 'outreach', 'a batch is not a newsletter')
  assert.equal(commsMenuSection('/comms/outreach/batches/b1'), 'outreach')
  assert.equal(commsMenuSection('/comms/outreachy'), null, 'a section is a path, not a prefix of letters')
  assert.equal(commsMenuSection('/comms/customers/hubspot/t/r'), 'contacts')
  assert.equal(commsMenuSection('/comms/crm-settings'), null)
  assert.equal(commsMenuSection('/comms'), null)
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
  const lead = { view: 'all', stage: 'lead' }
  assert.equal(isCommsInboxRowActive(lead, '/comms/conversations/c1', '?view=all&stage=lead'), true,
    'a conversation opened from a stage keeps the stage current')
  assert.equal(isCommsInboxRowActive(all, '/comms/inbox', '?view=all&stage=lead'), false,
    'one stage is not the All row')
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
  const me = makeMe('member')
  const identity = `${me.user.id}:${me.context.organizationId}:${me.context.teamId}`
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
  client.setQueryData(commsContactKeys.counts(''), { all: 12, unlinked: 2, suggestions: 3 })
  // The reader's own mailbox: the Mailboxes section is drawn for somebody who has one.
  client.setQueryData(connectedMailKeys.accounts(), [{
    id: '00000000-0000-4000-8000-0000000000a1', source: 'gmail', scope: 'personal', label: 'Me',
    address: 'me@example.test', status: 'active', canRead: true, canCompose: true,
  }])
  client.setQueryData(customerCommsKeys.overviewLifecycle('', identity), {
    state: 'ready', teamId: TEAM_A, provider: 'hubspot', total: 7,
    stages: [{ key: 'lead', label: 'Lead', count: 7 }, { key: 'customer', label: 'Customer', count: 0 }],
  })
  client.setQueryData(customerCommsKeys.overviewLifecycle(TEAM_A, identity), {
    state: 'ready', teamId: TEAM_A, provider: 'hubspot', total: 7,
    stages: [{ key: 'lead', label: 'Lead', count: 7 }, { key: 'customer', label: 'Customer', count: 0 }],
  })
  client.setQueryData(commsCrmKeys.authoritiesFor(identity), {
    catalogEntryId: 'deepcrm',
    teams: [
      { id: TEAM_A, name: 'CS', externalOrgId: null, externalTeamId: null, canConfigure: false },
      { id: TEAM_B, name: 'Sales', externalOrgId: null, externalTeamId: null, canConfigure: false },
    ],
    authorities: [{ teamId: TEAM_A, externalOrgId: null, externalTeamId: null, provider: 'hubspot',
      providerAccountId: 'portal-1', objectType: null, displayNameAttribute: null, emailAttribute: null }],
  })
  return renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(ApiClientProvider, { client: {} as never },
      createElement(AuthSessionContext.Provider, { value: { me } as AuthSessionContextValue },
        createElement(I18nextProvider, { i18n },
          createElement(MemoryRouter, { initialEntries: [path] }, createElement(CommsSidebarNav)))))))
}

test('the phone menu page shows every section with its open counts', () => {
  const markup = renderMenu('/comms', 2)
  for (const label of ['Dashboard', 'Inbox', 'All', 'Mine', 'Unassigned', 'Teams', 'CS', 'Sales',
    'ACCOUNTS', 'Help email', 'Support WhatsApp', 'Mailboxes', 'Me', 'Contacts', 'People', 'Not in your CRM yet',
    'Businesses', 'Merge suggestions']) {
    assert.ok(markup.includes(`>${label}<`), `${label} is listed`)
  }
  assert.match(markup, /href="\/comms\/customers\?view=people"/)
  assert.match(markup, /href="\/comms\/customers\?view=unlinked"/)
  assert.match(markup, /href="\/comms\/inbox\?view=all&amp;team=00000000-0000-4000-8000-00000000000a"/)
  assert.match(markup, />148</, 'the Inbox counts every open conversation')
  assert.match(markup, />101</, 'a team row counts its own queue')
  assert.doesNotMatch(markup, /AI Agents/)
  // Section headers are disclosures. Their destinations stay ordinary links.
  const headers = [...markup.matchAll(/data-menu-item="header" data-menu-label="([^"]+)"/g)].map((match) => match[1])
  assert.deepEqual(headers, [
    'Calendars', 'Outbox', 'Inbox', 'Newsletter', 'Outreach', 'Contacts', 'Businesses', 'Mailboxes',
  ])
  assert.match(markup, /data-menu-label="Inbox"><button[^>]+aria-expanded="true"/)
  assert.match(markup, /data-menu-label="Contacts"><button[^>]+aria-expanded="true"/)
  assert.match(markup, /data-menu-label="Businesses"><button[^>]+aria-expanded="true"/)
  assert.match(markup, /aria-label="Add to Contacts"/)
  assert.match(markup, /aria-label="Add channel"/)
  assert.match(markup, /href="\/channels\/inbox\/mail\/gmail\/00000000-0000-4000-8000-0000000000a1"/)
  assert.doesNotMatch(markup, /href="[^"]*"[^>]*>Contacts</)
})

test('one Clients team lists no Teams group', () => {
  const markup = renderMenu('/comms', 1)
  assert.ok(!markup.includes('>Teams<'))
  assert.ok(markup.includes('>Help email<'))
})

// contact-identities/surfaces.md §1, delivery.md §4 case 15.

test('Contacts is a section of its own, so its routes are not the Inbox\'s', () => {
  assert.equal(commsMenuSection('/comms/customers/c1'), 'contacts')
  assert.equal(commsMenuSection('/comms/customers/hubspot/t/r'), 'contacts')
})

// Inbox and Contacts are opened and closed each on its own: the route never
// closes one because the reader is standing in the other.

test('Inbox and Contacts are both open wherever the reader is standing', () => {
  for (const path of ['/comms', '/comms/dashboard', '/comms/inbox', '/comms/customers', '/comms/saved-replies']) {
    const markup = renderMenu(path, 2)
    assert.match(markup, /data-menu-label="Inbox"><button[^>]+aria-expanded="true"/, `Inbox is open on ${path}`)
    assert.match(markup, /data-menu-label="Contacts"><button[^>]+aria-expanded="true"/, `Contacts is open on ${path}`)
    assert.ok(markup.includes('>Mine<'), `Inbox's rows are listed on ${path}`)
    assert.ok(markup.includes('>Merge suggestions<'), `Contacts' rows are listed on ${path}`)
  }
})

test('a Contacts row is current only when the list on screen is its list', () => {
  const people = { view: 'people' as const }
  const unlinked = { view: 'unlinked' as const }
  const suggestions = { view: 'suggestions' as const }
  const lead = { view: 'people' as const, stage: 'lead', team: TEAM_A }
  assert.equal(isCommsContactsRowActive(people, '/comms/customers', ''), true, 'no view is People')
  assert.equal(isCommsContactsRowActive(people, '/comms/customers', '?view=people&q=ada'), true)
  for (const older of ['all', 'records']) {
    assert.equal(isCommsContactsRowActive(people, '/comms/customers', `?view=${older}`), true,
      `view=${older} is People's older spelling`)
  }
  assert.equal(commsContactsView('?view=records&q=ada'), 'people')
  assert.equal(commsContactsView('?view=unlinked'), 'unlinked')
  assert.equal(isCommsContactsRowActive(people, '/comms/customers', `?view=people&team=${TEAM_B}`), true,
    'the list\'s own team filter narrows People rather than naming another row')
  assert.equal(isCommsContactsRowActive(people, '/comms/customers', '?view=unlinked'), false)
  assert.equal(isCommsContactsRowActive(unlinked, '/comms/customers', '?view=unlinked&sort=name'), true)
  assert.equal(isCommsContactsRowActive(people, '/comms/customers', '?view=suggestions'), false)
  assert.equal(isCommsContactsRowActive(suggestions, '/comms/customers', '?view=suggestions&status=dismissed'), true)
  assert.equal(isCommsContactsRowActive(people, '/comms/customers', `?stage=lead&team=${TEAM_A}`), false,
    'a stage is not the whole list')
  assert.equal(isCommsContactsRowActive(lead, '/comms/customers', `?view=people&stage=lead&team=${TEAM_A}`), true)
  assert.equal(isCommsContactsRowActive(lead, '/comms/customers', `?view=all&stage=lead&team=${TEAM_A}`), true,
    'a Dashboard tile saved before People still opens its stage')
  assert.equal(isCommsContactsRowActive(lead, '/comms/customers', `?view=people&stage=lead&team=${TEAM_B}`), false,
    'a stage belongs to one team\'s CRM')
  assert.equal(isCommsContactsRowActive(people, '/comms/customers/c1', ''), false, 'a contact\'s page is none of the rows')
  assert.equal(commsContactsPath(lead), `/comms/customers?view=people&stage=lead&team=${TEAM_A}`)
})
