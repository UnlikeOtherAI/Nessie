import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { AppFinanceBooks } from '../src/components/features/apps/AppFinanceBooks'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { makeBooksUiFixture } from '../e2e/finance-books/data'
import { appKeys } from '../src/facades/apps/keys'
import { projectCachedRead } from '../src/providers/read-cache-policy'
import { initializeLocalization } from '../src/i18n/i18n'

const mount = async (mode = 'ready') => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:5455/admin/apps/xero' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  let visibility = 'visible'
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visibility })
  await initializeLocalization()
  const data = makeBooksUiFixture(mode)
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = async (me = data.me) => {
    activateTeamContent({ apiOrigin: 'http://localhost:5455', userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    await act(async () => root.render(h(QueryClientProvider, { client: queries },
      h(AuthSessionContext.Provider, { value: { me } as AuthSessionContextValue },
        h(ApiClientProvider, { client: data.client }, h(MemoryRouter, null, h(AppFinanceBooks, { app: data.app })))))))
  }
  const flush = async () => act(async () => { await new Promise(done => setTimeout(done, 0)) })
  const waitFor = async (predicate: () => boolean) => {
    for (let n = 0; n < 60 && !predicate(); n++) await flush()
    assert.ok(predicate(), 'Expected books setup state did not arrive')
  }
  const text = () => dom.window.document.body.textContent ?? ''
  const click = async (label: string) => act(async () => {
    const button = Array.from(dom.window.document.querySelectorAll('button')).find(b => b.textContent === label)
    assert.ok(button, 'missing button ' + label); button.click()
  })
  return { ...data, dom, render, flush, waitFor, text, click,
    hide: async () => act(async () => {
      visibility = 'hidden'; dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'))
    }),
    close: async () => {
      await act(async () => root.unmount()); queries.clear(); retireTeamContent(); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}
test('Xero setup names exact source, isolates protected metadata and starts with an unchecked declaration', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    assert.ok(ui.dom.window.document.querySelector('[data-testid="finance-books-setup"][data-nessie-private]'))
    assert.ok(ui.text().includes(ui.me.context.teamId)); assert.ok(ui.text().includes(ui.setup.books.id))
    assert.ok(ui.text().includes('Invoice reads, amounts, forecasts'))
    assert.equal(projectCachedRead(appKeys.books('original', ui.setup.connection.id, true), ui.setup), undefined)
    assert.equal(ui.state.calls.filter(c => c.method !== 'GET').length, 0, 'render never declares ownership')
    await ui.click('Review ownership'); await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('input[type=checkbox]')))
    const checkbox = ui.dom.window.document.querySelector<HTMLInputElement>('input[type=checkbox]')!
    assert.equal(checkbox.checked, false)
    const save = Array.from(ui.dom.window.document.querySelectorAll('button')).find(b => b.textContent === 'Save declaration')!
    assert.equal(save.disabled, true)
    assert.equal(ui.state.calls.filter(c => c.method === 'PUT').length, 0)
    await ui.hide(); await ui.flush()
    assert.equal(ui.text().includes('Synthetic studio books'), false)
  } finally { await ui.close() }
})
for (const mode of ['viewDenied', 'adminDenied', 'private', 'missing', 'providerDenied', 'expired'] as const)
  test(mode + ' has truthful recovery and no implicit financial data or declaration', async () => {
    const ui = await mount(mode)
    try {
      await ui.render()
      await ui.waitFor(() => !ui.text().includes('Checking books and access'))
      if (mode === 'expired') {
        await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
        await ui.click('Review ownership')
        await ui.waitFor(() => ui.text().includes('This review expired')) }
      assert.equal(ui.dom.window.document.querySelector('input[type=checkbox]'), null)
      assert.equal(ui.state.calls.filter(c => c.method === 'PUT').length, 0)
      assert.equal(ui.text().includes('£0'), false); assert.equal(ui.text().includes('Zero outstanding'), false)
      if (mode === 'viewDenied') assert.equal(ui.text().includes('Synthetic studio books'), false)
    } finally { await ui.close() }
  })
test('pilot retirement and principal changes unmount the current books and checked form', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    await ui.render({ ...ui.me, user: { ...ui.me.user, superAdmin: false } })
    assert.equal(ui.text().includes('Synthetic studio books'), false)
    await ui.render(); await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    await ui.click('Review ownership'); await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('input[type=checkbox]')))
    await ui.render({ ...ui.me, session: { ...ui.me.session, sessionId: 'replacement-original' } })
    await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    assert.equal(ui.dom.window.document.querySelector('input[type=checkbox]'), null)
  } finally { await ui.close() }
})

test('a response for another selected team cannot publish books metadata or declaration controls', async () => {
  const ui = await mount()
  try {
    ui.setup.teamId = '90000000-0000-4000-8000-000000000001'
    await ui.render()
    await ui.waitFor(() => ui.text().includes('The connection or declaration changed.'))
    assert.equal(ui.text().includes('Synthetic studio books'), false)
    assert.equal(ui.dom.window.document.querySelector('input[type=checkbox]'), null)
    assert.equal(ui.state.calls.filter(c => c.method === 'PUT').length, 0)
  } finally { await ui.close() }
})

for (const phase of ['read', 'prepare'] as const) {
  test('an old successful books ' + phase + ' response expires from request start', async () => {
    const realNow = Date.now; let now = realNow(); Date.now = () => now
    const ui = await mount()
    try {
      if (phase === 'read') ui.holdRead()
      await ui.render()
      if (phase === 'prepare') {
        await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
        ui.holdPrepare(); await ui.click('Review ownership')
        await ui.waitFor(() => ui.state.calls.some(call => call.path.endsWith('/prepare')))
      } else await ui.waitFor(() => ui.state.calls.some(call => call.path.includes('/api/finance/books/')))
      now += 30_001
      if (phase === 'read') ui.releaseRead(); else ui.releasePrepare()
      await ui.waitFor(() => !ui.text().includes('Checking books and access')
        && !ui.text().includes('Synthetic studio books'))
      assert.equal(ui.text().includes('Synthetic studio books'), false)
      assert.equal(ui.dom.window.document.querySelector('input[type=checkbox]'), null)
      assert.equal(ui.state.calls.filter(call => call.method === 'PUT').length, 0)
    } finally { ui.releaseRead(); ui.releasePrepare(); await ui.close(); Date.now = realNow }
  })
}
