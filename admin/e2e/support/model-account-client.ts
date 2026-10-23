import type { ApiClient, AgentModelOption } from '@nessie/client-core'
import type { AgentRecord } from '../../src/lib/api-client'
import { agent as fixtureAgent } from '../agent-setup/fixture-data'

/** Account setup and completed-agent transport around existing consumer APIs. */
export const withModelAccountAnswers = (base: ApiClient): ApiClient => {
  let completed: AgentRecord | null = null
  return {
    ...base,
    get: async <T,>(path: string): Promise<T> => {
      const url = new URL(path, window.location.origin)
      if (url.pathname === '/api/agents/models' && new URLSearchParams(location.search).get('unlinked') === '1') {
        return (await base.get<AgentModelOption[]>(path)).filter(option => option.source !== 'subscription') as T
      }
      if (/^\/api\/agents\/[^/]+\/docs$/.test(url.pathname)) return { space: null, coreDocuments: [] } as T
      if (url.pathname === '/api/settings/scoped') return { settings: [] } as T
      if (url.pathname === '/api/accounts') return { accounts: [] } as T
      if (url.pathname === '/api/local-inference/hosts') return { hosts: [], meta: { total: 0 } } as T
      if (url.pathname === '/api/model-subscriptions/providers') return { available: true, providers: [] } as T
      if (url.pathname === '/api/executors' || url.pathname === '/api/model-subscriptions') return [] as T
      if (completed) {
        const root = `/api/agents/${completed.id}`
        if (url.pathname === root) return completed as T
        if (url.pathname === `${root}/docs`) return { space: null, coreDocuments: [] } as T
        if (url.pathname === `${root}/model-funding`) {
          return { current: null, sharedDefault: null, version: null, canRevoke: false, options: [] } as T
        }
        if (['status', 'mailbox', 'availability'].some(suffix => url.pathname === `${root}/${suffix}`)) return null as T
        if (url.pathname === `${root}/triggers`) return [] as T
        if (url.pathname === '/api/agents') return [completed] as T
        if (['/api/tools', '/api/mcp/tools', '/api/inference/routing-profiles/offered'].includes(url.pathname)) {
          return [] as T
        }
        if (url.pathname === '/api/integrations/products/deep-crm/agent-tools') return { teams: [] } as T
        if (url.pathname === '/api/channels' || url.pathname === '/api/projects') return [] as T
      }
      return base.get<T>(path)
    },
    post: async <T,>(path: string, body?: unknown): Promise<T> => {
      const result = await base.post<T>(path, body)
      if (path === '/api/agents') completed = result as AgentRecord
      if (path === '/api/agent-store/listings/refund-desk/install') {
        const created = result as { agentId: string; name: string }
        completed = { ...fixtureAgent('custom'), ...(body as Partial<AgentRecord>),
          id: created.agentId, name: created.name, ownerUserId: '70000000-0000-4000-8000-000000000003',
          teamId: '70000000-0000-4000-8000-000000000002' }
      }
      return result
    },
  }
}
