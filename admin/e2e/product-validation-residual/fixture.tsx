import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

import { AgentModelField } from '../../src/components/features/agents/designer/AgentModelField'
import { CreateChannelDialog } from '../../src/components/shared/CreateChannelDialog'
import { TeamAddressField } from '../../src/layouts/admin-shell/TeamAddressField'
import type { AgentModelOption } from '../../src/lib/api-client'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import '../../src/styles.css'

const surface = new URLSearchParams(location.search).get('surface') ?? 'channel'
const calls: Array<{ method: string; path: string; body?: unknown }> = []
let successfulWrites = 0

const client = {
  get: async (path: string) => {
    calls.push({ method: 'GET', path })
    if (path.startsWith('/api/v1/identity/teams/slug-available?')) return { available: false, reason: 'taken' }
    throw new Error(`Unexpected GET ${path}`)
  },
  post: async (path: string, body: unknown) => {
    calls.push({ body, method: 'POST', path })
    if (path === '/api/v1/messaging/channels') throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
    successfulWrites += 1
    throw new Error(`Unexpected successful POST ${path}`)
  },
} as unknown as ApiClient

const PERSONAL_MODEL: AgentModelOption = {
  displayName: 'GPT-6.1 Sol',
  model: 'chatgpt:gpt-6.1-sol',
  provider: 'executor/chatgpt',
  providerDisplayName: 'ChatGPT',
  source: 'personal_plan',
}

const TeamAddressSurface = () => {
  const [value, setValue] = useState('taken-team')
  return <div className="mx-auto max-w-xl p-6">
    <TeamAddressField name="Taken team" onChange={setValue} onUsableChange={() => undefined}
      scope="team" value={value} />
  </div>
}

const PersonalModelSurface = () => <div className="mx-auto max-w-xl p-6">
  <AgentModelField disabled={false} error="Choose a model." loading={false} model={PERSONAL_MODEL.model}
    onSelect={() => undefined} options={[PERSONAL_MODEL]} provider={PERSONAL_MODEL.provider}
    selected={PERSONAL_MODEL} streaming={false} teamAgent={false} />
</div>

await initializeLocalization()
activateTeamContent({ apiOrigin: location.origin, organizationId: 'fixture-org', teamId: 'fixture-team', userId: 'fixture-user' })
Object.assign(window, { productValidationResidual: {
  calls,
  successfulWrites: () => successfulWrites,
} })

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
const root = document.getElementById('root')
if (!root) throw new Error('Product form validation fixture root is missing')

createRoot(root).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={client}>
      <BrowserRouter>
        {surface === 'team-address'
          ? <TeamAddressSurface />
          : surface === 'personal-model'
            ? <PersonalModelSurface />
            : <CreateChannelDialog onClose={() => undefined} open />}
      </BrowserRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
