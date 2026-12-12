import { AgentRecordSchema, ChannelRecordSchema } from '@nessie/schemas'
import type { ApiClient, AgentModelOption } from '@nessie/client-core'
import type { AgentRecord } from '../../src/lib/api-client'
import { agent as fixtureAgent, ORG, PROJECT } from '../agent-setup/fixture-data'

/** Account setup and completed-agent transport around existing consumer APIs. */
export const withModelAccountAnswers = (base: ApiClient): ApiClient => {
  let completed: AgentRecord | null = null
  let conversation: ReturnType<typeof ChannelRecordSchema.parse> | null = null
  const flow = { conversationAttempts: 0,
    failConversation: new URLSearchParams(location.search).get('conversation') === 'fail' }
  Object.assign(window, { __modelAccountFixture: flow })
  return {
    ...base,
    getPage: async <T,>() => ({ data: [] as T, meta: { hasMore: false, nextCursor: null, prevCursor: null } }),
    get: async <T,>(path: string): Promise<T> => {
      const url = new URL(path, window.location.origin)
      if (url.pathname === '/api/v1/agents/models' && new URLSearchParams(location.search).get('unlinked') === '1') {
        return (await base.get<AgentModelOption[]>(path)).filter(option => option.source !== 'subscription') as T
      }
      if (/^\/api\/v1\/agents\/[^/]+\/docs$/.test(url.pathname)) return { space: null, coreDocuments: [] } as T
      if (url.pathname === '/api/v1/workflows/settings/scoped') return { settings: [] } as T
      if (url.pathname === '/api/v1/integrations/products' || url.pathname === '/api/v1/messaging/favorites') return [] as T
      if (/^\/api\/v1\/messaging\/threads\/[^/]+\/document-streams$/.test(url.pathname)) return { sessions: [] } as T
      if (/^\/api\/v1\/messaging\/channels\/[^/]+\/call$/.test(url.pathname)) return null as T
      if (/^\/api\/v1\/messaging\/threads\/[^/]+\/reminders$/.test(url.pathname)) {
        return { reminders: [], nextCursor: null } as T
      }
      if (url.pathname === '/api/v1/executors/executor-leases') return [] as T
      if (url.pathname === '/api/v1/identity/accounts') return { accounts: [] } as T
      if (url.pathname === '/api/v1/inference/local/hosts') return { hosts: [] } as T
      if (url.pathname === '/api/v1/inference/model-subscriptions/providers') return { available: true, providers: [] } as T
      if (url.pathname === '/api/v1/executors' || url.pathname === '/api/v1/inference/model-subscriptions') return [] as T
      if (completed) {
        const root = `/api/v1/agents/${completed.id}`
        if (url.pathname === root) return completed as T
        if (url.pathname === `${root}/docs`) return { space: null, coreDocuments: [] } as T
        if (url.pathname === `${root}/model-funding`) {
          return { current: null, version: null, canRevoke: false, options: [] } as T
        }
        if (['status', 'mailbox', 'availability'].some(suffix => url.pathname === `${root}/${suffix}`)) return null as T
        if (url.pathname === `${root}/triggers`) return [] as T
        if (url.pathname === '/api/v1/agents') return [completed] as T
        if (['/api/v1/integrations/tools', '/api/v1/integrations/mcp/tools', '/api/v1/inference/routing-profiles/offered'].includes(url.pathname)) {
          return [] as T
        }
        if (url.pathname === '/api/v1/integrations/products/deep-crm/agent-tools') return { teams: [] } as T
        if (url.pathname === '/api/v1/messaging/channels') return (conversation ? [conversation] : []) as T
        if (url.pathname === '/api/v1/tasks/projects' || url.pathname === '/api/v1/agents/system') return [] as T
        if (url.pathname === '/api/v1/messaging/voice/capability') return { available: false } as T
        if (url.pathname === '/api/v1/identity/users') return [{ id: completed.ownerUserId, displayName: 'Fixture member',
          email: 'fixture@example.test', role: 'owner', channelIds: conversation ? [conversation.id] : [] }] as T
        if (url.pathname === `${root}/conversation-suggestions`) return { questions: [], generatedAt: null } as T
        if (url.pathname === `${root}/conversation-summaries`) return { items: [], hasMore: false } as T
      }
      return base.get<T>(path)
    },
    post: async <T,>(path: string, body?: unknown): Promise<T> => {
      if (path === '/api/v1/messaging/channels/conversations' && completed) {
        flow.conversationAttempts++
        if (flow.failConversation) {
          throw new Error('Synthetic conversation unavailable')
        }
        conversation = ChannelRecordSchema.parse({ id: '71000000-0000-4000-8000-000000000090',
          defaultThreadId: '71000000-0000-4000-8000-000000000091', label: completed.name,
          type: 'dm', visibility: 'private', organizationId: ORG,
          projectId: PROJECT, projectName: 'Fixture project', teamId: completed.teamId, teamName: 'Fixture team',
          viewerCanPost: true, viewerIsMember: true,
          viewerCanManage: true, viewerCanManageAgents: true,
          createdAt: '2026-10-23T09:00:00Z', updatedAt: '2026-10-23T09:00:00Z' })
        completed = { ...completed, channelIds: [conversation.id] }
        return conversation as T
      }
      const result = await base.post<T>(path, body)
      if (path === '/api/v1/agents') completed = result as AgentRecord
      if (path === '/api/v1/agents/agent-store/listings/refund-desk/install') {
        const created = result as { agentId: string; name: string }
        const choices = body as { model: string; provider: string; visibility: 'private' | 'team' }
        completed = AgentRecordSchema.parse({ ...fixtureAgent('custom'),
          model: choices.model, provider: choices.provider, visibility: choices.visibility,
          id: created.agentId, name: created.name, ownerUserId: '70000000-0000-4000-8000-000000000003',
          teamId: '70000000-0000-4000-8000-000000000002' })
      }
      return result
    },
  }
}
