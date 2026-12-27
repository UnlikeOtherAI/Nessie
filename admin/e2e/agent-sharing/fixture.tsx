import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AgentRecordSchema, type AgentVisibility } from '@nessie/schemas'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installAgentFixtureFetch } from '../support/agent-fixture-fetch'

import { AgentOwnershipState } from '../../src/components/features/agents/AgentOwnershipState'
import { useAgentDetail } from '../../src/facades/agents/hooks'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AgentVisibilityPicker } from '../../src/components/features/agents/AgentVisibilityPicker'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'

const timestamp = '2026-09-08T10:00:00.000Z'
const userId = '00000000-0000-4000-8000-000000000105'
const owner = { displayName: 'Taylor', userId, ownerState: 'active' as const }
let agent = AgentRecordSchema.parse({
  agentKind: 'shared',
  channelIds: ['00000000-0000-4000-8000-000000000106'],
  createdAt: timestamp,
  id: '00000000-0000-4000-8000-000000000101',
  lastActivityAt: timestamp,
  name: 'Morning Joke',
  owner,
  ownerUserId: userId,
  role: 'assistant',
  status: 'idle' as const,
  systemManaged: false,
  todosEnabled: false,
  updatedAt: timestamp,
  visibility: 'team' as const,
})
const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' as const },
  context: {
    bootstrapMode: false,
    organizationId: '00000000-0000-4000-8000-000000000102',
    projectId: '00000000-0000-4000-8000-000000000103',
    teamId: '00000000-0000-4000-8000-000000000104',
  },
  session: { issuedAt: timestamp, sessionId: 'agent-sharing-e2e' },
  user: { displayName: 'Taylor', email: 'taylor@example.test', id: userId, roleIds: ['owner'], superAdmin: false },
}

window.localStorage.setItem('nessie.admin.token', 'agent-sharing-e2e')
window.localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'imported', token: 'agent-sharing-e2e' }))
const transfers: (string | null)[] = []
Object.assign(window, { __agentSharingTransfers: transfers })
installAgentFixtureFetch(async (url, init) => {
  if (url.pathname === '/api/auth/me') return Response.json({ data: me })
  if (url.pathname === `/api/v1/agents/${agent.id}`) {
    if ((init?.method ?? 'GET') === 'GET') return Response.json({ data: agent })
    if (init?.method === 'PUT' && typeof init.body === 'string') {
      const change = JSON.parse(init.body)
      const expected = agent.ownerUserId === userId ? null : userId
      if (change.ownerUserId === expected && Object.keys(change).length === 1) {
        transfers.push(expected)
        agent = AgentRecordSchema.parse({ ...agent, ownerUserId: expected, owner: expected ? owner : null })
        return Response.json({ data: agent })
      }
    }
  }
  return Response.json({ error: { code: 'NOT_IN_FIXTURE', message: 'Unexpected request' } }, { status: 404 })
})

const creating = new URLSearchParams(location.search).get('scenario') === 'create'

const Sharing = () => {
  const [visibility, setVisibility] = useState<AgentVisibility>('team')
  const saved = useAgentDetail(creating ? undefined : agent.id)
  if (!creating && !saved.data) return null
  return <>
    {saved.data ? <AgentOwnershipState agent={saved.data} /> : null}
    <div className="mt-8 max-w-xl">
      <AgentVisibilityPicker onChange={setVisibility} value={saved.data?.visibility ?? visibility} readOnly={!creating} />
    </div>
  </>
}

const Fixture = () => (
  <QueryClientProvider client={new QueryClient()}>
    <AuthSessionProvider>
      <ApiClientProvider>
        <main className="min-h-screen bg-[color:var(--main)] p-10 text-[color:var(--tx)]">
          <section className="max-w-3xl rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] p-6 shadow-sm">
            <p className="text-sm text-[color:var(--tx3)]">Agent</p>
            <h1 className="mt-1 text-2xl font-semibold">Morning Joke</h1>
            <Sharing />
          </section>
        </main>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>
)

await initializeLocalization()
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Agent-sharing fixture root is missing.')
createRoot(root).render(<Fixture />)
