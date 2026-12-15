import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { parseOrganizationId, parseTeamId, parseUserId } from '@nessie/schemas'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { FinanceNativeRoute } from '../src/components/features/finance/native-summary/FinanceNativeRoute'
import { ConnectedFinanceNativeProvider } from '../src/components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { makeSettlementFixture } from '../e2e/finance-native-settlements/data'
import { FinanceNativeSummary } from '../src/components/features/finance/native-summary/FinanceNativeSummary'
import { FinanceNativeIntegrationProvider } from '../src/components/features/finance/native-summary/integration'
import { makeMe } from '../e2e/live-entitlements/data'
import { summaryClient, summaryDocument, summaryCoverage,
  summaryInventory, summarySchedule, nativeSummaryId, summaryBalanceRead, summaryContext, summaryDisputePrefix } from './finance-native-summary-fixture'

const Location = () => { const route = useLocation(); return h('output', { 'data-location': true },
  route.pathname + route.search) }
export const mountNativeSummary = async (client = false, receipt = false) => {
  const settlement = receipt ? makeSettlementFixture() : undefined
  const receiptRoute = '/finance/live/settlements/' + settlement?.settlement.id
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:5455/finance',
    pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const me = settlement?.me ?? makeMe('member')
  me.user.superAdmin = true
  if (!settlement) {
    me.context.organizationId = parseOrganizationId(summaryClient.organizationId)
    me.context.teamId = parseTeamId(summaryClient.teamId)
  }
  let visible = 'visible'
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visible })
  const timers = new Map<number, () => void>()
  let sequence = 0
  dom.window.setInterval = ((callback: () => void) => { const id = ++sequence; timers.set(id, callback); return id
  }) as typeof dom.window.setInterval
  dom.window.clearInterval = id => { timers.delete(id) }
  const state = { denied: false, empty: false, complete: false, ledger: true, hold: false, failBalance: false,
    holdPath: '' }
  const calls: string[] = []
  const pending: Array<() => void> = []
  const handle = async (path: string) => {
    calls.push(path)
    if (state.denied) throw new ApiClientError('Denied', 'FORBIDDEN', 403)
    let result: unknown
    if (settlement && path === '/api/v1/finance/native/context') result = {
      ...summaryContext(state.ledger), organizationId: settlement.issuer.organizationId,
      teamId: settlement.issuer.teamId, ledger: { id: settlement.ledgerId },
      admittedActions: [{ resourceType: 'finance_settlement', action: 'view' }],
    }
    else if (settlement && path === '/api/v1/finance/native/settlements/capabilities') result = {
      organizationId: settlement.issuer.organizationId, teamId: settlement.issuer.teamId,
      ledgerId: settlement.ledgerId, actions: [],
    }
    else if (settlement && path.startsWith('/api/v1/finance/native/settlements/' + settlement.settlement.id)) {
      result = await settlement.adapter.getSettlement({ settlementId: settlement.settlement.id,
        snapshot: { ledgerId: settlement.ledgerId } })
    } else if (settlement && path === '/api/v1/finance/native/allocations/query') {
      result = await settlement.adapter.getSourceCapacity({ snapshot: { ledgerId: settlement.ledgerId },
        source: { kind: 'settlement', settlementId: settlement.settlement.id } })
    } else if (path === '/api/v1/finance/native/context') result = summaryContext(state.ledger)
    else if (path === '/api/v1/finance/native/invoices/query') result = { ...summaryInventory(state.empty ? [] : [summaryDocument()]),
      filter: client ? { basis: 'reviewed_association', client: summaryClient } : null }
    else if (path.includes('/balance?')) {
      if (state.failBalance) throw new ApiClientError('Denied', 'FORBIDDEN', 403)
      result = summaryBalanceRead()
    } else throw new Error('Unexpected summary read: ' + path)
    const hold = state.hold || (state.holdPath && path.includes(state.holdPath))
    if (hold) await new Promise<void>(resolve => pending.push(resolve))
    return structuredClone(result)
  }
  const api = { get: handle, post: handle } as unknown as ApiClient
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const screen = settlement
    ? h(ConnectedFinanceNativeProvider, { children: h(Routes, null, h(Route, {
      path: '/finance/live/settlements/:settlementId', element: h(FinanceNativeRoute),
    })) })
    : h(FinanceNativeIntegrationProvider, { ports: { schedule: async () => {
      if (state.empty) throw new ApiClientError('No history', 'UNAVAILABLE', 503)
      const output = summarySchedule(state.complete ? 'complete' : 'unavailable')
      output.population.clientFilter = client ? summaryClient : null
      return { output, disputePrefix: state.complete ? summaryDisputePrefix() : null,
        coverage: { ...summaryCoverage(), disputes: state.complete ? 'complete' : 'unavailable' } }
    } } }, h(FinanceNativeSummary, { reference: client ? summaryClient : undefined }))
  const render = async (principal = me.user.id, teamId = me.context.teamId) => {
    const session = { me: { ...me, context: { ...me.context, teamId },
      user: { ...me.user, id: principal } } } as AuthSessionContextValue
    const route = h(MemoryRouter, { initialEntries: settlement ? [receiptRoute] : undefined }, h(Location), screen)
    const connected = h(ApiClientProvider, { client: api }, route)
    const authenticated = h(AuthSessionContext.Provider, { value: session }, connected)
    await act(async () => {
      activateTeamContent({ apiOrigin: 'http://localhost:5455', userId: principal,
        organizationId: me.context.organizationId, teamId })
      root.render(h(QueryClientProvider, { client: queryClient }, authenticated))
    })
  }
  const flush = async () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  const text = () => dom.window.document.body.textContent ?? ''
  const waitFor = async (predicate: () => boolean) => {
    for (let index = 0; index < 100 && !predicate(); index++) await flush()
    assert.ok(predicate(), 'Expected native summary state did not arrive')
  }
  return { dom, state, calls, render, waitFor, text, flush,
    otherPrincipal: parseUserId(nativeSummaryId(98)), otherTeam: parseTeamId(nativeSummaryId(99)),
    release: async () => act(async () => {
      state.hold = false
      state.holdPath = ''
      for (const resolve of pending.splice(0)) resolve()
    }),
    cycle: async () => act(async () => { for (const callback of [...timers.values()]) callback() }),
    visibility: async (value: string) => act(async () => { visible = value
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange')) }),
    close: async () => {
      await act(async () => root.unmount()); queryClient.clear(); retireTeamContent(); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    } }
}
