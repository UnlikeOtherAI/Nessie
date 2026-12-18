import {
  AgentConversationRecordSchema, AgentDocumentsResponseSchema, AgentRecordSchema, AgentRunFailuresResponseSchema,
  AgentStatusResponseSchema, AgentStorePublicationSchema, ModelTierOffersSchema, NessieRecruitSetupSchema,
} from '@nessie/schemas'
import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import { shellRead } from '../read-cache/shell-reads.mjs'
import { progressTodo, todoAgentId, todoId } from '../../test/todo-progress-fixture.ts'

/** Only the authorized API/socket boundaries are doubled; the production card runs unchanged. */
export const installTodoProgressFixture = async (context, { privateHome = false } = {}) => {
  const shell = createMailFixtures()
  let record = { ...progressTodo(['completed', 'running', 'pending', 'pending', 'pending'], 4),
    visibility: privateHome ? 'private' : 'team' }
  let reads = 0
  let conversationDenied = false
  const agent = AgentRecordSchema.parse({ id: todoAgentId, name: 'Hotel operations assistant', role: 'assistant', status: 'idle', visibility: 'team', teamId: shell.ids.team,
    channelIds: [shell.ids.channel], todosEnabled: true, ownerUserId: shell.ids.user,
    createdAt: record.createdAt, updatedAt: record.updatedAt, lastActivityAt: record.updatedAt })
  const conversation = AgentConversationRecordSchema.parse({ id: shell.ids.thread, agentId: todoAgentId, title: 'Hotel operations',
    titleIsDefault: false, source: null, isGeneral: true, startedByUserId: shell.ids.user,
    channel: { id: shell.ids.channel, label: shell.channel.label, type: privateHome ? 'dm' : 'standard',
      systemChannelType: null, projectName: shell.channel.projectName },
    lastActivityAt: record.updatedAt, lastMessagePreview: null, unreadCount: 0,
    activeRun: null, lastRunOutcome: 'completed', createdAt: record.createdAt })

  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'todo-progress-fixture')
    const sockets = []
    class FixtureSocket extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
      readyState = 1
      constructor() {
        super(); sockets.push(this)
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }
      close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
      send() {}
    }
    window.WebSocket = FixtureSocket
    window.__todoProgressEvent = (event, data) => {
      const frame = { type: 'event', event, data, ts: new Date().toISOString() }
      for (const socket of sockets.filter(candidate => candidate.readyState === 1)) {
        socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) }))
      }
    }
  })
  await context.route('**/api/**', async (route, request) => {
    const url = new URL(request.url())
    const path = url.pathname
    const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
    const channel = privateHome ? { ...shell.channel, type: 'dm', isGroupDm: false, dmUserId: null } : shell.channel
    if (path === '/api/v1/messaging/channels') return json([channel])
    // The phone stack mounts the agent's owning page beneath its detail.
    if (path === '/api/v1/integrations/tools' || path === '/api/v1/integrations/mcp/tools' || path === '/api/v1/agents/models') return json([])
    if (path === '/api/v1/inference/tiers') return json(ModelTierOffersSchema.parse({
      referenceCredits: null, residency: 'global', residencySource: 'team', surchargePercent: 0, tiers: [],
    }))
    if (path === `/api/v1/agents/${todoAgentId}/communications`) return json({ items: [] })
    if (path === `/api/v1/agents/${todoAgentId}/conversation-suggestions`) {
      return json({ questions: [], generatedAt: null })
    }
    if (path === `/api/v1/comms/agents/${todoAgentId}/mailbox`) return json(null)
    if (path === `/api/v1/agents/${todoAgentId}/todos`) return json([record])
    if (path === `/api/v1/agents/${todoAgentId}/todo-templates`) return json([])
    if (path === `/api/v1/agents/${todoAgentId}/todo-items`) return route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ kind: 'todo', todo: record }],
        meta: { total: 1, hasMore: false, nextCursor: null, prevCursor: null } }),
    })
    if (path === `/api/v1/agents/${todoAgentId}/run-failures`) {
      return json(AgentRunFailuresResponseSchema.parse({ failures: [] }))
    }
    if (path === `/api/v1/agents/recruits/agents/${todoAgentId}/setup`) {
      return json(NessieRecruitSetupSchema.parse({ recruitKey: null, items: [] }))
    }
    if (path === '/api/v1/agents/voice/telephone/models') {
      return json({ protocolVersion: 'fixture', models: [], unavailable: [] })
    }
    if (path === `/api/v1/agents/${todoAgentId}/telephone-voice`) {
      return json({ enabled: false, provider: null, model: null, voice: null })
    }
    if (path === `/api/v1/agents/${todoAgentId}/status`) return json(AgentStatusResponseSchema.parse({
      agentId: todoAgentId, status: 'idle', since: record.updatedAt,
      activeSubAgents: [], lastActivityAt: record.updatedAt,
    }))
    if (path === `/api/v1/agents/${todoAgentId}/docs`) return json(AgentDocumentsResponseSchema.parse({ space: null }))
    if (path === `/api/v1/agents/${todoAgentId}/store`) return json(AgentStorePublicationSchema.parse({
      publishable: true, notPublishableReason: null, audiences: ['team'],
      listing: null, openVersion: null, origin: null,
    }))
    if (path === '/api/v1/identity/themes') return json({ themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true })
    if (path === '/api/v1/agents' || path === '/api/v1/agents/all') return json([agent])
    if (path === `/api/v1/agents/${todoAgentId}`) return json(agent)
    if (path === `/api/v1/workflows/agents/${todoAgentId}/triggers`) return json([])
    if (path === `/api/v1/agents/${todoAgentId}/conversations`) {
      // An ordinary chat: nothing reports into it, and no ticket, document or
      // event keeps it, so only the list of chats holds it.
      const elsewhere = url.searchParams.get('bound') === 'only' || url.searchParams.has('work')
      return json(elsewhere ? [] : [conversation])
    }
    if (path === '/api/v1/executors/executor-leases') return json([])
    if (path === `/api/v1/messaging/channels/${shell.ids.channel}`) return json(channel)
    if (path === `/api/v1/agents/threads/${shell.ids.thread}/conversation`) return conversationDenied
      ? route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_FOUND' } }) })
      : json(conversation)
    if (path === `/api/v1/messaging/threads/${shell.ids.thread}/reminders`) return json({ reminders: [], nextCursor: null })
    if (path === `/api/v1/agents/todos/${todoId}` || path === `/api/v1/agents/${todoAgentId}/todos/${todoId}`) { reads += 1; return json(record) }
    if (path === `/api/v1/messaging/threads/${shell.ids.thread}/messages`) return json([{
      id: '00000000-0000-4000-8000-000000000204', role: 'assistant', threadId: shell.ids.thread,
      content: 'Here is the current hotel operations checklist.', createdAt: record.createdAt,
      metadata: { todoRef: { todoId } },
    }])
    const shared = request.method() === 'GET' ? shellRead(path) : undefined
    return shared === undefined ? shell.respond(route, request) : json(shared)
  })
  return { ...shell, reads: () => reads, set: next => { record = next }, todoAgentId, todoId,
    denyConversation: () => { conversationDenied = true },
  }
}
