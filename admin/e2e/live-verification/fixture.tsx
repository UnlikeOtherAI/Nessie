import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { LiveVerificationAuthorityChange } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { LiveVerificationPanel } from '../../src/components/features/ticket-work/LiveVerificationPanel'
import { TriggersTable } from '../../src/components/features/triggers/TriggersTable'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { ProjectVerificationSection } from '../../src/pages/project/settings/ProjectVerificationSection'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import '../../src/styles.css'

const projectId = '76000000-0000-4000-8000-000000000001'
const taskId = '76000000-0000-4000-8000-000000000002'
const triggerId = '76000000-0000-4000-8000-000000000003'
const environment = 'https://staging.example.test'
const sha = 'a'.repeat(40)
const timestamp = '2026-12-16T12:00:00.000Z'
const writerId = '76000000-0000-4000-8000-000000000004'
const testerId = '76000000-0000-4000-8000-000000000005'
const testingAgents = [{ id: writerId, name: 'Implementer' }, { id: testerId, name: 'Independent tester' }]
let checked = false
const edits: LiveVerificationAuthorityChange[] = []
Object.assign(window, { liveVerificationEdits: edits })
const client = {
  async get(path: string) {
    if (path.includes('/projects/') && path.endsWith('/live-verification')) return {
      required: true, target: { url: environment },
    }
    if (path === `/api/v1/tasks/${taskId}/live-verification`) {
      const state = checked ? 'failed' : 'blocked'
      return {
        projectId, state, environment, observations: [], authority: null, testingAgents, standaloneMergeAllowed: true,
        proof: {
          state, mergedSha: sha, deployedSha: sha, observedAt: timestamp,
          flows: [{ evalId: taskId, title: 'Open delivery options',
            outcome: checked ? 'failed' : 'blocked',
            detail: checked ? 'Delivery options returned HTTP 503.' : 'The sign-in prompt requested a security key.',
            ...(checked ? {} : { reason: 'hardware' }),
          }],
        },
      }
    }
    return []
  },
  async post(path: string) {
    if (path !== `/api/v1/tasks/${taskId}/live-verification/check`) throw new Error('Unexpected fixture POST')
    checked = true
    return { state: 'failed' }
  },
  async put(path: string, change: LiveVerificationAuthorityChange) {
    if (path.endsWith('/live-verification/authority')) {
      edits.push(change)
      return { saved: true }
    }
    throw new Error('Invalid verification address')
  },
} as unknown as ApiClient
const registry = { agentsById: new Map(), channelsById: new Map(),
  workflowInstallationsById: new Map(), workflowTemplatesById: new Map() }

await initializeLocalization()
activateTeamContent({ apiOrigin: location.origin, organizationId: projectId, teamId: projectId, userId: projectId })
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionContext.Provider value={{ me: { user: { roleIds: ['owner'] } }, token: null } as AuthSessionContextValue}>
      <ApiClientProvider client={client}>
        <MemoryRouter>
          <main className="grid gap-5 p-4">
            <ProjectVerificationSection canModify projectId={projectId} />
            <LiveVerificationPanel canCheck taskId={taskId} />
            <TriggersTable registry={registry} emptyMessage="" isLoading={false} onOpen={() => {}} triggers={[{
              id: triggerId, type: 'interval', enabled: false, status: 'error', visibility: 'team',
              name: 'Morning report', healthReason: 'consecutive_failures', config: { interval_minutes: 30 },
              createdAt: timestamp, updatedAt: timestamp,
              scheduledFailures: { count: 3, paused: true, lastError: 'agent_run_failed' },
            }]} />
          </main>
        </MemoryRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
