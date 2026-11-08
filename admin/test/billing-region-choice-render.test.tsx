import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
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

const render = (seed: (client: QueryClient) => void, title?: string, session: object = me): string => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  seed(client)
  try {
    return renderToStaticMarkup(createElement(I18nextProvider, { i18n },
      createElement(QueryClientProvider, { client },
        createElement(AuthSessionContext.Provider, { value: { me: session } as unknown as AuthSessionContextValue },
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
    { canManageBilling: true, canReadTeamUsage: false, canReadStatement: false }), 'Billing region')
  assert.equal(markup, '')
})

test('a capability with its scope waits for the region, then shows one button per region', () => {
  const capability = { canManageBilling: true, canReadTeamUsage: false, canReadStatement: false, scope }
  assert.match(render((client) => client.setQueryData(billingCapabilityKey(sessionScope), capability)),
    /Loading the billing region…/)
  const markup = render((client) => {
    client.setQueryData(billingCapabilityKey(sessionScope), capability)
    client.setQueryData(billingRegionKey(scope), { region: null, currency: null, suggested_region: 'UK',
      suggested_currency: 'GBP', can_set: true })
  })
  for (const label of ['Bill in pounds (GBP)', 'Bill in US dollars (USD)', 'Bill in euros (EUR)']) {
    assert.ok(markup.includes(label), label)
  }
  assert.match(markup, /This can’t be changed later\./)
  assert.match(markup, /Credits, phone numbers and texts are charged in this currency\./)
  assert.doesNotMatch(markup, />Save</)
})

test('a region already set is no section at all; the page names its currency beside the balance', () => {
  const markup = render((client) => {
    client.setQueryData(billingCapabilityKey(sessionScope), { canManageBilling: true,
      canReadTeamUsage: false, canReadStatement: false, scope })
    client.setQueryData(billingRegionKey(scope), { region: 'EUROPE', currency: 'EUR', suggested_region: 'EUROPE',
      suggested_currency: 'EUR', can_set: false })
  }, 'Billing region')
  assert.equal(markup, '')
})

/** The region an organisation's choice leads with, for UOA's suggestion and the country `/api/auth/me` saw. */
const prefilled = (suggested: 'UK' | 'US' | 'EUROPE', from: 'billing_country' | null,
  detectedCountry: string): string | undefined => {
  const markup = render((client) => {
    client.setQueryData(billingCapabilityKey(sessionScope), { canManageBilling: true,
      canReadTeamUsage: false, canReadStatement: false, scope })
    client.setQueryData(billingRegionKey(scope), { region: null, currency: null, suggested_region: suggested,
      suggested_currency: { UK: 'GBP', US: 'USD', EUROPE: 'EUR' }[suggested], suggested_from: from, can_set: true })
  }, 'Billing region', { ...me, detectedCountry })
  const primary = new JSDOM(markup).window.document.querySelector('button.admin-button-primary')?.textContent
  const regions: Record<string, string> = { 'Bill in pounds (GBP)': 'UK', 'Bill in US dollars (USD)': 'US',
    'Bill in euros (EUR)': 'EUROPE' }
  return regions[primary ?? '']
}

test('an organisation leads with the detected region, as creation does', () => {
  // UOA's US with no billing country is its default, so the person's own country decides: the production case.
  assert.equal(prefilled('US', null, 'GB'), 'UK')
  assert.equal(prefilled('US', null, 'CZ'), 'EUROPE')
  assert.equal(prefilled('US', null, 'JP'), 'US')
  // A suggestion from the organisation's billing country wins, whatever region it names.
  assert.equal(prefilled('US', 'billing_country', 'GB'), 'US')
  assert.equal(prefilled('EUROPE', 'billing_country', 'GB'), 'EUROPE')
  assert.equal(prefilled('UK', 'billing_country', 'CZ'), 'UK')
})
