import { createCommsFixtures } from '../comms/fixtures.mjs'

const json = (route, data) =>
  route.fulfill({ body: JSON.stringify({ data }), contentType: 'application/json', status: 200 })
const field = (key, label, type = 'text', extra = {}) => ({
  key,
  label,
  type,
  description: '',
  multiple: false,
  required: false,
  readOnly: false,
  custom: true,
  archivable: true,
  options: [],
  hasDefault: false,
  ...extra,
})

export const createCrmFixture = (provider) => {
  const base = createCommsFixtures()
  const calls = []
  let revision = 1
  let challenge = null
  let refuse = false
  let ambiguousLegacy = false
  let authorityFailure = false
  let uncertainCreate = false
  let recordChallenge = false
  const objectIds = {
    contacts: provider === 'hubspot' ? '0-1' : 'obj-person',
    businesses: provider === 'hubspot' ? '0-2' : 'obj-company',
    locations: provider === 'hubspot' ? '0-3' : 'obj-location',
  }
  const name = provider === 'hubspot' ? 'firstname' : 'name'
  const fields = {
    contacts: [
      field(name, 'Name', 'text', { required: true, custom: false, archivable: false }),
      field('loyalty', 'Loyalty', 'number'),
      field('private', 'Private note'),
    ],
    businesses: [
      field('name', 'Name', 'text', { required: true, custom: false, archivable: false }),
      field('turnover', 'Turnover', 'number'),
      field('private', 'Private note'),
    ],
    locations: [
      field('name', 'Name', 'text', { required: true, custom: false, archivable: false }),
      field('kind', 'Kind', 'select', { options: [{ value: 'office', label: 'Office' }] }),
    ],
  }
  const records = {
    contacts: {
      id: 'record-1',
      displayName: 'Casey Morgan',
      version: '1',
      values: { [name]: 'Casey Morgan', loyalty: 2 },
      redactedKeys: ['private'],
    },
    businesses: {
      id: 'record-1',
      displayName: 'Harbour Workshop',
      version: '1',
      values: { name: 'Harbour Workshop', turnover: 10 },
      redactedKeys: ['private'],
    },
    locations: {
      id: 'location-1', displayName: 'Harbour Office', version: '1',
      values: { name: 'Harbour Office', kind: 'office' }, redactedKeys: [],
    },
  }
  const schema = (kind, routeKind = kind) => ({
    kind: routeKind,
    provider,
    teamId: base.ids.team,
    authorityId: 'fixture-authority',
    objectId: objectIds[kind],
    objectType: kind === 'businesses' ? 'company' : kind === 'locations' ? 'location' : 'person',
    nameField: kind === 'contacts' ? name : 'name',
    authorityVersion: String(revision),
    schemaVersion: String(revision),
    canConfigure: true,
    fields: fields[kind],
  })
  return {
    ...base,
    calls,
    records,
    fields,
    setRefuse: (value) => {
      refuse = value
    },
    setAmbiguousLegacy: (value) => {
      ambiguousLegacy = value
    },
    setAuthorityFailure: (value) => {
      authorityFailure = value
    },
    setUncertainCreate: (value) => {
      uncertainCreate = value
    },
    /** The next record write is answered with a DeepCRM-style confirmation. */
    setRecordChallenge: (value) => {
      recordChallenge = value
    },
    /** Somebody else saves the record in the CRM: its version and the authority's revision move on. */
    changeElsewhere: (kind, values) => {
      records[kind].values = { ...records[kind].values, ...values }
      records[kind].displayName = String(records[kind].values[kind === 'contacts' ? name : 'name'])
      records[kind].version = String(Number(records[kind].version) + 1)
      revision += 1
    },
    async respond(route, request) {
      const url = new URL(request.url())
      const path = url.pathname
      if (path === '/api/auth/me')
        return base.respond(
          {
            fulfill: (answer) => {
              const body = JSON.parse(answer.body)
              body.data.context.teamId = base.ids.team
              return route.fulfill({ ...answer, body: JSON.stringify(body) })
            },
          },
          request,
        )
      if (path === '/api/comms/crm-authorities' && authorityFailure)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'CRM_UNAVAILABLE' } }),
        })
      if (path === '/api/comms/crm-authorities')
        return json(route, {
          catalogEntryId: base.ids.endpoint,
          teams: [
            {
              id: base.ids.team,
              name: 'Support',
              externalOrgId: 'org-1',
              externalTeamId: 'external-team',
              canConfigure: true,
            },
          ],
          authorities: [
            {
              teamId: base.ids.team,
              externalOrgId: 'org-1',
              externalTeamId: 'external-team',
              provider,
              providerAccountId: '123',
              objectType: 'person',
              displayNameAttribute: 'name',
              emailAttribute: 'emails',
              phoneAttribute: null,
            },
            ...(ambiguousLegacy
              ? [
                  {
                    teamId: '99999999-9999-4999-8999-999999999999',
                    externalOrgId: 'org-1',
                    externalTeamId: 'external-team',
                    provider,
                    providerAccountId: '123',
                    objectType: 'person',
                    displayNameAttribute: 'name',
                    emailAttribute: 'emails',
                    phoneAttribute: null,
                  },
                ]
              : []),
          ],
        })
      if (path.endsWith('/catalog') && path.startsWith('/api/comms/crm-profiles/'))
        return json(route, {
          teamId: base.ids.team,
          provider,
          authorityId: 'fixture-authority',
          authorityVersion: String(revision),
          schemaVersion: String(revision),
          canConfigure: true,
          objects: Object.entries(objectIds).map(([kind, id]) => ({
            id,
            key: kind,
            label: kind === 'contacts' ? 'Contacts' : kind === 'businesses' ? 'Businesses' : 'Locations',
            nameField: kind === 'contacts' ? name : 'name',
          })),
          relations: [],
          capabilities: {
            records: { state: 'ready' },
            objectDefinition: { state: 'ready' },
            associationMetadata: { state: 'ready' },
            associationWrite: { state: 'ready' },
          },
          mapping: {
            version: 1,
            objects: { person: objectIds.contacts, business: objectIds.businesses,
              location: objectIds.locations },
            relations: {},
            presentations: [],
          },
        })
      if (path.endsWith('/relations/pending')) return json(route, null)
      // A person's record page asks what newsletters know of them: nothing here.
      if (path.startsWith('/api/comms/newsletter/records/') && request.method() === 'GET')
        return json(route, { recent: [], skipped: [] })
      if (!path.startsWith('/api/comms/crm-records/')) return base.respond(route, request)
      const parts = path.split('/')
      const routeKind = parts[4]
      let kind = routeKind
      if (kind === 'objects' && parts.length === 5) {
        kind = Object.keys(objectIds).find((key) => objectIds[key] === url.searchParams.get('objectId'))
      }
      if (parts[7] === 'objects') {
        kind = Object.keys(objectIds).find((key) => objectIds[key] === parts[8])
        parts.splice(7, 2)
      }
      const operation = parts[7]
      if (!fields[kind]) return route.fulfill({ status: 404, body: '{}' })
      if (parts.length === 5)
        return json(route, {
          records: records[kind].displayName.toLowerCase().includes(
            (url.searchParams.get('query') ?? '').toLowerCase()) ? [
            {
              ...records[kind],
              provider,
              teamId: base.ids.team,
              objectId: objectIds[kind],
              authorityId: 'fixture-authority',
              authorityVersion: String(revision),
            },
          ] : [],
          scopes: [{ teamId: base.ids.team, status: 'ready', nextCursor: null }],
          nextCursor: null,
        })
      if (request.method() === 'GET' && operation === 'schema' && authorityFailure)
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'CRM_UNAVAILABLE', message: 'CRM_UNAVAILABLE' } }),
        })
      if (request.method() === 'GET')
        return json(
          route,
          operation === 'schema'
            ? schema(kind, routeKind)
            : { schema: schema(kind, routeKind), record: { ...records[kind], id: parts[8] } },
        )
      const body = request.postDataJSON()
      calls.push({ kind, provider, operation, method: request.method(), body, path })
      if (refuse)
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'CRM_UNAUTHORIZED', message: 'CRM_UNAUTHORIZED' } }),
        })
      if (operation === 'fields' && parts[9] === 'archive') {
        if (provider === 'deepcrm') {
          challenge = { kind, key: parts[8] }
          return json(route, {
            state: 'confirmation',
            message: 'This will hide 1 existing value. Proceed?',
            continuation: 'fixture-sealed',
          })
        }
        fields[kind] = fields[kind].filter((item) => item.key !== parts[8])
      } else if (operation === 'continue') {
        if (!challenge || body.continuation !== 'fixture-sealed' || body.confirmed !== true)
          throw new Error('Invalid confirmation')
        if (challenge.values) {
          records[challenge.kind].values = { ...records[challenge.kind].values, ...challenge.values }
          records[challenge.kind].version = String(Number(records[challenge.kind].version) + 1)
        } else fields[challenge.kind] = fields[challenge.kind].filter((item) => item.key !== challenge.key)
        challenge = null
      } else if (operation === 'fields') {
        if (body.field.key === 'approval_gate') return json(route, { state: 'approval_required' })
        const definition = { ...field(body.field.key, body.field.label, body.field.type), ...body.field }
        fields[kind] = [...fields[kind].filter((item) => item.key !== definition.key), definition]
      } else if (operation === 'records') {
        // The record's version and the authority's revision a write was judged against must be current.
        if (request.method() === 'PATCH' && (body.authorityVersion !== String(revision)
          || body.schemaVersion !== String(revision) || body.version !== records[kind].version)) {
          const code = body.version === records[kind].version ? 'CRM_AUTHORITY_CHANGED' : 'CRM_RECORD_CHANGED'
          return route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code, message: code } }),
          })
        }
        if (request.method() === 'PATCH' && recordChallenge) {
          recordChallenge = false
          challenge = { kind, values: body.values }
          return json(route, {
            state: 'confirmation',
            message: 'DeepCRM asks before this change is saved. Save it?',
            continuation: 'fixture-sealed',
          })
        }
        records[kind].values = { ...records[kind].values, ...body.values }
        records[kind].displayName = String(records[kind].values[kind === 'contacts' ? name : 'name'])
        records[kind].version = String(Number(records[kind].version) + 1)
        if (request.method() === 'POST') records[kind].id = kind === 'locations' ? 'created-location' : 'created-business'
      }
      revision += 1
      if (uncertainCreate && operation === 'records' && request.method() === 'POST') {
        return route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'CRM_INVALID_RESPONSE' } }),
        })
      }
      return json(route, {
        state: 'done',
        ...(operation === 'records' && request.method() === 'POST'
          ? { recordId: kind === 'locations' ? 'created-location' : 'created-business' } : {}),
      })
    },
  }
}
