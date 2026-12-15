import { createCrmFixture } from '../crm-records/fixtures.mjs'

const json = (route, data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
export const createClientTaskFixture = (options = {}) => {
  const base = createCrmFixture('deepcrm')
  const people = [{ id: base.ids.user, displayName: 'Alex Example' },
    { id: base.ids.colleague, displayName: 'Maya Example' }]
  const reference = { provider: 'deepcrm', teamId: base.ids.team, objectId: options.objectId ?? 'obj-company', recordId: 'record-1' }
  const make = (id, title, user, date) => ({ task: { id, title, clientReference: reference,
    dueDate: date, remindAt: date, status: 'assigned', assigneeUserId: user,
    assigneeName: people.find(person => person.id === user).displayName },
    clientLabel: options.objectId === 'obj-person' ? 'Casey Morgan' : 'Harbour Workshop', history: [{ id: `${id}-created`, eventType: 'created', payload: {},
      createdAt: '2026-10-01T10:00:00Z' }] })
  const items = [make('11111111-aaaa-4111-8111-111111111111', 'Prepare the venue proposal', base.ids.user, '2026-01-02T10:00:00Z'),
    make('22222222-aaaa-4222-8222-222222222222', 'Confirm the group contact', base.ids.colleague, '2027-11-04T10:00:00Z')]
  let refuse = false
  let failSave = false
  let paged = false
  let bell = false
  let bellRead = false
  let delay = 0
  const respond = async (route, request) => {
    const url = new URL(request.url()); const path = url.pathname
    if (bell && path === '/api/v1/messaging/alerts/summary') return json(route, { assignedWork: { projects: {}, total: 0 },
      knowledge: { projects: {}, total: 0 }, unreadCount: bellRead ? 0 : 1 })
    if (bell && path === '/api/v1/messaging/alerts') return route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', kind: 'task_due',
        taskId: '44444444-aaaa-4444-8444-444444444444', actorDisplayName: null, actorUserId: null, actorAgentId: null,
        readAt: bellRead ? new Date().toISOString() : null, createdAt: new Date().toISOString(),
        isAnnouncement: false, metadata: null }],
      meta: { hasMore: false, nextCursor: null, prevCursor: null } }) })
    if (bell && path === '/api/v1/messaging/alerts/read') { bellRead = true; return json(route, { read: 1, unreadCount: 0 }) }
    if (!path.startsWith('/api/v1/comms/tasks')) return base.respond(route, request)
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    if (refuse) return route.fulfill({ status: 503, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'CRM_UNAVAILABLE', message: 'CRM_UNAVAILABLE' } }) })
    if (failSave && request.method() === 'POST') return route.fulfill({ status: 503, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'UNAVAILABLE' } }) })
    if (path === '/api/v1/comms/tasks/people') return json(route, people)
    if (path === '/api/v1/comms/tasks' && request.method() === 'GET') {
      if (paged) return json(route, url.searchParams.get('cursor') ? { items: [items[1]],
        meta: { hasMore: false, nextCursor: null, prevCursor: null } } : { items: [],
        meta: { hasMore: true, nextCursor: 'synthetic-next-page', prevCursor: null } })
      const who = url.searchParams.get('assignee') ?? 'me'
      const state = url.searchParams.get('state') ?? 'open'
      return json(route, { items: items.filter(item => (who === 'all' || item.task.assigneeUserId === (who === 'me' ? base.ids.user : who))
        && (state === 'history' ? ['done', 'cancelled', 'failed'].includes(item.task.status) : !['done', 'cancelled', 'failed'].includes(item.task.status))
        && (state !== 'overdue' || new Date(item.task.dueDate) < new Date())), meta: { hasMore: false, nextCursor: null, prevCursor: null } })
    }
    if (path === '/api/v1/comms/tasks' && request.method() === 'POST') {
      const body = request.postDataJSON()
      const item = make(`${String(items.length + 1).repeat(8)}-aaaa-4333-8333-333333333333`, body.title, body.assigneeUserId, body.dueDate)
      item.task.clientReference = body.clientReference
      item.task.remindAt = body.remindAt
      items.push(item); return json(route, item)
    }
    const item = items.find(item => item.task.id === path.split('/').at(-1))
    if (!item) return route.fulfill({ status: 404, body: '{}' })
    if (request.method() === 'POST') {
      const body = request.postDataJSON()
      const from = body.action === 'reschedule'
        ? { dueDate: item.task.dueDate, remindAt: item.task.remindAt } : item.task.status
      if (body.action === 'reschedule') { item.task.dueDate = body.dueDate; item.task.remindAt = body.remindAt }
      else item.task.status = body.action === 'complete' ? 'done' : 'cancelled'
      item.history.push({ id: `${item.task.id}-${item.history.length}`, eventType: body.action === 'reschedule' ? 'schedule_changed' : 'status_changed',
        createdAt: new Date().toISOString(), payload: { ...(body.reason ? { reason: body.reason } : {}), from,
          to: body.action === 'reschedule' ? { dueDate: item.task.dueDate, remindAt: item.task.remindAt } : item.task.status } })
    }
    return json(route, item)
  }
  return { ...base, respond, items, reference, people, setRefuse: value => { refuse = value },
    setDelay: value => { delay = value }, setSaveFailure: value => { failSave = value },
    setPaging: value => { paged = value }, setBell: value => {
      bell = value
      if (value) items.push(make('44444444-aaaa-4444-8444-444444444444', 'Review the account next step',
        base.ids.user, '2026-01-02T10:00:00Z'))
    } }
}
