import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AppConnectionSummaryRecord, AppDetailRecord, DeepCrmToolGroupsResponse } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { AppCapabilityList } from '../src/components/features/apps/AppCapabilityList.js'
import { AppAgentsWithAccess } from '../src/components/features/apps/AppAgentsWithAccess.js'
import { AppManageTab } from '../src/components/features/apps/AppManageTab.js'
import { appDetailStats } from '../src/components/features/apps/app-detail-view.js'
import { deepCrmToolGroupsKeyPrefix } from '../src/facades/integrations/deep-crm-hooks.js'
import { AuthSessionProvider } from '../src/providers/AuthSessionProvider.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')

/**
 * The DeepCRM app page's About and Manage tabs
 * (docs/plans/2026-09-28-deepcrm-agent-tools/team-enablement.md → "The app
 * page"): About lists DeepCRM's groups with their tool counts from the
 * group read, and Manage offers no review, because the projection activates
 * every tool DeepCRM lists and nothing ever waits there.
 */

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5455/' })
const apiClient = {
  delete: async () => ({}),
  get: async () => null,
  patch: async () => ({}),
  post: async () => ({}),
  put: async () => ({}),
} as unknown as ApiClient

/** Signed out, the group read is keyed `none`; the cache is seeded there. */
const render = (element: ReactElement, groups?: DeepCrmToolGroupsResponse): Document => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: dom.window.localStorage,
    writable: true,
  })
  const client = new QueryClient()
  if (groups) client.setQueryData([...deepCrmToolGroupsKeyPrefix, 'none'], groups)
  try {
    const html = renderToStaticMarkup(createElement(I18nextProvider, { i18n },
      createElement(QueryClientProvider, { client },
        createElement(AuthSessionProvider, null,
          createElement(ApiClientProvider, { client: apiClient },
            createElement(MemoryRouter, null, element))))))
    return new JSDOM(`<body>${html}</body>`).window.document
  } finally {
    client.clear()
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

const app = (overrides: Partial<AppDetailRecord> = {}): AppDetailRecord => ({
  agentsWithAccess: [],
  aliases: [],
  canEditTransport: false,
  canLock: false,
  locks: [],
  lockScopes: [],
  appSource: 'nessie',
  capabilities: { tools: [] },
  categories: ['crm_sales'],
  connectionCount: 0,
  connections: [],
  displayName: 'DeepCRM',
  distribution: 'remote',
  documentationUrl: null,
  featured: false,
  featuredOrder: null,
  iconUrl: null,
  id: 'app-deep-crm',
  locked: false,
  longDescription: null,
  managedByIntegration: true,
  name: 'deep-crm',
  primaryCategory: 'crm_sales',
  promptCount: null,
  repositoryUrl: null,
  resourceCount: null,
  shortDescription: 'The team\'s CRM.',
  slug: 'deep-crm',
  state: 'available',
  tags: [],
  toolCount: null,
  trustLevel: 'verified',
  vendor: 'UnlikeOtherAI',
  websiteUrl: null,
  ...overrides,
})

const synced: DeepCrmToolGroupsResponse = {
  team: {
    teamId: '33333333-3333-4333-8333-333333333333',
    teamName: 'Sales',
    lastSyncedAt: '2026-09-29T10:00:00.000Z',
    counts: { tools: 35, explicit: 18 },
    groups: [
      { id: 'schema', label: 'Schema', order: 1, counts: { tools: 18, explicit: 16 } },
      { id: 'records', label: 'Records', order: 2, counts: { tools: 12, explicit: 2 } },
      { id: 'links', label: 'Links', order: 3, counts: { tools: 1, explicit: 0 } },
      { id: 'other', label: 'Other', order: 999, counts: { tools: 4, explicit: 0 } },
    ],
  },
}

const text = (node: Element | null | undefined): string => node?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

test('About lists DeepCRM\'s groups in its order, each with its tools and how many wait for a grant', () => {
  const page = render(createElement(AppCapabilityList, { app: app() }), synced)
  const rows = [...page.querySelectorAll('[data-deep-crm-group]')]
  assert.deepEqual(rows.map((row) => row.getAttribute('data-deep-crm-group')), ['schema', 'records', 'links', 'other'])
  assert.deepEqual(rows.map((row) => [text(row.querySelector('div.min-w-0 > div')), text(row.querySelector('p'))]), [
    ['Schema', '18 tools · 16 need a grant'],
    ['Records', '12 tools · 2 need a grant'],
    ['Links', '1 tool'],
    ['Other', '4 tools'],
  ])
  const summary = text(page.querySelector('[data-testid="app-capabilities"]'))
  assert.ok(summary.startsWith('35 tools in 4 groups'), summary)
  assert.ok(summary.includes('stays off for every agent until an organisation owner or admin grants it'))
})

test('About says when the team\'s DeepCRM tools have not been read, and says so while they load', () => {
  assert.equal(text(render(createElement(AppCapabilityList, { app: app() }), { team: null })
    .querySelector('[data-testid="app-capabilities"]')),
  'DeepCRM\'s tools are listed here once it is this team\'s CRM and its tools have been read.')
  assert.equal(text(render(createElement(AppCapabilityList, { app: app() }))
    .querySelector('[data-testid="app-capabilities"]')), 'Reading DeepCRM\'s tools…')
})

test('another app\'s About is its own capability list', () => {
  const page = render(createElement(AppCapabilityList, {
    app: app({ slug: 'github', name: 'github', displayName: 'GitHub', managedByIntegration: false,
      capabilities: { tools: [{ name: 'create_issue', description: 'Open an issue.' }] } }),
  }), synced)
  assert.equal(page.querySelectorAll('[data-deep-crm-group]').length, 0)
  assert.ok(text(page.body).includes('create_issue'))
})

test('Manage offers DeepCRM no review of new capabilities, and every other app one', () => {
  const deepCrm = text(render(createElement(AppManageTab, { administers: true, app: app() })).body)
  assert.equal(deepCrm.includes('Review new capabilities'), false)
  assert.ok(deepCrm.includes('Lock'), 'Lock is offered as for any managed entry')
  const github = text(render(createElement(AppManageTab, {
    administers: true,
    app: app({ slug: 'github', name: 'github', displayName: 'GitHub', managedByIntegration: false }),
  })).body)
  assert.ok(github.includes('Review new capabilities'))
})

test('Manage shows a custom app\'s author its connection, and none of what an administrator decides', () => {
  // Manage opens for somebody who may correct the app's saved transport
  // without administering the organisation (docs/standards/app-store.md).
  const page = render(createElement(AppManageTab, {
    administers: false,
    app: app({ slug: 'our-tool', name: 'our-tool', displayName: 'Our tool', managedByIntegration: false,
      appSource: 'custom', canEditTransport: true }),
  }))
  const manage = text(page.body)
  assert.ok(manage.includes('Server connection'), manage)
  assert.equal(manage.includes('Review new capabilities'), false)
  assert.equal(page.querySelector('[data-testid="app-lock"]') === null, true)
})

/** The team's managed instance, as the API returns it for the DeepCRM app. */
const teamInstance: AppConnectionSummaryRecord = {
  canDisconnect: false,
  canReconnect: false,
  canRefreshCapabilities: false,
  displayName: 'DeepCRM',
  errorMessage: null,
  id: '12121212-1212-4212-8212-121212121212',
  lastConnectedAt: null,
  scopeId: '33333333-3333-4333-8333-333333333333',
  scopeType: 'team',
  status: 'connected',
}

test('DeepCRM\'s Agents tab is its own list (with Choose tools), never an account\'s grant', () => {
  const deepCrm = render(createElement(AppAgentsWithAccess, { app: app({ connections: [teamInstance] }) }))
  assert.ok(deepCrm.querySelector('[data-testid="app-agent-access"]'), 'the app-wide list, where Choose tools lives')
  assert.equal(deepCrm.querySelector('[data-testid="app-agents-with-access"]'), null)
  const github = render(createElement(AppAgentsWithAccess, {
    app: app({ slug: 'github', name: 'github', displayName: 'GitHub', managedByIntegration: false,
      connections: [{ ...teamInstance, displayName: 'Ada Lovelace', scopeType: 'user' }] }),
  }))
  assert.ok(github.querySelector('[data-testid="app-agents-with-access"]'), 'an account keeps its own grant')
})

test('About counts no account for DeepCRM\'s managed team instance', () => {
  assert.equal(appDetailStats(app({ connections: [teamInstance] })).some((stat) => stat.label === 'Accounts'), false)
  assert.ok(appDetailStats(app({ slug: 'github', connections: [teamInstance] })).some((stat) => stat.label === 'Accounts'))
})
