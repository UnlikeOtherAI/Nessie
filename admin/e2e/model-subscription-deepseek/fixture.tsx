import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AccountRecord } from '@nessie/schemas'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { ModelCombobox } from '../../src/components/features/agents/designer/ModelCombobox'
import { AiPlanAccountControls } from '../../src/pages/settings/connections/AiPlanAccountControls'
import { useAccounts } from '../../src/facades/accounts/hooks'
import { useModelSubscriptions, type ModelSubscription } from '../../src/facades/subscriptions/hooks'
import { ModelSubscriptionSection } from '../../src/pages/settings/connections/ModelSubscriptionSection'
import { ProjectToolConnections } from '../../src/pages/settings/connections/ProjectToolConnections'
import '../../src/styles.css'
import { initializeLocalization } from '../../src/i18n/i18n'

/**
 * The verbatim `/api/v1/inference/model-subscriptions/providers` payload, which the route
 * builds from `listSubscriptionAdapters()`. DeepSeek is checked as the fifth
 * entry beside the four that already shipped, not on a page of its own: the
 * failure this fixture guards against is an adapter that registers but never
 * reaches the connections page a person actually opens.
 */
const providers = [
  {
    authStrategy: 'api_key' as const,
    displayName: 'DeepSeek API',
    key: 'deepseek',
    models: [],
    termsNote:
      'Runs against your own DeepSeek API balance, including topped-up or granted balance, not your organisation’s Ledger credits. Nessie stores the key securely so your agents can use it while you are away.',
  },
  {
    authStrategy: 'api_key' as const,
    displayName: 'GLM Coding Plan',
    key: 'glm',
    models: [],
    termsNote:
      'Runs on your own GLM coding plan and counts against your personal usage limits, not your organisation’s credits. Nessie stores the key so your agents can use it while you are away.',
  },
  {
    authStrategy: 'oauth_device' as const,
    displayName: 'Grok (SuperGrok)',
    key: 'grok',
    models: [],
    termsNote:
      'Signs in to your own xAI account and runs against your SuperGrok plan’s limits, not your organisation’s credits. xAI may show “Grok Build” on the consent screen, because Nessie uses xAI’s shared sign-in app. Your account needs an eligible subscription.',
  },
  {
    authStrategy: 'api_key' as const,
    displayName: 'Kimi for Coding',
    key: 'kimi',
    models: [],
    termsNote:
      'Runs on your own Kimi for Coding plan and counts against your personal usage limits, not your organisation’s credits. Nessie stores the key so your agents can use it while you are away.',
  },
  {
    authStrategy: 'oauth_device' as const,
    displayName: 'ChatGPT Codex',
    key: 'openai_codex',
    models: [],
    termsNote:
      'Signs in to your own ChatGPT account and runs against your plan’s limits, not your organisation’s credits. Nessie keeps its own sign-in, separate from the Codex CLI, so the two never sign each other out. Check that your plan permits use from other tools.',
  },
]

const kimiModels = [
  { model: 'kimi-for-coding', displayName: 'kimi-for-coding', availability: 'listed' as const },
  { model: 'retired-model-with-dashes', displayName: 'retired-model-with-dashes', availability: 'listed' as const },
]
const refreshedModels = [
  { model: 'kimi-for-coding', displayName: 'Provider Coding Update', availability: 'listed' as const,
    contextWindowTokens: 1048576 },
  { model: 'future-model-with-dashes', displayName: 'future-model-with-dashes', availability: 'listed' as const },
]
const kimiId = '00000000-0000-4000-8000-000000000002'
let refreshCount = 0
const account = (): ModelSubscription => ({
  id: kimiId, provider: 'kimi', displayName: 'Kimi for Coding', accountLabel: null,
  createdAt: '2026-09-30T00:00:00.000Z', lastUsedAt: null, healthDetail: null,
  healthReason: 'ok', status: 'active', source: 'live', error: null,
  models: refreshCount > 0 ? refreshedModels : kimiModels,
})
const params = new URLSearchParams(window.location.search)
const accountTab = params.get('accountTab')
const reads = { accounts: 0, providers: 0 }
Object.assign(window, { personalAccountReads: reads })
const read = (source: keyof typeof reads) => {
  reads[source]++
  if (params.get('fail') === source && reads[source] === 1) throw new Error('Read refused.')
}
const connectedAccount = (tickets: boolean): AccountRecord => ({
  actions: [], agents: { canManage: false, count: 0, rule: tickets ? 'not_used' : 'assigned_agents' },
  capabilities: [], connectedAt: '2026-09-28T09:00:00.000Z', detail: null, integration: null,
  id: tickets ? 'tickets:demo' : 'ai-plan:demo', kind: tickets ? 'tickets' : 'ai-plan',
  label: 'Studio account', lastActiveAt: null, scope: 'person', purpose: tickets ? 'tickets' : 'ai',
  owner: { displayName: 'Alex', isViewer: true, kind: 'person', userId: 'alex' },
  service: tickets ? 'jira' : 'kimi', serviceName: tickets ? 'Jira' : 'Kimi for Coding',
  status: { remedy: 'none', sentence: 'Connected.', word: 'connected' },
})
const client = {
  delete: async () => undefined,
  get: async (path: string) => {
    if (path === '/api/v1/identity/accounts?scope=me') {
      read('accounts')
      return { accounts: accountTab && !params.has('empty') ? [connectedAccount(accountTab === 'tickets')] : [] }
    }
    if (path === '/api/v1/tasks/board-sources/providers') {
      read('providers')
      return [{ provider: 'jira', methods: ['oauth'], apiKeyForm: null }]
    }
    if (path === '/api/v1/inference/model-subscriptions/providers') {
      read('providers')
      return { available: true, providers }
    }
    if (path === '/api/v1/inference/model-subscriptions') return [account()]
    throw new Error(`Unexpected GET ${path}`)
  },
  patch: async () => undefined,
  post: async (path: string) => {
    if (path.endsWith('/models/refresh')) {
      if (refreshCount > 0) throw new Error('Models could not be checked. Try again.')
      refreshCount++
      return account()
    }
    return undefined
  },
  put: async () => undefined,
} as unknown as ApiClient

type ModelOption = Parameters<typeof ModelCombobox>[0]['options'][number]

const deepseekOption: ModelOption = {
  description: 'DeepSeek-V4.1-Flash with tool calling.',
  displayName: 'DeepSeek Flash',
  model: 'deepseek-flash',
  modelSubscriptionId: '00000000-0000-4000-8000-000000000001',
  provider: 'subscription/deepseek',
  providerDisplayName: 'DeepSeek API',
  source: 'subscription',
}

const PersonalAccounts = () => {
  const query = useAccounts('me')
  const accounts = query.data?.accounts ?? []
  return accountTab === 'tickets'
    ? <ProjectToolConnections query={query} accounts={accounts} />
    : <ModelSubscriptionSection query={query} accounts={accounts} />
}

const Fixture = () => {
  const subscriptions = useModelSubscriptions()
  const models = subscriptions.data?.[0]?.models ?? []
  const [selected, setSelected] = useState<ModelOption | null>(deepseekOption)
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 p-6">
      <div>
        <h1 className="text-xl font-semibold text-[color:var(--tx1)]">Connections</h1>
        {/* No plan linked yet: the section lists the one accounts read’s AI plan rows. */}
        <PersonalAccounts />
      </div>
      <section aria-label="Linked Kimi account">
        <h2>Kimi for Coding account</h2>
        <AiPlanAccountControls onDisconnected={() => undefined} subscriptionId={kimiId} />
      </section>
      <section className="flex max-w-md flex-col gap-2">
        <h2 className="text-base font-semibold text-[color:var(--tx1)]">Agent Designer</h2>
        <label className="text-sm text-[color:var(--tx2)]" htmlFor="deepseek-agent-model">
          Personal model
        </label>
        <ModelCombobox
          emptyLabel="No models match that search"
          id="deepseek-agent-model"
          onSelect={setSelected}
          options={[deepseekOption, ...models.map((row): ModelOption => ({
            ...row, modelAvailability: row.availability,
            modelSubscriptionId: kimiId, source: 'subscription', provider: 'subscription/kimi',
            providerDisplayName: 'Kimi for Coding',
          }))]}
          placeholder="Search models…"
          value={selected}
        />
      </section>
    </main>
  )
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Fixture root is missing.')

await initializeLocalization()
createRoot(root).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ApiClientProvider client={client}>
      <MemoryRouter>
        {accountTab ? <main className="mx-auto max-w-3xl p-6"><PersonalAccounts /></main> : <Fixture />}
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
