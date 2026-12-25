// Opt-in synthetic responses. No provider or worker call leaves this service.
const dm = '1df43817-6dae-47ba-ae14-ac7f796ee8bd'
const agent = 'ac2acfbf-4b93-4649-afb6-3bc7b3714119'
const thread = '846babe9-0635-4674-b3ce-5bf8f8345522'
const action = 'e8b0956c-4b4e-481c-8b99-4011512c28f7'
const questions = ['Which proofs need approval?', 'What changed today?', 'How can I prepare a print run?']
const messaging = '/api/v1/messaging'
const agents = '/api/v1/agents'
const mail = '/api/v1/comms/mail'

export function androidRecovery(ids, mailbox) {
  let attempt, retried = false, latest = false, submissions = 0, reads = 0, marked = false
  const proposal = '567a75e5-1ebb-4379-8cd7-f19af2197583'
  const signature = '/api/v1/comms/email-signature'
  const standard = { id: '20000000-0000-4000-8000-000000000010', name: 'Studio', bodyMarkdown: 'Studio · {EMAIL}' }
  const proofs = { id: '20000000-0000-4000-8000-000000000011', name: 'Proof desk',
    bodyMarkdown: '**Proof desk**\n{PHONE}\n{EMAIL}', design: { divider: true, smallPrint: 'Studio copies only' } }
  let signatureId = null
  let segments = 0
  const channel = { id: dm, type: 'dm', name: 'Studio helper', teamId: ids.team,
    viewerIsMember: true, viewerCanPost: true, isGroupDm: false }
  const helper = { id: agent, name: 'Studio helper', channelIds: [dm] }
  const room = () => ({ ...channel, startWithLatestConversation: latest })
  const summary = () => ({ id: thread, agentId: agent, isGeneral: false,
    title: attempt?.message, channel: room(), unreadCount: marked ? 0 : 1 })
  const status = () => ({ dm, thread, agent, conversation: ids.conversation, inbound: ids.inbound,
    action, proposal, signatureId, retried, submissions, segments, question: attempt?.message, latest, reads, marked })
  const handle = (path, method, query, request, route, json, shared) => {
    if (path === agents + '/agent-cards/' + proposal && method === 'GET') return json({
      cardId: proposal, mailCompose: { source: 'mailbox', accountId: mailbox, folder: 'INBOX' },
      actions: [{ key: 'edit', href: '/channels/inbox/mail/mailbox/' + mailbox + '/compose?folder=INBOX' }],
      resolution: { actionKey: 'edit', values: { to: 'proofs@example.invalid',
        subject: 'Proposed proof', body: 'Please check the trim.' } },
    })
    if (path === signature) return json({ template: standard })
    if (path === signature + '/catalog') return json({ canChoose: true, signatureId, templates: [standard, proofs] })
    if (path === signature + '/choice' && method === 'PUT') {
      signatureId = request.postDataJSON().signatureId
      return json({ signatureId })
    }
    if (path.startsWith(signature + '/values/')) return json({ values: { PHONE: 'Studio extension 3' } })
    if (path.startsWith('/api/v1/identity/accounts/') && path.endsWith('/signature')) {
      return json({ enabled: true, canManage: true })
    }
    if (path === messaging + '/voice/capability' && method === 'GET') return json({ available: true })
    if (path === messaging + '/voice/transcriptions' && method === 'POST') {
      const { audioBase64, idempotencyKey, locale } = request.postDataJSON()
      if (!audioBase64 || !idempotencyKey || !locale) return route.fulfill({ status: 400, json: {} })
      segments++
      return json({ transcript: 'Check the paper weight' })
    }
    if (path === mail + '/accounts/mailbox/' + mailbox + '/send' && method === 'POST') {
      submissions++
      return route.fulfill({ status: 409, json: { error: { code: 'DELIVERY_UNKNOWN',
        message: 'Check Sent', details: { actionId: action } } } })
    }
    if (path === mail + '/send-actions/' + action && method === 'GET') {
      reads++
      return json({ id: action, source: 'mailbox', connectionId: mailbox, state: 'delivery_unknown' })
    }
    if (path === '/api/v1/comms/messages/' + ids.inbound + '/attachments/retry' && method === 'POST') {
      retried = true
      return json({ accepted: true })
    }
    if (path === '/api/v1/comms/conversations/' + ids.conversation && method === 'GET') {
      return shared(data => ({ ...data, conversation: { ...data.conversation,
        permissions: { ...data.conversation.permissions, canManage: true } },
      messages: data.messages.map(row => row.id === ids.inbound ? { ...row, attachments: [
        { kind: 'file', name: 'Studio proof.pdf', fetch: retried ? 'pending' : 'failed' },
      ] } : row) }))
    }
    if (path === messaging + '/channels/' + dm) {
      return json({ channel: room(), viewerIsMember: true })
    }
    if (path === agents) return json([helper])
    if (path === agents + '/channels/' + dm + '/conversation-start' && method === 'PATCH') {
      latest = request.postDataJSON().startWithLatestConversation
      return json({ startWithLatestConversation: latest })
    }
    if (path === agents + '/' + agent + '/conversation-suggestions' && query.get('channelId') === dm) {
      return json({ questions })
    }
    if ((path === agents + '/' + agent + '/conversation-summaries'
        || path === agents + '/' + agent + '/conversations') && method === 'GET') {
      return json(attempt && query.get('bound') !== 'only' && attempt.message.includes(query.get('q') || '')
        ? [summary()] : [])
    }
    if (path === agents + '/' + agent + '/conversations' && method === 'POST') {
      const body = request.postDataJSON()
      if (body.channelId !== dm || !questions.includes(body.message) || !body.clientMessageId
          || (attempt && attempt.clientMessageId !== body.clientMessageId)) {
        return route.fulfill({ status: 400, json: { error: { code: 'INVALID_START' } } })
      }
      attempt = body
      return json({ conversation: summary() })
    }
    if (path === '/api/v1/tasks/threads/' + thread + '/ticket-work') return json(null)
    if (path === agents + '/threads/' + thread + '/conversation') return json(summary())
    if (path === messaging + '/channels/unread/read' && method === 'POST') {
      if (request.postDataJSON().threadId === thread) marked = true
      return json({})
    }
    if (path === messaging + '/threads/' + thread + '/messages') {
      return json(attempt ? [{ id: attempt.clientMessageId, threadId: thread, channelId: dm, role: 'user',
        author: { id: ids.user, displayName: 'Jamie' }, content: attempt.message, createdAt: new Date().toISOString() }] : [])
    }
    return false
  }
  return { handle, status, room }
}
