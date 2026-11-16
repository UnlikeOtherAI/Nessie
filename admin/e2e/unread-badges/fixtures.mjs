import { channels, createReadCacheFixtures, ids, sidebar } from '../read-cache/fixtures.mjs'

const uuid = (n) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`
const at = '2026-09-30T10:00:00Z'
export const conversationIds = [uuid(1), uuid(2)]
export const rootIds = [uuid(10), uuid(11)]
// Two conversations the CTO holds inside the General room itself, not its DM.
export const roomConversationIds = [uuid(3), uuid(4)]
/**
 * `roomAgent`: the CTO is bound to General and has two unread conversations
 * in it, so the room's count is more than its main chat shows.
 * `refuseSeen`: a reply thread's own acknowledgement is refused, so a Threads
 * card stays unread until Mark all read.
 */
export const createUnreadFixtures = (navigationStyle, { roomAgent = false, refuseSeen = false } = {}) => {
  const base = createReadCacheFixtures({ navigationStyle })
  let chatRead = false
  let conversationRead = false
  let roomRead = false
  const replyRead = new Set()
  const acknowledgements = []
  const repliesLeft = () => rootIds.filter((id) => !replyRead.has(id)).length
  const roomConversationsLeft = () => (roomAgent && !roomRead ? roomConversationIds.length : 0)
  const roomConversations = () => (roomAgent ? roomConversationIds.map((id, index) => ({
    id, agentId: sidebar.agentId, title: `Room job ${index + 1}`, titleIsDefault: false, isGeneral: false,
    channel: { id: channels[0].id, label: channels[0].label, type: 'standard', systemChannelType: null,
      projectName: 'Delivery' },
    startedByUserId: ids.user, lastActivityAt: at, lastMessagePreview: 'Job done',
    unreadCount: roomRead ? 0 : 1,
    activeRun: null, lastRunOutcome: null, ticket: null, document: null, createdAt: at,
  })) : [])
  const conversations = () => conversationIds.map((id, index) => ({
    id, agentId: sidebar.agentId, title: index === 0 ? 'Unread conversation' : 'Unopened conversation',
    titleIsDefault: false, isGeneral: false,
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
    if (path === '/api/channels') return json([
      { ...channels[0], unreadCount: (chatRead ? 0 : 2) + repliesLeft() + roomConversationsLeft() }, channels[1],
      { ...channels[0], id: sidebar.dmId, defaultThreadId: sidebar.dmThreadId, label: 'CTO',
        type: 'dm', visibility: 'private', scope: undefined, lastMessageAt: at,
        unreadCount: conversationRead ? 1 : 2 },
    ])
    // The Threads inbox follows the second question: unread until its reply
    // thread is acknowledged, and then gone from the unread-only list.
    if (path === '/api/threads/activity') {
      const unread = !replyRead.has(rootIds[1])
      const followed = {
        rootMessageId: rootIds[1], threadId: channels[0].defaultThreadId, threadTitle: null,
        threadAgentId: null, channelId: channels[0].id, channelLabel: channels[0].label,
        root: { id: rootIds[1], content: 'Question 2', createdAt: at },
        latestReply: { id: uuid(21), content: 'Answer for question 2', createdAt: at },
        replyCount: 1, unread,
      }
      const listed = url.searchParams.get('unread') === 'true' && !unread ? [] : [followed]
      return route.fulfill({ json: {
        data: { hasMore: false, items: listed, unreadTotal: unread ? 1 : 0 },
        meta: { hasMore: false, nextCursor: null, prevCursor: null },
      } })
    }
    // The DM's column also lists the agent's exchanges with other agents: none here.
    if (path === `/api/agents/${sidebar.agentId}/communications`) {
      return route.fulfill({ json: {
        data: { items: [] }, meta: { hasMore: false, nextCursor: null, prevCursor: null },
      } })
    }
    // The CTO works in General too, where it is bound.
    if (roomAgent && path === '/api/agents') return json([{
      id: sidebar.agentId, name: 'CTO', role: 'Chief technology officer', status: 'idle', visibility: 'team',
      lastActivityAt: at, todosEnabled: false, createdAt: at, updatedAt: at,
      channelIds: [sidebar.dmId, channels[0].id],
    }])
    // The DM's column reads the first; the menu's tree reads the summaries.
    // Asked for one room, the list is that room's; asked for none, every one.
    if (path === `/api/agents/${sidebar.agentId}/conversations`
      || path === `/api/agents/${sidebar.agentId}/conversation-summaries`) {
      const room = url.searchParams.get('channelId')
      if (room === channels[0].id) return page(roomConversations())
      return page(room ? conversations() : [...conversations(), ...roomConversations()])
    }
    // The whole room: its main chat, every reply thread and conversation in it.
    if (path === `/api/channels/${channels[0].id}/read`) {
      acknowledgements.push({ path, body: route.request().postDataJSON() })
      chatRead = true
      roomRead = true
      for (const id of rootIds) replyRead.add(id)
      return json({ complete: true, threadIds: [channels[0].defaultThreadId, ...roomConversationIds] })
    }
    if (path === '/api/threads/activity/read') {
      acknowledgements.push({ path, body: route.request().postDataJSON() })
      for (const id of rootIds) replyRead.add(id)
      return json({ complete: true, threadIds: [channels[0].defaultThreadId] })
    }
    for (const [index, id] of conversationIds.entries()) {
      if (path === `/api/threads/${id}/conversation`) return json(conversations()[index])
      if (path === `/api/threads/${id}/messages`) return page([{
        id: uuid(30 + index), threadId: id, role: 'assistant', agentId: sidebar.agentId,
        content: index === 0 ? 'Latest answer in opened conversation' : 'Unopened answer', createdAt: at,
      }])
    }
    const chatPath = `/api/threads/${channels[0].defaultThreadId}`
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
        if (body?.rootMessageId && refuseSeen) {
          return route.fulfill({ status: 404, json: { error: { code: 'REPLY_ROOT_NOT_FOUND', message: 'Refused' } } })
        }
        if (body?.rootMessageId) replyRead.add(body.rootMessageId)
        else chatRead = true
      }
      if (path === `/api/threads/${conversationIds[0]}/read`) conversationRead = true
      return json({ ok: true })
    }
    return base.respond(route)
  }
  return { respond, acknowledgements }
}
