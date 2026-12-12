import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

export function createRecordTask(base) {
  const path = '/api/v1/comms/tasks'
  const { user, team } = base.ids
  const clientReference = { teamId: team, provider: 'hubspot', objectId: base.objects.location, recordId: 'inland' }
  const people = [{ id: user, displayName: 'Alex Example' }]
  let detail
  const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  return (route, request) => {
    const { pathname, searchParams } = new URL(request.url())
    if (pathname !== path && !pathname.startsWith(path + '/')) return false
    const method = request.method()
    const json = data => route.fulfill({ json: { data } })
    const refuse = status => route.fulfill({ status, json: { error: { code: status === 404 ? 'NOT_FOUND' : 'INVALID_REQUEST' } } })
    if (pathname === path + '/people' && method === 'GET') return json(people)
    if (pathname === path && method === 'GET') {
      const matches = Object.entries(clientReference).every(([key, value]) => !searchParams.has(key) || searchParams.get(key) === value)
        && ['me', 'all', user].includes(searchParams.get('assignee') ?? 'me') && (searchParams.get('state') ?? 'open') === 'open'
      const items = matches && detail ? [{ ...detail, history: [] }] : []
      return json({ items, meta: { hasMore: false, nextCursor: null, prevCursor: null } })
    }
    if (method === 'GET' && detail && pathname === path + '/' + detail.task.id) return json(detail)
    if (method !== 'POST') return refuse(404)
    const input = request.postDataJSON() ?? {}
    const at = new Date().toISOString()
    const event = (eventType, payload) => ({ id: randomUUID(), eventType, createdAt: at, payload })
    if (pathname === path) {
      if (!isDeepStrictEqual(input.clientReference, clientReference) || input.assigneeUserId !== user) return refuse(404)
      if (detail || !input.title?.trim() || !date(input.dueDate) || (input.remindAt != null && !date(input.remindAt))) return refuse(400)
      detail = { clientLabel: 'Inland studio', history: [event('created', {})], task: {
        id: randomUUID(), organizationId: base.shell.channel.organizationId, clientReference, title: input.title,
        assigneeName: people[0].displayName, assigneeUserId: user, createdByUserId: user, createdAt: at, updatedAt: at,
        status: 'assigned', priority: 'medium', dueDate: input.dueDate, remindAt: input.remindAt ?? null,
        projectId: null, boardId: null, iterationId: null, storyPoints: null, fieldValues: {}, externalLink: null,
        agentId: null, parentTaskId: null, runId: null, archivedAt: null, purpose: null, detail: null, type: null,
        assigneeAgentId: null, ownerUserId: null, ownerName: null, labels: [], commentCount: 0, attachmentCount: 0, viewerCanEdit: true,
      } }
      return json(detail)
    }
    if (!detail || pathname !== path + '/' + detail.task.id) return refuse(404)
    if (input.action !== 'reschedule' || !date(input.dueDate) || (input.remindAt != null && !date(input.remindAt))) return refuse(400)
    const from = { dueDate: detail.task.dueDate, remindAt: detail.task.remindAt }
    const to = { dueDate: input.dueDate, remindAt: input.remindAt ?? null }
    Object.assign(detail.task, to, { updatedAt: at })
    detail.history.push(event('schedule_changed', { from, to, reason: input.reason }))
    return json(detail)
  }
}
