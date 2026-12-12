// The services routes of the Clients API, answered over the website chat
// fixture (which itself answers over the Clients fixture), so the suite can
// open the email channel's page, the website chat's page and the Inbox
// conversation with services and requests on them.
import { createWebsiteChatFixtures, NOW, webIds } from '../website-chat/fixtures.mjs'

export { NOW, webIds }

export const svcIds = {
  book: '12121212-1212-4121-8121-121212121201',
  order: '12121212-1212-4121-8121-121212121202',
  hours: '12121212-1212-4121-8121-121212121203',
  host: '12121212-1212-4121-8121-121212121204',
  room: '12121212-1212-4121-8121-121212121205',
  waiting: '12121212-1212-4121-8121-121212121206',
  done: '12121212-1212-4121-8121-121212121207',
  thread: '12121212-1212-4121-8121-121212121208',
  instance: '12121212-1212-4121-8121-121212121209',
}

const minutesAgo = (minutes) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString()

const record = (fields) => ({
  procedure: 'Open the booking page, pick the date and time, enter the guests and the name, then confirm.',
  fields: [], effect: 'read', identity: 'sender', approval: 'automatic',
  limits: { perCustomerPerDay: 5, perEndpointPerHour: 20 }, revision: 0, pausedAt: null, healthReason: null,
  authorized: true, todayCount: 0, lastFailure: null, originsWithoutTeamSignIn: [], updatedAt: NOW, ...fields,
})

const initialServices = (emailId) => ({
  [emailId]: [
    record({
      id: svcIds.book, name: 'Book a table', effect: 'act', approval: 'ask', todayCount: 3,
      fields: [{ name: 'Date', type: 'date', required: true }, { name: 'Time', type: 'time', required: true },
        { name: 'Guests', type: 'integer', required: true },
        { name: 'Seating', type: 'enum', options: ['Terrace', 'Inside'], required: false }],
      capability: { kind: 'team_browser', origins: ['https://booking.example.com'] },
      originsWithoutTeamSignIn: ['https://booking.example.com'],
      lastFailure: { requestId: svcIds.done, status: 'expired', reason: 'expired', at: minutesAgo(90) },
    }),
    record({
      id: svcIds.order, name: 'Check an order', procedure: 'Look the order up for the sender and say where it is.',
      fields: [{ name: 'Order number', type: 'text', maxLength: 40, required: false }],
      capability: { kind: 'connector', instanceId: svcIds.instance, toolNames: ['orders_get', 'shipments_track'] },
      authorized: false,
    }),
  ],
  [webIds.endpoint]: [
    record({
      id: svcIds.hours, name: 'Free tables tonight', identity: 'none', pausedAt: minutesAgo(30),
      procedure: 'Open the floor plan and count the free tables for tonight.',
      capability: { kind: 'calendar', accountId: svcIds.instance, calendarId: 'primary', operations: ['freebusy'] },
    }),
  ],
})

const json = (route, data, status = 200) => route.fulfill({
  body: JSON.stringify({ data }), contentType: 'application/json', status,
})

const capture = async (fixture, request) => {
  let captured = null
  await fixture.respond({ fulfill: (options) => { captured = options } }, request)
  return captured ? JSON.parse(captured.body) : null
}

export const createServicesFixtures = () => {
  const web = createWebsiteChatFixtures('live')
  const ids = web.base.ids
  const emailId = ids.endpoint
  const services = initialServices(emailId)
  const calls = []
  const host = { agentId: svcIds.host, name: 'Host', visibility: 'team', mode: 'auto', authorized: true,
    questionChannelId: null, questionChannels: [], questionToolPolicy: 'enabled' }
  // What a customer wrote is the model's to read; the requests carry only their status.
  const requests = [
    { requestId: svcIds.waiting, serviceId: svcIds.book, serviceName: 'Book a table', inboundMessageId: ids.inbound,
      status: 'awaiting_approval', at: minutesAgo(4), activity: { endpointId: emailId, threadId: null } },
    { requestId: svcIds.done, serviceId: svcIds.order, serviceName: 'Check an order', inboundMessageId: ids.inbound,
      status: 'done', at: minutesAgo(2), activity: { endpointId: emailId, threadId: svcIds.thread } },
  ]

  const respond = async (route, request) => {
    const url = new URL(request.url())
    const { pathname } = url
    const method = request.method()
    const body = request.postData()
    if (pathname.startsWith('/api/v1/comms/')) calls.push({ method, pathname, body })
    if (pathname === '/api/v1/comms/outreach/batches' && method === 'GET') {
      return json(route, { rows: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 } })
    }
    if (pathname === '/api/v1/comms/outreach/templates' && method === 'GET') {
      const template = { id: svcIds.book, name: 'Service update', purpose: 'service',
        defaultLanguage: 'en', mergeFields: [{ key: 'reference', label: 'Reference', source: 'custom' }],
        archivedAt: null, createdAt: NOW, updatedAt: NOW, variants: [{ id: svcIds.order, channel: 'email',
          language: 'en', subject: 'Your booking', body: 'Hi {{first_name}}, your reference is {{reference}}.',
          revision: 1, approvalState: 'not_required', providerTemplateId: null, providerCategory: null,
          parameterOrder: [], submittedAt: null, decidedAt: null, rejectionReason: null, updatedAt: NOW }] }
      const details = ['a', 'b', 'c'].map((prefix, index) => {
        const keys = Array.from({ length: 14 }, (_, field) => `bulk_${prefix}_${field}`)
        return { ...template, id: `12121212-1212-4121-8121-1212121212${10 + index}`,
          name: `Details ${prefix.toUpperCase()}`, mergeFields: keys.map((key) => ({ key, label: key, source: 'custom' })),
          variants: [{ ...template.variants[0], id: `12121212-1212-4121-8121-1212121212${20 + index}`,
            body: keys.map((key) => `{{${key}}}`).join(' ') }] }
      })
      return json(route, { templates: [template, ...details] })
    }
    if (pathname === '/api/v1/comms/endpoints' && method === 'GET') {
      const answer = await capture(web, request)
      return json(route, { ...answer.data, endpoints: answer.data.endpoints.map((endpoint) => endpoint.id === emailId
        ? { ...endpoint, canManageAgents: true, roomChannelId: svcIds.room } : endpoint) })
    }
    if (pathname === `/api/v1/comms/endpoints/${emailId}/agents` && method === 'GET') {
      return json(route, { agents: [host], roomChannelId: svcIds.room })
    }
    if (pathname === `/api/v1/comms/endpoints/${emailId}/agent-candidates` && method === 'GET') {
      return json(route, { agents: [] })
    }
    const servicePath = pathname.match(/^\/api\/v1\/comms\/endpoints\/([^/]+)\/services(?:\/([^/]+))?(?:\/(pause))?$/)
    if (servicePath && services[servicePath[1]]) {
      const [, endpointId, serviceId, pause] = servicePath
      const list = services[endpointId]
      if (!serviceId && method === 'GET') return json(route, { services: list })
      if (serviceId && pause && method === 'PUT') {
        const { paused } = JSON.parse(body)
        services[endpointId] = list.map((item) => item.id === serviceId
          ? { ...item, pausedAt: paused ? NOW : null } : item)
        return json(route, services[endpointId].find((item) => item.id === serviceId))
      }
      if (serviceId && method === 'PUT') {
        const input = JSON.parse(body)
        const held = list.find((item) => item.id === serviceId)
        const saved = record({ ...held, ...input, id: serviceId, revision: (held?.revision ?? -1) + 1,
          originsWithoutTeamSignIn: input.capability.kind === 'team_browser' ? input.capability.origins : [] })
        services[endpointId] = held ? list.map((item) => (item.id === serviceId ? saved : item)) : [...list, saved]
        return json(route, saved)
      }
      if (serviceId && method === 'DELETE') {
        services[endpointId] = list.filter((item) => item.id !== serviceId)
        return json(route, { removed: true })
      }
    }
    if (pathname === `/api/v1/comms/conversations/${ids.conversation}/service-requests` && method === 'GET') {
      return json(route, { requests })
    }
    return web.respond(route, request)
  }

  return {
    calls, emailId, ids, respond, web,
    /** Every JSON body the admin sent to a path, oldest first. */
    sent: (method, pathEnd) => calls
      .filter((call) => call.method === method && call.pathname.endsWith(pathEnd))
      .map((call) => (call.body ? JSON.parse(call.body) : null)),
    services: (endpointId) => services[endpointId],
  }
}
