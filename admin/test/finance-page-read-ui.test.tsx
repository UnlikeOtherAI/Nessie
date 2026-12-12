import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { JSDOM } from 'jsdom'
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { parseTeamId } from '@nessie/schemas'
import { z } from 'zod'
import { makeMe } from '../e2e/live-entitlements/data'
import { LedgerDrafts, LedgerSetupForm } from '../src/components/features/finance/general-ledger/LedgerForms'
import { CashMovementDetail } from '../src/components/features/finance/cash/CashMovementDetail'
import { LedgerReportFilters, LedgerStatementsWorkspace } from '../src/components/features/finance/cash/LedgerStatementsWorkspace'
import { useFinancePageRead } from '../src/facades/finance-page-read'
import { useFinanceProposalReview } from '../src/facades/finance-proposals'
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

test('statement date drafts survive a slow refresh and reset on a team change', async () => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true })
  const { window } = dom
  // React loaded before the Node fixture's DOM uses its legacy input bridge.
  Object.assign(window.HTMLInputElement.prototype, { attachEvent: () => undefined, detachEvent: () => undefined })
  const descriptors = new Map<string, PropertyDescriptor | undefined>()
  const globals = { window, document: window.document, MutationObserver: window.MutationObserver,
    HTMLInputElement: window.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true }
  for (const [name, value] of Object.entries(globals)) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const root = createRoot(window.document.getElementById('root')!)
  const queries = new QueryClient()
  const me = makeMe()
  me.user.superAdmin = true
  const requests: Array<(response: { statement: null }) => void> = []
  const client = { get: () => new Promise(resolve => requests.push(resolve)) } as ApiClient
  const render = (through: string, teamId = me.context.teamId) => act(async () => {
    activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id, organizationId: me.context.organizationId, teamId })
    const session = { me: { ...me, context: { ...me.context, teamId } } } as AuthSessionContextValue
    root.render(<MemoryRouter><ApiClientProvider client={client}>
      <QueryClientProvider client={queries}><AuthSessionContext.Provider value={session}>
        <LedgerReportFilters through={through} />
        <LedgerStatementsWorkspace through={through} />
      </AuthSessionContext.Provider></QueryClientProvider>
    </ApiClientProvider></MemoryRouter>)
  })
  const dates = () => Array.from(window.document.querySelectorAll<HTMLInputElement>('input[type="date"]'))
  const values = () => dates().map(input => input.value)
  const setDate = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  const edit = (input: HTMLInputElement, value: string) => {
    input.focus()
    setDate.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
    input.dispatchEvent(new window.KeyboardEvent('keyup', { bubbles: true }))
  }
  try {
    await render('2026-02-28')
    assert.equal(requests.length, 1)
    await act(async () => { requests[0]!({ statement: null }) })
    const [from, until] = dates()
    await act(async () => {
      edit(from!, '2026-02-02')
      edit(until!, '2026-02-27')
      window.dispatchEvent(new window.Event('focus'))
    })
    await render('2026-03-01')
    assert.ok(requests.length > 1, 'a replacement read is pending')
    assert.deepEqual(values(), ['2026-02-02', '2026-02-27'])
    assert.equal(dates()[0], from)
    await render('2026-03-01', parseTeamId('20000000-0000-4000-8000-000000000001'))
    assert.deepEqual(values(), ['2026-03-01', '2026-03-01'])
  } finally {
    await act(async () => {
      root.unmount()
      for (const finish of requests) finish({ statement: null })
      queries.clear()
    })
    retireTeamContent()
    window.close()
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})

const mountFinanceReaders = (holdTimers = true) => {
  const dom = new JSDOM('<div id="root"></div><div id="finance-layer"></div>', { pretendToBeVisual: true })
  const { window } = dom
  const descriptors = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window, document: window.document,
    MutationObserver: window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true })) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const renewals = new Map<number, () => void>()
  const expiries = new Map<number, { at: number; fire: () => void }>()
  if (holdTimers) {
    let timerId = 1_000_000
    const realTimeout = window.setTimeout.bind(window)
    const realClear = window.clearTimeout.bind(window)
    window.setInterval = ((callback: () => void) => {
      renewals.set(++timerId, callback)
      return timerId
    }) as typeof window.setInterval
    window.clearInterval = (id: number) => { renewals.delete(id) }
    window.setTimeout = ((callback: () => void, delay = 0) => {
      if (delay < 1_000) return realTimeout(callback, delay)
      expiries.set(++timerId, { at: Date.now() + delay, fire: callback })
      return timerId
    }) as typeof window.setTimeout
    window.clearTimeout = (id: number) => { if (!expiries.delete(id)) realClear(id) }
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
  const ReaderProbe = ({ reader }: { reader: Reader }) => {
    const read = useFinancePageRead(['native-home-context'], async () => {
      if (denied) throw new Error('Team read denied')
      return new Promise<string>(finish => requests.push({ reader, finish }))
    }, true)
    current.set(reader, read)
    return <output>{read.canUse() ? read.data : null}</output>
  }
  const render = (home = true, teamId = me.context.teamId, extra?: ReactNode) => act(async () => {
    activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id,
      organizationId: me.context.organizationId, teamId })
    const value = { me: { ...me, context: { ...me.context, teamId } } } as AuthSessionContextValue
    root.render(
      <QueryClientProvider client={queries}>
        <AuthSessionContext.Provider value={value}>
          <OverlayLayerProvider element={getLayer}>
            <ReaderProbe reader="sidebar" />
            {home ? <ReaderProbe reader="home" /> : null}
            {extra}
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
    current, requests, render, flush, waitFor, visibilityChange, me,
    renew: () => act(async () => { for (const callback of [...renewals.values()]) callback() }),
    expire: () => act(async () => {
      for (const [id, timer] of [...expiries]) {
        if (timer.at > Date.now()) continue
        expiries.delete(id)
        timer.fire()
      }
    }),
    refuseNext: () => { denied = true },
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

test('a saved transaction opens its pending reversal approval', async () => {
  const ui = mountFinanceReaders()
  const { context, user } = ui.me
  const id = '25cbc9d3-58c0-4d02-aad4-95e94660a296'
  const proposalId = '969a0f60-3890-4418-9922-30eb41294c7e'
  const accountId = 'e8673b6f-4c30-4b98-bae1-90153a5e3275'
  const scope = { organizationId: context.organizationId, teamId: context.teamId }
  const date = '2026-11-26'
  const command = { action: 'reverseEntry', entryId: id, date, description: 'Correct the recorded debit' }
  const proposal = { ...scope, id: proposalId, key: proposalId, approverId: user.id,
    operation: 'finance.cash.reverse_entry', intentHash: 'a'.repeat(64), status: 'pending', receipt: null,
    expiresAt: '2027-01-01T00:00:00.000Z', review: { command, opening: null, sourceFactsHash: null,
      supplier: null, category: null, receiptSource: null, movements: [
        { accountId, accountName: 'Current account', date, money: { currency: 'GBP', amount: '21.35' },
          role: 'reversal', sourceId: id },
      ] } }
  const reads: string[] = []
  const api = { async get(path: string) {
    reads.push(path)
    if (path.startsWith('/api/v1/finance/cash?')) {
      return { ...scope, area: 'transactions', read: true, write: true, reconcile: false,
        preferredCurrency: 'GBP', page: 1, total: 1, rows: [], selectedEntry: {
          id, accountId, account: 'Current account', title: 'Recorded debit', date,
          amount: '-21.35', currency: 'GBP', kind: 'entry', canReverse: true,
        } }
    }
    if (path === '/api/v1/finance/cash/transactions/' + id + '/classification?attribution=true') {
      return { ...scope, write: false, entryId: id, money: { currency: 'GBP', amount: '-21.35' },
        transfer: false, labels: [], current: null, history: [], nextBefore: null }
    }
    if (path === '/api/v1/finance/cash/effect-proposals?kind=transaction&id=' + id) return [proposal]
    if (path === '/api/v1/finance/proposals/' + proposalId) return proposal
    throw new Error('Unexpected read: ' + path)
  } } as unknown as ApiClient
  const button = (label: string) => Array.from(document.querySelectorAll('button'))
    .find(element => element.textContent?.includes(label))
  try {
    await ui.render(false, context.teamId, <MemoryRouter initialEntries={['/finance/live/cash/transactions/' + id]}>
      <ApiClientProvider client={api}><CashMovementDetail id={id} /></ApiClientProvider>
    </MemoryRouter>)
    await ui.waitFor(() => Boolean(button(command.description)))
    await act(async () => { button(command.description)!.click() })
    await ui.waitFor(() => Boolean(button('Approve')))
    assert.ok(reads.includes('/api/v1/finance/proposals/' + proposalId))
    assert.ok(document.body.textContent?.includes('21.35 GBP'))
    assert.equal(button('Approve')?.disabled, false)
  } finally { await ui.close() }
})

test('a lost proposal response recovers its durable decision without submitting it again', async () => {
  const ui = mountFinanceReaders()
  const shape = z.object({ id: z.string(), organizationId: z.string(), teamId: z.string(),
    intentHash: z.string(), status: z.enum(['pending', 'completed']) })
  const record = { id: 'proposal', organizationId: ui.me.context.organizationId, teamId: ui.me.context.teamId,
    intentHash: 'reviewed-intent', status: 'pending' as const }
  const reads: string[] = []
  let posted = 0
  let refreshed = 0
  let statusAvailable = false
  const api = {
    async get(path: string) {
      reads.push(path)
      if (!path.endsWith('/proposal')) return posted ? [] : [record]
      if (!statusAvailable) throw new TypeError('Readback unavailable')
      return { ...record, status: 'completed' }
    },
    async post() {
      posted++
      throw new TypeError('The response was lost after the decision committed')
    },
  } as unknown as ApiClient
  let review: ReturnType<typeof useFinanceProposalReview<z.infer<typeof shape>>> | undefined
  const Probe = () => {
    review = useFinanceProposalReview({ key: ['test-approval'], listPath: '/pending', schema: shape,
      matches: row => row.id === record.id, onCompleted: () => { refreshed++ } })
    return <output>{review.data?.[0]?.status}</output>
  }
  const render = (key: string) => ui.render(false, undefined,
    <ApiClientProvider client={api}><Probe key={key} /></ApiClientProvider>)
  try {
    await render('initial')
    await ui.waitFor(() => Boolean(review?.canUse() && review.data?.[0]?.status === 'pending'))
    await act(async () => { await review!.decide(review!.data![0]!, 'approved') })
    await ui.waitFor(() => review?.isError === true)
    assert.equal(review!.target, record.id, 'Keep the ID when both the write response and the first readback fail')
    assert.equal(refreshed, 0)
    statusAvailable = true
    await act(async () => { review!.refetch() })
    await ui.waitFor(() => review?.data?.[0]?.status === 'completed' && refreshed === 1)
    assert.equal(review!.target, record.id)
    assert.equal(review!.failure, undefined)
    assert.ok(reads.includes('/api/v1/finance/proposals/' + record.id))
    assert.equal(posted, 1)
    await render('owning-record-refreshed')
    await ui.waitFor(() => review?.data?.[0]?.status === 'completed')
    assert.equal(review!.target, record.id)
    assert.equal(refreshed, 1, 'The accounting record refreshes once, even if that refresh remounts the approval panel')
    assert.equal(posted, 1)
  } finally { await ui.close() }
})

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

const accept = async (ui: ReturnType<typeof mountFinanceReaders>, index: number, value: string) => {
  await act(async () => { ui.requests[index]?.finish(value) })
  await ui.waitFor(() => ui.current.get('sidebar')?.data === value)
}

test('a periodic renewal keeps the accepted read and its actions until the replacement arrives', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const ui = mountFinanceReaders()
  try {
    await ui.render(false)
    await ui.waitFor(() => ui.requests.length === 1)
    await accept(ui, 0, 'granted')
    const shown = ui.current.get('sidebar')!
    now += 25_000
    await ui.renew()
    await ui.waitFor(() => ui.requests.length === 2)
    assert.equal(ui.current.get('sidebar')?.data, 'granted')
    assert.equal(ui.current.get('sidebar')?.isLoading, false)
    assert.ok(shown.canUse())
    await accept(ui, 1, 'renewed')
    assert.ok(ui.current.get('sidebar')?.canUse())
  } finally { await ui.close() }
})

test('a renewal still pending when the lease ends removes the read without another event', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const ui = mountFinanceReaders()
  try {
    await ui.render(false)
    await ui.waitFor(() => ui.requests.length === 1)
    await accept(ui, 0, 'granted')
    const shown = ui.current.get('sidebar')!
    now += 25_000
    await ui.renew()
    await ui.waitFor(() => ui.requests.length === 2)
    now += 5_000
    assert.equal(shown.canUse(), false)
    await ui.expire()
    assert.equal(ui.current.get('sidebar')?.data, undefined)
    await accept(ui, 1, 'renewed')
  } finally { await ui.close() }
})

test('a refused, hidden or explicitly refreshed renewal retires the accepted read at once', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  for (const boundary of ['refused', 'hidden', 'refresh'] as const) {
    const ui = mountFinanceReaders()
    try {
      await ui.render(false)
      await ui.waitFor(() => ui.requests.length === 1)
      await accept(ui, 0, 'granted')
      const shown = ui.current.get('sidebar')!
      now += 25_000
      if (boundary === 'refused') ui.refuseNext()
      await ui.renew()
      if (boundary === 'hidden') await ui.visibilityChange('hidden')
      if (boundary === 'refresh') await act(async () => { ui.current.get('sidebar')?.refetch() })
      if (boundary === 'refused') await ui.waitFor(() => Boolean(ui.current.get('sidebar')?.isError))
      assert.equal(ui.current.get('sidebar')?.data, undefined, boundary)
      if (boundary !== 'refused') assert.equal(shown.canUse(), false, boundary)
      assert.equal(ui.current.get('sidebar')?.canUse(), false, boundary)
    } finally { await ui.close() }
  }
})

test('a slow first read can finish during the refresh window and remains usable while a fresh read is pending', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 })
  const ui = mountFinanceReaders(false)
  const advance = (milliseconds: number) => act(async () => { t.mock.timers.tick(milliseconds) })
  try {
    await ui.render(false)
    assert.equal(ui.requests.length, 1)
    await advance(26_000)
    assert.equal(ui.requests.length, 1, 'renewal must allow the first request its full lease')
    await act(async () => { ui.requests[0].finish('receipt with saved lines') })
    await advance(1)
    assert.equal(ui.current.get('sidebar')?.data, 'receipt with saved lines')
    await advance(1)
    assert.equal(ui.requests.length, 2)
    const original = ui.current.get('sidebar')!
    assert.equal(original.canUse(), true)
    await advance(4_000)
    assert.equal(original.canUse(), false, 'the original request expired')
    assert.equal(ui.current.get('sidebar')?.data, undefined)
    await act(async () => { ui.requests[1].finish('rechecked receipt') })
    await advance(1)
    assert.equal(ui.current.get('sidebar')?.data, 'rechecked receipt')
  } finally { await ui.close() }
})

test('a stalled first read exposes an error and can be retried', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 })
  const ui = mountFinanceReaders(false)
  const advance = (milliseconds: number) => act(async () => { t.mock.timers.tick(milliseconds) })
  try {
    await ui.render(false)
    await advance(31_000)
    await advance(1)
    assert.equal(ui.current.get('sidebar')?.isError, true)
    assert.equal(ui.current.get('sidebar')?.canUse(), false)
    await act(async () => { ui.current.get('sidebar')!.refetch() })
    assert.equal(ui.requests.length, 2)
    await act(async () => { ui.requests[1].finish('retried receipt') })
    await advance(1)
    assert.equal(ui.current.get('sidebar')?.data, 'retried receipt')
  } finally { await ui.close() }
})
