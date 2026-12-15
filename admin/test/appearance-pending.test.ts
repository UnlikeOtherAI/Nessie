import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import { initializeTestLocalization } from './support/localization-assertions.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'

/**
 * Session restoration is waited for by the appearance boundary, before the
 * tenant gate exists. On a known tenant's address that wait must keep the
 * tenant's sign-in within reach after its deadline, but never while an
 * arriving entry is still being redeemed, and it says nothing in words.
 */

const ORGANISATION = { kind: 'organisation', organisation: { externalOrgId: 'org', name: 'Acme', slug: 'acme',
  iconUrl: null }, signInOrigin: 'https://nessie.example' }

const pendingDocument = async (hostname: string, host: unknown) => {
  await initializeTestLocalization()
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',
    { pretendToBeVisual: true, url: `https://${hostname}/design/channels` })
  let now = 0
  let timers: Array<{ at: number; callback: () => void; id: number }> = []
  let nextId = 1
  dom.window.setTimeout = ((callback: () => void, delay = 0) => {
    const id = nextId++
    timers.push({ at: now + delay, callback, id })
    return id
  }) as unknown as typeof dom.window.setTimeout
  dom.window.clearTimeout = ((id: number) => {
    timers = timers.filter((timer) => timer.id !== id)
  }) as unknown as typeof dom.window.clearTimeout
  const values = { document: dom.window.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true, navigator: dom.window.navigator, window: dom.window }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const React = await import('react')
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { EntryStageProvider } = await import('../src/providers/EntryStageProvider.js')
  const { ENTRY_STAGE_SLOW_MS } = await import('../src/components/overlays/EntryStageSurface.js')
  const { AppearancePending, APPEARANCE_PENDING_TIMEOUT_MS } = await import('../src/layouts/AppearancePending.js')
  const { tenantHostKeys } = await import('../src/facades/team/keys.js')
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  queryClient.setQueryData(tenantHostKeys.resolve(hostname), host)
  const root = createRoot(dom.window.document.getElementById('root')!)
  const { act, createElement: h } = React
  return {
    card: () => dom.window.document.querySelector<HTMLElement>('.entry-stage'),
    dom, act, timeoutMs: APPEARANCE_PENDING_TIMEOUT_MS,
    render: (session: Partial<AuthSessionContextValue>, props: { error?: boolean; onRetry?: () => void } = {}) =>
      act(async () => root.render(h(QueryClientProvider, { client: queryClient },
        h(AuthSessionContext.Provider, { value: session as AuthSessionContextValue },
          h(EntryStageProvider, null, h(AppearancePending, props)))))),
    wait: async (duration = ENTRY_STAGE_SLOW_MS) => {
      const until = now + duration
      const due = timers.filter((timer) => timer.at <= until).sort((left, right) => left.at - right.at)
      now = until
      for (const timer of due) {
        timers = timers.filter((candidate) => candidate !== timer)
        await act(async () => timer.callback())
      }
    },
    close: async () => {
      await act(async () => root.unmount())
      queryClient.clear()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      dom.window.close()
    },
  }
}

test('the tenant offers sign-in only after restoration times out, with no progress indicator', async () => {
  const page = await pendingDocument('acme.nessie.example', ORGANISATION)
  try {
    await page.render({})
    const card = page.card()
    assert.ok(card, 'the appearance boundary holds the one waiting card')
    assert.ok(card.querySelector('.team-opening__message.team-opening__pending'), 'and says nothing in words')
    assert.doesNotMatch(card.textContent ?? '', /Opening your team|Sign in/)
    assert.equal(card.querySelector('button'), null, 'an ordinary wait shows no button')
    await page.wait()
    assert.ok(card.querySelector('.team-opening__progress'))
    assert.equal(card.querySelector('button'), null)
    await page.wait(page.timeoutMs - 8_000)
    assert.equal(page.dom.window.document.querySelector('button')?.textContent, 'Sign in')
    assert.equal(page.dom.window.document.querySelector('.team-opening__progress'), null)
  } finally { await page.close() }
})

test('an arriving entry retries through its owner without abandoning its proof', async () => {
  const page = await pendingDocument('acme.nessie.example', ORGANISATION)
  try {
    let retries = 0
    const retry = async () => { retries += 1 }
    await page.render({ incomingEntry: { retry, isPending: () => true } })
    await page.wait()
    assert.equal(page.card()?.querySelector('button')?.textContent, 'Try again')
    await page.act(async () => page.card()?.querySelector('button')?.click())
    assert.equal(retries, 1, 'the owner retries the same entry rather than reloading')
    await page.wait(page.timeoutMs)
    await page.act(async () => page.dom.window.document.querySelector<HTMLButtonElement>('main.team-opening button')?.click())
    assert.equal(retries, 2, 'the timeout refusal uses the same owner')
    // Once it has been refused the door is the way in.
    await page.render({ incomingEntry: { retry: async () => undefined, isPending: () => false } })
    await page.wait()
    assert.equal(page.dom.window.document.querySelector('main.team-opening button')?.textContent, 'Sign in')
  } finally { await page.close() }
})

test('off a tenant address a pending check shows progress and a failed check offers a retry', async () => {
  const page = await pendingDocument('nessie.example', { kind: null, signInOrigin: null })
  try {
    await page.render({})
    await page.wait()
    assert.equal(page.card()?.querySelector('button'), null)

    let retried = 0
    await page.render({}, { error: true, onRetry: () => { retried += 1 } })
    const refusal = page.dom.window.document.querySelector('main.team-opening')
    assert.ok(refusal, 'the refusal is a page, not a wait')
    assert.ok(refusal.querySelector('[role="alert"]'))
    const retry = refusal.querySelector('button')
    assert.equal(retry?.textContent, 'Try again')
    retry?.dispatchEvent(new page.dom.window.MouseEvent('click', { bubbles: true }))
    assert.equal(retried, 1)
  } finally { await page.close() }
})

test('an unanswered startup becomes a refusal after the deadline without abandoning an arriving entry', async () => {
  for (const arriving of [false, true]) {
    const page = await pendingDocument('acme.nessie.example', ORGANISATION)
    try {
      await page.render({ incomingEntry: { retry: async () => undefined, isPending: () => arriving } })
      await page.wait(page.timeoutMs)
      const refusal = page.dom.window.document.querySelector('main.team-opening')
      assert.ok(refusal)
      assert.match(refusal.textContent ?? '', /Your access could not be checked right now/)
      const actions = [...refusal.querySelectorAll('button')].map(button => button.textContent)
      assert.deepEqual(actions, arriving ? ['Try again'] : ['Sign in', 'Try again'])
    } finally { await page.close() }
  }
})


test('shared browser and native shell startups can explicitly sign in, without abandoning an incoming handoff', async () => {
  for (const nativeShell of [false, true]) {
    const page = await pendingDocument('nessie.example', { kind: null, signInOrigin: null })
    const nativeWindow = page.dom.window as typeof page.dom.window & {
      ReactNativeWebView?: { postMessage: (data: string) => void }
    }
    if (nativeShell) nativeWindow.ReactNativeWebView = { postMessage: () => undefined }
    let restarted = 0
    const restartSignIn = async () => { restarted += 1 }
    try {
      await page.render({ startupSettled: false, restartSignIn,
        incomingEntry: { retry: async () => undefined, isPending: () => true } })
      await page.wait()
      assert.equal(page.card()?.querySelector('button')?.textContent, 'Try again')
      await page.render({ startupSettled: false, restartSignIn })
      await page.wait(1_000)
      assert.equal(page.card()?.querySelector('button'), null)
      await page.wait(page.timeoutMs)
      const buttons = [...page.dom.window.document.querySelectorAll('button')].map(button => button.textContent)
      assert.deepEqual(buttons, ['Sign in', 'Try again'], `nativeShell=${nativeShell}`)
      const signIn = page.dom.window.document.querySelector('button')
      signIn?.dispatchEvent(new page.dom.window.MouseEvent('click', { bubbles: true }))
      assert.equal(restarted, 1)
      await page.render({ startupSettled: true, restartSignIn })
      assert.equal(page.dom.window.document.querySelector('button')?.textContent, 'Try again')
    } finally {
      delete nativeWindow.ReactNativeWebView
      await page.close()
    }
  }
})
