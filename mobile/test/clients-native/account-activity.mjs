const endpoint = 'b0000000-0000-4000-8000-000000000001'
const room = 'b0000000-0000-4000-8000-000000000002'
const thread = 'b0000000-0000-4000-8000-000000000003'
const root = 'b0000000-0000-4000-8000-000000000004'
const at = '2026-11-04T10:30:00.000Z'
const label = 'Studio archive'
const base = '/api/v1/comms/endpoints/' + endpoint
const transcript = '/api/v1/messaging/threads/' + thread
const message = { id: root, threadId: thread, role: 'assistant', content: 'The proof was checked.',
  createdAt: at, deletedAt: null, editedAt: null, rootMessageId: null, replyCount: 1, attachmentCount: 0, reactions: [] }
const reply = { ...message, id: 'b0000000-0000-4000-8000-000000000005', rootMessageId: root,
  content: 'The printed colours matched.', replyCount: 0 }

export function accountActivity(route, request, fixture, shared) {
  const { pathname, searchParams } = new URL(request.url())
  const get = request.method() === 'GET'
  const json = (data, meta) => route.fulfill({ json: { data, meta } })
  const page = rows => ({ total: rows.length, hasMore: false, nextCursor: null, prevCursor: null })
  if (get && pathname === '/api/v1/comms/endpoints') return shared(data => {
    const source = data.endpoints.find(row => row.id === fixture.ids.endpoint)
    return { ...data, endpoints: [...data.endpoints, { ...source, id: endpoint, label,
      address: 'archive@example.invalid', mailboxConnectionId: endpoint, status: 'read_only', roomChannelId: room,
      activatedAt: null, repliesEnabled: false,
      canRead: true, canReply: false, canManage: false, canSync: false, canManageAgents: false, canDisconnect: false }] }
  })
  if (get && pathname === '/api/v1/comms/conversations' && searchParams.get('endpoint') === endpoint) {
    return json({ conversations: [], nextCursor: null })
  }
  if (!pathname.startsWith(base + '/') && !pathname.startsWith(transcript + '/')) return false
  if (get && pathname === base + '/activity/threads') {
    const threads = [{ id: thread, title: 'November print review', createdAt: at, lastUpdateAt: at }]
    return json({ label, threads }, page(threads))
  }
  if (get && pathname === base + '/activity' && searchParams.get('thread') === thread) return json({
    label, threadId: thread, agentId: null, channel: { ...fixture.shell.channel, id: room, teamId: fixture.ids.team,
      label, projectId: null, projectName: null, scope: 'clients', clientsEndpointId: endpoint, defaultThreadId: thread,
      systemChannelType: 'client_channel', viewerCanPost: false, viewerCanManage: false, viewerCanManageAgents: false,
      viewerCanConfigureAnnouncements: false, viewerIsMember: true },
  })
  if (get && pathname === transcript + '/messages') {
    const parent = searchParams.get('rootMessageId')
    const rows = parent === root ? [reply] : parent === null ? [message] : []
    return json(rows, page(rows))
  }
  if (get && pathname === transcript + '/messages/' + root) return json({ message, viewerFollowing: false })
  if (get && pathname === transcript + '/thinking') return json({ runs: [] })
  if (pathname === transcript + '/read' && request.method() === 'POST') return json({ ok: true })
  return route.fulfill({ status: get ? 404 : 403, json: { error: { code: get ? 'NOT_FOUND' : 'FORBIDDEN' } } })
}
