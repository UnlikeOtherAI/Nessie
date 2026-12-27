import assert from 'node:assert/strict'
import { createCrmFixture } from '../crm-records/fixtures.mjs'

const now = '2026-10-15T10:00:00.000Z'
export const smsId = 'ffffffff-ffff-4fff-8fff-fffffffffff2'
const reply = (route, data, status = 200) => route.fulfill({
  body: JSON.stringify(status === 200 ? { data } : { error: { code: 'CONTACT_CHANGED', message: 'Changed' } }),
  contentType: 'application/json', status,
})
const keyOf = (target) => target
  ? Object.fromEntries(['kind', 'provider', 'objectId', 'recordId'].map((key) => [key, target[key]])) : null

export const createFixture = (provider = 'hubspot', legacyMapping = false) => {
  const crm = createCrmFixture(provider)
  const assignments = new Map()
  const writes = []
  let revision = 1
  let conflictNext = false
  let refusePeople = false
  let canAct = true
  let statusOverride = null
  let authorityEnabled = true
  const identities = () => [
    { id: crm.ids.identity, provider: 'email', providerScope: '', senderKey: 'casey@acme.example',
      senderLabel: 'Casey Morgan', handle: null, endpoints: [{ id: crm.ids.endpoint, label: 'Support' }],
      firstSeenAt: now, lastSeenAt: now },
    { id: smsId, provider: 'sms', providerScope: '', senderKey: '+447700900123',
      senderLabel: null, handle: null, endpoints: [{ id: crm.ids.endpoint, label: 'Support' }],
      firstSeenAt: now, lastSeenAt: now },
  ].map((row) => ({ ...row, assignment: statusOverride && row.id === smsId
    ? { kind: 'business', provider: 'hubspot', recordId: 'record-1', objectId: '0-2',
      status: statusOverride, label: null }
    : assignments.get(row.id) ?? null }))
  // As the service does: an address linked to a person gives its contact that person record link.
  const recordLink = () => {
    const person = identities().find((row) => row.assignment?.kind === 'person' && row.assignment.status === 'ready')
    if (!person) return null
    const key = { provider: 'hubspot', orgId: 'org-1', teamId: 'external-team', recordId: person.assignment.recordId }
    return { status: 'ready', id: '99999999-9999-4999-8999-999999999990', key, source: 'manual',
      record: { key, displayName: person.assignment.label, fetchedAt: now, emails: [], phones: [] },
      linkedAt: now, linkedBy: null }
  }
  return {
    ...crm, writes,
    conflictOnce: () => { conflictNext = true },
    refusePeopleOnce: () => { refusePeople = true },
    setStanding: (value) => { canAct = value },
    setStatus: (value) => { statusOverride = value },
    setAuthority: (value) => { authorityEnabled = value },
    async respond(route, request) {
      const url = new URL(request.url())
      const path = url.pathname
      if (path === '/api/v1/comms/crm-authorities' && !authorityEnabled) {
        return crm.respond({ fulfill: (answer) => {
          const body = JSON.parse(answer.body)
          body.data.authorities = []
          return route.fulfill({ ...answer, body: JSON.stringify(body) })
        } }, request)
      }
      if (legacyMapping && path.endsWith('/catalog') && path.startsWith('/api/v1/comms/crm-profiles/')) {
        return crm.respond({ fulfill: (answer) => {
          const body = JSON.parse(answer.body)
          body.data.mapping = null
          body.data.objects = body.data.objects.map((object) => object.id === 'obj-person'
            ? { ...object, key: 'person' } : object)
          return route.fulfill({ ...answer, body: JSON.stringify(body) })
        } }, request)
      }
      if (path === '/api/v1/comms/contacts/search') {
        assert.equal(url.searchParams.get('teamId'), crm.ids.team)
        const id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1'
        return reply(route, { contacts: url.searchParams.get('q') === 'Morgan' ? [{
          id, teamId: crm.ids.team, label: 'Morgan Example', seed: id, pictureUrl: null, providers: ['email'],
          channels: [{ provider: 'email', senderKey: 'morgan@example.test', handle: null, endpoints: [] }],
          identityCount: 1, recordLink: null, lifecycle: null, email: 'morgan@example.test', phone: null,
          openConversations: 0, hasOpenSuggestion: false, lastSeenAt: now,
        }] : [] })
      }
      if (path === `/api/v1/comms/contacts/${crm.ids.contact}` && request.method() === 'GET') {
        return reply(route, { status: 'ready', contact: {
          id: crm.ids.contact, teamId: crm.ids.team, label: 'Casey Morgan', seed: crm.ids.contact,
          pictureUrl: null, providers: ['email', 'sms'], channels: identities().map((row) => ({
            provider: row.provider, senderKey: row.senderKey, handle: null, endpoints: row.endpoints,
          })), identityCount: 2, recordLink: recordLink(), lifecycle: null, email: 'casey@acme.example',
          phone: '+447700900123', openConversations: 1, hasOpenSuggestion: false,
          lastSeenAt: now, revision, canAct, suggestions: [], merges: [], identities: identities(),
        } })
      }
      if (path.startsWith(`/api/v1/comms/contacts/${crm.ids.contact}/identities/`)
        && path.endsWith('/assignment') && request.method() === 'PUT') {
        const id = path.split('/')[7]
        const body = request.postDataJSON()
        writes.push({ id, body })
        // As the service does: a write read at an older revision is refused, never applied.
        if (conflictNext) { conflictNext = false; revision += 1; return reply(route, null, 409) }
        if (body.expectedRevision !== revision) return reply(route, null, 409)
        assert.deepEqual(body.expectedTarget, keyOf(assignments.get(id)))
        assert.equal(typeof body.requestId, 'string')
        const target = body.target ? {
          ...body.target,
          status: 'ready', label: body.target.kind === 'business'
            ? crm.records.businesses.displayName
            : body.target.kind === 'location' ? crm.records.locations.displayName : 'Casey Morgan',
        } : null
        assignments.set(id, target)
        revision += 1
        return reply(route, { contactId: crm.ids.contact, identityId: id, revision, target })
      }
      if (path === '/api/v1/comms/contact-assignments') {
        const kind = url.searchParams.get('kind')
        const recordId = url.searchParams.get('recordId')
        return reply(route, { identities: identities().filter((row) =>
          row.assignment?.kind === kind && row.assignment.recordId === recordId).map((row) => ({
          id: row.id, contactId: crm.ids.contact, provider: row.provider,
          senderKey: row.senderKey, senderLabel: row.senderLabel,
        })) })
      }
      if (path === '/api/v1/comms/customers' && request.method() === 'GET') {
        const search = url.searchParams.get('query')?.toLowerCase() ?? ''
        if (refusePeople && search === 'harbour') {
          refusePeople = false
          return reply(route, { records: [], nextCursor: null,
            scopes: [{ teamId: crm.ids.team, provider, status: 'UNAVAILABLE', nextCursor: null }] })
        }
        const person = {
          key: { provider, orgId: 'portal-123', teamId: 'portal-123', recordId: 'record-1' },
          displayName: 'Casey Morgan', companyLabel: 'Harbour Workshop', lifecycle: 'Customer',
          ownerLabel: 'Maya', sourceVersion: '2', fetchedAt: now, emails: [], phones: [],
        }
        return reply(route, { records: !search || ['casey', 'harbour'].some((word) => word.includes(search))
          ? [person] : [],
        scopes: [{ teamId: crm.ids.team, provider: 'hubspot', status: 'ready', nextCursor: null }],
        nextCursor: null })
      }
      if (path === '/api/v1/comms/crm-records/businesses'
        && !crm.records.businesses.displayName.toLowerCase()
          .includes((url.searchParams.get('query') ?? '').toLowerCase())) {
        return reply(route, { records: [], scopes: [], nextCursor: null })
      }
      return crm.respond(route, request)
    },
  }
}
