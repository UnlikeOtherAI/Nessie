import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'

import { ExecutorPromotionDialog } from '../src/components/features/executors/ExecutorReviewDialogs'
import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { installTestGlobals } from './support/install-test-globals'
import { openOverlayIn } from './support/overlay-host'

/** Applying a reviewed draft asks for the check this person's sign-in has: a password, or an emailed code. */

const promotionId = '11111111-1111-4111-8111-111111111111'
const challengeId = '22222222-2222-4222-8222-222222222222'
const base = `/api/v1/executors/executor-workspace-promotions/${promotionId}`

const openDialog = async (t: TestContext, verificationMethod: 'password' | 'sso_code' | 'unavailable') => {
  const { window } = new JSDOM('<main></main>', { pretendToBeVisual: true, url: 'http://localhost/' })
  const restore = installTestGlobals({
    window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true, HTMLElement: window.HTMLElement,
    Element: window.Element, Node: window.Node, navigator: window.navigator,
  })
  const root = createRoot(window.document.querySelector('main')!)
  const client = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity, retry: false }, queries: { gcTime: Infinity, retry: false } },
  })
  t.after(async () => {
    await act(async () => root.unmount())
    client.clear()
    retireTeamContent()
    restore()
    window.close()
  })
  await initializeLocalization()
  await i18n.changeLanguage('en-GB')
  activateTeamContent({
    apiOrigin: 'http://localhost', organizationId: 'org-1', teamId: 'team-1', userId: 'user-1',
  })
  const posts: Array<{ body: unknown; path: string }> = []
  const api = {
    get: async () => ({
      changeCount: 2, executorId: '33333333-3333-4333-8333-333333333333',
      expiresAt: new Date(Date.now() + 60_000).toISOString(), manifestDigest: `sha256:${'a'.repeat(64)}`,
      promotionId, requiresFreshVerification: true, runId: '44444444-4444-4444-8444-444444444444',
      status: 'pending', verificationMethod,
    }),
    post: async (path: string, body: unknown) => {
      posts.push({ body, path })
      return path.endsWith('/verification')
        ? { challengeId, expiresAt: new Date(Date.now() + 60_000).toISOString(), twoFactorRequired: false } : {}
    },
  } as unknown as ApiClient
  let closed = 0
  const settle = () => new Promise((resolve) => setTimeout(resolve, 25))
  await act(async () => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <AuthSessionContext.Provider value={{ token: null } as unknown as AuthSessionContextValue}>
            <ApiClientProvider client={api}>
              <ExecutorPromotionDialog
                confirmationToken="token" onClose={() => { closed += 1 }} open promotionId={promotionId}
              />
            </ApiClientProvider>
          </AuthSessionContext.Provider>
        </QueryClientProvider>
      </I18nextProvider>,
    )
    await settle()
  })
  const panel = () => openOverlayIn(window.document)
  const confirmButton = () => panel().querySelector<HTMLButtonElement>('[data-nessie-private="human-approval"]')!
  const type = (selector: string, value: string) => act(async () => {
    const input = panel().querySelector<HTMLInputElement>(selector)!
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  const press = (target: HTMLElement) => act(async () => {
    target.click()
    await settle()
  })
  return { closed: () => closed, confirmButton, panel, posts, press, type }
}

test('a person with no password applies the draft with a code sent to their sign-in email', async (t) => {
  const dialog = await openDialog(t, 'sso_code')
  assert.equal(dialog.panel().querySelector('input[type="password"]'), null)
  assert.equal(dialog.confirmButton().textContent, 'Send code to approve')

  await dialog.press(dialog.confirmButton())
  assert.deepEqual(dialog.posts, [{ body: { confirmationToken: 'token' }, path: `${base}/verification` }])
  assert.equal(dialog.closed(), 0, 'asking for the code does not close the review')
  assert.equal(dialog.confirmButton().textContent, 'Confirm promotion')
  assert.equal(dialog.confirmButton().disabled, true, 'nothing to confirm with yet')

  await dialog.type('input[autocomplete="one-time-code"]', '123456')
  await dialog.press(dialog.confirmButton())
  assert.deepEqual(dialog.posts[1], {
    body: { confirmationToken: 'token', ssoVerification: { challengeId, code: '123456' } }, path: `${base}/confirm`,
  })
  assert.equal(dialog.closed(), 1)
})

test('a password account still confirms with its password', async (t) => {
  const dialog = await openDialog(t, 'password')
  await dialog.type('input[type="password"]', 'their password')
  await dialog.press(dialog.confirmButton())
  assert.deepEqual(dialog.posts, [{
    body: { confirmationToken: 'token', currentPassword: 'their password' }, path: `${base}/confirm`,
  }])
  assert.equal(dialog.closed(), 1)
})

test('a sign-in with no check to offer says so and cannot confirm', async (t) => {
  const dialog = await openDialog(t, 'unavailable')
  assert.equal(dialog.panel().querySelector('input'), null)
  assert.equal(dialog.confirmButton().disabled, true)
  assert.match(dialog.panel().textContent ?? '', /does not yet support the extra identity check/)
})
