import {
  AgentCommunicationPageSchema, AgentConversationRecordSchema, AgentConversationSummarySchema,
} from '@nessie/schemas'
import { channels, createReadCacheFixtures, ids, sidebar } from '../read-cache/fixtures.mjs'

const uuid = (n) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`
const at = '2026-09-30T10:00:00Z'
export const conversationIds = [uuid(1), uuid(2)]
export const rootIds = [uuid(10), uuid(11)]
export const createUnreadFixtures = (navigationStyle) => {
  const base = createReadCacheFixtures({ navigationStyle })
  let chatRead = false
  let conversationRead = false
  const replyRead = new Set()
  const acknowledgements = []
  const repliesLeft = () => rootIds.filter((id) => !replyRead.has(id)).length
  const conversations = () => conversationIds.map((id, index) => ({
    id, agentId: sidebar.agentId, title: index === 0 ? 'Unread conversation' : 'Unopened conversation',
    titleIsDefault: false, source: null, isGeneral: false,
    channel: { id: sidebar.dmId, label: 'CTO', type: 'dm', systemChannelType: null, projectName: null },
    startedByUserId: ids.user, lastActivityAt: at, lastMessagePreview: 'Latest answer',
    unreadCount: index === 0 && conversationRead ? 0 : 1,
    activeRun: null, lastRunOutcome: null, ticket: null, document: null, createdAt: at,
  }))
  const roots = () => rootIds.map((id, index) => ({
    id, threadId: channels[0].defaultThreadId, role: 'user', userId: sidebar.personId,
    content: `Question ${index + 1}`, createdAt: at, reactions: [],
    replyCount: 1, unreadReplyCount: replyRead.has(id) ? 0 : 1,
  }))
  const respond = async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const json = (data) => route.fulfill({ json: { data } })
    const page = (data) => route.fulfill({
      json: { data, meta: { hasMore: false, nextCursor: null, prevCursor: null } },
    })
    if (path === '/api/v1/messaging/channels') return json([
      { ...channels[0], unreadCount: (chatRead ? 0 : 2) + repliesLeft() }, channels[1],
      { ...channels[0], id: sidebar.dmId, defaultThreadId: sidebar.dmThreadId, label: 'CTO',
        type: 'dm', visibility: 'private', scope: undefined, lastMessageAt: at,
        unreadCount: conversationRead ? 1 : 2 },
    ])
    // Nothing reports into either, so Ongoing (`bound=only`) is empty and both are chats.
    const listed = url.searchParams.get('bound') === 'only' || url.searchParams.has('work') ? [] : conversations()
    // Classic's own column reads the full records, Tree's menu the summaries.
    if (path === `/api/v1/agents/${sidebar.agentId}/conversations`) {
      return page(AgentConversationRecordSchema.array().parse(listed))
    }
    if (path === `/api/v1/agents/${sidebar.agentId}/communications`) {
      return page(AgentCommunicationPageSchema.parse({ items: [] }))
    }
    if (path === `/api/v1/agents/${sidebar.agentId}/conversation-summaries`) {
      return page(AgentConversationSummarySchema.array().parse(listed))
    }
    for (const [index, id] of conversationIds.entries()) {
      if (path === `/api/v1/agents/threads/${id}/conversation`) return json(conversations()[index])
      if (path === `/api/v1/messaging/threads/${id}/messages`) return page([{
        id: uuid(30 + index), threadId: id, role: 'assistant', agentId: sidebar.agentId,
        content: index === 0 ? 'Latest answer in opened conversation' : 'Unopened answer', createdAt: at,
      }])
    }
    const chatPath = `/api/v1/messaging/threads/${channels[0].defaultThreadId}`
    if (path === `${chatPath}/messages`) {
      const root = url.searchParams.get('rootMessageId')
      return page(root ? [{
        id: uuid(rootIds.indexOf(root) + 20), threadId: channels[0].defaultThreadId,
        rootMessageId: root, role: 'user', userId: sidebar.personId,
        content: `Answer for question ${rootIds.indexOf(root) + 1}`, createdAt: at,
      }] : roots())
    }
    for (const root of rootIds) {
      if (path === `${chatPath}/messages/${root}`) return json({ message: roots().find((row) => row.id === root) })
    }
    if (path.endsWith('/read')) {
      const body = route.request().postDataJSON()
      acknowledgements.push({ path, body })
      if (path === `${chatPath}/read`) {
        if (body?.rootMessageId) replyRead.add(body.rootMessageId)
        else chatRead = true
      }
      if (path === `/api/v1/messaging/threads/${conversationIds[0]}/read`) conversationRead = true
      return json({ ok: true })
    }
    return base.respond(route)
  }
  return { respond, acknowledgements }
}
