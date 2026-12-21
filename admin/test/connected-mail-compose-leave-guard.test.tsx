import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'

import { installTestGlobals } from './support/install-test-globals.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

await initializeTestLocalization()

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/channels/inbox/mail/mailbox/acc-1/compose',
})

const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  localStorage: dom.window.localStorage,
  MouseEvent: dom.window.MouseEvent,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  requestAnimationFrame: (callback: FrameRequestCallback) =>
    setTimeout(() => callback(Date.now()), 0) as unknown as number,
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  window: dom.window,
}

const restoreAfterImport = installTestGlobals(domGlobals)
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { createMemoryRouter, Outlet, RouterProvider } = await import('react-router-dom')
const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
const { LeaveGuardProvider } = await import('../src/providers/LeaveGuardProvider.js')
const { LocalBackProvider } = await import('../src/navigation/LocalBackContext.js')
const { ConnectedMailCompose } = await import('../src/components/features/connected-mail/ConnectedMailCompose.js')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
restoreAfterImport()

const setInputValue = (input: HTMLInputElement, value: string): void => {
  const descriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')
  descriptor?.set?.call(input, value)
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}

test('ConnectedMailCompose capitalizes Cc/Bcc and guards unsaved drafts before leaving', async (t) => {
  t.after(installTestGlobals(domGlobals))
  dom.window.localStorage.clear()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const id = '11111111-1111-4111-8111-111111111111'
  const queries = new QueryClient({
    defaultOptions: { queries: { enabled: false, gcTime: Infinity, retry: false } },
  })
  const api = {
    ...createApiClient({ baseUrl: '', token: 'fixture' }),
    get: async (path: string) => {
      if (path === '/api/v1/comms/email-signature/catalog') return {
        canChoose: false, canManageOrganization: false, canManageTeam: false,
        templates: [], images: [], signatureId: null,
      }
      if (path === '/api/v1/comms/email-signature') return {
        template: { bodyMarkdown: '', design: null, applyToAll: false, updatedAt: null },
        fields: [], canManage: false, coverage: null,
      }
      return []
    },
  }
  const session = { token: 'fixture', me: { context: { organizationId: id }, user: { id } } } as never

  const composeElement = h(ConnectedMailCompose, {
    account: {
      id,
      address: 'business@example.test',
      source: 'mailbox',
      label: 'Business email',
      scope: 'team',
      status: 'active',
      canRead: true,
      canCompose: true,
      canSend: true,
    },
    address: { accountId: id, source: 'mailbox' },
    onSent: () => undefined,
  })

  const router = createMemoryRouter(
    [{
      element: h(LeaveGuardProvider, null, h(Outlet)),
      children: [
        {
          path: '/channels/inbox/mail/mailbox/:accountId/compose',
          element: h(LocalBackProvider, null, composeElement),
        },
        { path: '/channels/inbox', element: h('div', { 'data-testid': 'inbox-destination' }, 'Inbox') },
      ],
    }],
    { initialEntries: [`/channels/inbox/mail/mailbox/${id}/compose`] },
  )

  try {
    await act(async () => {
      root.render(
        h(QueryClientProvider, { client: queries },
          h(AuthSessionContext.Provider, { value: session },
            h(ApiClientProvider, { client: api }, h(RouterProvider, { router })))),
      )
    })

    // Both Cc and Bcc labels are capitalized consistently.
    const labels = [...dom.window.document.querySelectorAll('label.email-composer-label')]
      .map((node) => node.textContent?.replace(/\s*\*\s*$/, '').trim())
    assert.ok(labels.includes('Cc'), `expected capitalized Cc label, saw ${JSON.stringify(labels)}`)
    assert.ok(labels.includes('Bcc'), `expected capitalized Bcc label, saw ${JSON.stringify(labels)}`)

    // Typing a subject marks the composer dirty and blocks navigation with a confirm dialog.
    const subjectLabel = [...dom.window.document.querySelectorAll<HTMLLabelElement>('label.email-composer-label')]
      .find((node) => node.textContent?.trim() === 'Subject')
    assert.ok(subjectLabel?.htmlFor)
    const subjectInput = dom.window.document.getElementById(subjectLabel.htmlFor) as HTMLInputElement | null
    assert.ok(subjectInput)

    await act(async () => { setInputValue(subjectInput, 'Quarterly update') })
    assert.equal(subjectInput.value, 'Quarterly update')

    await act(async () => { await router.navigate('/channels/inbox') })
    assert.equal(router.state.location.pathname, `/channels/inbox/mail/mailbox/${id}/compose`)

    const stayButton = dom.window.document.querySelector<HTMLButtonElement>('[data-testid="confirm-dialog-cancel"]')
    const discardButton = dom.window.document.querySelector<HTMLButtonElement>('[data-testid="confirm-dialog-confirm"]')
    assert.ok(stayButton, 'leave confirmation dialog must open when navigating away from a dirty draft')
    assert.ok(discardButton)
    assert.equal(stayButton.textContent, 'Keep editing')
    assert.equal(discardButton.textContent, 'Discard draft')

    // Choosing Keep editing stays on compose with the draft intact.
    await act(async () => { stayButton.click() })
    assert.equal(router.state.location.pathname, `/channels/inbox/mail/mailbox/${id}/compose`)
    assert.equal(subjectInput.value, 'Quarterly update')

    // Attempting to leave again and choosing Discard draft clears the draft and completes navigation.
    await act(async () => { await router.navigate('/channels/inbox') })
    const confirmDiscard = dom.window.document.querySelector<HTMLButtonElement>(
      '[data-testid="confirm-dialog-confirm"]',
    )
    assert.ok(confirmDiscard)
    await act(async () => { confirmDiscard.click() })

    assert.equal(router.state.location.pathname, '/channels/inbox')
    assert.ok(dom.window.document.querySelector('[data-testid="inbox-destination"]'))
  } finally {
    await act(async () => root.unmount())
    await new Promise((resolve) => setTimeout(resolve, 20))
    queries.clear()
    dom.window.localStorage.clear()
    container.remove()
  }
})
