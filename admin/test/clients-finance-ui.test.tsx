import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { FinanceLiveClients } from '../src/components/features/finance/live/FinanceLiveClients'
import { ClientFinanceContext } from '../src/components/features/finance/live/ClientFinanceContext'
import { parseUserId, type FinanceClientRoleCapability, type FinanceClientFailureState } from '@nessie/schemas'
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

const mount = async (options: { picker?: boolean; crm?: boolean } = {}) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:5455/finance/live/clients' })
  // React imported before a DOM uses the legacy input bridge in this Node fixture.
  Object.assign(dom.window.HTMLInputElement.prototype, { attachEvent: () => undefined, detachEvent: () => undefined })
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
  const finishes: Array<() => void> = []
  let hold = false
  let holdCapabilities = false
  let currentRoles = roles as FinanceClientRoleCapability[]
  const calls: string[] = []
  const api = { get: async (path: string) => {
    calls.push(path)
    if (path === '/api/finance/drafts/capabilities') return { contractVersion: 1,
      organizationId: me.context.organizationId, teamId: me.context.teamId,
      actions: { create: false, edit: false, revoke: false } }
    const capability = path.endsWith('/capabilities')
    const role = new URL(path, 'http://localhost').searchParams.get('role') ?? 'business'
    const result = structuredClone(capability ? { state: 'ready', binding: currentBinding, roles: currentRoles, provenance }
      : path.includes('/resolve?') ? resolution : { binding: currentBinding, provenance,
          records: [{ ...resolution.client, role, displayName: 'Permitted exact ' + role,
            reference: { ...reference, nativeObjectId: 'native-' + role } }], nextCursor: null, coverage: 'exhausted' })
    const failedAtStart = failed
    if (capability ? holdCapabilities : hold) await new Promise<void>(done => { finishes.push(done) })
    if (!capability && failedAtStart)
      throw new ApiClientError('Denied', 'FINANCE_CLIENT_NOT_FOUND', 404, { state: 'not_found' })
    return result
  } } as unknown as ApiClient
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity },
    mutations: { gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = async (session = me) => act(async () => root.render(h(QueryClientProvider, { client },
    h(AuthSessionContext.Provider, { value: { me: session } as AuthSessionContextValue },
      h(ApiClientProvider, { client: api }, h(MemoryRouter, null,
        options.picker ? h(FinanceLiveClients) : options.crm
          ? h(ClientFinanceContext, { crm: { provider: 'deepcrm', teamId: binding.teamId,
            authorityId: binding.authorityId, role: 'person', objectId: reference.nativeObjectId,
            recordId: reference.nativeRecordId } }) : h(ClientFinanceContext, { reference })))))))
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
    holdCapabilities: () => { holdCapabilities = true },
    setRoleFailure: (state: FinanceClientFailureState) => { currentRoles = currentRoles.map(role =>
      role.role === 'person' ? { role: 'person', state, code: 'FIXTURE_' + state } : role) },
    release: () => { hold = false; holdCapabilities = false; for (const done of finishes.splice(0)) done() },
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
    assert.ok(ui.text().includes('Invoice drafts are available separately. Issued invoices, balances and forecasts are not available here.'))
    assert.ok(ui.text().includes('permitted@example.invalid'))
    assert.ok(ui.dom.window.document.querySelector('[data-client-finance-context][data-nessie-private]'))
    assert.equal(ui.text().includes('private_email'), false)
    assert.equal(ui.text().includes('Zero outstanding'), false)
    assert.ok(ui.calls.every(path => path.startsWith('/api/finance/clients')
      || path === '/api/finance/drafts/capabilities'))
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

test('capability renewal retires rows while keeping focused picker controls and cursor mounted', async () => {
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  const ui = await mount({ picker: true })
  try {
    ui.holdCapabilities(); await ui.render()
    const input = ui.dom.window.document.querySelector<HTMLInputElement>('input[type="search"]')!
    assert.equal(input.disabled, true, 'Initial search cannot race ahead of the first admitted source')
    ui.release(); await ui.waitFor(() => ui.text().includes('Permitted exact business'))
    assert.equal(input.disabled, false)
    const setter = Object.getOwnPropertyDescriptor(ui.dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      input.focus(); setter.call(input, 'Harbour')
      input.dispatchEvent(new ui.dom.window.Event('input', { bubbles: true }))
      input.dispatchEvent(new ui.dom.window.KeyboardEvent('keyup', { bubbles: true }))
    })
    await ui.waitFor(() => ui.calls.some(path => path.includes('query=Harbour')))
    input.focus(); input.setSelectionRange(3, 3)
    ui.holdCapabilities(); now += 25000; await ui.cycle(); await ui.flush()
    assert.equal(ui.text().includes('Permitted exact business'), false)
    assert.equal(ui.dom.window.document.querySelector('input[type="search"]'), input)
    assert.equal(input.disabled, false, 'Periodic renewal keeps structural controls usable')
    assert.equal(ui.dom.window.document.activeElement, input)
    assert.equal(input.value, 'Harbour'); assert.equal(input.selectionStart, 3)
    now += 6000; await ui.flush()
    assert.equal(ui.text().includes('Permitted exact business'), false)
    ui.release(); await ui.waitFor(() => ui.text().includes('Permitted exact business'))
    assert.equal(ui.dom.window.document.activeElement, input)
    assert.equal(input.selectionStart, 3)
  } finally { Date.now = realNow; await ui.close() }
})
test('reciprocal semantic roles retain denied, unsupported and unavailable states without resolving a record', async () => {
  for (const [state, copy] of [['denied', 'do not have access'], ['unsupported', 'not supported'],
    ['unavailable', 'could not be loaded'], ['unconfigured', 'not configured']] as const) {
    const ui = await mount({ crm: true })
    try {
      ui.setRoleFailure(state); await ui.render()
      await ui.waitFor(() => ui.text().includes(copy))
      assert.equal(ui.calls.some(path => path.includes('/resolve?')), false)
      assert.equal(ui.text().includes('Permitted exact person'), false)
    } finally { await ui.close() }
  }
})
test('an old successful response cannot repaint after a principal change while the pilot remains enabled', async () => {
  const ui = await mount()
  try {
    ui.hold(); await ui.render()
    await ui.waitFor(() => ui.calls.some(path => path.includes('/resolve?')))
    ui.setFailure(true)
    await ui.render({ ...me, user: { ...me.user, id: parseUserId(binding.namespaceId), superAdmin: true } })
    await ui.waitFor(() => ui.calls.filter(path => path.includes('/resolve?')).length === 2)
    ui.release()
    await ui.waitFor(() => ui.text().includes('unavailable or you do not have access'))
    assert.equal(ui.text().includes('Permitted exact person'), false)
    assert.equal(ui.text().includes('permitted@example.invalid'), false)
  } finally { await ui.close() }
})
