import { createProfileFixture } from './profile-fixture.mjs'

const send = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
const nameField = { key: 'name', label: 'Name', type: 'text', description: '', multiple: false,
  required: true, readOnly: false, custom: true, archivable: true, hasDefault: false, options: [] }

/** The existing real-shell CRM boundary, with deliberately colliding provider labels. */
export const createRelationshipsFixture = () => {
  const base = createProfileFixture('deepcrm')
  const business = base.objects.business
  base.add('business', 'other-business', { name: 'Harbour Bakery' })
  const objectLabels = { 'demo-notes': 'Notes', 'demo-tasks': 'Tasks', 'demo-activities': 'Activities',
    'demo-other-notes': 'Notes' }
  for (const [id, label] of Object.entries(objectLabels)) {
    base.records.set(id, new Map([[`${id}-1`, { id: `${id}-1`, version: '1', displayName: `${label} example`,
      values: { name: `${label} example` }, redactedKeys: [] }]]))
    base.fields.set(id, [nameField])
  }
  const relation = (id, from, to, label = 'about', cardinality = 'many_to_many') => ({ id, key: id, label,
    fromObjectId: from, toObjectId: to, cardinality })
  const relations = [relation('note-about', 'demo-notes', business),
    relation('task-for', 'demo-tasks', business, 'for'),
    relation('activity-about', 'demo-activities', business),
    relation('employment', base.objects.person, business, 'works at'),
    relation('task-about', 'demo-tasks', business),
    relation('self', business, business, 'refers to'),
    relation('polymorphic', business, null, 'mentions'),
    relation('same-label-other-object', 'demo-other-notes', business, 'about', 'many_to_one'),
    relation('missing-type', 'not-in-catalog', business, 'about')]
  const links = []
  const indistinguishableRelation = { ...relations[0], id: 'separate-identical-definition' }
  const reads = []
  const directoryReads = []
  let unavailableQuery = null
  const writes = []
  const writePaths = []
  let mode = 'done'
  let pending = null
  let permitted = true
  let advanced = false
  let identical = false
  let foreignRows = false
  const apply = body => {
    const choice = [...relations, ...(identical ? [indistinguishableRelation] : [])]
      .find(relation => relation.id === body.relationId)
    if (!choice) throw new Error('Unknown relationship')
    const targetType = body.direction === 'from' ? choice.toObjectId : choice.fromObjectId
    if (targetType !== null && targetType !== body.targetObjectId) throw new Error('Wrong relationship endpoint')
    if (!base.records.get(body.targetObjectId)?.has(body.targetRecordId)) throw new Error('Unknown target')
    if (body.operation === 'unlink') {
      const index = links.findIndex(link => link.relationId === body.relationId
        && link.direction === body.direction && link.recordId === body.targetRecordId)
      if (index !== -1) links.splice(index, 1)
    } else links.push({ relationId: body.relationId, direction: body.direction, linkId: `demo-link-${links.length}`,
      objectId: body.targetObjectId, recordId: body.targetRecordId, history: false,
      displayName: base.records.get(body.targetObjectId).get(body.targetRecordId).displayName })
  }
  return { ...base, relations, reads, directoryReads, relationshipWrites: writes, writePaths, links,
    failSearchOnce: query => { unavailableQuery = query },
    setMode: value => { mode = value }, setPermitted: value => { permitted = value },
    setAdvanced: value => { advanced = value },
    setIdentical: value => { identical = value }, setForeignRows: value => { foreignRows = value },
    async respond(route, request) {
      const url = new URL(request.url())
      if (url.pathname === '/api/v1/comms/outbox/summary') return send(route, {
        counts: { to_review: 0, with_agent: 0, scheduled: 0, sent: 0, skipped: 0 }, requests: [],
      })
      if (url.pathname.includes('/crm-profiles/') && url.pathname.endsWith('/watch')) return send(route, { watch: null })
      if (url.pathname.includes('/crm-profiles/') && url.pathname.endsWith('/watch/targets')) return send(route, { agentIds: [] })
      if (url.pathname.endsWith('/catalog')) return base.respond({ fulfill: answer => {
        const body = JSON.parse(answer.body)
        body.data.objects = body.data.objects.map(object => ({
          ...object, label: objectLabels[object.id] ?? object.label,
        }))
        body.data.relations = advanced ? relations : relations.slice(0, 5); body.data.mapping = null
        if (identical) body.data.relations = [...body.data.relations, indistinguishableRelation]
        body.data.capabilities.associationWrite = { state: permitted ? 'ready' : 'unauthorized' }
        return route.fulfill({ ...answer, body: JSON.stringify(body) })
      } }, request)
      if (url.pathname.includes('/crm-profiles/') && url.pathname.endsWith('/relations/pending')) return send(route, null)
      if (url.pathname.includes('/crm-profiles/') && url.pathname.endsWith('/relations/continue')) {
        const body = request.postDataJSON()
        if (body.continuation !== 'demo-relationship-confirm' || !pending) throw new Error('Invalid continuation')
        apply(pending); pending = null
        return send(route, { state: 'done' })
      }
      if (url.pathname.includes('/crm-profiles/') && url.pathname.endsWith('/relations')) {
        if (request.method() === 'GET') {
          const identity = { relationId: url.searchParams.get('relationId'), direction: url.searchParams.get('relationDirection') }
          reads.push(identity)
          return send(route, { records: links.filter(link => link.relationId === identity.relationId
            && link.direction === identity.direction), nextCursor: null })
        }
        const body = request.postDataJSON(); writes.push(body); writePaths.push(url.pathname)
        if (!permitted || mode === 'denied') return route.fulfill({ status: 403, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'CRM_FIELD_NOT_WRITABLE', message: 'CRM_FIELD_NOT_WRITABLE' } }) })
        if (mode === 'confirmation') {
          pending = body
          return send(route, { state: 'confirmation', message: 'Link these demo records?', continuation: 'demo-relationship-confirm' })
        }
        apply(body)
        return send(route, { state: 'done' })
      }
      if (url.pathname === '/api/v1/comms/crm-records/objects') return base.respond({ fulfill: answer => {
        directoryReads.push(Object.fromEntries(url.searchParams))
        if (unavailableQuery && url.searchParams.get('query') === unavailableQuery) {
          unavailableQuery = null
          return send(route, { records: [], nextCursor: null,
            scopes: [{ teamId: base.ids.team, status: 'CRM_UNAVAILABLE', nextCursor: null }] })
        }
        const body = JSON.parse(answer.body)
        const example = body.data.records[0]
        if (example && foreignRows) body.data.records.push(
          { ...example, id: 'foreign-team', teamId: base.ids.otherTeam, displayName: 'Foreign team record' },
          { ...example, id: 'foreign-authority', authorityId: 'other-authority', displayName: 'Foreign authority record' },
          { ...example, id: 'foreign-provider', provider: 'hubspot', displayName: 'Foreign provider record' },
          { ...example, id: 'wrong-type', objectId: business, displayName: 'Wrong record type' })
        return route.fulfill({ ...answer, body: JSON.stringify(body) })
      } }, request)
      return base.respond(route, request)
    },
  }
}
