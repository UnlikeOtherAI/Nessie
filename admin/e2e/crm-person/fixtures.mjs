import { createClientTaskFixture } from '../client-tasks/fixtures.mjs'
import { DEEP_CRM_GROUPS } from '../deepcrm-tools/fixture-tools.ts'

const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
export const createPersonFixture = () => {
  const base = createClientTaskFixture({ objectId: 'obj-person' })
  base.records.contacts.values = { name: 'Casey Morgan', title: 'Partnerships lead',
    emails: ['casey@example.invalid'], lifecycle_stage: 'customer' }
  const field = (key, label, type) => ({ key, label, type, description: '', multiple: type === 'email',
    required: false, readOnly: false, custom: false, archivable: false, options: [], hasDefault: false })
  base.fields.contacts.push(field('title', 'Job title', 'text'), field('emails', 'Email', 'email'))
  base.fields.contacts.push({ ...field('lifecycle_stage', 'Lifecycle stage', 'select'),
    options: [{ value: 'customer', label: 'Customer' }] })
  const relationships = [{ linkId: 'works-at', objectId: 'obj-company', recordId: 'record-1',
    displayName: 'Harbour Workshop', relationship: 'works at' }]
  const employment = { ...field('company', 'Company', 'reference'), readOnly: true,
    config: { nativeRelationWritable: true }, relationId: 'employment', targetObjectIds: ['obj-company'] }
  base.fields.contacts.push(employment)
  const company = { objectId: 'obj-company', recordId: 'record-1', displayName: 'Harbour Workshop' }
  base.records.contacts.values.company = company
  const entries = [{ id: 'note-1', kind: 'note', activityKind: null, title: 'A useful introduction',
    body: 'Casey leads partnerships. Prefers a short agenda before a call.',
    occurredAt: '2026-11-03T10:00:00Z', redacted: false }]
  let unavailable = false
  let refuseWrite = false
  let confirmation = false
  let pending = null
  const received = []
  const seen = new Map()
  const add = entry => {
    if (!seen.has(entry.idempotencyKey)) {
      entries.unshift({ id: entry.idempotencyKey, kind: entry.kind === 'note' ? 'note' : 'activity',
        activityKind: entry.kind === 'note' ? null : entry.kind, title: entry.title, body: entry.body,
        occurredAt: entry.occurredAt, redacted: false })
      seen.set(entry.idempotencyKey, true)
    }
  }
  return { ...base, entries, relationships, received, setUnavailable: value => { unavailable = value },
    setRefuseWrite: value => { refuseWrite = value }, setConfirmation: value => { confirmation = value },
    async respond(route, request) {
      const url = new URL(request.url())
      if (url.pathname === `/api/comms/customers/deepcrm/${base.ids.team}/record-1`
        && request.method() === 'GET') return json(route, {
        key: { provider: 'deepcrm', orgId: 'org-1', teamId: 'external-team', recordId: 'record-1' },
        displayName: base.records.contacts.displayName, companyLabel: company.displayName,
        sourceVersion: base.records.contacts.version, fetchedAt: '2026-11-04T10:00:00Z',
        emails: base.records.contacts.values.emails, phones: [],
      })
      if (url.pathname.startsWith('/api/comms/crm-profiles/') && url.pathname.endsWith('/catalog'))
        return json(route, { provider: 'deepcrm', teamId: base.ids.team, authorityId: 'fixture-authority',
          authorityVersion: base.records.contacts.version, schemaVersion: base.records.contacts.version,
          canConfigure: true, mapping: null,
          objects: [{ id: 'obj-person', key: 'person', label: 'People', nameField: 'name' },
            { id: 'obj-company', key: 'company', label: 'Companies', nameField: 'name' }],
          relations: [{ id: 'employment', key: 'person_works_at', label: 'works at', inverseLabel: 'employs',
            fromObjectId: 'obj-person', toObjectId: 'obj-company', cardinality: 'many_to_one' }],
          capabilities: { records: { state: 'ready' }, objectDefinition: { state: 'ready' },
            associationMetadata: { state: 'ready' }, associationWrite: { state: 'ready' } },
        })
      if (url.pathname.startsWith('/api/comms/crm-profiles/') && url.pathname.endsWith('/relations')) {
        if (request.method() === 'GET') return json(route, { records: relationships.map(item => ({
          ...item, relationId: 'employment', direction: 'from', history: false,
        })), nextCursor: null })
        const input = request.postDataJSON()
        if (input.operation === 'unlink') relationships.splice(0)
        else relationships.push({ linkId: 'works-at', ...company, relationship: 'works at' })
        base.changeElsewhere('contacts', { company: relationships.length ? company : null })
        return json(route, { state: 'done' })
      }
      if (url.pathname === '/api/apps/deep-crm') return json(route, {
        agentsWithAccess: [], aliases: [], appSource: 'nessie', authMethod: 'bearer', canEditTransport: false,
        capabilities: { tools: [] }, categories: ['crm_sales'], connectionCount: 1,
        connections: [{ canDisconnect: false, canReconnect: false, canRefreshCapabilities: false,
          displayName: 'Support', errorMessage: null, id: base.ids.endpoint,
          lastConnectedAt: '2026-11-04T10:00:00Z', scopeId: base.ids.team, scopeType: 'team', status: 'connected' }],
        displayName: 'DeepCRM', distribution: 'builtin', documentationUrl: null, featured: false, featuredOrder: null,
        iconUrl: null, id: base.ids.endpoint, locked: false, longDescription: 'Customer records for the selected team.',
        managedByIntegration: true, name: 'deep-crm', primaryCategory: 'crm_sales', promptCount: null,
        repositoryUrl: null, resourceCount: null, setupSurface: null, shortDescription: 'Customer records.',
        slug: 'deep-crm', state: 'connected', tags: [], toolCount: 75, trustLevel: 'nessie', vendor: 'UnlikeOtherAI',
        websiteUrl: null, locks: [], lockScopes: [], canLock: false,
      })
      if (url.pathname === '/api/integrations/products') return json(route, [{
        slug: 'deep-crm', name: 'DeepCRM', surfaces: [], crm: { state: 'ready', toolCount: 75,
          crmSettingsPath: '/comms/crm-settings', explicitCount: 28, groupCount: 8,
          health: { at: '2026-11-04T10:00:00Z', reason: null, state: 'ok' }, lastSyncedAt: '2026-11-04T10:00:00Z',
          viewer: { canConfigure: true, role: 'owner', signedIn: true } },
      }])
      if (url.pathname.endsWith('/deep-crm/tool-groups')) return json(route, { team: {
        teamId: base.ids.team, teamName: 'Support', lastSyncedAt: '2026-11-04T10:00:00Z',
        counts: { tools: 75, explicit: 28 },
        groups: DEEP_CRM_GROUPS.map((group, index) => ({ id: group.id, label: group.label, order: index + 1,
          counts: { tools: group.tools.length, explicit: group.tools.filter(([, access]) => access === 'explicit').length } })),
      } })
      if (url.pathname.endsWith('/setup')) return json(route, null)
      if (!url.pathname.includes('/journal')) return base.respond(route, request)
      if (unavailable || (request.method() === 'POST' && refuseWrite)) return route.fulfill({
        status: 503, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'CRM_UNAVAILABLE', message: 'CRM_UNAVAILABLE' } }),
      })
      if (url.pathname.endsWith('/timeline')) return json(route, { items: entries.toSorted((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)), nextCursor: null })
      if (url.pathname.endsWith('/context')) return json(route, { items: relationships, nextCursor: null })
      const body = request.postDataJSON()
      received.push(body)
      if (url.pathname.endsWith('/continue')) {
        if (!pending || body.continuation !== 'person-note-confirmation' || body.confirmed !== true)
          return route.fulfill({ status: 403, body: '{}' })
        add(pending); pending = null
        return json(route, { state: 'done' })
      }
      if (confirmation) {
        pending = body.entry
        return json(route, { state: 'confirmation', message: 'Confirm this note for the shared team record.',
          continuation: 'person-note-confirmation' })
      }
      add(body.entry)
      return json(route, { state: 'done' })
    },
  }
}
