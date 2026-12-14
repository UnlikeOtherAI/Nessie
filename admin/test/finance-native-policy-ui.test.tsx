import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { PolicyPage } from '../src/pages/PolicyPage'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { initializeLocalization } from '../src/i18n/i18n'
import { makeMe } from '../e2e/live-entitlements/data'
import type { CreateRuleInput } from '../src/facades/policy/form'
import type { PolicyRule } from '../src/facades/policy/hooks'

const matrix = {
  finance_issuer: ['view', 'admin'], finance_invoice: ['view', 'create', 'assign', 'edit'],
  finance_credit: ['view', 'create'], finance_settlement: ['view', 'create', 'link', 'revoke'],
  finance_forecast: ['view', 'create'], finance_cash: ['view', 'create', 'edit', 'link', 'revoke', 'bind'],
} as const
const mount = async (role = 'owner', superAdmin = true) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:5455/admin/advanced/access-rules',
    pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  await initializeLocalization()
  const me = makeMe(role)
  me.user.superAdmin = superAdmin
  const state = { deny: false, rows: [] as PolicyRule[], calls: [] as Array<{ path: string; body: unknown }> }
  const client = {
    getPage: async () => ({ data: [...state.rows], meta: { limit: 25, total: state.rows.length,
      hasMore: false, nextCursor: null, prevCursor: null } }),
    post: async (path: string, body: CreateRuleInput & { scope: string; scopeId: string; priority: number }) => {
      state.calls.push({ path, body })
      if (state.deny) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
      const id = '20000000-0000-4000-8000-' + String(state.rows.length + 1).padStart(12, '0')
      const row = { ...body, id, organizationId: me.context.organizationId, defaultRule: null, conditions: null,
        createdBy: me.user.id, createdAt: '2026-11-08T00:00:00.000Z', updatedAt: '2026-11-08T00:00:00.000Z',
        bindings: body.bindings.map(binding => ({ ...binding, id })) } as PolicyRule
      state.rows.push(row); return row
    },
    delete: async () => ({}),
  } as unknown as ApiClient
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity },
    mutations: { retry: false, gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = async (current = me) => {
    activateTeamContent({ apiOrigin: 'http://localhost:5455', userId: current.user.id,
      organizationId: current.context.organizationId, teamId: current.context.teamId })
    await act(async () => root.render(h(QueryClientProvider, { client: queries },
      h(AuthSessionContext.Provider, { value: { me: current } as AuthSessionContextValue },
        h(ApiClientProvider, { client }, h(MemoryRouter, { initialEntries: ['/admin/advanced/access-rules'] }, h(PolicyPage)))))))
  }
  const flush = async () => act(async () => { await new Promise(done => setTimeout(done, 10)) })
  const waitFor = async (predicate: () => boolean) => {
    for (let n = 0; n < 100 && !predicate(); n++) await flush()
    assert.ok(predicate(), 'Expected policy form state did not arrive')
  }
  const text = () => dom.window.document.body.textContent ?? ''
  const dialog = () => dom.window.document.querySelector<HTMLElement>('[role="dialog"]')
  const choose = async (index: number, value: string) => act(async () => {
    const select = dialog()!.querySelectorAll('select')[index]!
    select.value = value; select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  const open = async () => {
    await act(async () => {
      const button = Array.from(dom.window.document.querySelectorAll('button')).find(b => b.textContent === 'Create rule')
      assert.ok(button); button.click()
    })
    await waitFor(() => Boolean(dialog()))
  }
  const submit = async () => act(async () => {
    dialog()!.querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
  })
  return { dom, me, state, render, text, dialog, choose, open, submit, waitFor, flush,
    close: async () => {
      await act(async () => root.unmount()); queries.clear(); retireTeamContent(); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    } }
}

test('Access rules uses the existing dialog for every native pair, translated labels and selected-team POST', async () => {
  const ui = await mount()
  try {
    await ui.render()
    assert.equal(ui.state.calls.length, 0, 'opening Access rules grants nothing')
    for (const [resourceType, actions] of Object.entries(matrix)) for (const action of actions) {
      await ui.open(); await ui.choose(0, resourceType)
      const selects = ui.dialog()!.querySelectorAll('select')
      assert.deepEqual(Array.from(selects[1]!.options).map(o => o.value), actions)
      assert.ok(ui.dialog()!.textContent?.includes(resourceType === 'finance_cash'
        ? 'Bind lets a team administrator assign cash roles' : 'Each action is independent'))
      for (const option of selects[0]!.options) assert.notEqual(option.textContent, option.value)
      await ui.choose(1, action); await ui.choose(2, 'deny'); await ui.choose(3, 'member'); await ui.submit()
      await ui.waitFor(() => !ui.dialog())
      assert.deepEqual(ui.state.calls.at(-1), { path: '/api/v1/workflows/policy/rules', body: { resourceType, action,
        effect: 'deny', bindings: [{ actorType: 'role', actorId: 'member' }], scope: 'team',
        scopeId: ui.me.context.teamId, priority: 100 } })
    }
    await ui.waitFor(() => ui.text().includes('Finance settlements'))
    assert.equal(ui.text().includes('finance_settlement.link'), false)
    assert.ok(ui.text().includes('Link'))
    const row = Array.from(ui.dom.window.document.querySelectorAll('tr'))
      .find(row => row.textContent?.includes('Finance settlements · Link'))
    assert.ok(row)
    const expectedCreations = Object.values(matrix).reduce((count, actions) => count + actions.length, 0)
    assert.equal(ui.state.calls.length, expectedCreations)
    await act(async () => row.querySelector('button')!.click())
    await ui.waitFor(() => Boolean(ui.dialog()))
    assert.ok(ui.dialog()!.textContent?.includes('Finance settlements.Link'))
    assert.equal(ui.dialog()!.textContent?.includes('finance_settlement'), false)
    assert.equal(ui.state.calls.length, expectedCreations, 'opening Delete confirmation has no policy effect')
  } finally { await ui.close() }
})

test('switching native resource removes an invalid action and preserves a valid independent action', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.open(); await ui.choose(0, 'finance_settlement'); await ui.choose(1, 'link')
    await ui.choose(0, 'finance_issuer')
    assert.equal(ui.dialog()!.querySelectorAll('select')[1]!.value, 'view')
    await ui.choose(0, 'finance_invoice'); await ui.choose(1, 'create'); await ui.choose(0, 'finance_credit')
    assert.equal(ui.dialog()!.querySelectorAll('select')[1]!.value, 'create')
    assert.equal(ui.state.calls.length, 0)
  } finally { await ui.close() }
})

for (const role of ['owner', 'admin']) test('superuser with ' + role + ' role can manage the same native form; denial retains input and retry', async () => {
  const ui = await mount(role)
  try {
    await ui.render(); await ui.open(); await ui.choose(0, 'finance_invoice'); await ui.choose(1, 'assign')
    ui.state.deny = true; await ui.submit(); await ui.waitFor(() => ui.state.calls.length === 1); await ui.flush()
    assert.ok(ui.dialog()); assert.equal(ui.dialog()!.querySelectorAll('select')[1]!.value, 'assign')
    ui.state.deny = false; await ui.submit(); await ui.waitFor(() => !ui.dialog())
    assert.equal(ui.state.calls.length, 2)
    assert.deepEqual(ui.state.calls[0], ui.state.calls[1])
  } finally { await ui.close() }
})

test('a member has no Create rule control and a retired team cannot submit the old native form', async () => {
  const member = await mount('member', false)
  try { await member.render(); assert.ok(!member.text().includes('Create rule')); assert.equal(member.state.calls.length, 0) }
  finally { await member.close() }
  const ui = await mount()
  try {
    await ui.render(); await ui.open(); await ui.choose(0, 'finance_forecast'); await ui.choose(1, 'create')
    retireTeamContent(); await ui.submit(); await ui.flush()
    assert.equal(ui.state.calls.length, 0)
  } finally { await ui.close() }
})
