import { createWatchFixture } from '../crm-record-watch/fixtures.mjs'

const json = (route, data) => route.fulfill({ status: 200, contentType: 'application/json',
  body: JSON.stringify({ data }) })
const failure = (route, state) => route.fulfill({ status: state === 'not_found' ? 404 : 409,
  contentType: 'application/json', body: JSON.stringify({ error: { code: 'FINANCE_CLIENT_' + state.toUpperCase(),
    message: 'Fixture refusal', details: { state } } }) })

/** Real router/shell plus complete CRM person/task/watch fixtures; every Finance answer is explicit. */
export const createClientsFinanceFixture = () => {
  const base = createWatchFixture()
  const calls = []
  let pilot = true
  let failureState = null
  let capabilitiesState = null
  const roleFailures = new Map()
  let invalidCursor = false
  let empty = false
  let paged = false
  let long = false
  let businessName = 'Live Harbour Studio'
  let delayed = null
  let release = () => {}
  let heldReady = Promise.resolve()
  let notifyHeld = () => {}
  const heldCompletions = []
  const replyOutcomes = []
  let changedTeam = false
  let changedPrincipal = false
  let locale = 'en-GB'
  let role = 'owner'
  let currentMe = null
  const token = () => 'fixture.' + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))
    .toString('base64url') + '.fixture'
  const applyViewer = me => {
    me.user.superAdmin = pilot
    me.user.roleIds = [role]
    me.user.preferences = { ...me.user.preferences, language: locale }
    if (changedTeam) me.context.teamId = base.ids.otherTeam
    if (changedPrincipal) me.user.id = base.ids.colleague
    return me
  }
  const binding = { organizationId: base.shell.ids.organization, teamId: base.ids.team, provider: 'deepcrm',
    authorityBindingId: '11111111-abcd-4111-8111-111111111111',
    authorityId: '22222222-abcd-4222-8222-222222222222', namespaceId: '33333333-abcd-4333-8333-333333333333' }
  const roles = [{ state: 'ready', role: 'business', nativeObjectId: 'obj-company', objectType: 'company',
    label: 'Businesses', schemaVersion: '1' }, { state: 'ready', role: 'person', nativeObjectId: 'obj-person',
    objectType: 'person', label: 'People', schemaVersion: '1' }]
  const provenance = { source: 'deepcrm', visibility: 'current_viewer', observedAt: '2026-11-08T00:00:00Z',
    authorityVersion: '1', catalogSchemaVersion: '1', financialRecords: 'unavailable' }
  const reference = (role, id = 'record-1') => ({ organizationId: binding.organizationId,
    teamId: binding.teamId, provider: binding.provider, authorityBindingId: binding.authorityBindingId,
    nativeObjectId: role === 'person' ? 'obj-person' : 'obj-company', nativeRecordId: id })
  const record = (role, id) => ({ reference: reference(role, id), role,
    displayName: role === 'person' ? 'Casey Morgan' : businessName + (long ? ' — very long permitted business name'.repeat(8) : ''),
    schemaVersion: '1', recordVersion: '1', redactedKeys: ['private'], contactFields: [{ key: 'email',
      label: 'Email', type: 'email', value: id === 'record-1' ? 'one@example.invalid' : 'two@example.invalid' }] })
  base.records.businesses.displayName = 'Live Harbour Studio'
  base.records.businesses.values.name = 'Live Harbour Studio'
  const path = (role = 'business', id = 'record-1', copiedBinding = binding.authorityBindingId) =>
    '/finance/live/clients/deepcrm/' + binding.teamId + '/' + copiedBinding + '/'
      + (role === 'person' ? 'obj-person' : 'obj-company') + '/' + id
  return { ...base, binding, roles, provenance, reference, record, path, calls, replyOutcomes,
    setFailure: state => { failureState = state }, setCapabilitiesState: state => { capabilitiesState = state },
    setPaging: value => { paged = value },
    setRoleFailure: (role, state) => { if (state) roleFailures.set(role, state); else roleFailures.delete(role) },
    expireNextCursor: () => { invalidCursor = true },
    setEmpty: value => { empty = value }, setLong: value => { long = value }, setPilot: value => { pilot = value },
    setBusinessName: value => {
      businessName = value; base.records.businesses.displayName = value; base.records.businesses.values.name = value
    },
    setTeam: value => { changedTeam = value }, setPrincipal: value => { changedPrincipal = value },
    token,
    setRole: value => { role = value },
    setLocale: value => { locale = value },
    hold: () => {
      delayed = new Promise(done => { release = done })
      heldReady = new Promise(done => { notifyHeld = done })
    },
    waitForHeld: () => heldReady,
    waitForReleasedReplies: () => Promise.all(heldCompletions),
    release: () => { delayed = null; release() },
    async respond(route, request) {
      const url = new URL(request.url()), pathname = url.pathname
      if (pathname === '/api/mandatory-actions' && request.method() === 'GET') return json(route, [])
      if (pathname === '/api/auth/refresh') {
        if (!currentMe) throw new Error('Session must be read before renewal')
        currentMe = applyViewer(structuredClone(currentMe))
        return json(route, { token: token(), me: currentMe })
      }
      calls.push({ pathname, query: Object.fromEntries(url.searchParams), method: request.method() })
      if (pathname === '/api/finance/drafts' && request.method() === 'GET')
        return json(route, { drafts: [], nextAfterId: null, coverage: 'exhausted', financialMeaning: 'draft_intent_only' })
      if (request.method() === 'GET' && ['/api/finance/cash', '/api/finance/cash/reports/overview',
        '/api/finance/general-ledger', '/api/finance/payroll/access'].includes(pathname))
        return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({
          error: { code: 'FINANCE_CASH_DENIED', message: 'This resource is outside the fixture grants' },
        }) })
      if (pathname === '/api/finance/native/context' && request.method() === 'GET')
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({
          error: { code: 'FINANCE_NATIVE_UNAVAILABLE', message: 'Explicit native fixture refusal' },
        }) })
      if (pathname === '/api/finance/drafts/capabilities' && request.method() === 'GET')
        return json(route, { contractVersion: 1, organizationId: binding.organizationId, teamId: binding.teamId,
          actions: { create: false, edit: false, revoke: false } })
      if (pathname.startsWith('/api/finance/clients')) {
        if (request.method() !== 'GET') throw new Error('P1 must never write')
        if (pathname === '/api/finance/clients/create-admission') return failure(route, 'unsupported')
        if (pathname.endsWith('/capabilities')) return json(route, capabilitiesState
          ? { state: capabilitiesState, code: 'FIXTURE_' + capabilitiesState.toUpperCase() }
          : { state: 'ready', binding, roles: roles.map(role => roleFailures.has(role.role)
              ? { role: role.role, state: roleFailures.get(role.role), code: 'FIXTURE_ROLE_FAILURE' } : role), provenance })
        const requestedRole = url.searchParams.get('nativeObjectId') === 'obj-person'
          || url.searchParams.get('role') === 'person' ? 'person' : 'business'
        // Freeze the entire reply decision before the barrier, including a successful old response.
        let admittedFailure = failureState ?? roleFailures.get(requestedRole) ?? null
        const snapshot = record(requestedRole, url.searchParams.get('nativeRecordId') ?? 'record-1')
        const exact = pathname.endsWith('/resolve')
        if (exact && url.searchParams.get('authorityBindingId') !== binding.authorityBindingId)
          admittedFailure = 'binding_changed'
        if (!exact && pathname !== '/api/finance/clients')
          throw new Error('Unimplemented Finance fixture route: ' + pathname)
        if (!exact && invalidCursor && url.searchParams.has('cursor')) {
          admittedFailure = 'invalid_cursor'; invalidCursor = false
        }
        const query = url.searchParams.get('query')?.toLowerCase()
        const rows = [snapshot, record(snapshot.role, 'record-2')]
          .filter(item => !query || item.displayName.toLowerCase().includes(query))
        const next = paged && !url.searchParams.has('cursor') && rows.length > 1
        const body = exact ? { client: snapshot, binding, provenance }
          : { binding, provenance, coverage: next ? 'page' : 'exhausted',
              records: empty ? [] : paged ? rows.slice(next ? 0 : 1, next ? 1 : 2) : rows,
              nextCursor: next ? 'fixture-sealed-next' : null }
        const barrier = delayed
        let finished = () => {}
        if (barrier) {
          heldCompletions.push(new Promise(done => { finished = done }))
          notifyHeld(); await barrier
        }
        try {
          if (admittedFailure) await failure(route, admittedFailure)
          else await json(route, body)
          if (barrier) replyOutcomes.push({ pathname, admitted: admittedFailure ?? 'success', delivery: 'fulfilled' })
        } catch (error) {
          if (!request.failure()) throw error
          if (barrier) replyOutcomes.push({ pathname, admitted: admittedFailure ?? 'success', delivery: 'aborted' })
        } finally { finished() }
        return
      }
      if (pathname === '/api/comms/outreach/batches' && request.method() === 'GET')
        return json(route, { rows: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } })
      return base.respond({ fulfill: answer => {
        if (!answer.body) return route.fulfill(answer)
        let body
        try { body = JSON.parse(answer.body) } catch { return route.fulfill(answer) }
        if (pathname === '/api/auth/me' || pathname === '/api/auth/refresh') {
          const me = body.data?.me ?? body.data
          if (me?.user && me?.context) {
            applyViewer(me)
            currentMe = structuredClone(me)
          }
        }
        if (body.data?.schema) body.data.schema.authorityId = binding.authorityId
        if (pathname.endsWith('/catalog') && body.data) body.data.authorityId = binding.authorityId
        if (body.data?.record && pathname.endsWith('/records/record-2')) body.data.record.id = 'record-2'
        return route.fulfill({ ...answer, body: JSON.stringify(body) })
      } }, request)
    },
  }
}
