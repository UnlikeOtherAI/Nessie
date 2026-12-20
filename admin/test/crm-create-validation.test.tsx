import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { JSDOM } from 'jsdom'
import * as ReactNamespace from 'react'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { CrmObject } from '@nessie/schemas'

import { makeMe } from '../e2e/live-entitlements/data'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { CreateCrmRecordForm } from '../src/components/features/comms/crm-records/CreateCrmRecordForm'
import { catalogText } from './support/localization-assertions.js'
import { installTestGlobals } from './support/install-test-globals'

;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/comms/businesses',
})
after(() => dom.window.close())

const me = makeMe('member')

const businessSchema = (domainConfig?: Record<string, unknown>): CrmObject => ({
  authorityId: 'authority-1',
  authorityVersion: '2026-12-20T00:00:00.000Z',
  canConfigure: true,
  fields: [
    {
      archivable: false,
      custom: false,
      description: '',
      hasDefault: false,
      key: 'name',
      label: 'Name',
      multiple: false,
      options: [],
      readOnly: false,
      required: true,
      type: 'text',
    },
    {
      archivable: false,
      config: domainConfig,
      custom: false,
      description: '',
      hasDefault: false,
      key: 'domains',
      label: 'Domains',
      multiple: true,
      options: [],
      readOnly: false,
      required: false,
      type: 'text',
    },
  ],
  kind: 'businesses',
  nameField: 'name',
  objectId: 'company-object',
  objectType: 'company',
  provider: 'deepcrm',
  schemaVersion: 'schema-1',
  teamId: me.context.teamId,
})

const mountForm = async ({
  draftContext,
  post,
  schema,
}: {
  draftContext: string
  post: (path: string, body: unknown) => Promise<unknown>
  schema: CrmObject
}) => {
  const restore = installTestGlobals({
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    localStorage: dom.window.localStorage,
    MouseEvent: dom.window.MouseEvent,
    navigator: dom.window.navigator,
    Node: dom.window.Node,
    window: dom.window,
  })
  dom.window.localStorage.clear()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: 0, retry: false }, mutations: { retry: false } },
  })
  const api = {
    get: async () => ({}),
    post,
  } as unknown as ApiClient

  await act(async () => {
    root.render(
      h(
        QueryClientProvider,
        { client: queryClient },
        h(
          AuthSessionContext.Provider,
          { value: { me } as AuthSessionContextValue },
          h(
            ApiClientProvider,
            { client: api },
            h(MemoryRouter, null, h(CreateCrmRecordForm, { draftContext, schema })),
          ),
        ),
      ),
    )
  })

  const setInput = async (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set
    assert.ok(setter)
    await act(async () => {
      setter.call(input, value)
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }

  const submit = async () => {
    const button = container.querySelector<HTMLButtonElement>('button[type="submit"]')
    assert.ok(button)
    await act(async () => {
      button.click()
    })
    for (let tick = 0; tick < 5; tick += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    }
  }

  return {
    container,
    setInput,
    submit,
    unmount: async () => {
      await act(async () => root.unmount())
      container.remove()
      queryClient.clear()
      dom.window.localStorage.clear()
      restore()
    },
  }
}

test('Website domains input carries an id and accessible label and validates domain format client-side', async () => {
  let posts = 0
  const view = await mountForm({
    draftContext: 'client-domain-check',
    post: async () => {
      posts += 1
      return { state: 'done', recordId: 'rec-1' }
    },
    schema: businessSchema({ nativeType: 'domain' }),
  })
  try {
    const nameInput = view.container.querySelector<HTMLInputElement>('input[type="text"]:not([placeholder="example.com"])')
    const domainInput = view.container.querySelector<HTMLInputElement>('input[placeholder="example.com"]')
    assert.ok(nameInput && domainInput)
    assert.ok(domainInput.id.length > 0, 'Website domains input must have an id')
    assert.equal(domainInput.getAttribute('aria-label'), catalogText('commsCrm', 'fieldNames.domains'))

    await view.setInput(nameInput, 'QA Bakery Ltd')
    await view.setInput(domainInput, 'not-a-url')
    await view.submit()

    assert.equal(posts, 0, 'invalid domain is rejected before dispatching POST /records')
    assert.equal(nameInput.disabled, false, 'form inputs stay editable after validation error')
    assert.equal(domainInput.disabled, false)
    assert.ok(view.container.textContent?.includes(catalogText('commsCrm', 'profiles.invalidValues')))
    assert.ok(view.container.textContent?.includes(catalogText('commsCrm', 'businesses.create')))
    assert.ok(!view.container.textContent?.includes(catalogText('commsCrm', 'create.recovery')))
  } finally {
    await view.unmount()
  }
})

test('a deterministic 400 validation refusal does not lock the form in reconcile mode and shows validation copy', async () => {
  let posts = 0
  const view = await mountForm({
    draftContext: 'server-400-validation',
    post: async () => {
      posts += 1
      throw new ApiClientError('CRM_FIELD_VALUE_INVALID', 'CRM_FIELD_VALUE_INVALID', 400)
    },
    schema: businessSchema(),
  })
  try {
    const nameInput = view.container.querySelector<HTMLInputElement>('input[type="text"]:not([placeholder="example.com"])')
    const domainInput = view.container.querySelector<HTMLInputElement>('input[placeholder="example.com"]')
    assert.ok(nameInput && domainInput)

    await view.setInput(nameInput, 'QA Bakery Ltd')
    await view.setInput(domainInput, 'not-a-url')
    await view.submit()

    assert.equal(posts, 1)
    assert.equal(nameInput.disabled, false, '400 refusal must release the attempt so inputs stay editable')
    assert.equal(domainInput.disabled, false)
    assert.ok(view.container.textContent?.includes(catalogText('commsCrm', 'fields.errors.CRM_FIELD_VALUE_INVALID')))
    assert.ok(!view.container.textContent?.includes('permissions'), 'validation error must not blame CRM permissions')
    assert.ok(view.container.textContent?.includes(catalogText('commsCrm', 'businesses.create')))
    assert.ok(!view.container.textContent?.includes(catalogText('commsCrm', 'create.recovery')))
  } finally {
    await view.unmount()
  }
})

test('an ambiguous 500 error still holds the attempt in recovery mode until retried', async () => {
  const view = await mountForm({
    draftContext: 'server-500-ambiguous',
    post: async () => {
      throw new ApiClientError('CRM_UPSTREAM_ERROR', 'CRM_UPSTREAM_ERROR', 502)
    },
    schema: businessSchema({ nativeType: 'domain' }),
  })
  try {
    const nameInput = view.container.querySelector<HTMLInputElement>('input[type="text"]:not([placeholder="example.com"])')
    assert.ok(nameInput)
    await view.setInput(nameInput, 'QA Bakery Ltd')
    await view.submit()

    assert.equal(nameInput.disabled, true, 'ambiguous 5xx failure stays locked for idempotent Retry')
    assert.ok(view.container.textContent?.includes(catalogText('commsCrm', 'create.recovery')))
    assert.ok(view.container.textContent?.includes(catalogText('common', 'retry')))
  } finally {
    await view.unmount()
  }
})
