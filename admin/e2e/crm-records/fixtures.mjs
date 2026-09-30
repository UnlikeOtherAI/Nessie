import { createCommsFixtures } from '../comms/fixtures.mjs'

const json = (route, data) => route.fulfill({ body: JSON.stringify({ data }), contentType: 'application/json', status: 200 })
const field = (key, label, type = 'text', extra = {}) => ({ key, label, type, description: '', multiple: false,
  required: false, readOnly: false, custom: true, archivable: true, options: [], hasDefault: false, ...extra })

export const createCrmFixture = (provider) => {
  const base = createCommsFixtures(); const calls = []; let revision = 1; let challenge = null; let refuse = false
  let ambiguousLegacy = false
  let authorityFailure = false
  let uncertainCreate = false
  const name = provider === 'hubspot' ? 'firstname' : 'name'
  const fields = {
    contacts: [field(name, 'Name', 'text', { required: true, custom: false, archivable: false }),
      field('loyalty', 'Loyalty', 'number'), field('private', 'Private note')],
    businesses: [field('name', 'Name', 'text', { required: true, custom: false, archivable: false }),
      field('turnover', 'Turnover', 'number'), field('private', 'Private note')],
  }
  const records = {
    contacts: { id: 'record-1', displayName: 'Casey Morgan', version: '1', values: { [name]: 'Casey Morgan', loyalty: 2 },
      redactedKeys: ['private'] },
    businesses: { id: 'record-1', displayName: 'Harbour Workshop', version: '1', values: { name: 'Harbour Workshop', turnover: 10 },
      redactedKeys: ['private'] },
  }
  const schema = (kind) => ({ kind, provider, teamId: base.ids.team,
    objectType: kind === 'businesses' ? 'company' : 'person', nameField: kind === 'contacts' ? name : 'name',
    authorityVersion: String(revision), schemaVersion: String(revision), canConfigure: true, fields: fields[kind] })
  return { ...base, calls, records, fields, setRefuse: (value) => { refuse = value },
    setAmbiguousLegacy: (value) => { ambiguousLegacy = value },
    setAuthorityFailure: (value) => { authorityFailure = value },
    setUncertainCreate: (value) => { uncertainCreate = value },
    async respond(route, request) {
      const url = new URL(request.url()); const path = url.pathname
      if (path === '/api/auth/me') return base.respond({ fulfill: (answer) => {
        const body = JSON.parse(answer.body); body.data.context.teamId = base.ids.team
        return route.fulfill({ ...answer, body: JSON.stringify(body) })
      } }, request)
      if (path === '/api/comms/crm-authorities' && authorityFailure) return route.fulfill({ status: 503,
        contentType: 'application/json', body: JSON.stringify({ error: { code: 'CRM_UNAVAILABLE' } }) })
      if (path === '/api/comms/crm-authorities') return json(route, { catalogEntryId: base.ids.endpoint,
        teams: [{ id: base.ids.team, name: 'Support', externalOrgId: 'org-1', externalTeamId: 'external-team', canConfigure: true }],
        authorities: [{ teamId: base.ids.team, externalOrgId: 'org-1', externalTeamId: 'external-team', provider,
          providerAccountId: '123', objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails', phoneAttribute: null },
        ...(ambiguousLegacy ? [{ teamId: '99999999-9999-4999-8999-999999999999', externalOrgId: 'org-1',
          externalTeamId: 'external-team', provider, providerAccountId: '123', objectType: 'person',
          displayNameAttribute: 'name', emailAttribute: 'emails', phoneAttribute: null }] : [])],
      })
      if (!path.startsWith('/api/comms/crm-records/')) return base.respond(route, request)
      const parts = path.split('/'); const kind = parts[4]; const operation = parts[7]
      if (!fields[kind]) return route.fulfill({ status: 404, body: '{}' })
      if (parts.length === 5) return json(route, {
        records: [{ ...records[kind], provider, teamId: base.ids.team }],
        scopes: [{ teamId: base.ids.team, status: 'ready', nextCursor: null }], nextCursor: null })
      if (request.method() === 'GET') return json(route, operation === 'schema' ? schema(kind)
        : { schema: schema(kind), record: { ...records[kind], id: parts[8] } })
      const body = request.postDataJSON()
      calls.push({ kind, provider, operation, method: request.method(), body, path })
      if (refuse) return route.fulfill({ status: 403, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'CRM_UNAUTHORIZED', message: 'CRM_UNAUTHORIZED' } }) })
      if (operation === 'fields' && parts[9] === 'archive') {
        if (provider === 'deepcrm') {
          challenge = { kind, key: parts[8] }
          return json(route, { state: 'confirmation', message: 'This will hide 1 existing value. Proceed?', continuation: 'fixture-sealed' })
        }
        fields[kind] = fields[kind].filter((item) => item.key !== parts[8])
      } else if (operation === 'continue') {
        if (!challenge || body.continuation !== 'fixture-sealed' || body.confirmed !== true) throw new Error('Invalid confirmation')
        fields[challenge.kind] = fields[challenge.kind].filter((item) => item.key !== challenge.key); challenge = null
      } else if (operation === 'fields') {
        if (body.field.key === 'approval_gate') return json(route, { state: 'approval_required' })
        const definition = { ...field(body.field.key, body.field.label, body.field.type), ...body.field }
        fields[kind] = [...fields[kind].filter((item) => item.key !== definition.key), definition]
      } else if (operation === 'records') {
        records[kind].values = { ...records[kind].values, ...body.values }
        records[kind].displayName = String(records[kind].values[kind === 'contacts' ? name : 'name'])
        records[kind].version = String(Number(records[kind].version) + 1)
        if (request.method() === 'POST') records[kind].id = 'created-business'
      }
      revision += 1
      if (uncertainCreate && operation === 'records' && request.method() === 'POST') {
        return route.fulfill({ status: 502, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'CRM_INVALID_RESPONSE' } }) })
      }
      return json(route, { state: 'done', ...(operation === 'records' && request.method() === 'POST'
        ? { recordId: 'created-business' } : {}) })
    },
  }
}
