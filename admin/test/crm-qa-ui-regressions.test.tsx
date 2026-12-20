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
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  MouseEvent: dom.window.MouseEvent,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  requestAnimationFrame: (callback: FrameRequestCallback) =>
    setTimeout(() => callback(Date.now()), 0) as unknown as number,
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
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
const { ApiClientError, ApiClientProvider, createApiClient } = await import('@nessie/client-core')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { draftKey } = await import('../src/hooks/useDraft.js')
const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context.js')
const { LocalBackProvider } = await import('../src/navigation/LocalBackContext.js')
const { ListChooser } = await import('../src/components/features/comms/add-contacts/ListChooser.js')
const { NewListDialog } = await import('../src/components/features/comms/contacts/ContactListDialogs.js')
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

const setInputValue = (input: HTMLInputElement, value: string): void => {
  const descriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')
  descriptor?.set?.call(input, value)
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}

test('MARATHON-BUG-058: NewListDialog suppresses duplicate-name flash while creating and keeps server 409 errors', async () => {
  const restore = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  let activeRoot = createRoot(container)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  let resolvePost: ((value: unknown) => void) | null = null
  let rejectPost: ((error: unknown) => void) | null = null
  const api = {
    ...createApiClient({ baseUrl: 'http://localhost:5454', token: 'test' }),
    post: <TData,>() => new Promise<TData>((resolve, reject) => {
      resolvePost = resolve as (value: unknown) => void
      rejectPost = reject
    }),
  }

  let closed = false
  let createdId = ''
  const renderDialog = async (lists: Array<{ id: string; name: string }>) => {
    await act(async () => {
      activeRoot.render(
        h(QueryClientProvider, { client: queryClient },
          h(ApiClientProvider, { client: api },
            h(MemoryRouter, null,
              h(LocalBackProvider, null,
                h(NewListDialog, {
                  lists,
                  onClose: () => { closed = true },
                  onCreated: (id: string) => { createdId = id },
                }))))),
      )
    })
  }

  try {
    await renderDialog([{ id: '00000000-0000-4000-8000-000000000001', name: 'Existing' }])
    const input = dom.window.document.querySelector('input[type="text"], input:not([type])') as HTMLInputElement | null
    assert.ok(input, 'expected list name input')
    await act(async () => { setInputValue(input, 'VIP Customers') })

    const form = dom.window.document.querySelector('form')
    assert.ok(form, 'expected dialog form')
    await act(async () => {
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
    })
    assert.ok(resolvePost, 'expected POST /api/v1/comms/contact-lists to be in flight')

    // Simulate cache refresh updating `lists` with the newly created list while the mutation is still pending.
    await renderDialog([
      { id: '00000000-0000-4000-8000-000000000001', name: 'Existing' },
      { id: '00000000-0000-4000-8000-000000000077', name: 'VIP Customers' },
    ])
    assert.doesNotMatch(
      dom.window.document.body.textContent ?? '',
      /already has a list called/,
      'duplicate-name error must not flash while submission is pending',
    )

    // Resolving the mutation must also keep the clash suppressed until the parent unmounts the dialog.
    await act(async () => {
      resolvePost?.({
        id: '00000000-0000-4000-8000-000000000077',
        name: 'VIP Customers',
        count: 0,
        consentRequired: false,
        createdAt: '2026-12-20T12:00:00.000Z',
      })
      await Promise.resolve()
    })
    assert.equal(closed, true)
    assert.equal(createdId, '00000000-0000-4000-8000-000000000077')
    assert.doesNotMatch(
      dom.window.document.body.textContent ?? '',
      /already has a list called/,
      'duplicate-name error must stay suppressed after creation resolves',
    )

    // A fresh dialog that receives a real 409 CONTACT_LIST_NAME_TAKEN from the server still shows the error.
    await act(async () => { activeRoot.unmount() })
    activeRoot = createRoot(container)
    resolvePost = null
    rejectPost = null
    await act(async () => {
      activeRoot.render(
        h(QueryClientProvider, { client: queryClient },
          h(ApiClientProvider, { client: api },
            h(MemoryRouter, null,
              h(LocalBackProvider, null,
                h(NewListDialog, {
                  lists: [],
                  onClose: () => undefined,
                }))))),
      )
    })
    const input2 = dom.window.document.querySelector('input[type="text"], input:not([type])') as HTMLInputElement | null
    assert.ok(input2)
    await act(async () => { setInputValue(input2, 'Race List') })
    const form2 = dom.window.document.querySelector('form')
    assert.ok(form2)
    await act(async () => {
      form2.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
    })
    await act(async () => {
      rejectPost?.(new ApiClientError('Conflict', 'CONTACT_LIST_NAME_TAKEN', 409))
      await Promise.resolve()
    })
    assert.match(dom.window.document.body.textContent ?? '', /already has a list called Race List/)
  } finally {
    await act(async () => { activeRoot.unmount() })
    await new Promise((resolve) => setTimeout(resolve, 20))
    container.remove()
    queryClient.clear()
    restore()
  }
})

test('MARATHON-BUG-058: ListChooser suppresses duplicate-name error while disabled during submission', async () => {
  const restore = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const lists = [{ id: '00000000-0000-4000-8000-000000000001', name: 'VIP', count: 0 }]

  try {
    await act(async () => {
      root.render(
        h(ListChooser, {
          disabled: true,
          lists,
          onChange: () => undefined,
          value: { kind: 'new', name: 'VIP' },
        }),
      )
    })
    assert.doesNotMatch(container.textContent ?? '', /already have a list called|already has a list called/i)

    await act(async () => {
      root.render(
        h(ListChooser, {
          disabled: false,
          lists,
          onChange: () => undefined,
          value: { kind: 'new', name: 'VIP' },
        }),
      )
    })
    assert.match(container.textContent ?? '', /VIP/)
    assert.ok(container.querySelector('[role="alert"], [aria-invalid="true"]'))
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    restore()
  }
})
