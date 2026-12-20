import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import type { CrmObject } from '@nessie/schemas'

import { initializeTestLocalization } from './support/localization-assertions.js'

await initializeTestLocalization()

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/comms/businesses',
})
const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  MouseEvent: dom.window.MouseEvent,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  window: dom.window,
}

const installDom = (): (() => void) => {
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const globals: Record<string, PropertyDescriptor> = Object.fromEntries(Object.entries(domGlobals)
    .map(([key, value]) => [key, { configurable: true, value, writable: true }]))
  globals.localStorage = { configurable: true, value: dom.window.localStorage, writable: true }
  for (const [key, descriptor] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, descriptor)
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

const restoreAfterImport = installDom()
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { ApiClientProvider, createApiClient } = await import('@nessie/client-core')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { draftKey } = await import('../src/hooks/useDraft.js')
const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context.js')
const { CreateCrmRecordForm } = await import('../src/components/features/comms/crm-records/CreateCrmRecordForm.js')
const { OutboxQueue } = await import('../src/components/features/comms/outbox/OutboxQueue.js')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
restoreAfterImport()

const BUSINESS_SCHEMA: CrmObject = {
  kind: 'businesses',
  teamId: '00000000-0000-4000-8000-0000000000aa',
  provider: 'deepcrm',
  objectType: 'company',
  nameField: 'name',
  authorityVersion: 'v1',
  schemaVersion: 's1',
  authorityId: 'auth-1',
  objectId: 'company',
  canConfigure: true,
  fields: [{
    key: 'name',
    label: 'Name',
    description: '',
    type: 'text',
    multiple: false,
    required: true,
    readOnly: false,
    custom: false,
    archivable: false,
    options: [],
    hasDefault: false,
  }],
}

test('BUG-023: CreateCrmRecordForm offers Discard draft to recover from a stale pending create attempt', async () => {
  const restore = installDom()
  dom.window.localStorage.clear()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const api = createApiClient({ baseUrl: 'http://localhost:5454', token: 'test' })
  activateTeamContent({
    apiOrigin: 'http://localhost:5454',
    userId: '',
    organizationId: '',
    teamId: '',
  })
  const key = draftKey(
    'client-record',
    `:::${BUSINESS_SCHEMA.provider}:${BUSINESS_SCHEMA.teamId}:${BUSINESS_SCHEMA.kind}:${BUSINESS_SCHEMA.authorityId}:${BUSINESS_SCHEMA.objectId}:new:global`,
  )
  assert.ok(key)
  dom.window.localStorage.setItem(key, JSON.stringify({
    values: { name: 'Stuck Corp' },
    attempt: {
      body: {
        authorityVersion: 'v1',
        schemaVersion: 's1',
        values: { name: 'Stuck Corp' },
        idempotencyKey: '00000000-0000-4000-8000-000000000099',
      },
      result: null,
      reconcile: true,
    },
  }))

  try {
    await act(async () => {
      root.render(
        h(QueryClientProvider, { client: queryClient },
          h(ApiClientProvider, { client: api },
            h(MemoryRouter, null,
              h(CreateCrmRecordForm, { onCancel: () => undefined, schema: BUSINESS_SCHEMA })))),
      )
    })

    assert.match(container.textContent ?? '', /awaiting a result/)
    const buttons = () => Array.from(container.querySelectorAll('button'))
    const discardButton = buttons().find((button) => button.textContent?.trim() === 'Discard draft')
    assert.ok(discardButton, 'expected Discard draft button beside Retry and Cancel')
    assert.ok(buttons().some((button) => button.textContent?.trim() === 'Retry'))
    assert.equal((container.querySelector('input') as HTMLInputElement | null)?.disabled, true)

    await act(async () => {
      discardButton.click()
    })

    assert.equal(dom.window.localStorage.getItem(key), null)
    assert.doesNotMatch(container.textContent ?? '', /awaiting a result/)
    assert.equal((container.querySelector('input') as HTMLInputElement | null)?.disabled, false)
    assert.ok(buttons().some((button) => button.textContent?.trim() === 'Create business'))
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    queryClient.clear()
    retireTeamContent()
    restore()
  }
})

test('BUG-026: OutboxQueue shows view-appropriate empty states when firstTime is true', async () => {
  const restore = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const cases = [
    { view: 'to_review', expected: /Nothing to review yet/ },
    { view: 'scheduled', expected: /Nothing is scheduled/ },
    { view: 'with_agent', expected: /No messages are with an agent/ },
    { view: 'sent', expected: /Nothing has been sent from the Outbox yet/ },
    { view: 'skipped', expected: /No messages have been skipped/ },
  ] as const

  try {
    for (const entry of cases) {
      await act(async () => {
        root.render(
          h(MemoryRouter, null,
            h(OutboxQueue, {
              criteria: { view: entry.view },
              firstTime: true,
              items: [],
              now: Date.parse('2026-12-20T12:00:00.000Z'),
              onClearRequest: () => undefined,
              requests: [],
            })),
        )
      })
      const text = container.textContent ?? ''
      assert.match(text, entry.expected, `expected view ${entry.view} empty state`)
      if (entry.view !== 'to_review') {
        assert.doesNotMatch(text, /Nothing to review yet/, `view ${entry.view} must not show To review empty state`)
      }
    }
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    restore()
  }
})
