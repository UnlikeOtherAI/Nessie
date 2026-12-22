import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { MemoryRouter } from 'react-router-dom'
import type { MeResponse } from '@nessie/schemas'

import { LocalBackProvider } from '../src/navigation/LocalBackContext'
import { SessionDebugPage } from '../src/pages/admin/SessionDebugPage'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { installTestGlobals } from './support/install-test-globals'

const session = {
  readCurrentAccountSlot: () => null,
  me: {
    auth: { providerId: 'uoa', providerType: 'uoa' },
    context: {
      organizationId: '79000000-0000-4000-8000-000000000001',
      teamId: '79000000-0000-4000-8000-000000000003',
    },
    session: { sessionId: 'sess-debug-1' },
    user: { id: '79000000-0000-4000-8000-000000000004', roleIds: ['owner'], superAdmin: true },
  } as MeResponse,
} as AuthSessionContextValue

test('SessionDebugPage uses a clear action label and shows a ready state when the modal closes', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', {
    pretendToBeVisual: true,
    url: 'https://nessie.example/admin/advanced/debug',
  })
  const matchMedia = (media: string) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    matches: media.includes('min-width') || media.includes('prefers-reduced-motion'),
    media,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  })
  Object.defineProperty(dom.window, 'matchMedia', { configurable: true, value: matchMedia })
  const restore = installTestGlobals({
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    document: dom.window.document,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    localStorage: dom.window.localStorage,
    matchMedia,
    navigator: dom.window.navigator,
    window: dom.window,
  })
  const { createRoot } = await import('react-dom/client')
  const host = dom.window.document.getElementById('root')!
  const root = createRoot(host)
  const queryClient = new QueryClient()
  t.after(async () => {
    await act(async () => root.unmount())
    queryClient.clear()
    restore()
    dom.window.close()
  })

  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AuthSessionContext.Provider value={session}>
          <LocalBackProvider>
            <MemoryRouter initialEntries={['/admin/advanced/debug']}>
              <SessionDebugPage />
            </MemoryRouter>
          </LocalBackProvider>
        </AuthSessionContext.Provider>
      </QueryClientProvider>,
    )
  })

  const heading = host.querySelector('h1')
  assert.equal(heading?.textContent?.trim(), 'Session debug')

  const headerButtons = [...host.querySelectorAll('header button')].map((button) => button.textContent?.trim())
  assert.ok(headerButtons.includes('Create code'), `expected Create code in header buttons: ${headerButtons.join(', ')}`)
  assert.ok(!headerButtons.includes('Session debug'), 'header action must not repeat the page title')
  assert.ok(dom.window.document.body.querySelector('[role="dialog"]'), 'dialog opens initially')

  const cancelButton = [...dom.window.document.body.querySelectorAll('[role="dialog"] button')]
    .find((button) => button.textContent?.trim() === 'Cancel') as HTMLButtonElement | undefined
  assert.ok(cancelButton, 'dialog renders a Cancel button')

  await act(async () => {
    cancelButton.click()
    await Promise.resolve()
  })

  assert.equal(dom.window.document.body.querySelector('[role="dialog"]'), null, 'dialog closes on Cancel')
  const panelBody = host.querySelector('.settings-panel-content')
  assert.ok(panelBody, 'settings panel body exists')
  assert.match(panelBody.textContent ?? '', /One-off login code/)
  assert.match(panelBody.textContent ?? '', /single-use code valid for 30 minutes/)

  const reopenButton = [...panelBody.querySelectorAll('button')]
    .find((button) => button.textContent?.trim() === 'Create code') as HTMLButtonElement | undefined
  assert.ok(reopenButton, 'closed state offers a primary Create code button')

  await act(async () => {
    reopenButton.click()
  })

  assert.ok(dom.window.document.body.querySelector('[role="dialog"]'), 'clicking the empty-state action reopens the dialog')
})
