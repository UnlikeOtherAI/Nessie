import { createPersonFixture } from '../crm-person/fixtures.mjs'

const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
const failure = (route, code) => route.fulfill({ status: code === 'CRM_UNAUTHORIZED' ? 403 : 409,
  contentType: 'application/json', body: JSON.stringify({ error: { code, message: code } }) })
export const createRecoveryFixture = () => {
  const base = createPersonFixture()
  const records = { 'record-1': { ...base.records.contacts, deletedAt: null },
    'business-1': { ...base.records.businesses, id: 'business-1', deletedAt: null },
    'note-1': { id: 'note-1', displayName: 'A useful introduction', version: '1', deletedAt: null,
      values: { title: 'A useful introduction', body: 'Casey leads partnerships.' }, redactedKeys: [] } }
  records['record-1'].values.company = { ...records['record-1'].values.company, recordId: 'business-1' }
  const calls = []
  let mode = 'normal'
  let binding = 'fixture-native-team-binding'
  let challenge = null
  const schema = (kind, objectId) => ({ kind, objectId, provider: 'deepcrm', teamId: base.ids.team,
    authorityId: 'fixture-authority', authorityBinding: binding,
    objectType: objectId === 'obj-note' ? 'note' : objectId === 'obj-company' ? 'company' : 'person', nameField: 'name',
    authorityVersion: '1', schemaVersion: '1', canConfigure: true,
    fields: objectId === 'obj-note' ? ['title', 'body'].map(key => ({ ...base.fields.contacts[0], key, label: key }))
      : objectId === 'obj-company' ? base.fields.businesses : base.fields.contacts })
  const apply = (id, operation) => {
    records[id].deletedAt = operation === 'delete' ? '2026-11-09T10:00:00Z' : null
    records[id].version = String(Number(records[id].version) + 1)
  }
  return { ...base, lifecycleRecords: records, calls, setMode: value => { mode = value },
    setBinding: value => { binding = value },
    async respond(route, request) {
      const url = new URL(request.url()); const path = url.pathname
      if (path === '/api/v1/comms/outbox/summary') return json(route, {
        counts: { to_review: 0, with_agent: 0, scheduled: 0, sent: 0, skipped: 0 }, requests: [],
      })
      if (path.startsWith('/api/v1/comms/crm-profiles/') && path.endsWith('/watch'))
        return json(route, { watch: null })
      if (path.startsWith('/api/v1/comms/crm-profiles/') && path.endsWith('/watch/targets'))
        return json(route, { agentIds: [] })
      if (path === '/api/v1/comms/contacts' && request.method() === 'GET') {
        const rows = records['record-1'].deletedAt || url.searchParams.get('view') === 'unlinked' ? [] : [{
          kind: 'record', seed: 'deepcrm:external-team:record-1', record: {
            key: { provider: 'deepcrm', orgId: 'org-1', teamId: 'external-team', recordId: 'record-1' },
            displayName: 'Casey Morgan', fetchedAt: '2026-11-09T10:00:00Z', emails: [], phones: [],
          },
        }]
        return json(route, { rows, meta: { hasMore: false, nextCursor: null, prevCursor: null, total: rows.length } })
      }
      if (path.startsWith('/api/v1/comms/crm-profiles/') && path.endsWith('/catalog'))
        return json(route, { provider: 'deepcrm', teamId: base.ids.team, authorityId: 'fixture-authority',
          authorityVersion: '1', schemaVersion: '1', canConfigure: true, mapping: null,
          objects: [{ id: 'obj-person', key: 'person', label: 'People', nameField: 'name' },
            { id: 'obj-company', key: 'company', label: 'Companies', nameField: 'name' },
            { id: 'obj-note', key: 'note', label: 'Notes', nameField: 'title' }], relations: [],
          capabilities: { records: { state: 'ready' }, objectDefinition: { state: 'ready' },
            associationMetadata: { state: 'ready' }, associationWrite: { state: 'ready' } } })
      if (path.endsWith('/journal/timeline')) return json(route, { items: base.entries.filter(item => !records[item.id]?.deletedAt)
        .map(item => ({ ...item, objectId: 'obj-note' })), nextCursor: null })
      if (!path.startsWith('/api/v1/comms/crm-records/')) return base.respond(route, request)
      const parts = path.split('/'); const kind = parts[4]; const team = parts[6]
      const objectId = parts[7] === 'objects' ? parts[8] : kind === 'businesses' ? 'obj-company' : 'obj-person'
      if (team && team !== base.ids.team) return failure(route, 'CRM_UNAUTHORIZED')
      if (parts.length === 5) {
        const deleted = url.searchParams.get('recordState') === 'deleted'
        const target = url.searchParams.get('objectId') ?? (kind === 'businesses' ? 'obj-company' : 'obj-person')
        const rows = Object.values(records).filter(row => Boolean(row.deletedAt) === deleted
          && (target === 'obj-note' ? row.id === 'note-1'
            : target === 'obj-company' ? row.id.startsWith('business-') : row.id === 'record-1'))
        return json(route, { records: rows.map(row => ({ ...row, teamId: base.ids.team,
          provider: 'deepcrm', objectId: target, authorityId: 'fixture-authority',
          authorityVersion: '1' })), scopes: [{ teamId: base.ids.team, status: 'ready', nextCursor: null }],
        nextCursor: null })
      }
      if (request.method() === 'GET') {
        if (path.endsWith('/schema')) return json(route, schema(kind, objectId))
        const id = parts.at(-1); const row = records[id]
        if (!row || row.deletedAt && url.searchParams.get('includeDeleted') !== 'true')
          return failure(route, 'CRM_RECORD_NOT_FOUND')
        return json(route, { schema: schema(kind, objectId), record: row })
      }
      const body = request.postDataJSON(); calls.push({ path, body })
      if (path.endsWith('/records') && objectId === 'obj-company') {
        const id = 'business-created'
        records[id] = { id, displayName: body.values.name, values: body.values,
          version: '1', redactedKeys: [], deletedAt: null }
        return json(route, { state: 'done', recordId: id })
      }
      if (request.method() === 'PATCH' && records[parts.at(-1)]) {
        const row = records[parts.at(-1)]
        row.values = { ...row.values, ...body.values }
        row.displayName = row.values.name ?? row.displayName
        row.version = String(Number(row.version) + 1)
        return json(route, { state: 'done' })
      }
      if (path.endsWith('/continue')) {
        if (!challenge || body.continuation !== 'fixture-sealed-delete') return failure(route, 'CRM_CONFIRMATION_INVALID')
        apply(challenge.id, challenge.operation); challenge = null
        return json(route, { state: 'done' })
      }
      const operation = parts.at(-1); const id = parts.at(-2)
      if (!['delete', 'restore'].includes(operation)) return base.respond(route, request)
      if (mode === 'deny') return failure(route, 'CRM_UNAUTHORIZED')
      if (mode === 'stale') return failure(route, 'CRM_RECORD_CHANGED')
      if (mode === 'restrict') return failure(route, 'CRM_DELETE_RESTRICTED')
      if (mode === 'conflict') return failure(route, 'CRM_RESTORE_CONFLICT')
      if (mode === 'approval') return json(route, { state: 'approval_required' })
      if (mode === 'confirm') {
        challenge = { id, operation }
        return json(route, { state: 'confirmation', message: 'Confirm deleting this shared CRM record.',
          continuation: 'fixture-sealed-delete' })
      }
      if (mode !== 'unknown-no-change') apply(id, operation)
      if (mode.startsWith('unknown')) return route.abort('failed')
      return json(route, { state: 'done' })
    } }
}
