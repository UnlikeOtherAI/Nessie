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
import { BOOKS_CONNECTION_ALT, BOOKS_ID_ALT, makeBooksUiFixture } from '../e2e/finance-books/data'
import { appKeys } from '../src/facades/apps/keys'
import { projectCachedRead } from '../src/providers/read-cache-policy'
import { initializeLocalization } from '../src/i18n/i18n'

const mount = async (mode = 'ready', path = '/admin/apps/xero') => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:5455/admin/apps/xero',
    pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  let visibility = 'visible'
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visibility })
  await initializeLocalization()
  const data = makeBooksUiFixture(mode)
  const opened: string[] = []
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity },
    mutations: { gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = async (me = data.me) => {
    activateTeamContent({ apiOrigin: 'http://localhost:5455', userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    await act(async () => root.render(h(QueryClientProvider, { client: queries },
      h(AuthSessionContext.Provider, { value: { me } as AuthSessionContextValue },
        h(ApiClientProvider, { client: data.client }, h(MemoryRouter,
          { initialEntries: [path] }, h(AppFinanceBooks, {
          app: data.app, onOpenAccounts: () => opened.push('accounts'),
          onOpenConnect: () => opened.push('connect') })))))))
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
  return { ...data, opened, dom, render, flush, waitFor, text, click, queries,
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
    assert.ok(ui.text().includes('Native Finance does not require a Xero connection.'))
    assert.equal(projectCachedRead(appKeys.books('original', ui.setup.connection.id, true), ui.setup), undefined)
    assert.equal(ui.state.calls.filter(c => c.method !== 'GET').length, 0, 'render never declares ownership')
    const identifiers = ui.dom.window.document.querySelector('details')!
    assert.equal(identifiers.open, false)
    assert.ok(identifiers.textContent?.includes(ui.setup.books.id))
    assert.ok(identifiers.textContent?.includes(ui.me.context.teamId))
    assert.equal(ui.dom.window.document.querySelector('select option')?.textContent, 'This team')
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
test('an ownership request prepares the provider in Xero About before submitting the exact decision', async () => {
  const ui = await mount('proposal')
  try {
    await ui.render()
    await ui.waitFor(() => ui.text().includes('Ownership requests'))
    await ui.click('Review request')
    await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('input[type=checkbox]')))
    const checkbox = ui.dom.window.document.querySelector<HTMLInputElement>('input[type=checkbox]')!
    assert.equal(checkbox.checked, false)
    assert.ok(ui.state.calls.some(call => call.path.endsWith('/prepare')))
    assert.equal(ui.state.calls.filter(call => call.path.endsWith('/decision')).length, 0)
    await act(async () => checkbox.click())
    await ui.click('Save declaration')
    await ui.click('Confirm ownership')
    await ui.waitFor(() => ui.text().includes('Completed'))
    const post = ui.state.calls.find(call => call.path.endsWith('/decision'))!
    assert.deepEqual(post.body, { decision: 'approved', intentHash: ui.proposal.intentHash,
      preparationId: ui.setup.books.id, exclusiveSalesOwnership: true })
    assert.equal(ui.state.calls.filter(call => call.method === 'PUT').length, 0)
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
test('team retirement and principal changes unmount the current books and checked form', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    await ui.render({ ...ui.me, context: { ...ui.me.context, teamId: null } })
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
      } else await ui.waitFor(() => ui.state.calls.some(call => call.path.includes('/api/v1/finance/books/')))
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

const checkConsent = async (ui: Awaited<ReturnType<typeof mount>>) => {
  const checkbox = ui.dom.window.document.querySelector<HTMLInputElement>('input[type=checkbox]')!
  assert.ok(checkbox)
  await act(async () => checkbox.click())
  await ui.click('Save declaration')
  await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('[role=dialog]')))
}
test('named source review still requires unchecked consent and a separate private confirmation', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    await ui.click('Review ownership'); await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('input')))
    await checkConsent(ui)
    const dialog = ui.dom.window.document.querySelector('[role=dialog]')!
    assert.ok(dialog.textContent?.includes('Confirm team ownership of these Xero books'))
    assert.ok(dialog.textContent?.includes('Synthetic team'))
    assert.ok(dialog.textContent?.includes('Synthetic studio books'))
    assert.ok(dialog.querySelector('[data-nessie-private]'))
    assert.ok(dialog.querySelector('details')?.textContent?.includes(ui.setup.connection.id))
    assert.ok(dialog.textContent?.includes('Only one Nessie team can link to these Xero books in this installation.'))
    assert.equal(ui.state.calls.filter(call => call.method === 'PUT').length, 0)
    await act(async () => {
      const cancel = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent === 'Cancel')!
      cancel.click()
    })
    await ui.waitFor(() => !ui.dom.window.document.querySelector('[role=dialog]'))
    assert.equal(ui.state.calls.filter(call => call.method === 'PUT').length, 0)
    await ui.click('Save declaration')
    await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('[role=dialog]')))
    await ui.click('Confirm ownership')
    await ui.waitFor(() => ui.text().includes('Ownership declaration saved.'))
    const writes = ui.state.calls.filter(call => call.method === 'PUT')
    assert.equal(writes.length, 1)
    assert.deepEqual(writes[0]!.body, { contractVersion: 1,
      key: (writes[0]!.body as { key: string }).key, preparationId: ui.setup.books.id,
      expectedGenerationId: null, exclusiveSalesOwnership: true })
    assert.match((writes[0]!.body as { key: string }).key, /^[0-9a-f-]{36}$/)
  } finally { await ui.close() }
})
for (const mode of ['private', 'missing', 'rejected', 'providerDenied', 'inactive', 'noBooks', 'unauthorized'])
  test(mode + ' offers Accounts before Check again and no Nessie policy repair', async () => {
    const ui = await mount(mode)
    try {
      await ui.render(); await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('[role=alert]')))
      const actions = Array.from(ui.dom.window.document.querySelectorAll('[role=alert] button')).map(b => b.textContent)
      assert.deepEqual(actions, ['Open Xero accounts', 'Check again'])
      assert.equal(ui.text().includes('Synthetic studio books'), false)
      await ui.click('Open Xero accounts'); assert.deepEqual(ui.opened, ['accounts'])
      assert.equal(ui.state.calls.filter(call => call.method !== 'GET').length, 0)
      ui.state.mode = 'ready'; await ui.click('Check again')
      await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
      assert.equal(ui.dom.window.document.querySelector('input[type=checkbox]'), null)
      assert.equal(ui.state.calls.filter(call => call.method !== 'GET').length, 0)
    } finally { await ui.close() }
  })
for (const mode of ['viewDenied', 'adminDenied'])
  test(mode + ' keeps Access rules for actual Nessie policy denial', async () => {
    const ui = await mount(mode)
    try {
      await ui.render(); await ui.waitFor(() => ui.text().includes('Access rules'))
      assert.ok(Array.from(ui.dom.window.document.querySelectorAll('button')).some(b => b.textContent === 'Access rules'))
      assert.equal(ui.text().includes('Open Xero accounts'), false)
    } finally { await ui.close() }
  })
for (const mode of ['teamRefused', 'teamMissing'])
  test(mode + ' waits for the selected team before checking Xero and allows a retry', async () => {
    const ui = await mount(mode)
    try {
      await ui.render()
      await ui.waitFor(() => ui.text().includes('Books setup could not be checked'))
      assert.ok(!ui.state.calls.some(call => call.path.startsWith('/api/v1/finance/')))
      await ui.click('Check again')
      await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
      assert.equal(ui.state.calls.filter(call => call.path === '/api/v1/identity/teams').length, 2)
      assert.ok(ui.state.calls.every(call => call.method === 'GET'))
    } finally { await ui.close() }
  })
test('a linked account that disappears never redirects the ownership review to another account', async () => {
  const ui = await mount('homonyms', '/admin/apps/xero?connection=' + BOOKS_CONNECTION_ALT)
  try {
    await ui.render()
    await ui.waitFor(() => ui.text().includes(BOOKS_ID_ALT))
    assert.ok(!ui.state.calls.some(call => call.path.endsWith(ui.setup.connection.id)))
    ui.app.connections = ui.app.connections.filter(row => row.id !== BOOKS_CONNECTION_ALT)
    await ui.render()
    await ui.waitFor(() => ui.text().includes('This connection is unavailable to you'))
    assert.ok(!ui.text().includes('Synthetic studio books'))
    assert.ok(!ui.state.calls.some(call => call.path.endsWith(ui.setup.connection.id)))
    await ui.click('Open Xero accounts')
    assert.deepEqual(ui.opened, ['accounts'])
    const select = ui.dom.window.document.querySelector('select')!
    assert.equal(select.value, '')
    await act(async () => {
      select.value = ui.setup.connection.id
      select.dispatchEvent(new ui.dom.window.Event('change', { bubbles: true }))
    })
    await ui.waitFor(() => ui.text().includes(ui.setup.books.id))
    assert.ok(ui.state.calls.every(call => call.method === 'GET'))
  } finally { await ui.close() }
})
test('same-name connections expose full IDs and changing selection discards prior consent', async () => {
  const ui = await mount('homonyms')
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    assert.equal(ui.dom.window.document.querySelector('details')?.open, true)
    const options = Array.from(ui.dom.window.document.querySelectorAll('select option'))
    assert.ok(options[0]!.textContent?.includes(ui.setup.connection.id))
    assert.ok(options[1]!.textContent?.includes(BOOKS_CONNECTION_ALT))
    await ui.click('Review ownership'); await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('input')))
    await act(async () => ui.dom.window.document.querySelector<HTMLInputElement>('input')!.click())
    await act(async () => {
      const select = ui.dom.window.document.querySelector('select')!
      select.value = BOOKS_CONNECTION_ALT; select.dispatchEvent(new ui.dom.window.Event('change', { bubbles: true }))
    })
    await ui.waitFor(() => ui.state.calls.some(call => call.path.endsWith(BOOKS_CONNECTION_ALT)))
    await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('details')))
    assert.equal(ui.dom.window.document.querySelector('details')?.open, true)
    assert.ok(ui.dom.window.document.querySelector('details')?.textContent?.includes(BOOKS_ID_ALT))
    assert.equal(ui.dom.window.document.querySelector('input'), null)
    await ui.click('Review ownership'); await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('input')))
    assert.equal(ui.dom.window.document.querySelector<HTMLInputElement>('input')!.checked, false)
    const attempt = ui.state.calls.filter(call => call.path.endsWith('/prepare')).at(-1)!
    assert.ok(attempt.path.includes(BOOKS_CONNECTION_ALT))
    assert.equal(ui.state.calls.filter(call => call.method === 'PUT').length, 0)
  } finally { await ui.close() }
})
test('provider refusal after confirmation retains the exact failed attempt and requires explicit recovery', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    await ui.click('Review ownership'); await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('input')))
    await checkConsent(ui)
    ui.state.mode = 'providerDenied'; await ui.click('Confirm ownership')
    await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('[role=alert]')))
    const failed = structuredClone(ui.state.calls.find(call => call.method === 'PUT')!)
    assert.ok(failed.body)
    assert.equal(ui.text().includes('Synthetic studio books'), false)
    assert.equal(ui.dom.window.document.querySelector('[role=dialog]'), null)
    await ui.click('Open Xero accounts'); assert.deepEqual(ui.opened, ['accounts'])
    ui.state.mode = 'ready'; await ui.click('Check again')
    await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    assert.deepEqual(ui.state.calls.filter(call => call.method === 'PUT'), [failed])
    assert.equal(ui.dom.window.document.querySelector('input'), null)
    assert.equal(ui.state.calls.filter(call => call.path.endsWith('/prepare')).length, 1)
  } finally { await ui.close() }
})
test('checking again after a refused retirement does not reopen the confirmation', async () => {
  const ui = await mount('retireRefused')
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Ownership declaration saved.'))
    await ui.click('Retire declaration')
    const confirm = ui.dom.window.document.querySelector<HTMLButtonElement>('[data-testid=confirm-dialog-confirm]')
    assert.ok(confirm)
    await act(async () => confirm.click())
    await ui.waitFor(() => ui.text().includes('Check again'))
    await ui.click('Check again')
    await ui.waitFor(() => ui.text().includes('Ownership declaration saved.'))
    assert.equal(ui.dom.window.document.querySelector('[role=dialog]'), null)
    assert.equal(ui.state.calls.filter(call => call.path.endsWith('/retire')).length, 1)
  } finally { await ui.close() }
})

test('an open retirement never switches to a replacement declaration for the same books', async () => {
  const ui = await mount('configured')
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Ownership declaration saved.'))
    await ui.click('Retire declaration')
    const dialog = () => ui.dom.window.document.querySelector('[role=dialog]')
    assert.ok(dialog())
    ui.setup.binding!.generationId = '40000000-0000-4000-8000-000000000002'
    await act(async () => { await ui.queries.refetchQueries({ type: 'active' }) })
    await ui.waitFor(() => !dialog())
    assert.ok(ui.text().includes('Ownership declaration saved.'))
    assert.equal(ui.state.calls.filter(call => call.path.endsWith('/retire')).length, 0)
    await ui.click('Retire declaration')
    assert.ok(dialog())
  } finally { await ui.close() }
})

test('an app without connections uses the existing Connect doorway without a books request', async () => {
  const ui = await mount()
  try {
    ui.app.connections = []; ui.app.connectionCount = 0
    await ui.render()
    await ui.click('Connect'); assert.deepEqual(ui.opened, ['connect'])
    assert.equal(ui.state.calls.some(call => call.path.includes('/api/v1/finance/')), false)
    assert.ok(ui.text().includes('Native Finance does not require a Xero connection.'))
  } finally { await ui.close() }
})

test('a same-name accessible team keeps the selected team ID visible in its disclosure', async () => {
  const ui = await mount('teamHomonyms')
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    const identifiers = ui.dom.window.document.querySelector('details')!
    assert.equal(identifiers.open, true)
    assert.ok(identifiers.textContent?.includes(ui.me.context.teamId))
    assert.equal(ui.state.calls.filter(call => call.method !== 'GET').length, 0)
  } finally { await ui.close() }
})
test('hiding the ownership confirmation removes private source values and prevents a mutation', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Synthetic studio books'))
    await ui.click('Review ownership'); await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('input')))
    await checkConsent(ui); await ui.hide(); await ui.flush()
    assert.equal(ui.dom.window.document.querySelector('[role=dialog]'), null)
    assert.equal(ui.text().includes('Synthetic studio books'), false)
    assert.equal(ui.state.calls.filter(call => call.method === 'PUT').length, 0)
  } finally { await ui.close() }
})
