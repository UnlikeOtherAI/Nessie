import { agentPageFixture, agentPageLiveFixture } from '../agent-tabs/page-fixture.mjs'
import { AgentConversationRecordSchema, AgentDocumentsResponseSchema, AgentRecordSchema,
  AgentStatusResponseSchema, AgentStorePublicationSchema, ModelTierOffersSchema } from '@nessie/schemas'
import { createMailFixtures } from '../connected-mail/fixtures.mjs'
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
    titleIsDefault: false, isGeneral: true, startedByUserId: shell.ids.user,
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
    const path = new URL(request.url()).pathname
    const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
    const channel = privateHome ? { ...shell.channel, type: 'dm', isGroupDm: false, dmUserId: null } : shell.channel
    if (path === '/api/channels') return json([channel])
    // The phone stack mounts the agent's owning page beneath its detail.
    if (path === '/api/tools' || path === '/api/mcp/tools' || path === '/api/agents/models') return json([])
    if (path === '/api/inference/tiers') return json(ModelTierOffersSchema.parse({ referenceCredits: null, residency: 'global', tiers: [] }))
    if (path === `/api/agents/${todoAgentId}/communications`) return json({ items: [] })
    if (path === `/api/agents/${todoAgentId}/conversation-suggestions`) {
      return json({ questions: [], generatedAt: null })
    }
    if (path === `/api/agents/${todoAgentId}/mailbox`) return json(null)
    if (path === `/api/agents/${todoAgentId}/todos`) return json([record])
    if (path === `/api/agents/${todoAgentId}/todo-templates`) return json([])
    if (path === `/api/agents/${todoAgentId}/todo-items`) return route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ kind: 'todo', todo: record }],
        meta: { total: 1, hasMore: false, nextCursor: null, prevCursor: null } }),
    })
    if (path === '/api/settings/scoped') return json({ settings: [] })
    const members = {
      status: AgentStatusResponseSchema.parse({ agentId: todoAgentId, status: 'idle', since: record.updatedAt,
        activeSubAgents: [], lastActivityAt: record.updatedAt }),
      documents: AgentDocumentsResponseSchema.parse({ space: null }),
      publication: AgentStorePublicationSchema.parse({ publishable: true, notPublishableReason: null,
        audiences: ['team'], listing: null, openVersion: null, origin: null }),
    }
    members.publicationStanding = { publishable: members.publication.publishable,
      notPublishableReason: members.publication.notPublishableReason }
    if (path === `/api/agents/${todoAgentId}/page`) return json(agentPageFixture(agent, members))
    if (path === `/api/agents/${todoAgentId}/page/live`) return json(agentPageLiveFixture(agentPageFixture(agent, members)))
    for (const [suffix, member] of [['status', 'status'], ['docs', 'documents'], ['store', 'publication'], ['publish-standing', 'publicationStanding']]) {
      if (path === `/api/agents/${todoAgentId}/${suffix}`) return json(members[member])
    }
    if (path === '/api/themes') return json({ themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true })
    if (path === '/api/agents' || path === '/api/agents/all') return json([agent])
    if (path === `/api/agents/${todoAgentId}`) return json(agent)
    if (path === `/api/agents/${todoAgentId}/triggers`) return json([])
    if (path === `/api/agents/${todoAgentId}/conversations`) return json([conversation])
    if (path === '/api/executor-leases') return json([])
    if (path === `/api/channels/${shell.ids.channel}`) return json(channel)
    if (path === `/api/threads/${shell.ids.thread}/conversation`) return conversationDenied
      ? route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'NOT_FOUND' } }) })
      : json(conversation)
    if (path === `/api/threads/${shell.ids.thread}/reminders`) return json({ reminders: [], nextCursor: null })
    if (path === `/api/todos/${todoId}` || path === `/api/agents/${todoAgentId}/todos/${todoId}`) { reads += 1; return json(record) }
    if (path === `/api/threads/${shell.ids.thread}/messages`) return json([{
      id: '00000000-0000-4000-8000-000000000204', role: 'assistant', threadId: shell.ids.thread,
      content: 'Here is the current hotel operations checklist.', createdAt: record.createdAt,
      metadata: { todoRef: { todoId } },
    }])
    return shell.respond(route, request)
  })
  return { ...shell, reads: () => reads, set: next => { record = next }, todoAgentId, todoId,
    denyConversation: () => { conversationDenied = true },
  }
}
