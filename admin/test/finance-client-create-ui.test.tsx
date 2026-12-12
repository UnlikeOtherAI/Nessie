import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { type FinanceClientCapabilities, type FinanceClientCreateAdmission, type FinanceClientRole } from '@nessie/schemas'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { useFinanceClientCreateAdmission } from '../src/facades/finance-clients/create-admission'
import { makeMe } from '../e2e/live-entitlements/data'

type Ready = Extract<FinanceClientCapabilities, { state: 'ready' }>
const mount = async (decision: FinanceClientCreateAdmission['create'] = 'allowed') => {
  const me = makeMe('member'); me.user.superAdmin = true
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/finance/live/drafts' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  let visible = 'visible'
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visible })
  activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id,
    organizationId: me.context.organizationId, teamId: me.context.teamId! })
  const source: Ready = { state: 'ready', binding: { provider: 'deepcrm', organizationId: me.context.organizationId,
    teamId: me.context.teamId!, authorityBindingId: '11111111-1111-4111-8111-111111111111',
    authorityId: '22222222-2222-4222-8222-222222222222', namespaceId: '33333333-3333-4333-8333-333333333333' },
    roles: [{ state: 'ready', role: 'business', nativeObjectId: '44444444-4444-4444-8444-444444444444',
      objectType: 'company', label: 'Businesses', schemaVersion: 'object-7' }],
    provenance: { source: 'deepcrm', authorityVersion: 'authority-1', catalogSchemaVersion: '7',
      observedAt: '2026-11-08T00:00:00Z', visibility: 'current_viewer', financialRecords: 'unavailable' } }
  let reply: FinanceClientCreateAdmission = { binding: source.binding, principalId: me.user.id, role: 'business',
    nativeObjectId: '44444444-4444-4444-8444-444444444444', objectType: 'company', schemaVersion: 'object-7',
    nativeSchemaVersion: 7, create: decision, observedAt: '2026-11-08T00:00:00Z', provenance: source.provenance }
  let hold: Promise<void> | null = null; let release = () => {}; let fail = false
  const calls: string[] = []
  const api = { get: async (path: string) => {
    assert.ok(path.startsWith('/api/v1/finance/clients/create-admission?'))
    calls.push(path); const snapshot = structuredClone(reply); const barrier = hold
    if (barrier) await barrier
    if (fail) throw new Error('Native admission unavailable')
    return snapshot
  } } as unknown as ApiClient
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  let current: ReturnType<typeof useFinanceClientCreateAdmission>
  const Probe = ({ input, role }: { input: Ready | null; role: FinanceClientRole }) => {
    current = useFinanceClientCreateAdmission(input, role); return null
  }
  const render = (input: Ready | null = source, role: FinanceClientRole = 'business', session = me) => act(async () =>
    root.render(h(QueryClientProvider, { client: query }, h(AuthSessionContext.Provider,
      { value: { me: session } as AuthSessionContextValue }, h(ApiClientProvider, { client: api },
        h(Probe, { input, role }))))))
  const flush = () => act(async () => { await new Promise(done => setTimeout(done, 0)) })
  const waitFor = async (condition: () => boolean) => {
    for (let n = 0; n < 80 && !condition(); n++) await flush()
    assert.ok(condition(), 'Expected create-admission state did not arrive')
  }
  return { source, me, calls, render, flush, waitFor, get current() { return current! },
    patch: (patch: Partial<FinanceClientCreateAdmission>) => { reply = { ...reply, ...patch } },
    fail: () => { fail = true }, hold: () => { hold = new Promise(done => { release = done }) },
    release: () => { hold = null; release() },
    hide: async () => act(async () => { visible = 'hidden';
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange')) }),
    close: async () => { release(); await act(async () => root.unmount())
      query.clear(); retireTeamContent(); dom.window.close()
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    } }
}

for (const decision of ['allowed', 'approval_required', 'denied'] as const) {
  test('native ' + decision + ' controls entry without becoming a write grant', async () => {
    const ui = await mount(decision)
    try {
      await ui.render(); await ui.waitFor(() => Boolean(ui.current.data))
      assert.equal(ui.current.canCreate(), decision !== 'denied')
      const query = new URL(ui.calls[0], 'http://localhost').searchParams
      assert.equal(query.get('role'), 'business')
      assert.equal(query.get('authorityBindingId'), ui.source.binding.authorityBindingId)
      await ui.hide(); assert.equal(ui.current.canCreate(), false)
    } finally { await ui.close() }
  })
}

test('mismatched principal, binding, object and schema observations never admit create', async () => {
  const changes: Partial<FinanceClientCreateAdmission>[] = [
    { principalId: '55555555-5555-4555-8555-555555555555' },
    { nativeObjectId: '55555555-5555-4555-8555-555555555555' },
    { role: 'person' }, { objectType: 'person' }, { schemaVersion: 'object-8' }, { nativeSchemaVersion: 8 },
  ]
  for (const patch of changes) {
    const ui = await mount()
    try { ui.patch(patch); await ui.render(); await ui.waitFor(() => ui.current.isError)
      assert.equal(ui.current.canCreate(), false) } finally { await ui.close() }
  }
  const ui = await mount()
  try {
    ui.patch({ binding: { ...ui.source.binding, authorityBindingId: ui.source.binding.namespaceId } })
    await ui.render(); await ui.waitFor(() => ui.current.isError); assert.equal(ui.current.canCreate(), false)
  } finally { await ui.close() }
})

test('old callbacks and held success retire after role, source and team changes', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.waitFor(() => ui.current.canCreate())
    const old = ui.current.canCreate
    await ui.render(ui.source, 'person'); assert.equal(old(), false); assert.equal(ui.current.canCreate(), false)
    ui.hold(); await ui.render(); await ui.waitFor(() => ui.calls.length > 1)
    await ui.render(null, 'business', { ...ui.me, context: { ...ui.me.context, teamId: null } })
    ui.release(); await ui.flush(); assert.equal(ui.current.canCreate(), false)
  } finally { await ui.close() }
})

test('native outage remains unavailable and never admits create', async () => {
  const ui = await mount()
  try { ui.fail(); await ui.render(); await ui.waitFor(() => ui.current.isError)
    assert.equal(ui.current.canCreate(), false) } finally { await ui.close() }
})
