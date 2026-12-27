import { ApiClientProvider, ApiClientError, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import i18n, { initializeLocalization } from '../../src/i18n/i18n'
import { PersonalChatgptSection } from '../../src/components/features/local-inference/PersonalChatgptSection'
import type { LocalInferenceHost } from '../../src/facades/local-inference/hooks'
import { activateTeamContent } from '../../src/lib/team-content-context'
import '../../src/styles.css'

const params = new URLSearchParams(location.search)
let modelFailure = params.has('model-error')
const refusal = params.get('model-error')
const holdRefresh = refusal === 'conflict' || refusal === 'changed'
let failRefresh = params.has('fail-refresh')
let finishRefresh: (() => void) | undefined
const refresh = new Promise<void>(resolve => { finishRefresh = resolve })
const computerId = '00000000-0000-4000-8000-0000000000c1'
const host: LocalInferenceHost = { role: 'chatgpt', displayLabel: 'ChatGPT OR Main',
  personalProfileId: '11111111-1111-4111-8111-111111111111', personalTeamId: 'team-design',
  availability: 'online', executorId: computerId, id: '00000000-0000-4000-8000-0000000000f2',
  lastSeenAt: new Date().toISOString(), paused: false, status: 'active', transport: 'executor', modelChoice: null,
  models: ['sol', 'terra', 'luna'].map((model, index) => ({
    name: 'chatgpt:opaque-profile:gpt-6.1-' + model,
    displayName: 'GPT-6.1 ' + model[0]!.toUpperCase() + model.slice(1),
    manifestDigest: ['d', 'e', 'f'][index]!.repeat(64),
  })),
}
const calls: Array<{ body?: unknown; method: string; path: string }> = []
Object.assign(window, { localOllamaFixtureCalls: calls })
const unexpected = async (): Promise<never> => { throw new Error('Unexpected fixture API call') }
const api = { delete: unexpected, patch: unexpected, post: unexpected,
  get: async (path: string) => {
    calls.push({ method: 'GET', path })
    if (path === '/api/v1/inference/local/hosts') {
      if (holdRefresh && !modelFailure) {
        Object.assign(window, { chatgptFixtureStage: 'refresh' })
        await refresh
        if (failRefresh) {
          failRefresh = false
          throw new ApiClientError('Fixture unavailable', 'UNAVAILABLE', 503)
        }
      }
      return { chatgptAvailable: true, hosts: [{ ...host }] }
    }
    if (path === '/api/v1/executors') return [{ id: computerId, label: 'Study Mac', status: 'online',
      scope: { kind: 'private', organizationId: '00000000-0000-4000-8000-000000000001' },
      profiles: ['coding_session'], authorizationRevision: 1, viewerAccess: { kind: 'owner' },
      createdAt: '2026-11-11T00:00:00.000Z', updatedAt: '2026-11-11T00:00:00.000Z' }]
    throw new Error('Unexpected GET ' + path)
  },
  put: async (path: string, body: unknown) => {
    calls.push({ method: 'PUT', path, body })
    if (!path.endsWith('/chatgpt-model')) throw new Error('Unexpected PUT ' + path)
    if (modelFailure) {
      modelFailure = false
      if (holdRefresh) {
        const next = host.models[0]!
        host.modelChoice = { revision: 3, modelName: next.name, manifestDigest: next.manifestDigest,
          displayName: next.displayName! }
        if (refusal === 'changed') host.models = host.models.slice(0, 2)
        throw new ApiClientError('Fixture changed', refusal === 'conflict' ? 'CHOICE_CONFLICT' : 'MODEL_CHANGED', 409)
      }
      throw new ApiClientError('Fixture busy', 'CONNECTION_BUSY', 409)
    }
    const input = body as { expectedRevision: number; modelName: string; manifestDigest: string }
    host.modelChoice = { revision: input.expectedRevision + 1, modelName: input.modelName,
      manifestDigest: input.manifestDigest,
      displayName: host.models.find(model => model.name === input.modelName)?.displayName ?? input.modelName }
    return host.modelChoice
  },
} as unknown as ApiClient
Object.assign(window, { chatgptFixtureStage: 'localization' })
await initializeLocalization()
Object.assign(window, { chatgptFixtureStage: 'render' })
if (params.get('locale')) await i18n.changeLanguage(params.get('locale')!)
activateTeamContent({ apiOrigin: 'https://fixture.test', userId: 'fixture-owner',
  organizationId: 'fixture-org', teamId: 'team-design' })
const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={cache}>
  <ApiClientProvider client={api}><MemoryRouter>
    <main className="mx-auto max-w-4xl p-5 text-[color:var(--tx)]">
      <PersonalChatgptSection executorId={params.get('chatgpt-model') === 'computer' ? computerId : undefined} />
      {holdRefresh ? <button type="button" className="admin-button admin-button-secondary"
        onClick={() => finishRefresh?.()}>Finish mock refresh</button> : null}
    </main>
  </MemoryRouter></ApiClientProvider>
</QueryClientProvider>)
