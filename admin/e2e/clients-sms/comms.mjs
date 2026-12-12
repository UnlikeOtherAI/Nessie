import { createCommsFixtures } from '../comms/fixtures.mjs'
import { teamId } from './seed.mjs'

export const smsConversationId = 'a1111111-1111-4111-8111-111111111111'
export const smsEndpointId = 'a2222222-2222-4222-8222-222222222222'
const smsStreamId = 'a4444444-4444-4444-8444-444444444444'

export const createClientsFixture = (smsApi) => {
  const base = createCommsFixtures({ meta: true })
  const sms = createCommsFixtures()
  const replace = (value) => {
    if (Array.isArray(value)) return value.map(replace)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replace(item)]))
    if (value === sms.ids.conversation) return smsConversationId
    if (value === sms.ids.endpoint) return smsEndpointId
    if (value === sms.ids.stream) return smsStreamId
    if (value === 'email') return 'sms'
    if (value === 'support@example.com') return '+44 7700 900123'
    if (value === 'casey@acme.example') return '+44 7700 900321'
    if (value === 'Launch checklist') return 'Delivery time'
    return value
  }
  const capture = async (fixture, request) => {
    let result
    await fixture.respond({ fulfill: (options) => { result = options } }, request)
    return result
  }
  const withAutomation = (conversation, number) => ({ ...conversation,
    automation: number.agentId && number.automaticReplies ? {
      state: conversation.assignedUserId ? 'paused_by_person' : 'on',
      agent: { id: number.agentId, name: number.agentName }, mode: 'auto', detail: null,
      activity: null, canResume: Boolean(conversation.assignedUserId),
    } : conversation.automation,
  })
  const startedTexts = []
  const startedEmails = []
  return { base, startedTexts, startedEmails, async respond(route, request, selectedTeam) {
    const url = new URL(request.url())
    const path = url.pathname
    const number = smsApi.state.numbers.find((row) => row.id === 'fabd48a1-edf1-4c02-8d96-149f39809735')
    const accessible = selectedTeam === teamId
    const canSend = accessible && number?.teamId === teamId && number.status === 'active'
    const refuse = () => route.fulfill({ status: 404, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Conversation unavailable.' } }) })
    if (path === '/api/v1/comms/email/conversations' && request.method() === 'POST') {
      if (!accessible) return refuse()
      startedEmails.push(JSON.parse(request.postData() ?? '{}'))
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: {
        conversationId: base.ids.conversation, existing: false, messageId: null, deliveryState: 'sent',
      } }) })
    }
    // A first text: the mock knows one customer's number, whose conversation it opens, and refuses a number
    // written without its country code as the server does.
    if (path === '/api/v1/comms/sms/conversations' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}')
      startedTexts.push(body)
      const json = (status, payload) => route.fulfill({ status, contentType: 'application/json',
        body: JSON.stringify(payload) })
      if (!canSend) return json(409, { error: { code: 'REPLY_UNAVAILABLE', message: 'Sending is unavailable.' } })
      if (!String(body.to).trim().startsWith('+')) {
        return json(400, { error: { code: 'ADDRESS_INVALID', message: 'Phone number operation unavailable' } })
      }
      return json(200, { data: { conversationId: smsConversationId,
        existing: String(body.to).replace(/\s/gu, '') === '+447700900321', messageId: null, deliveryState: null } })
    }
    if (path.includes(smsConversationId)) {
      if (!accessible) return refuse()
      if (request.method() === 'POST' && (path.endsWith('/replies') || path.endsWith('/automation/resume')) && !canSend) {
        return route.fulfill({ status: 409, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'PAUSED', message: 'Sending is paused for this number.' } }) })
      }
      const resume = path.endsWith('/automation/resume')
      const translated = { ...request, method: () => resume ? 'PATCH' : request.method(),
        url: () => request.url().replace(smsConversationId, sms.ids.conversation).replace('/automation/resume', ''),
        postData: () => resume ? JSON.stringify({ assignedUserId: null })
          : request.postData()?.replaceAll(smsStreamId, sms.ids.stream),
      }
      const answer = await capture(sms, translated)
      const response = replace(JSON.parse(answer.body))
      if (response.data?.conversation) {
        response.data.conversation = withAutomation(response.data.conversation,
          { ...number, automaticReplies: canSend && number.automaticReplies })
        response.data.conversation.permissions.canReply = canSend
        response.data.conversation.streams[0].replyLimit = null
      }
      return route.fulfill({ ...answer, body: JSON.stringify(response) })
    }
    if (!accessible && path.startsWith('/api/v1/comms/')) {
      if (!['/api/v1/comms/endpoints', '/api/v1/comms/conversations', '/api/v1/comms/conversations/counts'].includes(path)) return refuse()
    }
    const answer = await capture(base, request)
    if (request.method() === 'GET' && ['/api/v1/comms/endpoints', '/api/v1/comms/conversations'].includes(path)) {
      const response = JSON.parse(answer.body)
      const extra = replace(JSON.parse((await capture(sms, request)).body).data)
      if (!accessible) {
        if (path.endsWith('/endpoints')) { response.data.endpoints = []; response.data.availableMailboxes = [] }
        else response.data.conversations = []
      }
      if (path.endsWith('/endpoints')) {
        for (const allocated of smsApi.state.numbers.filter((row) => row.teamId === selectedTeam && row.status !== 'released')) {
          response.data.endpoints.push({ ...extra.endpoints[0],
            id: allocated.id === 'fabd48a1-edf1-4c02-8d96-149f39809735' ? smsEndpointId : allocated.id === '53abcde6-d806-4ebb-8d6e-62cc00dae834'
              ? 'a2222222-2222-4222-8222-222222222223' : allocated.id,
            label: allocated.name, address: allocated.number, teamId: selectedTeam,
            canSync: false, canManage: false, canReply: allocated.status === 'active', mailboxConnectionId: null,
          })
        }
      } else if (accessible) {
        const conversation = extra.conversations.find((row) => row.id === smsConversationId)
        response.data.conversations.push(withAutomation(conversation,
          { ...number, automaticReplies: canSend && number.automaticReplies }))
        const endpoint = url.searchParams.get('endpointId')
        if (endpoint) {
          response.data.conversations = response.data.conversations.filter((row) => row.endpointId === endpoint)
        }
      }
      return route.fulfill({ ...answer, body: JSON.stringify(response) })
    }
    if (path === '/api/v1/comms/conversations/counts') {
      const response = JSON.parse(answer.body)
      response.data = accessible
        ? { ...response.data, all: response.data.all + 1, unassigned: response.data.unassigned + 1 }
        : { all: 0, mine: 0, assigned: 0, unassigned: 0 }
      return route.fulfill({ ...answer, body: JSON.stringify(response) })
    }
    return route.fulfill(answer)
  } }
}
