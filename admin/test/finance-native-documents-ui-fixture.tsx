import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { useNativeDocument, useNativeDocumentAmounts, useNativeDocumentReceipt } from
  '../src/facades/finance-native-documents/reads'
import { nativeSnapshot } from '../src/facades/finance-native-documents/model'
import { makeNativeDocumentsFixture } from '../e2e/finance-native-documents/data'

export const mountNativeDocuments = async (mode = 'ready') => {
  const data = makeNativeDocumentsFixture(mode)
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/finance/live/invoices/' + data.document.id })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  let visible = 'visible'
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visible })
  const intervals = new Set<() => void>()
  dom.window.setInterval = ((callback: () => void) => {
    intervals.add(callback); return intervals.size
  }) as typeof dom.window.setInterval
  dom.window.clearInterval = () => undefined
  activateTeamContent({ apiOrigin: 'http://localhost', userId: data.me.user.id,
    organizationId: data.me.context.organizationId, teamId: data.me.context.teamId! })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  let document: ReturnType<typeof useNativeDocument>
  let amounts: ReturnType<typeof useNativeDocumentAmounts>
  let receipt: ReturnType<typeof useNativeDocumentReceipt>
  const Probe = () => {
    document = useNativeDocument(data.reader, { kind: 'invoice', documentId: data.document.id,
      snapshot: { ledgerId: data.point.ledgerId } }, true)
    amounts = useNativeDocumentAmounts(data.reader, document.data, document.canUse())
    receipt = useNativeDocumentReceipt(data.reader, nativeSnapshot(data.point), data.document.operationId, true)
    return null
  }
  const render = async (session = data.me) => act(async () => root.render(h(QueryClientProvider, { client },
    h(AuthSessionContext.Provider, { value: { me: session } as AuthSessionContextValue },
      h(MemoryRouter, null, h(Probe))))))
  const flush = async () => act(async () => { await new Promise(done => setTimeout(done, 0)) })
  const waitFor = async (condition: () => boolean) => {
    for (let n = 0; n < 80 && !condition(); n++) await flush()
    assert.ok(condition(), 'Expected native document hook state did not arrive')
  }
  await render()
  return { ...data, dom, render, flush, waitFor,
    get query() { return document! }, get amounts() { return amounts! }, get recovery() { return receipt! },
    cycle: async () => act(async () => { for (const callback of intervals) callback() }),
    visibility: async (next: string) => act(async () => { visible = next
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange')) }),
    close: async () => {
      data.release()
      await act(async () => { root.unmount(); await client.cancelQueries(); client.clear()
        await new Promise<void>(done => setTimeout(done, 0)) })
      retireTeamContent(); dom.window.close()
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    },
  }
}
