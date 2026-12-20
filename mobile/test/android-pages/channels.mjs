// Synthetic room for the real native shell. Never points at a deployed API.
import { randomUUID } from 'node:crypto'

const thread = '5e9ef000-cf7e-48df-be23-a0c120aec321'
const room = 'dafe63f2-a5f2-493c-853b-a6562a57141d'
const parent = '58f2fc77-9976-4d9c-b39f-b1921ba6f145'
const api = '/api/v1/messaging'
const base = api + '/threads/' + thread

export function androidChannels() {
  const cardId = randomUUID()
  const agent = { id: randomUUID(), name: 'Studio assistant', channelIds: [room] }
  let waiting = process.env.ANDROID_WAITING_FIXTURE === '1'
  const channel = {
    id: room, name: 'print-studio', type: 'public', scope: 'standalone', createdAt: new Date().toISOString(),
    defaultThreadId: thread, viewerIsMember: true, viewerCanPost: true, memberCount: 2, unreadCount: 0,
  }
  const author = { id: randomUUID(), displayName: 'Alex Morgan' }
  const messages = [
    { id: parent, role: 'user', author, content: 'Are the proofs ready?', replyCount: 1, attachmentCount: 0,
      createdAt: new Date().toISOString(), threadId: thread, channelId: room },
    { id: randomUUID(), rootMessageId: parent, role: 'user', author, content: 'Ready to print.',
      createdAt: new Date().toISOString(), threadId: thread, channelId: room, attachmentCount: 0 },
  ]
  return function respond(route, request, { user, team }) {
    const { pathname, searchParams } = new URL(request.url())
    const result = data => { void route.fulfill({ json: { data } }); return true }
    if (pathname === api + '/channels') return result([{ ...channel, teamId: team }])
    if (pathname === '/api/v1/agents' && request.method() === 'GET') return result([agent])
    if (pathname === '/api/v1/agents/' + agent.id + '/conversations' && request.method() === 'POST') {
      const body = request.postDataJSON()
      if (body.channelId === room && body.clientMessageId && body.message) return result({ conversation: { id: thread } })
    }
    if (pathname === '/api/v1/agents/threads/' + thread + '/waiting-card') {
      const matches = searchParams.get('channelId') === room &&
        (!searchParams.has('rootMessageId') || searchParams.get('rootMessageId') === parent)
      return result({ card: waiting && matches ? { cardId, messageId: parent, rootMessageId: null } : null })
    }
    if (pathname === '/api/v1/agents/agent-cards/' + cardId) {
      return result({ cardId, threadId: thread, messageId: parent, action: waiting ? 'respond' : 'none',
        status: waiting ? 'open' : 'resolved', title: 'Can the proofs go to print?', blocks: [],
        actions: [{ key: 'print', label: 'Ready for print', submits: true, style: 'primary' }] })
    }
    if (pathname === '/api/v1/agents/agent-cards/' + cardId + '/respond' && request.method() === 'POST') {
      waiting = false
      return result({ status: 'resolved' })
    }
    if (pathname === api + '/channels/' + room) return result({ channel: { ...channel, teamId: team }, viewerIsMember: true })
    if (pathname === api + '/channels/' + room + '/members') return result([author, { id: user, displayName: 'Jamie' }])
    if (pathname === api + '/channels/inbox/unread') return result({ direct: [], shared: [], projects: [] })
    if (pathname === api + '/personal-assistant') return result({})
    if (pathname === api + '/favorites' || pathname === api + '/channels/locked') return result([])
    if (pathname === '/api/v1/tasks/threads/' + thread + '/ticket-work') {
      if (searchParams.has('channelId') && searchParams.get('channelId') !== room) {
        void route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } })
        return true
      }
      if (process.env.ANDROID_TICKET_GATE === 'denied') return result({ viewerCanPost: false, taskTitle: 'Final proof',
        taskId: 'b0f35910-8621-4255-ab9a-77f98a517785', projectId: room, messageOutcome: 'wakes' })
      return result(null)
    }
    if (pathname === '/api/v1/agents/threads/' + thread + '/conversation') {
      void route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } })
      return true
    }
    if (pathname === base + '/messages' && request.method() === 'POST') {
      const body = request.postDataJSON()
      const prior = messages.find(m => m.id === body.clientMessageId)
      if (prior) return result({ message: prior })
      const message = { ...body, id: body.clientMessageId, author: { id: user, displayName: 'Jamie' },
        role: 'user', channelId: room, threadId: thread, createdAt: new Date().toISOString(), attachmentCount: 0 }
      messages.push(message)
      if (message.rootMessageId === parent) messages[0].replyCount++
      return result({ message })
    }
    if (pathname === base + '/messages') {
      const root = searchParams.get('rootMessageId')
      return result(messages.filter(message => (message.rootMessageId || null) === root))
    }
    if (pathname === base + '/messages/' + parent) return result({ message: messages[0] })
    if (['/thinking', '/document-streams', '/read'].some(part => pathname === base + part)) return result({})
    return false
  }
}
