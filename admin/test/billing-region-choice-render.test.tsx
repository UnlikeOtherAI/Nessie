import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'

import i18n from '../src/i18n/i18n.js'
import { BillingRegionChoice } from '../src/components/features/billing/BillingRegionChoice.js'
import { billingCapabilityKey } from '../src/facades/billing/hooks.js'
import { billingRegionKey } from '../src/facades/billing/region.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'

/**
 * Credits and billing and the Add number step render the region choice while the billing capability is still
 * loading, and for a capability with no scope. Neither may throw: the region read waits for the scope, and
 * rendering its body before an answer took /admin/billing down in production.
 */

const apiClient = {
  delete: async () => ({}), get: () => new Promise(() => {}), patch: async () => ({}), post: async () => ({}),
  put: async () => ({}),
} as unknown as ApiClient
const me = { context: { organizationId: 'org', teamId: 'team' }, session: { sessionId: 'session' },
  user: { id: 'user' } }
const sessionScope = { organizationId: 'org', sessionId: 'session', teamId: 'team', userId: 'user' }
const scope = { organisationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 3, userId: 'uoa-user' }

const render = (seed: (client: QueryClient) => void, title?: string): string => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  seed(client)
  try {
    return renderToStaticMarkup(createElement(I18nextProvider, { i18n },
      createElement(QueryClientProvider, { client },
        createElement(AuthSessionContext.Provider, { value: { me } as unknown as AuthSessionContextValue },
          createElement(ApiClientProvider, { client: apiClient },
            createElement(BillingRegionChoice, { title }))))))
  } finally {
    client.clear()
  }
}

test('while the capability loads, the choice says it is loading', () => {
  const markup = render(() => {}, 'Billing region')
  assert.match(markup, /Loading the billing region…/)
  assert.match(markup, /Billing region/)
})

test('a capability with no scope renders nothing, its heading included', () => {
  const markup = render((client) => client.setQueryData(billingCapabilityKey(sessionScope),
    { canManageBilling: true, canReadStatement: false }), 'Billing region')
  assert.equal(markup, '')
})

test('a capability with its scope waits for the region, then shows the choice', () => {
  const capability = { canManageBilling: true, canReadStatement: false, scope }
  assert.match(render((client) => client.setQueryData(billingCapabilityKey(sessionScope), capability)),
    /Loading the billing region…/)
  const markup = render((client) => {
    client.setQueryData(billingCapabilityKey(sessionScope), capability)
    client.setQueryData(billingRegionKey(scope), { region: null, currency: null, suggested_region: 'UK',
      suggested_currency: 'GBP', can_set: true })
  })
  assert.match(markup, /United Kingdom · GBP/)
})
