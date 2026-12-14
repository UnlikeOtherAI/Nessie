import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'

import type { SecretRevealCopy } from '../src/components/features/secrets/secret-reveal-copy'
import { overlayHostIn } from './support/overlay-host'

/**
 * The Show and Copy control (docs/secret-management-spec.md → "Showing a
 * secret"): asked to sign in again, it opens the password dialog and comes
 * back to the same row with the value; the value hides itself after the time
 * the server set and when the window loses focus; Copy puts it on the
 * clipboard without drawing it; and the value is only ever text inside the
 * private region, never in an attribute.
 */
const VALUE = 'obviously-fake-value-6f1c'
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' })
const globals = {
  document: dom.window.document, Element: dom.window.Element, Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window), HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, navigator: dom.window.navigator,
  window: dom.window,
}
// React DOM decides at load time whether it has a browser (input events among it), so the
// globals go in before it loads and come out when this file's test ends.
const installDom = () => {
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}
const restoreImportGlobals = installDom()
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { SecretValueReveal } = await import('../src/components/features/secrets/SecretValueReveal')
restoreImportGlobals()

const copy: SecretRevealCopy = {
  copied: 'Copied', copy: 'Copy', copyFailed: 'Copy failed', copyLabel: 'Copy the password for Broadband',
  denied: 'Not yours', failed: 'Failed', hiddenValue: 'Password hidden', hide: 'Hide',
  hideLabel: 'Hide the password for Broadband', hidesItself: 'It hides again in 30 seconds.',
  rateLimited: 'Too many', show: 'Show', showLabel: 'Show the password for Broadband',
  verify: { cancel: 'Cancel', confirm: 'Show', failed: 'Did not work', intro: 'To show this password, sign in again.',
    password: 'Your password', title: 'Sign in again', unavailable: 'Cannot', wrongCode: 'Wrong code',
    wrongPassword: 'Wrong password',
    code: { authenticator: 'Authenticator', code: 'Code', describe: 'Sending', resend: 'Resend', sent: 'Sent' } },
}

test('Show asks to sign in again, comes back with the value, and the value hides itself', async (t) => {
  const restoreDom = installDom()
  t.after(() => { restoreDom(); dom.window.close() })
  const clipboard: string[] = []
  Object.defineProperty(dom.window.navigator, 'clipboard', { configurable: true,
    value: { writeText: async (text: string) => { clipboard.push(text) } } })
  let verified = false
  const posts: Array<{ body: unknown; path: string }> = []
  const api = {
    post: async (path: string, body: unknown) => {
      posts.push({ body, path })
      if (path === '/api/v1/workflows/secrets/reveal-verification') {
        verified = (body as { currentPassword?: string }).currentPassword === 'right'
        if (!verified) throw new ApiClientError('That password is not right.', 'SECRET_REVEAL_VERIFICATION_FAILED', 403)
        return { method: 'password', verifiedUntil: new Date(Date.now() + 300_000).toISOString() }
      }
      if (!verified) {
        throw new ApiClientError('Sign in again', 'SECRET_REVEAL_VERIFICATION_REQUIRED', 403, { method: 'password' })
      }
      return { hideAfterSeconds: 30, value: VALUE }
    },
  } as unknown as ApiClient
  const queryClient = new QueryClient()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  const button = (label: string) => {
    const found = [...dom.window.document.querySelectorAll('button')].find((node) => node.textContent === label
      || node.getAttribute('aria-label') === label)
    assert.ok(found, `no button "${label}"`)
    return found
  }
  const press = async (label: string) => {
    await act(async () => { button(label).dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    await settle()
  }
  const type = async (input: HTMLInputElement, text: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, text)
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  const shown = () => container.querySelector('[data-secret-shown]')?.textContent ?? null
  try {
    await act(async () => {
      root.render(h(QueryClientProvider, { client: queryClient }, h(ApiClientProvider, { client: api },
        h(SecretValueReveal, { copy, reference: 'sec_ref' }))))
    })
    assert.ok(container.querySelector('[data-nessie-private="secret-value"]'), 'the control is private DOM')

    await press('Show the password for Broadband')
    const dialog = overlayHostIn(dom.window.document)
    assert.match(dialog.textContent ?? '', /To show this password, sign in again\./u)
    assert.ok(dialog.querySelector('[data-nessie-private="human-verification"]'), 'the password field is private DOM')
    const password = dialog.querySelector('input[type="password"]') as HTMLInputElement
    await type(password, 'wrong')
    await act(async () => { (dialog.querySelector('form') as HTMLFormElement).requestSubmit() })
    await settle()
    assert.match(overlayHostIn(dom.window.document).textContent ?? '', /Wrong password/u)
    assert.equal(password.value, '', 'a refused password is cleared')
    await type(password, 'right')
    await act(async () => { (dialog.querySelector('form') as HTMLFormElement).requestSubmit() })
    await settle()
    assert.equal(shown(), VALUE, 'back on the same row, with the value')
    assert.equal(dom.window.document.querySelector('input[type="password"]'), null, 'the dialog has closed')
    // Only text inside the private region: never an attribute anywhere.
    const html = dom.window.document.documentElement.outerHTML
    assert.equal(html.split(VALUE).length - 1, 1, 'the value appears once, as text')
    assert.ok(container.querySelector('[data-nessie-private="secret-value"] [data-secret-shown]'))

    await act(async () => { dom.window.dispatchEvent(new dom.window.Event('blur')) })
    assert.equal(shown(), null, 'leaving the window hides it')

    t.mock.timers.enable({ apis: ['setTimeout'] })
    await act(async () => { button('Show the password for Broadband').dispatchEvent(new dom.window.MouseEvent('click',
      { bubbles: true })) })
    for (let step = 0; step < 5 && shown() === null; step += 1) {
      await act(async () => { t.mock.timers.tick(1); await Promise.resolve() })
    }
    assert.equal(shown(), VALUE)
    await act(async () => { t.mock.timers.tick(29_000) })
    assert.equal(shown(), VALUE, 'still shown before its time')
    await act(async () => { t.mock.timers.tick(1_001) })
    assert.equal(shown(), null, 'hidden again after thirty seconds')
    t.mock.timers.reset()

    await press('Copy the password for Broadband')
    assert.deepEqual(clipboard, [VALUE], 'Copy puts it on the clipboard')
    assert.equal(shown(), null, 'and never draws it')
    assert.equal(button('Copy the password for Broadband').textContent, 'Copied')
    assert.equal(posts.filter((post) => post.path === '/api/v1/workflows/secrets/sec_ref/reveal').length, 4,
      'every Show and Copy asks the server again; nothing is kept')
    assert.equal(queryClient.getMutationCache().getAll().some((mutation) => JSON.stringify(mutation.state.data ?? '')
      .includes(VALUE)), false, 'no mutation keeps the value')
  } finally {
    await act(async () => root.unmount())
    container.remove()
  }
})
