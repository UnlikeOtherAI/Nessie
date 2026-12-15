import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import { PersonalChatgptSection } from '../src/components/features/local-inference/PersonalChatgptSection.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { localInferenceKeys } from '../src/facades/local-inference/keys.js'
import { executorKeys } from '../src/facades/executors/keys.js'
import { activateTeamContent, readTeamContentContext } from '../src/lib/team-content-context.js'

/**
 * Connected accounts › AI plans must not send a person to connect ChatGPT on a
 * computer where the deployment refuses it: the server says
 * which, and the section follows it.
 */

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()

const unexpected = async (): Promise<never> => { throw new Error('unexpected API call') }
const apiClient = {
  delete: unexpected, get: unexpected, patch: unexpected, post: unexpected, put: unexpected,
} as ApiClient

const render = (chatgptAvailable: boolean): string => {
  activateTeamContent({ apiOrigin: 'https://fixture.test', userId: 'fixture-owner',
    organizationId: 'fixture-org', teamId: 'fixture-team' })
  const queryClient = new QueryClient()
  queryClient.setQueryData(localInferenceKeys.hostsInContext(readTeamContentContext().generation),
    { chatgptAvailable, hosts: [], meta: { total: 0 } })
  queryClient.setQueryData(executorKeys.all, [])
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/settings/accounts'] },
    createElement(QueryClientProvider, { client: queryClient },
      createElement(ApiClientProvider, { client: apiClient }, createElement(PersonalChatgptSection)))))
}

test('a deployment that cannot connect ChatGPT says so instead of asking for a computer', () => {
  const html = render(false)
  assert.match(html, /ChatGPT plans can’t be connected to this Nessie service\./)
  assert.doesNotMatch(html, /Add a ChatGPT plan in Nessie Computer/)
  assert.doesNotMatch(html, /Open computer/)
  assert.doesNotMatch(html, /Nessie adds no inference fee/)
})

test('a deployment that can connect ChatGPT keeps the setup doorway', () => {
  const html = render(true)
  assert.match(html, /Add a ChatGPT plan in Nessie Computer on one of your computers, under AI/)
  assert.match(html, /Open computer/)
  assert.doesNotMatch(html, /can’t be connected to this Nessie service/)
})

test('the refusal follows the selected language', async () => {
  await i18n.changeLanguage('cs')
  try {
    assert.match(render(false), /Plány ChatGPT nelze k této službě Nessie připojit\./)
  } finally {
    await i18n.changeLanguage('en-GB')
  }
})
