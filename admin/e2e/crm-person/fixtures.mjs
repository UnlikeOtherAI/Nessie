import { createClientTaskFixture } from '../client-tasks/fixtures.mjs'

const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
export const createPersonFixture = () => {
  const base = createClientTaskFixture({ objectId: 'obj-person' })
  base.records.contacts.values = { name: 'Casey Morgan', title: 'Partnerships lead',
    emails: ['casey@example.invalid'], lifecycle_stage: 'customer' }
  const field = (key, label, type) => ({ key, label, type, description: '', multiple: type === 'email',
    required: false, readOnly: false, custom: false, archivable: false, options: [], hasDefault: false })
  base.fields.contacts.push(field('title', 'Job title', 'text'), field('emails', 'Email', 'email'))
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
  return { ...base, entries, received, setUnavailable: value => { unavailable = value },
    setRefuseWrite: value => { refuseWrite = value }, setConfirmation: value => { confirmation = value },
    async respond(route, request) {
      const url = new URL(request.url())
      if (url.pathname.endsWith('/setup')) return json(route, null)
      if (!url.pathname.includes('/journal')) return base.respond(route, request)
      if (unavailable || (request.method() === 'POST' && refuseWrite)) return route.fulfill({
        status: 503, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'CRM_UNAVAILABLE', message: 'CRM_UNAVAILABLE' } }),
      })
      if (url.pathname.endsWith('/timeline')) return json(route, { items: entries, nextCursor: null })
      if (url.pathname.endsWith('/context')) return json(route, { items: [{
        linkId: 'works-at', objectId: 'obj-company', recordId: 'record-1',
        displayName: 'Harbour Workshop', relationship: 'works at',
      }], nextCursor: null })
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
