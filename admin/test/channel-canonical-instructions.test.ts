import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AgentDocumentsResponse } from '@nessie/schemas'
import { ChannelAgentPanel } from '../src/components/features/channels/panels/ChannelAgentPanel'
import { AuthSessionProvider } from '../src/providers/AuthSessionProvider'
import type { AgentRecord } from '../src/lib/api-client'
import { agentKeys } from '../src/facades/agents/keys'
import { catalogText } from './support/localization-assertions'

const agent = { id: '87000000-0000-4000-8000-000000000001', name: 'Researcher', role: 'Research',
  visibility: 'team', systemManaged: false, systemPrompt: 'Retired private inline instructions',
  status: 'idle', todosEnabled: false, channelIds: [] } as unknown as AgentRecord
const api = { get: async () => null, delete: async () => null, post: async () => null,
  put: async () => null, patch: async () => null } as unknown as ApiClient
const core = (text: string) => ({ space: { canRead: true, id: '87000000-0000-4000-8000-000000000002', name: 'Researcher — Documents' },
  coreDocuments: [{ role: 'identity', markdown: text }] }) as unknown as AgentDocumentsResponse
const render = (cache: QueryClient, record = agent) => renderToStaticMarkup(createElement(QueryClientProvider,
  { client: cache }, createElement(AuthSessionProvider, null, createElement(ApiClientProvider, { client: api },
    createElement(MemoryRouter, null, createElement(ChannelAgentPanel, { activeChannel: null,
      agent: record, currentUserId: 'reader', isPersonalAssistantConversation: false,
      personalAssistantPresences: [] }))))))
const withCache = (run: (cache: QueryClient) => void) => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  try { run(cache) } finally { cache.clear() }
}

test('the channel card follows the published canonical identity after a save, never the retired inline field', () =>
  withCache(cache => {
    cache.setQueryData(agentKeys.documents(agent.id), core('Coordinate verified research.'))
    assert.match(render(cache), /Coordinate verified research\./)
    cache.setQueryData(agentKeys.documents(agent.id), core('Use the updated shared research workflow.'))
    const html = render(cache)
    assert.match(html, /Use the updated shared research workflow\./)
    assert.doesNotMatch(html, /Coordinate verified research|Retired private inline instructions/)
  }))

test('a refused or failed canonical read cannot expose retained private or inline instructions', () => withCache(cache => {
  cache.setQueryData(agentKeys.documents(agent.id), { space: { canRead: false } })
  const denied = render(cache)
  assert.ok(denied.includes(catalogText('agentPage', 'instructions.noDocumentAccess')))
  assert.doesNotMatch(denied, /Retired private inline instructions/)
  cache.setQueryData(agentKeys.documents(agent.id), core('Previously authorized private text'))
  cache.getQueryCache().find({ queryKey: agentKeys.documents(agent.id) })!.setState({
    status: 'error', error: new Error('Read refused'), fetchStatus: 'idle' })
  const failed = render(cache)
  assert.ok(failed.includes(catalogText('agentPage', 'instructions.loadError')))
  assert.doesNotMatch(failed, /Previously authorized private text|Retired private inline instructions/)
}))

test('a loading ordinary card never reports empty instructions, while built-ins retain their code-owned projection', () =>
  withCache(cache => {
    const loading = render(cache)
    assert.ok(loading.includes(catalogText('common', 'loading')))
    assert.doesNotMatch(loading, /Retired private inline instructions/)
    const builtin = render(cache, { ...agent, systemManaged: true, systemPrompt: 'Code-owned blueprint instructions' })
    assert.match(builtin, /Code-owned blueprint instructions/)
  }))
