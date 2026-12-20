import { createCommsFixtures } from '../comms/fixtures.mjs'

const send = (route, data) => route.fulfill({ contentType: 'application/json', status: 200,
  body: JSON.stringify({ data }) })
const field = (key, label, type = 'text', extra = {}) => ({ key, label, type, description: '',
  multiple: false, required: false, readOnly: false, custom: true, archivable: true,
  hasDefault: false, options: [], ...extra })
const choices = (values) => values.map((value) => ({ value, label: value }))

/** Independent browser boundary. Native provider/PG contracts are tested separately. */
export const createProfileFixture = (provider, options) => {
  const base = createCommsFixtures(options)
  const objects = { person: provider === 'hubspot' ? '0-1' : 'native-person',
    business: provider === 'hubspot' ? '0-2' : 'native-business',
    ...Object.fromEntries(['location', 'affiliation', 'address', 'financial_observation', 'social']
      .map((role, i) => [role, provider === 'hubspot' ? `2-${700 + i}` : `native-${role}`])) }
  const labels = { person: 'Contacts', business: 'Businesses', location: 'Locations',
    affiliation: 'Affiliations', address: 'Addresses', financial_observation: 'Financial observations',
    social: 'Social profiles' }
  let revision = 1
  let schemaRevision = 1
  let otherIdentity = false
  let canConfigure = true
  let partial = false
  let recovery = null
  let objectChallenge = null
  const writes = []
  const records = new Map(Object.values(objects).map((id) => [id, new Map()]))
  const relations = []
  const ref = (key, label, targets, role, multiple = false, extra = {}) => {
    const id = `${provider}-${role}`
    const fromRole = key === 'person' || ['business', 'location'].includes(key) ? 'affiliation'
      : key === 'nessie_legal_parent' || key === 'current_turnover' ? 'business'
      : ['nessie_owned_by', 'nessie_operated_by', 'nessie_physical_parent'].includes(key) ? 'location' : null
    if (fromRole) relations.push({ id, key: role, label, fromObjectId: objects[fromRole],
      toObjectId: objects[targets[0]], cardinality: multiple ? 'many_to_many' : 'many_to_one', fieldKey: key })
    return field(key, label, 'reference', { targetObjectIds: targets.map((role) => objects[role]),
      relationId: id, multiple, ...extra })
  }
  const fields = new Map([
    [objects.person, [field('name', 'Name', provider === 'deepcrm' ? 'personal_name' : 'text', { required: true }),
      field('email', 'Email', 'email'), field('notes', 'Notes', 'textarea')]],
    [objects.business, [field('name', 'Name', 'text', { required: true }), field('legal_name', 'Legal name'),
      field('registered_address', 'Registered address', 'location'),
      ref('nessie_legal_parent', 'Legal parent', ['business'], 'legal_parent', false, { readOnly: true }),
      ref('current_turnover', 'Current turnover', ['financial_observation'], 'current_turnover', false, { readOnly: true }),
      field('preferences', 'Preferences', provider === 'deepcrm' ? 'json' : 'textarea', { config: { schema: { type: 'object', additionalProperties: true,
        properties: { delivery: { type: 'string', title: 'Delivery instructions' } } } } }),
      field('private', 'Private note')]],
    [objects.location, [field('name', 'Name', 'text', { required: true }),
      field('kind', 'Kind', 'select', { options: choices(['venue', 'office', 'shop', 'warehouse', 'other']) }),
      field('address', 'Address', 'location'), field('opening_hours', 'Opening hours', 'hours'),
      ref('nessie_owned_by', 'Owned by', ['business'], 'owned_by', true),
      ref('nessie_operated_by', 'Operated by', ['business'], 'operated_by', true),
      ref('nessie_physical_parent', 'Physical parent', ['location'], 'physical_parent', false, { readOnly: true })]],
    [objects.affiliation, [field('name', 'Name', 'text', { required: true }),
      ref('person', 'Person', ['person'], 'affiliation_person', false, { required: true }),
      ref('business', 'Business', ['business'], 'affiliation_business'),
      ref('location', 'Location', ['location'], 'affiliation_location'),
      field('role', 'Role'), field('title', 'Job title'),
      field('start_date', 'Start date', 'date'), field('end_date', 'End date', 'date')]],
    [objects.address, [field('name', 'Name', 'text', { required: true }), field('address', 'Address', 'location'),
      field('entity', 'Customer', 'reference', { targetObjectIds: Object.values(objects) })]],
    [objects.financial_observation, [field('name', 'Name', 'text', { required: true }),
      field('metric', 'Metric', 'select', { options: choices(['turnover', 'revenue', 'other']), required: true }),
      field('money', 'Amount and currency', 'currency', { required: true }),
      field('period_start', 'Period start', 'date', { required: true }),
      field('period_end', 'Period end', 'date', { required: true }),
      field('observed_on', 'Observed on', 'date', { required: true }), field('source', 'Source', 'text', { required: true }),
      field('basis', 'Basis', 'select', { options: choices(['reported', 'estimated']), required: true }),
      field('entity', 'Customer', 'reference', { targetObjectIds: [objects.person, objects.business, objects.location],
        required: true, immutableOnUpdate: true })]],
    [objects.social, [field('name', 'Name', 'text', { required: true }), field('network', 'Network'),
      field('url', 'URL', 'url', { required: true }), field('entity', 'Customer', 'reference',
        { targetObjectIds: [objects.person, objects.business, objects.location], required: true })]],
  ])
  const mapping = { version: 1, objects, relations: Object.fromEntries(relations.map((r) => [r.key, [r.id]])),
    presentations: [] }
  const identities = () => [...records.keys()].map((id) => ({ id,
    key: Object.keys(objects).find((role) => objects[role] === id) ?? 'vehicle',
    label: labels[Object.keys(objects).find((role) => objects[role] === id)] ?? 'Vehicles', nameField: 'name' }))
  const schema = (objectId, kind = 'objects') => ({ kind, provider, teamId: base.ids.team,
    authorityId: 'profile-authority', authorityVersion: String(revision), schemaVersion: String(schemaRevision),
    objectId, objectType: identities().find((object) => object.id === objectId)?.key,
    nameField: 'name', canConfigure: true, fields: fields.get(objectId) })
  const directory = (objectId) => [...(records.get(objectId)?.values() ?? [])].map((record) => ({ ...record,
    provider, teamId: base.ids.team, authorityId: 'profile-authority', authorityVersion: String(revision), objectId }))
  const display = (value) => typeof value === 'object' ? value.full ?? [value.first, value.last].filter(Boolean).join(' ') : value
  const add = (role, id, values) => { records.get(objects[role]).set(id, { id, version: '1',
    displayName: display(values.name), values, redactedKeys: role === 'business' ? ['private'] : [] }); return id }
  add('business', 'second-business', { name: 'Harbour Holdings' })
  add('person', 'person-1', { name: provider === 'deepcrm'
    ? { first: 'Casey', last: 'Morgan', full: 'Casey Morgan', prefix: 'Dr', native_extension: 'preserve-name' }
    : 'Casey Morgan', email: 'casey@example.test' })
  const listRelations = (objectId, recordId, relation, direction) => {
    const sources = direction === 'from' ? [records.get(objectId).get(recordId)]
      : [...records.get(relation.fromObjectId).values()]
    const found = []
    for (const source of sources) {
      const refs = source?.values[relation.fieldKey]
      for (const entry of Array.isArray(refs) ? refs : refs ? [refs] : []) {
        if (direction === 'to' && entry.recordId !== recordId) continue
        const id = direction === 'from' ? entry.recordId : source.id
        const targetObject = direction === 'from' ? entry.objectId : relation.fromObjectId
        const target = records.get(targetObject)?.get(id)
        if (target) found.push({ linkId: `${source.id}:${entry.recordId}:${relation.id}`, relationId: relation.id,
          objectId: targetObject, recordId: id, displayName: target.displayName, direction, history: false })
      }
    }
    return found
  }
  return { ...base, objects, fields, records, writes, mapping, add, schema,
    setPartial: (value) => { partial = value }, setOtherIdentity: (value) => { otherIdentity = value },
    setCanConfigure: (value) => { canConfigure = value },
    async respond(route, request) {
      const url = new URL(request.url()), path = url.pathname, method = request.method()
      if (path === '/api/auth/me') return base.respond({ fulfill: (answer) => {
        const body = JSON.parse(answer.body)
        body.data.context.teamId = otherIdentity ? base.ids.otherTeam : base.ids.team
        if (otherIdentity) body.data.user.id = '99999999-9999-4999-8999-999999999991'
        return route.fulfill({ ...answer, body: JSON.stringify(body) })
      } }, request)
      if (path === '/api/v1/comms/crm-authorities') return send(route, { catalogEntryId: base.ids.endpoint,
        teams: [{ id: otherIdentity ? base.ids.otherTeam : base.ids.team, name: 'Support', canConfigure,
          externalOrgId: 'org', externalTeamId: 'external-team' }],
        authorities: otherIdentity ? [] : [{ teamId: base.ids.team, provider, providerAccountId: '123',
          externalOrgId: 'org', externalTeamId: 'external-team', objectType: 'person',
          displayNameAttribute: 'name', emailAttribute: 'email' }] })
      if (path.startsWith('/api/v1/comms/crm-profiles/')) {
        if (otherIdentity) return route.fulfill({ status: 404, body: JSON.stringify({ error: { code: 'CRM_SCOPE_NOT_FOUND' } }) })
        if (path.endsWith('/catalog')) return send(route, { ...schema(objects.business), objects: identities(),
          relations: relations.map(({ fieldKey: _fieldKey, ...relation }) => relation), mapping,
          capabilities: Object.fromEntries(['records', 'objectDefinition', 'associationMetadata', 'associationWrite']
            .map((key) => [key, { state: 'ready' }])) })
        if (path.endsWith('/setup') && method === 'GET') return send(route, null)
        if (path.endsWith('/objects') || path.endsWith('/objects/continue')) {
          const body = request.postDataJSON()
          if (provider === 'deepcrm' && path.endsWith('/objects')) {
            objectChallenge = body.definition
            return send(route, { state: 'confirmation', message: 'Create the Vehicles record type?', continuation: 'native-object-proof' })
          }
          const definition = objectChallenge ?? body.definition
          const id = provider === 'hubspot' ? '2-999' : 'native-vehicle'
          records.set(id, new Map()); fields.set(id, [field('name', 'Name', 'text', { required: true })])
          objectChallenge = null; revision++; schemaRevision++
          writes.push({ type: 'object', definition })
          return send(route, { state: 'done', objectId: id })
        }
        const match = path.match(/\/objects\/([^/]+)\/records\/([^/]+)\/relations(.*)$/)
        if (match) {
          const [, objectId, recordId, suffix] = match
          if (suffix === '/pending') return send(route, recovery?.objectId === objectId && recovery.recordId === recordId
            ? { state: 'partial', continuation: 'resume-native-pair', message: 'CRM_RELATION_REPLACEMENT_PARTIAL' } : null)
          if (suffix === '/continue') {
            const { relation, target } = recovery
            records.get(objectId).get(recordId).values[relation.fieldKey] = target
            recovery = null; revision++
            return send(route, { state: 'done' })
          }
          if (method === 'GET') return send(route, { records: listRelations(objectId, recordId,
            relations.find((r) => r.id === url.searchParams.get('relationId')), url.searchParams.get('relationDirection')),
            nextCursor: null })
          const body = request.postDataJSON(), relation = relations.find((r) => r.id === body.relationId)
          const source = records.get(objectId).get(recordId)
          const target = { objectId: body.targetObjectId, recordId: body.targetRecordId,
            displayName: records.get(body.targetObjectId).get(body.targetRecordId).displayName }
          if (partial && body.operation === 'replace_parent') {
            source.values[relation.fieldKey] = null; revision++; partial = false
            recovery = { objectId, recordId, relation, target }
            return send(route, { state: 'partial', continuation: 'resume-native-pair', message: 'CRM_RELATION_REPLACEMENT_PARTIAL' })
          }
          source.values[relation.fieldKey] = body.operation === 'unlink' ? null : target
          writes.push({ type: 'relationship', body }); revision++
          return send(route, { state: 'done' })
        }
      }
      if (path.startsWith('/api/v1/comms/crm-records/')) {
        const parts = path.slice(1).split('/'), kind = parts[4]
        let objectId = kind === 'businesses' ? objects.business : objects.person
        if (parts.length === 5) {
          objectId = url.searchParams.get('objectId') || objects[url.searchParams.get('role')] || objectId
          let rows = directory(objectId)
          const q = url.searchParams.get('query')?.toLowerCase()
          if (q) rows = rows.filter((record) => record.displayName.toLowerCase().includes(q))
          return send(route, { records: rows, scopes: [{ teamId: base.ids.team, status: 'ready', nextCursor: null }], nextCursor: null })
        }
        if (parts[7] === 'objects') { objectId = decodeURIComponent(parts[8]); parts.splice(7, 2) }
        if (otherIdentity) return route.fulfill({ status: 404, body: JSON.stringify({ error: { code: 'CRM_SCOPE_NOT_FOUND' } }) })
        const operation = parts[7], id = parts[8]
        if (method === 'GET') return send(route, operation === 'schema' ? schema(objectId, kind)
          : { schema: schema(objectId, kind), record: records.get(objectId).get(id) })
        const body = request.postDataJSON()
        writes.push({ type: operation, objectId, method, body })
        if (operation === 'fields') {
          fields.get(objectId).push(field(body.field.key, body.field.label, body.field.type, body.field))
          schemaRevision++
        } else {
          const record = method === 'POST' ? { id: `created-${records.get(objectId).size}`, version: '0',
            values: {}, redactedKeys: objectId === objects.business ? ['private'] : [] }
            : records.get(objectId).get(id)
          record.values = { ...record.values, ...body.values }; record.displayName = display(record.values.name)
          record.version = String(Number(record.version) + 1); records.get(objectId).set(record.id, record)
          revision++
          return send(route, { state: 'done', ...(method === 'POST' ? { recordId: record.id } : {}) })
        }
        revision++
        return send(route, { state: 'done' })
      }
      return base.respond(route, request)
    },
  }
}
