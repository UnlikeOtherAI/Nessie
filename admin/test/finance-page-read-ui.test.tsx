import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { ApiClient } from '@nessie/client-core'
import { parseTeamId } from '@nessie/schemas'
import { makeMe } from '../e2e/live-entitlements/data'
import { LedgerDrafts, LedgerSetupForm } from '../src/components/features/finance/general-ledger/LedgerForms'
import { submitCash } from '../src/facades/finance-cash/api'
import { useFinancePageRead } from '../src/facades/finance-page-read'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { OverlayLayerProvider } from '../src/navigation/overlay-layer'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'

type Reader = 'sidebar' | 'home'
type Read = ReturnType<typeof useFinancePageRead<string>>

test('ledger setup keeps typed fields while the same team read refreshes and clears them on a team change', async () => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true })
  const { window } = dom
  const descriptors = new Map<string, PropertyDescriptor | undefined>()
  const globals = { window, document: window.document, HTMLInputElement: window.HTMLInputElement,
    HTMLSelectElement: window.HTMLSelectElement, IS_REACT_ACT_ENVIRONMENT: true }
  for (const [name, value] of Object.entries(globals)) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const root = createRoot(window.document.getElementById('root')!)
  const client = {} as ApiClient
  const render = (team: string, ready: boolean) => act(async () => root.render(
    <ApiClientProvider client={client}>
      <LedgerDrafts key={team}>
        {ready && <LedgerSetupForm today="2026-01-01" canUse={() => ready} onSaved={() => {}} />}
      </LedgerDrafts>
    </ApiClientProvider>,
  ))
  const currency = () => window.document.querySelector<HTMLSelectElement>('select[name="currency"]')
  try {
    await render('team-1', true)
    await act(async () => {
      const input = currency()!
      input.value = 'GBP'
      input.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    await render('team-1', false)
    assert.equal(currency(), null)
    await render('team-1', true)
    assert.equal(currency()?.value, 'GBP')
    await render('team-2', true)
    assert.equal(currency()?.value, '')
  } finally {
    await act(async () => root.unmount())
    window.close()
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})

const mountFinanceReaders = ({ renewInPlace = false } = {}) => {
  const dom = new JSDOM('<div id="root"></div><div id="finance-layer"></div>',
    { pretendToBeVisual: true, url: 'http://localhost/' })
  const { window } = dom
  const descriptors = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window, document: window.document,
    MutationObserver: window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true })) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const layer = window.document.getElementById('finance-layer')!
  const getLayer = () => layer
  const root = createRoot(window.document.getElementById('root')!)
  const queries = new QueryClient()
  const me = makeMe()
  me.user.superAdmin = true
  let visibility = 'visible'
  Object.defineProperty(window.document, 'visibilityState', { get: () => visibility })
  let denied = false
  const requests: Array<{ reader: Reader; finish: (value: string) => void }> = []
  const current = new Map<Reader, Read>()
  // The page's renewal timer is fired by hand, so a test can stand between a tick and its answer.
  const ticks: Array<() => void> = []
  window.setInterval = ((tick: () => void) => ticks.push(tick)) as unknown as typeof window.setInterval
  window.clearInterval = () => undefined
  const ReaderProbe = ({ reader }: { reader: Reader }) => {
    const read = useFinancePageRead(['native-home-context'], async () => {
      if (denied) throw new Error('Team read denied')
      return new Promise<string>(finish => requests.push({ reader, finish }))
    }, true, { renewInPlace })
    current.set(reader, read)
    return <output>{read.canUse() ? read.data : null}</output>
  }
  const render = (home = true, teamId = me.context.teamId) => act(async () => {
    activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id,
      organizationId: me.context.organizationId, teamId })
    const value = { me: { ...me, context: { ...me.context, teamId } } } as AuthSessionContextValue
    root.render(
      <QueryClientProvider client={queries}>
        <AuthSessionContext.Provider value={value}>
          <OverlayLayerProvider element={getLayer}>
            <ReaderProbe reader="sidebar" />
            {home ? <ReaderProbe reader="home" /> : null}
          </OverlayLayerProvider>
        </AuthSessionContext.Provider>
      </QueryClientProvider>,
    )
  })
  const flush = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  const waitFor = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 100 && !condition(); attempt++) await flush()
    assert.ok(condition(), 'Expected Finance reader state did not arrive')
  }
  const visibilityChange = (state: string) => act(async () => {
    visibility = state
    window.document.dispatchEvent(new window.Event('visibilitychange'))
  })
  return {
    current, requests, render, flush, waitFor, visibilityChange,
    tick: () => act(async () => { for (const renew of ticks) renew() }),
    cover: () => act(async () => { layer.hidden = true }),
    deny: () => act(async () => { denied = true; window.dispatchEvent(new window.Event('focus')) }),
    close: async () => {
      await act(async () => {
        root.unmount()
        for (const request of requests) request.finish('')
        queries.clear()
      })
      retireTeamContent()
      window.close()
      for (const [name, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    },
  }
}

test('a late Finance home reader gets a fresh result while the sidebar request is pending', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const ui = mountFinanceReaders()
  try {
    await ui.render(false)
    await ui.waitFor(() => ui.requests.length === 1)
    now += 100
    await ui.render()
    await ui.flush()
    await act(async () => {
      for (const request of ui.requests) request.finish(request.reader + ' context')
    })
    await ui.waitFor(() => ui.current.get('sidebar')?.data === 'sidebar context')
    await ui.waitFor(() => ui.current.get('sidebar')?.data === 'sidebar context'
      && ui.current.get('home')?.data === 'home context')
    assert.ok(ui.current.get('sidebar')?.canUse())
    assert.ok(ui.current.get('home')?.canUse())
  } finally { await ui.close() }
})

test('an in-place renewal keeps the admitted value until its replacement or the end of the lease', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const ui = mountFinanceReaders({ renewInPlace: true })
  try {
    await ui.render(false)
    await ui.waitFor(() => ui.requests.length === 1)
    await act(async () => { ui.requests[0]?.finish('first') })
    await ui.waitFor(() => ui.current.get('sidebar')?.data === 'first')
    const opened = ui.current.get('sidebar')!
    now += 25_000
    await ui.tick()
    await ui.waitFor(() => ui.requests.length === 2)
    assert.equal(ui.current.get('sidebar')?.data, 'first')
    assert.ok(opened.canUse(), 'A form opened on the page keeps working while the page renews')
    await act(async () => { ui.requests[1]?.finish('second') })
    await ui.waitFor(() => ui.current.get('sidebar')?.data === 'second')
    now += 30_000
    await ui.render(false)
    assert.equal(ui.current.get('sidebar')?.data, undefined, 'No value outlives its lease')
    assert.equal(opened.canUse(), false)
  } finally { await ui.close() }
})

test('a saved command keeps its receipt when the page read retires while it is saving', async () => {
  const ui = mountFinanceReaders()
  try {
    await ui.render(false)
    const resultId = '30000000-0000-4000-8000-000000000001'
    const retiring = (during: () => void) => ({ post: async (_path: string, body: { key: string }) => {
      during()
      return { key: body.key, resultId }
    } }) as unknown as ApiClient
    const command = { action: 'preferences', currency: 'GBP' } as const
    await act(async () => {
      let admitted = true
      const saved = await submitCash(retiring(() => { admitted = false }), command, () => admitted)
      assert.equal(saved.resultId, resultId)
      await assert.rejects(submitCash(retiring(() => undefined), command, () => false), /unavailable/,
        'A page that may not write sends nothing')
      await assert.rejects(submitCash(retiring(() => retireTeamContent()), command, () => true),
        { name: 'AbortError' }, 'Another team never receives the receipt')
    })
  } finally { await ui.close() }
})

test('held Finance reads retire when a team, access, layer or visibility changes', async () => {
  for (const boundary of ['team', 'revoked', 'denied', 'covered', 'hidden'] as const) {
    const ui = mountFinanceReaders()
    try {
      await ui.render(false)
      await ui.waitFor(() => ui.requests.length === 1)
      await act(async () => { ui.requests[0]?.finish('granted') })
      await ui.waitFor(() => Boolean(ui.current.get('sidebar')?.canUse()))
      const lastRead = ui.current.get('sidebar')!
      await act(async () => { lastRead.refetch() })
      await ui.waitFor(() => ui.requests.length === 2)
      if (boundary === 'team') await ui.render(false, parseTeamId('20000000-0000-4000-8000-000000000001'))
      if (boundary === 'revoked') await act(async () => retireTeamContent())
      if (boundary === 'denied') await ui.deny()
      if (boundary === 'covered') await ui.cover()
      if (boundary === 'hidden') await ui.visibilityChange('hidden')

      await act(async () => { ui.requests[1]?.finish('retired') })
      await ui.flush()
      assert.equal(lastRead.canUse(), false, boundary)
      assert.equal(ui.current.get('sidebar')?.data, undefined, boundary)
      assert.equal(ui.current.get('sidebar')?.canUse(), false, boundary)
      if (boundary === 'team') {
        await ui.waitFor(() => ui.requests.length === 3)
        await act(async () => { ui.requests[2]?.finish('new team') })
        await ui.waitFor(() => ui.current.get('sidebar')?.data === 'new team')
      }
      if (boundary === 'denied') await ui.waitFor(() => Boolean(ui.current.get('sidebar')?.isError))
      if (boundary === 'revoked') assert.equal(ui.requests.length, 2)
    } finally { await ui.close() }
  }
})
