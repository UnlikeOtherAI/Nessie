import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import i18n from '../src/i18n/i18n'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { DomainSettings } from '../src/pages/admin/EnterprisePage'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { installTestGlobals } from './support/install-test-globals'

const mountDomainSettings = async (t: TestContext, apiError: Error) => {
  const dom = new JSDOM('<main></main>', { url: 'http://localhost/' })
  const { window } = dom
  const restore = installTestGlobals({
    window,
    document: window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    navigator: window.navigator,
  })
  const host = window.document.querySelector('main')!
  const root = createRoot(host)
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  })
  t.after(async () => {
    await act(async () => root.unmount())
    client.clear()
    retireTeamContent()
    restore()
    window.close()
  })

  activateTeamContent({
    apiOrigin: 'http://localhost',
    userId: 'user-1',
    organizationId: 'org-1',
    teamId: 'team-1',
  })

  const api = {
    get: async () => {
      throw apiError
    },
  } as unknown as ApiClient

  const session = {
    me: { context: { teamId: 'team-1' }, session: { sessionId: 'session-1' } },
  } as unknown as AuthSessionContextValue

  await act(async () => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <AuthSessionContext.Provider value={session}>
            <ApiClientProvider client={api}>
              <DomainSettings />
            </ApiClientProvider>
          </AuthSessionContext.Provider>
        </QueryClientProvider>
      </I18nextProvider>,
    )
    await new Promise((resolve) => setTimeout(resolve, 25))
  })

  return { host }
}

test('EnterprisePage renders a calm informational notice without Retry when custom domains are unconfigured', async (t) => {
  const { host } = await mountDomainSettings(
    t,
    new ApiClientError('The custom domain service has not been configured.', 'CUSTOM_DOMAINS_UNAVAILABLE', 503),
  )

  const status = host.querySelector('[role="status"]')
  assert.ok(status, 'renders informational status text')
  assert.equal(status.textContent, i18n.t('enterprise.unavailable', { ns: 'settings' }))
  assert.equal((host.textContent ?? '').includes(i18n.t('enterprise.retry', { ns: 'settings' })), false)
  const retryButton = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === i18n.t('retry', { ns: 'common' }),
  )
  assert.equal(retryButton, undefined, 'does not render a Retry button for an unconfigured deployment feature')
})

test('EnterprisePage keeps the error state with Retry for transient custom-domain failures', async (t) => {
  const { host } = await mountDomainSettings(
    t,
    new ApiClientError('Internal error', 'INTERNAL_ERROR', 500),
  )

  assert.equal((host.textContent ?? '').includes(i18n.t('enterprise.retry', { ns: 'settings' })), true)
  const retryButton = [...host.querySelectorAll('button')].find(
    (button) => button.textContent === i18n.t('retry', { ns: 'common' }),
  )
  assert.ok(retryButton, 'renders a Retry button for transient request failures')
})
