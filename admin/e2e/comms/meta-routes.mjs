// The Facebook and Instagram routes of the Clients API, answered from
// `meta-fixtures.mjs` state. Returns null for a request it does not own, so
// the email fixture keeps answering everything else.
import { metaIds } from './meta-fixtures.mjs'

const json = (route, data, status = 200) => route.fulfill({
  body: JSON.stringify({ data }), contentType: 'application/json', status,
})

/** A refusal the runner asked for. The header lets the runner tell it from a real failure. */
export const refuse = (route, { code, status, details }) => route.fulfill({
  body: JSON.stringify({ error: { code, message: code, ...(details ? { details } : {}) } }),
  contentType: 'application/json',
  headers: { 'x-e2e-provoked': '1' },
  status,
})

const endpointRoute = /^\/api\/comms\/endpoints\/([^/]+)(?:\/(.+))?$/
const conversationRoute = /^\/api\/comms\/conversations\/([^/]+)(?:\/(.+))?$/

export const respondMeta = ({ body, method, pathname, route, state }) => {
  if (pathname === '/api/comms/meta/status' && method === 'GET') return json(route, state.status())
  if (pathname === '/api/comms/meta/connect' && method === 'POST') {
    const refusal = state.takeStartRefusal()
    if (refusal || !state.status().configured) {
      return refuse(route, refusal ?? { code: 'META_NOT_CONFIGURED', status: 503 })
    }
    return json(route, {
      authorizeUrl: `https://www.facebook.com/v26.0/dialog/oauth?client_id=4242&state=${metaIds.session}`,
      sessionId: metaIds.session,
    })
  }
  const connect = pathname.match(/^\/api\/comms\/meta\/connect\/([^/]+)(\/complete)?$/)
  if (connect) {
    const session = state.session()
    if (connect[1] !== session.id) return refuse(route, { code: 'NOT_FOUND', status: 404 })
    if (!connect[2] && method === 'GET') return json(route, session)
    if (connect[2] && method === 'POST') {
      const refusal = state.takeCompleteRefusal()
      if (refusal) return refuse(route, refusal)
      state.setSession({ status: 'completed' })
      const input = JSON.parse(body)
      state.setEndpoint(metaIds.facebook, {
        status: input.repliesEnabled ? 'active' : 'read_only', repliesEnabled: input.repliesEnabled,
        syncHealthCode: 'catching_up', health: 'needs_attention',
        connection: { status: 'active', lastVerifiedAt: null },
      })
      return json(route, { endpoints: [
        { id: metaIds.facebook, provider: 'facebook', label: 'Harbour Books' },
        { id: metaIds.instagram, provider: 'instagram', label: 'Harbour Books' },
      ] })
    }
  }

  const endpoint = pathname.match(endpointRoute)
  if (endpoint && state.endpointById(endpoint[1])) {
    const [, id, rest] = endpoint
    if (rest === 'replies' && method === 'POST') {
      const refusal = state.takeRepliesRefusal()
      if (refusal) return refuse(route, refusal)
      const { enabled } = JSON.parse(body)
      if (enabled && state.endpointById(id).connection?.status !== 'active') {
        return refuse(route, { code: 'CONNECTION_NOT_ACTIVE', status: 409 })
      }
      const status = enabled ? 'active' : 'read_only'
      state.setEndpoint(id, { status, repliesEnabled: enabled, canReply: enabled })
      return json(route, { repliesEnabled: enabled, status })
    }
    if (rest === 'disconnect' && method === 'POST') {
      state.setEndpoint(id, {
        status: 'disconnected', repliesEnabled: false, canReply: false, canManageAgents: false,
        canDisconnect: false, connection: { status: 'disconnected', lastVerifiedAt: null },
      })
      state.stopAgent()
      return json(route, { disconnected: true })
    }
    if (rest === 'sync' && method === 'POST') {
      if (state.endpointById(id).connection?.status !== 'active') {
        return refuse(route, { code: 'CONNECTION_NOT_ACTIVE', status: 409 })
      }
      state.setEndpoint(id, { syncHealthCode: 'catching_up', health: 'needs_attention' })
      return json(route, { queued: true })
    }
    if (rest === 'agent' && method === 'GET') return json(route, state.respondingAgent())
    if (rest === 'agent-candidates' && method === 'GET') return json(route, state.candidates())
    if (rest === 'agent' && method === 'PUT') {
      const refusal = state.takeAgentRefusal()
      if (refusal) return refuse(route, refusal)
      return json(route, state.chooseAgent(JSON.parse(body)))
    }
    if (rest === 'agent' && method === 'DELETE') return json(route, { stopped: state.stopAgent() })
    if (rest === 'comment-agent' && method === 'GET') return json(route, state.commentAgent())
    if (rest === 'comment-agent-candidates' && method === 'GET') return json(route, state.commentCandidates())
    if (rest === 'comment-agent' && method === 'PUT') {
      const input = JSON.parse(body)
      const refusal = state.takeCommentAgentRefusal(input)
      if (refusal) return refuse(route, refusal)
      return json(route, state.chooseCommentAgent(input))
    }
    if (rest === 'comment-agent' && method === 'DELETE') return json(route, { stopped: state.stopCommentAgent() })
    return null
  }

  const conversation = pathname.match(conversationRoute)
  if (conversation && state.hasConversation(conversation[1])) {
    const [, id, rest] = conversation
    if (!rest && method === 'GET') return json(route, state.detail(id))
    if (rest === 'messages' && method === 'GET') return json(route, { messages: [] })
    if (rest === 'customer-links' && method === 'GET') return json(route, { links: [] })
    if (rest === 'claim' && method === 'POST') {
      state.setConversation(id, { assignedUserId: metaIds.user, assignedUserLabel: 'Alex Example' })
      state.setAutomation(id, 'paused_by_person')
      return json(route, { revision: state.bumpRevision(id) })
    }
    if (rest === 'automation/resume' && method === 'POST') {
      state.setConversation(id, { assignedUserId: null, assignedUserLabel: null })
      state.setAutomation(id, 'on')
      return json(route, { revision: state.bumpRevision(id) })
    }
    if (rest === 'notes' && method === 'POST') {
      state.addMessage(id, {
        id: crypto.randomUUID(), kind: 'note', body: JSON.parse(body).body,
        occurredAt: new Date().toISOString(), authorLabel: 'Alex Example', authorKind: 'person',
      })
      return json(route, { id: crypto.randomUUID() })
    }
    if (rest === 'replies' && method === 'POST') {
      const refusal = state.takeReplyRefusal()
      if (refusal) return refuse(route, refusal)
      const input = JSON.parse(body)
      state.addMessage(id, {
        id: crypto.randomUUID(), streamId: input.streamId, kind: 'outbound', body: input.body,
        occurredAt: new Date().toISOString(), authorLabel: 'Alex Example', authorKind: 'person',
        deliveryState: 'sent',
      })
      state.bumpRevision(id)
      return json(route, { messageId: crypto.randomUUID(), deliveryState: 'sent' })
    }
  }
  return null
}
