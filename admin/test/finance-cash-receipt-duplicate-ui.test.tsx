import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { CashForm } from '../src/components/features/finance/cash/CashForm'
import { makeMe } from '../e2e/live-entitlements/data'

const kept = '8d4130bc-d699-4cd2-942d-8d65791f3e7d'
const foreign = '28b2d9cd-8cbe-415d-96ad-d375cddbbf94'

const receiptUpload = async ({ teamOfRefusal, save = false, optIn = true, replace = false }:
  { teamOfRefusal?: string; save?: boolean; optIn?: boolean; replace?: boolean } = {}) => {
  const me = makeMe('member')
  me.user.superAdmin = true
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/finance/live/cash/receipts' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id,
    organizationId: me.context.organizationId, teamId: me.context.teamId! })
  const scope = { organizationId: me.context.organizationId, teamId: me.context.teamId! }
  // The page's read lease: it renews while the save is in flight, as its timer and window focus do.
  let admitted = true
  let suggestionRequests = 0
  const requests: { path: string; body: unknown }[] = []
  const api = {
    get: async () => ({ ...scope, area: 'suppliers', read: true, write: true, reconcile: false,
      preferredCurrency: null, page: 1, total: 0, rows: [] }),
    post: async (path: string, body: { key: string }) => {
      requests.push({ path, body })
      if (path.endsWith('/category-suggestion')) {
        suggestionRequests++
        throw new Error('unavailable')
      }
      if (save) return { key: body.key, resultId: kept }
      admitted = false
      throw new ApiClientError('duplicate', 'FINANCE_CASH_DUPLICATE_RECEIPT', 409,
        { ...scope, ...(teamOfRefusal && { teamId: teamOfRefusal }), receiptId: kept })
    },
  } as unknown as ApiClient
  let path = ''
  const Location = () => { path = useLocation().pathname; return null }
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const close = async () => {
    try {
      await act(async () => root.unmount())
    } finally {
      query.clear()
      retireTeamContent()
      dom.window.close()
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    }
  }
  try {
    let cancelled = 0
    let savedId: string | undefined
    await act(async () => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: query },
      h(AuthSessionContext.Provider, { value: { me } as AuthSessionContextValue },
        h(ApiClientProvider, { client: api }, h(Location), h(CashForm, { action: 'receipt', preferredCurrency: 'GBP',
          canUse: () => admitted, onSaved: id => { savedId = id }, onCancel: () => { cancelled++ } })))))))
    const document = dom.window.document
    const control = (label: string) => {
      const match = [...document.querySelectorAll('label')].find(item => item.textContent?.startsWith(label))
      assert.ok(match, 'missing field ' + label)
      return (match.control ?? match.querySelector('input, select')) as HTMLInputElement
    }
    /** Run the mounted control's own change handler: React may have loaded before this document existed. */
    const change = async (element: Element, target: object) => act(async () => {
      const key = Object.keys(element).find(name => name.startsWith('__reactProps$'))!
      const props = (element as unknown as Record<string, {
        onChange: (event: { currentTarget: object; target: object }) => void
      }>)[key]!
      props.onChange({ currentTarget: target, target })
    })
    const type = (label: string, value: string) => change(control(label), { value })
    await type('Description', 'Same file, amended')
    await type('Amount', '10.05')
    const pngHeader = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const file = new File([pngHeader], 'receipt.png', { type: 'image/png' })
    const originalInput = document.querySelector('input[type=file]:not([hidden])')!
    await change(originalInput, { files: [file] })
    assert.equal(control('Suggest category').value, 'no')
    if (optIn) await type('Suggest category', 'yes')
    if (replace) {
      await change(originalInput, { files: [new File([file], 'replacement.png', { type: file.type })] })
      assert.equal(control('Suggest category').value, 'no')
    }
    await act(async () => {
      document.querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
    })
    for (let tries = 0; tries < 80 && !savedId && !document.querySelector('[role=alert]'); tries++) {
      await act(async () => { await new Promise(done => setTimeout(done, 5)) })
    }
    const button = () => [...document.querySelectorAll('button')]
      .find(item => item.textContent === 'Open kept receipt')
    return { document, button, get path() { return path }, get cancelled() { return cancelled },
      get suggestionRequests() { return suggestionRequests }, get savedId() { return savedId }, requests,
      renew: () => { admitted = true },
      press: () => act(async () => { button()!.click() }),
      close,
    }
  } catch (error) {
    await close()
    throw error
  }
}

test('a refused duplicate offers the kept receipt after the read lease renewed during the save', async () => {
  const ui = await receiptUpload()
  try {
    assert.match(ui.document.querySelector('[role=alert]')!.textContent!, /already in Receipts/)
    assert.ok(ui.button(), 'the kept receipt stays reachable')
    await ui.press()
    assert.equal(ui.cancelled, 0, 'an unadmitted press does nothing')
    ui.renew()
    await ui.press()
    assert.equal(ui.cancelled, 1)
    assert.equal(ui.path, '/finance/live/cash/receipts/' + kept)
    assert.equal(ui.suggestionRequests, 0, 'consent to the refused upload never processes the kept receipt')
  } finally { await ui.close() }
})

test('a refusal naming another team offers nothing', async () => {
  const ui = await receiptUpload({ teamOfRefusal: foreign })
  try {
    assert.ok(ui.document.querySelector('[role=alert]'))
    assert.equal(ui.button(), undefined)
  } finally { await ui.close() }
})

test('an opted-in receipt saves before its own suggestion request and stays saved if the request fails', async () => {
  const ui = await receiptUpload({ save: true })
  try {
    assert.equal(ui.savedId, kept)
    assert.deepEqual(ui.requests.map(({ path }) => path), ['/api/v1/finance/cash', '/api/v1/finance/cash/receipts/' + kept + '/category-suggestion'])
    assert.deepEqual(ui.requests[1]?.body, { retry: false, allowImageProcessing: true })
    assert.equal(ui.document.querySelector('[role=alert]'), null)
  } finally { await ui.close() }
})

test('a private upload and a replacement file with cleared consent save without requesting a suggestion', async () => {
  for (const choice of [{ optIn: false }, { replace: true }]) {
    const ui = await receiptUpload({ save: true, ...choice })
    try {
      assert.equal(ui.savedId, kept)
      assert.equal(ui.suggestionRequests, 0)
    } finally { await ui.close() }
  }
})
