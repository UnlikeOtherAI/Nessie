import { installAgentFixtureFetch } from '../support/agent-fixture-fetch'

/** Optional, fully local history for manual checks. The main journey supplies its own HTTP responses. */
export const installCommunicationSample = (sample: string, agentId: string) => {
  const at = '2026-10-02T12:00:00Z'
  const channel = { id: '00000000-0000-4000-8000-000000000003', label: 'Coordinator' }
  const threadId = '00000000-0000-4000-8000-000000000004'
  const researcher = '00000000-0000-4000-8000-000000000002'
  const exchange = {
    channel, id: 'delegation:dispatch', lastActivityAt: at, threadId, title: 'Compare the timetables',
    lastMessagePreview: 'The morning train arrives first.',
    participants: [{ id: agentId, name: 'Coordinator' }, { id: researcher, name: 'Researcher' }],
  }
  const update = (older: boolean) => ({
    activeRun: null, agentId, channel: { ...channel, type: 'dm', systemChannelType: null, projectName: null },
    createdAt: at, id: older ? '00000000-0000-4000-8000-000000000006' : '00000000-0000-4000-8000-000000000005',
    isGeneral: false, lastActivityAt: older ? '2026-10-01T12:00:00Z' : at, lastMessagePreview: null,
    lastRunOutcome: null, source: { kind: 'schedule' }, startedByUserId: null, titleIsDefault: false, unreadCount: 0,
    title: older ? 'September timetable' : 'October timetable',
  })
  const page = (data: unknown, nextCursor: string | null = null) =>
    Response.json({ data, meta: { hasMore: nextCursor !== null, nextCursor, prevCursor: null } })
  const fail = (status: number) => Response.json({ error: { message: 'Unavailable' } }, { status })
  const holdPoll = new URLSearchParams(location.search).has('holdPoll')
  const reads = { first: 0, older: 0, resume: null as (() => void) | null }
  Object.assign(window, { __communicationReads: reads })
  let refuseRefresh = false
  let detailAttempts = 0
  installAgentFixtureFetch(async (url, init) => {
    if (init?.method && init.method !== 'GET') return fail(405)
    const { pathname, searchParams } = url
    const searching = searchParams.has('q')
    if (pathname.endsWith('/conversations')) {
      if (searchParams.get('bound') !== 'only' || searching) return page([])
      if (!searchParams.has('cursor')) {
        reads.first++
        if (refuseRefresh) {
          refuseRefresh = false
          return fail(503)
        }
        if (holdPoll && reads.first > 1) {
          await new Promise<void>(resolve => { reads.resume = resolve })
          reads.resume = null
        }
        return page(sample === 'withheld' ? [] : [update(false)], 'earlier')
      }
      if (searchParams.get('cursor') !== 'earlier') return fail(400)
      if (++reads.older === 1) {
        refuseRefresh = sample === 'refused-refresh'
        return fail(sample === 'refused' || refuseRefresh ? 403 : 503)
      }
      return page([update(true)])
    }
    if (pathname.endsWith('/communications')) return page({ items: searching ? [] : [exchange] })
    if (pathname.includes('/communications/')) {
      if (sample === 'detail' && ++detailAttempts === 1) return fail(503)
      return Response.json({ data: { ...exchange, messages: [
        { id: 'question', agentId, threadId, content: 'Which train arrives first?', createdAt: '2026-10-02T11:00:00Z' },
        { id: 'answer', agentId: researcher, threadId, content: exchange.lastMessagePreview, createdAt: at },
      ] } })
    }
    return fail(404)
  })
}
