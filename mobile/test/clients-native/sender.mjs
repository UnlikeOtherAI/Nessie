/** One customer's emails with the reply agent's thread between them, as the sender screen reads them. */
const thread = '5a000000-0000-4000-8000-000000000001'
const channel = '5a000000-0000-4000-8000-000000000002'
const approval = '5a000000-0000-4000-8000-000000000003'
const card = '5a000000-0000-4000-8000-000000000004'
const agent = { id: '5a000000-0000-4000-8000-000000000005', name: 'Studio assistant' }
const messageId = number => `5a000000-0000-4000-8000-00000000001${number}`
const conversations = '/api/v1/comms/conversations'
const approvalPath = '/api/v1/workflows/approvals/' + approval
const cardPath = '/api/v1/agents/agent-cards/' + card
const toolName = 'send_sample_pack'

export function createSender(ids) {
  let decision = 'pending'
  let answered = false
  const said = (number, createdAt, content, metadata = {}) => ({
    id: messageId(number), threadId: thread, channelId: channel, role: 'assistant', author: null, agent,
    content, createdAt, attachmentCount: 0, replyCount: 0, metadata,
  })
  const agentMessages = () => [
    said(1, '2026-09-26T10:00:00.000Z', 'Casey asked about pallets. I am checking the launch plan.'),
    said(2, '2026-09-28T09:00:00.000Z', 'I would like to send Casey a sample pack.',
      { approvalGate: { approvalId: approval, toolName, status: decision } }),
    said(3, '2026-09-28T11:00:00.000Z', 'Which paper should the samples use?',
      { agentCard: { schemaVersion: 1, cardId: card } }),
  ]
  const detail = ({ conversation, messages }) => ({
    identityId: ids.identity, emailCount: messages.length, sources: [conversation],
    messages: [
      ...messages.map(message => ({ ...message, conversationId: conversation.id })),
      // Its conversation is not among the sources, so no screen may show it.
      { ...messages.find(message => message.id === ids.inbound), id: messageId(9),
        conversationId: '5a000000-0000-4000-8000-000000000099', body: 'This email must not appear.' },
    ],
    replyTargets: [{ endpointId: ids.endpoint, agent }],
    activities: [{ threadId: thread, channelId: channel }],
  })
  return function respond(pathname, method, json, shared, read) {
    if (method === 'GET' && pathname === conversations) {
      return shared(data => ({ ...data, conversations: data.conversations.map(row =>
        row.id === ids.conversation ? { ...row, senderIdentityId: ids.identity } : row) }))
    }
    if (method === 'GET' && pathname === `${conversations}/${ids.conversation}/sender`) return read(detail)
    if (pathname === `/api/v1/tasks/threads/${thread}/ticket-work`) return json(null)
    if (method === 'GET' && pathname === `/api/v1/messaging/threads/${thread}/messages`) return json(agentMessages())
    if (pathname === approvalPath) {
      return json({ id: approval, toolName, status: decision, canResolve: true, context: { headline: 'Send a sample pack to Casey?' } })
    }
    if (method === 'POST' && pathname === approvalPath + '/resolve') {
      decision = 'approved'
      return json({ id: approval, toolName, status: decision })
    }
    if (method === 'GET' && pathname === cardPath) {
      return json({ cardId: card, threadId: thread, messageId: messageId(3), action: answered ? 'none' : 'respond',
        status: answered ? 'resolved' : 'open', title: 'Which paper should the samples use?', blocks: [],
        actions: [{ key: 'matte', label: 'Matte', submits: true, style: 'primary' }] })
    }
    if (method === 'POST' && pathname === cardPath + '/respond') {
      answered = true
      return json({ status: 'resolved' })
    }
    return false
  }
}
