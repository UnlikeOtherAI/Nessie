import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { ClientFinanceContext } from '../src/components/features/finance/live/ClientFinanceContext'
import { parseUserId } from '@nessie/schemas'
import { makeMe } from '../e2e/live-entitlements/data'

const me = makeMe('member')
me.user.superAdmin = true
const binding = { organizationId: me.context.organizationId, teamId: me.context.teamId, provider: 'deepcrm' as const,
  authorityBindingId: '11111111-1111-4111-8111-111111111111', authorityId: '22222222-2222-4222-8222-222222222222',
  namespaceId: '33333333-3333-4333-8333-333333333333' }
const reference = { organizationId: binding.organizationId, teamId: binding.teamId, provider: binding.provider,
  authorityBindingId: binding.authorityBindingId, nativeObjectId: 'native-person', nativeRecordId: 'person-2' }
const provenance = { source: 'deepcrm', authorityVersion: '1', catalogSchemaVersion: '1',
  observedAt: '2026-11-08T00:00:00Z', visibility: 'current_viewer', financialRecords: 'unavailable' }
const roles = ['business', 'person'].map(role => ({ role, state: 'ready', nativeObjectId: 'native-' + role,
  objectType: role, label: role, schemaVersion: '1' }))
const resolution = { binding, provenance, client: { reference, role: 'person', displayName: 'Permitted exact person',
  schemaVersion: '1', recordVersion: '1', redactedKeys: ['private_email'],
  contactFields: [{ key: 'email', label: 'Email', type: 'email', value: 'permitted@example.invalid' }] } }

const mount = async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:5455/finance/live/clients' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  let visible = 'visible'
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visible })
  const timers = new Map<number, () => void>()
  let timerSequence = 0
  dom.window.setInterval = ((callback: () => void) => {
    const id = ++timerSequence; timers.set(id, callback); return id
  }) as typeof dom.window.setInterval
  dom.window.clearInterval = id => { timers.delete(id) }
  let currentBinding = binding
  let failed = false
  let finish: (() => void) | null = null
  let hold = false
  const calls: string[] = []
  const api = { get: async (path: string) => {
    calls.push(path)
    if (path.endsWith('/capabilities')) return { state: 'ready', binding: currentBinding, roles, provenance }
    if (hold) await new Promise<void>(done => { finish = done })
    if (failed) throw new ApiClientError('Denied', 'FINANCE_CLIENT_NOT_FOUND', 404, { state: 'not_found' })
    return resolution
  } } as unknown as ApiClient
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity },
    mutations: { gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = async (session = me) => act(async () => root.render(h(QueryClientProvider, { client },
    h(AuthSessionContext.Provider, { value: { me: session } as AuthSessionContextValue },
      h(ApiClientProvider, { client: api }, h(MemoryRouter, null,
        h(ClientFinanceContext, { reference })))))))
  const flush = async () => act(async () => { await new Promise(done => setTimeout(done, 0)) })
  const waitFor = async (check: () => boolean) => {
    for (let n = 0; n < 60 && !check(); n++) await flush()
    assert.ok(check(), 'Expected Finance state did not arrive')
  }
  const text = () => dom.window.document.body.textContent ?? ''
  return { dom, client, calls, render, waitFor, flush, text,
    setFailure: (value: boolean) => { failed = value },
    replaceBinding: () => { currentBinding = { ...binding, authorityBindingId: binding.namespaceId } },
    hold: () => { hold = true },
    release: () => { hold = false; finish?.() },
    cycle: async () => act(async () => { for (const callback of [...timers.values()]) callback() }),
    visibility: async (value: string) => act(async () => {
      visible = value; dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'))
    }),
    close: async () => {
      await act(async () => root.unmount())
      client.clear(); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('same shared context shows only permitted CRM context and truthful unavailable financial records', async () => {
  const ui = await mount()
  try {
    await ui.render()
    await ui.waitFor(() => ui.text().includes('Permitted exact person'))
    assert.ok(ui.text().includes('Financial records are not available yet.'))
    assert.ok(ui.text().includes('permitted@example.invalid'))
    assert.ok(ui.dom.window.document.querySelector('[data-client-finance-context][data-nessie-private]'))
    assert.equal(ui.text().includes('private_email'), false)
    assert.equal(ui.text().includes('Zero outstanding'), false)
    assert.ok(ui.calls.every(path => path.startsWith('/api/finance/clients')))
    assert.ok(ui.calls.find(path => path.includes('authorityBindingId=' + binding.authorityBindingId)))
  } finally { await ui.close() }
})

test('copied retired binding refuses before an exact-record read', async () => {
  const ui = await mount()
  try {
    ui.replaceBinding(); await ui.render()
    await ui.waitFor(() => ui.text().includes('replaced customer record source'))
    assert.equal(ui.calls.some(path => path.includes('/resolve')), false)
    assert.equal(ui.text().includes('Permitted exact person'), false)
  } finally { await ui.close() }
})

test('rollout retirement and a late old-principal response cannot repaint protected context', async () => {
  const ui = await mount()
  try {
    ui.hold(); await ui.render()
    await ui.waitFor(() => ui.calls.some(path => path.includes('/resolve')))
    await ui.render({ ...me, user: { ...me.user, id: parseUserId(binding.namespaceId), superAdmin: false } })
    ui.release(); await ui.flush()
    assert.equal(ui.text().includes('Permitted exact person'), false)
    assert.equal(ui.text().includes('permitted@example.invalid'), false)
  } finally { await ui.close() }
})

test('visible renewal failure and hidden-tab resume retire the previous protected label', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Permitted exact person'))
    ui.setFailure(true); await ui.cycle()
    await ui.waitFor(() => ui.text().includes('unavailable or you do not have access'))
    assert.equal(ui.text().includes('Permitted exact person'), false)
    ui.setFailure(false); await ui.cycle()
    await ui.waitFor(() => ui.text().includes('Permitted exact person'))
    await ui.visibility('hidden')
    assert.equal(ui.text().includes('Permitted exact person'), false)
    ui.hold(); await ui.visibility('visible')
    assert.equal(ui.text().includes('Permitted exact person'), false)
    ui.release(); await ui.waitFor(() => ui.text().includes('Permitted exact person'))
  } finally { await ui.close() }
})
