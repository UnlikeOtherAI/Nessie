import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { FinanceNativeReceipt } from '@nessie/schemas'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { useNativeAction, nativeActionJournalKey } from '../src/facades/finance-native-actions/useNativeAction'
import { writeNativeActionJournal } from '../src/facades/finance-native-actions/journal'
import type { FinanceNativeActionGateway, NativeActionReview } from '../src/facades/finance-native-actions/contracts'
import { makeMe } from '../e2e/live-entitlements/data'
import { makeNativeActionsData, makeNativeActionReview, nativeFixtureReceipt, nativeActionId }
  from '../e2e/finance-native-actions/data'

export const mountNativeAction = async (effects = true,
  prepareInvoice?: FinanceNativeActionGateway['prepareInvoice']) => {
  const me = makeMe('member'); me.user.superAdmin = true
  const data = makeNativeActionsData('GB', { organizationId: me.context.organizationId, teamId: me.context.teamId! })
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/finance/live/drafts' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  let tail = Promise.resolve()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
    navigator: { locks: { request: (_key: string, _options: unknown, work: () => void) => {
      const result = tail.then(work); tail = result.catch(() => undefined); return result
    } } } })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, value: 'visible' })
  activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id,
    organizationId: me.context.organizationId, teamId: me.context.teamId! })
  const writes: unknown[] = []; const receipts = new Map<string, FinanceNativeReceipt>()
  let sourceDenied = false; let review: NativeActionReview | null = null
  let held: Promise<void> | null = null; let release: () => void = () => undefined
  const gateway: FinanceNativeActionGateway = {
    load: async () => { if (sourceDenied) throw new Error('source denied'); return structuredClone(data.invoice) },
    review: async input => {
      review = { ...makeNativeActionReview(data.invoice, input),
        ...(prepareInvoice ? { preparationHash: 'a'.repeat(64) } : {}) }
      if (held) await held
      return structuredClone(review)
    },
    recover: async query => {
      const receipt = receipts.get(query.key) ?? null
      if (held) await held
      return { receipt, customerAvailability: 'not_asserted' }
    },
    issueInvoice: effects ? async command => { writes.push(command); throw new Error('No new effect is admitted') } : undefined,
    prepareInvoice,
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  let action: ReturnType<typeof useNativeAction>
  const Probe = () => { action = useNativeAction('invoice', data.invoice.ledgerId, nativeActionId(8), gateway, true); return null }
  const render = async (session = me) => act(async () => root.render(h(QueryClientProvider, { client },
    h(AuthSessionContext.Provider, { value: { me: session } as AuthSessionContextValue },
      h(MemoryRouter, null, h(Probe))))))
  const flush = async () => act(async () => { await new Promise(done => setTimeout(done, 0)) })
  const waitFor = async (check: () => boolean) => {
    for (let n = 0; n < 80 && !check(); n++) await flush()
    assert.ok(check(), 'Expected native action state did not arrive')
  }
  await render(); await waitFor(() => Boolean(action?.source.data))
  await act(async () => action.update(current => ({ ...current, fields: data.fields })))
  const journalKey = nativeActionJournalKey('invoice', data.invoice.ledgerId, nativeActionId(8))!
  return { dom, me, data, writes, receipts, gateway, render, waitFor, flush, journalKey,
    get action() { return action! },
    retainPending: async (committed = true) => {
      assert.ok(review)
      const attempt = { reviewed: structuredClone(review), receipt: null }
      if (committed) receipts.set(review.command.key, nativeFixtureReceipt(review))
      await writeNativeActionJournal(journalKey, attempt)
      action.draft.setDraft(current => ({ ...current, attempt }))
      await action.draft.flush({ requireLocal: true })
    },
    denySource: () => { sourceDenied = true },
    hold: () => { held = new Promise<void>(done => { release = done }) }, release: () => { held = null; release() },
    close: async () => {
      held = null; release()
      await act(async () => { root.unmount(); await client.cancelQueries(); client.clear();
        await new Promise(done => setTimeout(done, 0)) })
      retireTeamContent(); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}
