import assert from 'node:assert/strict'
import test from 'node:test'
import type { CrmAuthorityCatalog } from '../src/services/comms/crm-records/authority-provider.js'
import { createDeepCrmJournal } from '../src/services/comms/crm-records/deepcrm-journal.js'
import type { DeepCrmHumanCall } from '../src/services/comms/deepcrm-human-call.js'

const ok = (structuredContent: unknown) => ({ content: [], structuredContent })
const current: CrmAuthorityCatalog = {
  schemaVersion: '1', objects: [{ id: 'company-object', key: 'company', label: 'Companies', nameField: 'name' }],
  relations: [{ id: 'employment', key: 'person_works_at', label: 'works at', inverseLabel: 'employs',
    fromObjectId: 'person-object', toObjectId: 'company-object', cardinality: 'many_to_one' }],
  capabilities: { records: { state: 'ready' }, objectDefinition: { state: 'ready' },
    associationMetadata: { state: 'ready' }, associationWrite: { state: 'ready' } },
}
test('journal keeps upstream redaction, excludes audit changes, and forwards cursor without expanding to neighbours', async () => {
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  const call: DeepCrmHumanCall = async (tool, args) => {
    calls.push({ tool, args })
    return ok({ items: [{ kind: 'note', occurred_at: '2026-11-04T12:00:00Z',
      record: { id: 'note-1', object_type: 'note', display_name: 'secret title',
        data: { title: 'secret title', body: 'secret body' }, redacted_attributes: ['title', 'body'] } }],
    next_cursor: 'next-visible-page' })
  }
  const page = await createDeepCrmJournal(call, async () => current).timeline('person-1', { cursor: 'page-2', limit: 20 })
  assert.deepEqual(calls, [{ tool: 'crm_record_timeline',
    args: { id: 'person-1', hops: 0, kinds: ['activity', 'note'], cursor: 'page-2', limit: 20 } }])
  assert.equal(JSON.stringify(page).includes('secret'), false)
  assert.equal(page.items[0]?.redacted, true)
  assert.equal(page.nextCursor, 'next-visible-page')
})
test('a policy refusal is an error, never an empty timeline', async () => {
  const journal = createDeepCrmJournal(async () =>
    ({ ...ok({ code: 'POLICY_DENIED' }), isError: true }), async () => current)
  await assert.rejects(journal.timeline('person-1', { limit: 20 }), { code: 'CRM_UNAUTHORIZED' })
})
test('logging an email stores an activity with a stable idempotency key and cannot send mail', async () => {
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  const journal = createDeepCrmJournal(async (tool, args) => {
    calls.push({ tool, args }); return ok({ record: { id: 'activity-1' } })
  }, async () => current)
  await journal.log('person-1', { kind: 'email', title: 'Discussed renewal', body: 'Waiting for dates.',
    occurredAt: '2026-11-04T12:00:00Z', idempotencyKey: '9c251bb1-eabd-4a04-89be-f6d066d0561c' })
  assert.deepEqual(calls, [{ tool: 'crm_activity_log', args: {
    kind: 'email', subject: 'Discussed renewal', body: 'Waiting for dates.', occurred_at: '2026-11-04T12:00:00Z',
    about: ['person-1'], idempotency_key: '9c251bb1-eabd-4a04-89be-f6d066d0561c',
  } }])
})
test('relationships preserve direction and reject links that are not anchored to the requested record', async () => {
  const link = { id: 'link-1', relation_type: 'person_works_at', from_record_id: 'person-1',
    to_record_id: 'company-1', active_until: '2099-01-01T00:00:00Z' }
  const journal = createDeepCrmJournal(async () => ok({ links: [{
    link, related: { id: 'company-1', object_type: 'company', display_name: 'Harbour' },
  }], next_cursor: null }), async () => current)
  assert.equal((await journal.context('person-1', { limit: 20 })).items[0]?.relationship, 'works at')
  await assert.rejects(journal.context('unrelated-person', { limit: 20 }), { code: 'CRM_INVALID_RESPONSE' })
})
