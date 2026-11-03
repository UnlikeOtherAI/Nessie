import assert from 'node:assert/strict'
import test from 'node:test'

import { CommsEndpointServiceRecordSchema } from '@nessie/schemas'
import {
  checkServiceDraft, draftFromRecord, emptyServiceDraft, withEffect, type ServiceDraft,
} from '../src/components/features/comms/services/service-draft'

// The service form's rules (docs/standards/clients-services.md → "Admin
// surface"): what it refuses inline, the approval that follows what a service
// does until a person picks one, and a saved service read back unchanged.

const ready = (patch: Partial<ServiceDraft> = {}): ServiceDraft => ({
  ...emptyServiceDraft('email'),
  name: 'Rezervace stolu',
  procedure: 'Otevři rezervační stránku a zarezervuj stůl.',
  origins: 'https://Booking.Example.com/',
  ...patch,
  fields: patch.fields ?? [{ ...emptyServiceDraft('email').fields[0]!, name: '日付', type: 'date' }],
})

const codes = (draft: ServiceDraft, provider = 'email') => {
  const check = checkServiceDraft(draft, provider)
  return check.ok ? [] : check.issues.map((issue) => `${issue.at}.${issue.code}`)
}

test('a filled draft becomes the writer input, with origins made exact', () => {
  const check = checkServiceDraft(ready(), 'email')
  assert.ok(check.ok)
  assert.deepEqual(check.input.capability, { kind: 'team_browser', origins: ['https://booking.example.com'] })
  assert.deepEqual(check.input.fields, [{ name: '日付', required: true, type: 'date' }])
  assert.equal(check.input.approval, 'automatic', 'a lookup runs on its own by default')
  assert.deepEqual(check.input.limits, { perCustomerPerDay: 5, perEndpointPerHour: 20 })
})

test('every rule the form draws is refused with its own code', () => {
  assert.deepEqual(codes(ready({ name: ' ', procedure: '' })), ['name.missing', 'procedure.missing'])
  assert.deepEqual(codes(ready({ origins: 'booking.example.com/path' })), ['capability.originInvalid'])
  assert.deepEqual(codes(ready({ origins: 'https://a.example\nhttps://A.example' })), ['capability.originTwice'])
  assert.deepEqual(codes(ready({ kind: 'connector' })), ['capability.connectorMissing'])
  assert.deepEqual(codes(ready({ kind: 'calendar', accountId: crypto.randomUUID(), operations: [] })),
    ['capability.operationsMissing'])
  assert.deepEqual(codes(ready({ perCustomerPerDay: '21' })), ['limits.range'])
  const base = emptyServiceDraft('email').fields[0]!
  assert.deepEqual(codes(ready({ fields: [
    { ...base, name: 'Počet hostů', type: 'enum', options: '\n' },
    { ...base, key: crypto.randomUUID(), name: 'počet hostů', type: 'text', maxLength: '500' },
  ] })), ['fields.optionsMissing', 'fields.nameTwice', 'fields.maxLength'])
})

test('a website chat offers services for anyone only', () => {
  assert.equal(emptyServiceDraft('web').identity, 'none')
  assert.deepEqual(codes(ready({ identity: 'sender' }), 'web'), ['identity.webSender'])
  assert.deepEqual(codes(ready({ identity: 'sender' }), 'sms'), [])
})

test('without the channel's manager grant a new service asks a person whatever it does', () => {
  assert.equal(emptyServiceDraft('email', false).approval, 'ask')
  assert.equal(withEffect(emptyServiceDraft('email', false), 'read', false).approval, 'ask')
  assert.equal(withEffect(emptyServiceDraft('email', true), 'read', true).approval, 'automatic')
})

test('approval follows what the service does until a person chooses', () => {
  const acting = withEffect(ready(), 'act')
  assert.equal(acting.approval, 'ask')
  const chosen = withEffect({ ...acting, approval: 'automatic', approvalChosen: true }, 'read')
  assert.equal(withEffect(chosen, 'act').approval, 'automatic')
})

test('a saved service reads back into the same input', () => {
  const record = CommsEndpointServiceRecordSchema.parse({
    id: crypto.randomUUID(), name: 'Check an order', procedure: 'Look the order up by the sender.',
    fields: [{ name: 'Order', type: 'text', maxLength: 40, required: false },
      { name: 'Size', type: 'enum', options: ['S', 'M'], required: true }],
    capability: { kind: 'connector', instanceId: crypto.randomUUID(), toolNames: ['orders_get'] },
    effect: 'read', identity: 'sender', approval: 'ask', limits: { perCustomerPerDay: 3, perEndpointPerHour: 9 },
    revision: 4, pausedAt: null, healthReason: null, authorized: true, originsWithoutTeamSignIn: [],
    todayCount: 0, lastFailure: null,
    updatedAt: new Date().toISOString(),
  })
  const check = checkServiceDraft(draftFromRecord(record), 'email')
  assert.ok(check.ok)
  assert.deepEqual(check.input, {
    name: record.name, procedure: record.procedure, fields: record.fields, capability: record.capability,
    effect: 'read', identity: 'sender', approval: 'ask', limits: record.limits,
  })
})
