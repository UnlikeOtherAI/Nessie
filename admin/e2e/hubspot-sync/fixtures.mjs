import { createMailFixtures } from '../connected-mail/fixtures.mjs'
const groups = ['companies', 'contacts', 'deals', 'tickets', 'tasks', 'notes', 'calls', 'meetings', 'emails']
const id = (n) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`
const field = (deepcrm, hubspot, codec = 'text') => ({
  deepcrm,
  hubspot: Array.isArray(hubspot) ? hubspot : [hubspot],
  codec,
  options: [],
})
const defaults = () => ({
  groups: Object.fromEntries(
    groups.map((group) => [
      group,
      {
        direction: 'off',
        fields: {
          companies: [field('name', 'name')],
          contacts: [field('name', ['firstname', 'lastname'], 'name'), field('title', 'jobtitle')],
          deals: [
            field('stage', 'dealstage', 'option'),
            { ...field('amount', 'amount', 'currency'), currency: 'EUR' },
          ],
          tickets: [field('subject', 'subject')],
          tasks: [field('title', 'hs_task_subject')],
          notes: [field('body', 'hs_note_body')],
          calls: [field('subject', 'hs_call_title')],
          meetings: [field('subject', 'hs_meeting_title')],
          emails: [
            field('subject', 'hs_email_subject'),
            field('body', 'hs_email_text'),
            field('occurred_at', 'hs_timestamp', 'datetime'),
            field('hubspot_email_metadata', 'hubspot_email_metadata', 'json'),
          ],
        }[group],
      },
    ]),
  ),
})
const attr = (key, type, options = [], extra = {}) => ({
  key,
  type,
  label: key,
  options,
  writable: true,
  required: false,
  multi: false,
  unique: false,
  ...extra,
})
const record = (recordId, label, values, companies = []) => ({
  id: recordId,
  label,
  values,
  stamp: '1',
  visibility: 'team',
  companies,
})
export const createSyncFixture = (input = {}) => {
  const base = createMailFixtures(),
    calls = [],
    unhandled = []
  const ids = {
    ...base.ids,
    otherTeam: id(2),
    run: id(3),
    contact: id(4),
    email: id(5),
    candidate: id(6),
    unrelated: id(7),
  }
  const config = defaults()
  let connected = input.connected ?? false,
    canConfigure = input.member !== true
  let run = null,
    items = [],
    sequence = 0,
    pauseNextStep = null,
    refusal = null,
    schemaError = null
  const state = {
    config,
    ids,
    calls,
    unhandled,
    get items() {
      return items
    },
    get run() {
      return run
    },
  }
  const json = (route, data) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
  const failure = (route, code) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code, message: code } }),
    })
  const tick = () => {
    if (run) {
      run.updatedAt = new Date(Date.now() + ++sequence).toISOString()
      run.total = items.length
      run.needsReview = items.filter((item) => ['review', 'stale', 'unknown'].includes(item.state)).length
    }
  }
  const candidates = [
    record(
      ids.candidate,
      'Anna Nováková',
      { name: { first: 'Anna', last: 'Nováková' }, title: 'Account director' },
      ['Acme Praha'],
    ),
    record(ids.unrelated, 'Anna Novak', { name: { full: 'Anna Novak' }, title: 'Engineer' }, [
      'Vega Systems',
    ]),
  ]
  const makeItems = () => [
    {
      id: ids.contact,
      group: 'contacts',
      sourceSide: 'hubspot',
      state: 'review',
      source: record(
        '100',
        'Anna Novak',
        { firstname: 'Anna', lastname: 'Novak', jobtitle: 'Sales director' },
        ['Acme Praha'],
      ),
      target: null,
      candidates,
      reason: 'name_company_review',
      conflictFields: [],
      errorCode: null,
    },
    {
      id: ids.email,
      group: 'emails',
      sourceSide: 'hubspot',
      state: 'review',
      source: record('800', 'Original launch email', {
        hs_email_subject: 'Original launch email',
        hs_email_text: 'Original history from January 2021',
        hs_timestamp: '2021-01-01T09:00:00Z',
        hubspot_email_metadata: {
          headers: { messageId: '<original>', from: { email: 'anna@acme.test' } },
          html: '<p>Original history</p><img src="https://tracker.example/pixel">',
          attachmentIds: ['101'],
        },
      }),
      target: null,
      candidates: [],
      reason: 'history_review',
      conflictFields: [],
      errorCode: null,
    },
  ]
  const team = (teamId, name) => ({
    id: teamId,
    name,
    canConfigure,
    deepCrmAvailable: true,
    linkedToUoa: true,
    canReuseConnection: true,
    connection: connected ? { portalId: '12345', connected: true, config } : null,
    run: teamId === ids.team ? run : null,
  })
  const respond = async (route, request) => {
    const url = new URL(request.url()),
      pathname = url.pathname,
      method = request.method()
    if (pathname.startsWith('/api/v1/comms/hubspot-sync') || pathname === '/api/auth/me')
      calls.push({ pathname, method, body: request.postData(), search: url.search })
    if (pathname === '/api/auth/me')
      return json(route, {
        auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
        context: {
          bootstrapMode: false,
          channelId: null,
          organizationId: ids.organization,
          projectId: ids.project,
          teamId: ids.team,
        },
        session: { issuedAt: '2026-09-30T09:00:00Z', sessionId: id(9) },
        user: {
          displayName: 'Alex Example',
          email: 'alex@example.com',
          id: ids.user,
          roleIds: [canConfigure ? 'owner' : 'member'],
          superAdmin: input.superAdmin ?? true,
        },
      })
    if (pathname === '/api/v1/comms/contacts/counts') return json(route, { all: 0, unlinked: 0, suggestions: 0 })
    if (pathname === '/api/v1/comms/overview/lifecycle')
      return json(route, { state: 'not_configured' })
    if (pathname === '/api/v1/comms/crm-authorities')
      return json(route, {
        catalogEntryId: 'deepcrm',
        teams: [
          {
            id: ids.team,
            name: 'Sales',
            externalOrgId: 'hubspot-fixture-org',
            externalTeamId: 'hubspot-fixture-team',
            canConfigure,
          },
        ],
        authorities: [],
      })
    if (!pathname.startsWith('/api/v1/comms/hubspot-sync')) return base.respond(route, request)
    if (refusal && method !== 'GET') {
      const code = refusal
      refusal = null
      return failure(route, code)
    }
    if (pathname === '/api/v1/comms/hubspot-sync')
      return json(route, { teams: [team(ids.team, 'Sales'), team(ids.otherTeam, 'Support')] })
    if (pathname.endsWith('/connection')) {
      connected = method !== 'DELETE'
      return json(route, { connected })
    }
    if (pathname.endsWith('/config')) {
      Object.assign(config, JSON.parse(request.postData()))
      return json(route, config)
    }
    if (pathname.endsWith('/schema')) {
      const group = url.searchParams.get('group')
      const deepcrm = config.groups[group].fields.map((mapping) =>
        attr(
          mapping.deepcrm,
          {
            name: mapping.deepcrm === 'name' && group === 'contacts' ? 'personal_name' : 'text',
            option: 'status',
            currency: 'currency',
            datetime: 'datetime',
            json: 'json',
          }[mapping.codec] ?? 'text',
          mapping.codec === 'option' ? [{ id: 'new', label: 'New' }] : [],
        ),
      )
      const hubspot = config.groups[group].fields.flatMap((mapping) =>
        mapping.hubspot.map((key) =>
          attr(
            key,
            { option: 'enumeration', currency: 'number', datetime: 'datetime', json: 'json' }[
              mapping.codec
            ] ?? 'string',
            mapping.codec === 'option' ? [{ id: 'qualified', label: 'Qualified' }] : [],
          ),
        ),
      )
      deepcrm.push(attr('customer_code', 'text'))
      hubspot.push(attr('customer_code', 'string'))
      return json(route, { groups: [{ group, deepcrm, hubspot, errorCode: schemaError }] })
    }
    if (pathname.endsWith('/prepare')) {
      schemaError = null
      return json(route, { prepared: true })
    }
    if (pathname.endsWith('/runs') && method === 'POST') {
      items = makeItems()
      run = {
        id: ids.run,
        state: 'scanning',
        ownedByViewer: true,
        scanned: 0,
        total: items.length,
        needsReview: items.length,
        done: 0,
        errorCode: null,
        createdAt: '2026-09-30T09:00:00Z',
        updatedAt: '2026-09-30T09:00:00Z',
      }
      tick()
      return json(route, run)
    }
    if (pathname.endsWith('/step')) {
      if (pauseNextStep) {
        run.state = 'paused'
        run.errorCode = pauseNextStep
        pauseNextStep = null
      } else if (run.state === 'scanning') {
        run.state = 'review'
        run.scanned = 2
      } else if (run.state === 'applying') {
        run.done = items.length
        items.forEach((item) => {
          item.state = 'done'
        })
        run.state = 'completed'
      }
      tick()
      return json(route, run)
    }
    if (pathname.endsWith('/action')) {
      const { action } = JSON.parse(request.postData())
      run.state = { stop: 'stopped', resume: 'review', apply: 'applying', adopt: 'review' }[action]
      run.errorCode = null
      run.ownedByViewer = true
      tick()
      return json(route, run)
    }
    if (pathname.endsWith('/items'))
      return json(route, {
        items: items.filter((item) => !['done', 'skipped'].includes(item.state)),
        nextCursor: null,
      })
    if (pathname.endsWith('/candidates')) return json(route, { records: candidates, incomplete: true })
    if (pathname.endsWith('/decision')) {
      const item = items.find((entry) => pathname.includes(entry.id))
      const decision = JSON.parse(request.postData())
      if (decision.action === 'refresh') {
        item.state = 'review'
        item.errorCode = null
      }
      if (decision.action === 'skip') {
        item.state = 'skipped'
        run.done += 1
      }
      if (decision.action === 'create') item.state = 'ready'
      if (decision.action === 'link') {
        item.target = candidates.find((candidate) => candidate.id === decision.targetId)
        item.conflictFields = item.group === 'contacts' && !decision.fields.title ? ['title'] : []
        item.state = item.conflictFields.length ? 'review' : 'ready'
      }
      tick()
      return json(route, { reviewed: true })
    }
    unhandled.push({ pathname, method })
    return json(route, {})
  }
  return {
    ...state,
    respond,
    calls,
    ids,
    unhandled,
    get items() {
      return items
    },
    get run() {
      return run
    },
    connected: (value) => {
      connected = value
    },
    member: () => {
      canConfigure = false
    },
    refuse: (code) => {
      refusal = code
    },
    schemaError: (code) => {
      schemaError = code
    },
    pauseNext: (code = 'HUBSPOT_RATE_LIMITED') => {
      pauseNextStep = code
    },
    unknown: () => {
      run.state = 'review'
      items = [makeItems()[0]]
      items[0].state = 'unknown'
      items[0].errorCode = 'DELIVERY_UNKNOWN_RECONCILE_REQUIRED'
      tick()
    },
    stale: () => {
      items[0].state = 'stale'
      items[0].source.stamp = '2'
      tick()
    },
    inherited: () => {
      run.ownedByViewer = false
      run.state = 'stopped'
      tick()
    },
    allUnhandled: () => [...unhandled, ...base.unhandled],
  }
}
