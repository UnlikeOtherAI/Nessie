import assert from 'node:assert/strict'
import test from 'node:test'

import { APPROVAL_ACTIONS, APPROVAL_EFFECT_ACTIONS } from '../approval-records.js'
import {
  CLIENTS_SERVICE_CONFIGURE_TOOL_ID,
  CLIENTS_SERVICE_PURPOSE,
  CLIENTS_SERVICE_REQUEST_TOOL_ID,
  CLIENTS_SERVICE_RESULT_TOOL_ID,
  CLIENTS_SERVICE_START_JOB,
  CLIENTS_SERVICES_TOOL_ID,
  ClientsServiceRequestInputSchema,
  ClientsServiceStartJobSchema,
  COMMS_SERVICE_RATE_DEFAULTS,
  CommsEndpointServiceInputSchema,
  CommsEndpointServicePauseInputSchema,
  CommsEndpointServicesSchema,
  CommsServiceCapabilitySchema,
  CommsServiceFieldsSchema,
  CommsServiceLimitsSchema,
  CommsServiceRequestActivityDetailSchema,
  CommsServiceRequestStatusSchema,
  CommsServiceResultSchema,
  exactHttpsOrigin,
  validateServiceInput,
} from '../customer-comms-services.js'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// A restaurant's booking service, with its field names in Czech and Japanese:
// a manager names fields in their own language and the model maps a
// customer's words onto them, so nothing here reads what a value means.
const bookingFields = CommsServiceFieldsSchema.parse([
  { name: 'Datum', type: 'date' },
  { name: '時間', type: 'time' },
  { name: 'Počet hostů', type: 'integer' },
  { name: 'Sál', type: 'enum', options: ['Zahrádka', 'Salonek'], required: false },
  { name: 'Poznámka', type: 'text', maxLength: 40, required: false },
])

test('the purpose, tool ids, job and approval action are the plan’s', () => {
  assert.equal(CLIENTS_SERVICE_PURPOSE, 'clients.service')
  assert.equal(CLIENTS_SERVICES_TOOL_ID, 'clients_services')
  assert.equal(CLIENTS_SERVICE_REQUEST_TOOL_ID, 'clients_service_request')
  assert.equal(CLIENTS_SERVICE_RESULT_TOOL_ID, 'clients_service_result')
  assert.equal(CLIENTS_SERVICE_CONFIGURE_TOOL_ID, 'clients_service_configure')
  assert.equal(CLIENTS_SERVICE_START_JOB, 'clients-service-start')
  assert.equal(APPROVAL_ACTIONS.clientsServiceRun, 'clients.service.run')
  assert.ok(APPROVAL_EFFECT_ACTIONS.includes('clients.service.run'))
  assert.deepEqual(CommsServiceRequestStatusSchema.options, [
    'proposed', 'awaiting_approval', 'running', 'done', 'not_possible', 'needs_person', 'failed', 'expired',
  ])
})

test('fields default to required and a text field to 200 characters', () => {
  const [field] = CommsServiceFieldsSchema.parse([{ name: 'Jméno', type: 'text' }])
  assert.deepEqual(field, { name: 'Jméno', type: 'text', required: true, maxLength: 200 })
  assert.equal(CommsServiceFieldsSchema.safeParse([{ name: 'Jméno', type: 'text', maxLength: 201 }]).success, false)
  assert.equal(CommsServiceFieldsSchema.safeParse([{ name: 'Jméno', type: 'colour' }]).success, false)
  assert.equal(CommsServiceFieldsSchema.safeParse([{ name: 'Datum', type: 'date', maxLength: 5 }]).success, false)
})

test('field names are one line, bounded and each used once', () => {
  assert.equal(CommsServiceFieldsSchema.safeParse([{ name: '  ', type: 'date' }]).success, false)
  assert.equal(CommsServiceFieldsSchema.safeParse([{ name: 'Datum\nprosím', type: 'date' }]).success, false)
  assert.equal(CommsServiceFieldsSchema.safeParse([{ name: 'x'.repeat(61), type: 'date' }]).success, false)
  assert.equal(CommsServiceFieldsSchema.safeParse([
    { name: 'Datum', type: 'date' }, { name: 'datum', type: 'time' },
  ]).success, false)
  assert.equal(CommsServiceFieldsSchema.safeParse(
    Array.from({ length: 21 }, (_, index) => ({ name: `Pole ${index}`, type: 'date' })),
  ).success, false)
})

test('an enum field needs options, each once', () => {
  assert.equal(CommsServiceFieldsSchema.safeParse([{ name: 'Sál', type: 'enum', options: [] }]).success, false)
  assert.equal(CommsServiceFieldsSchema.safeParse([{ name: 'Sál', type: 'enum' }]).success, false)
  assert.equal(CommsServiceFieldsSchema.safeParse([
    { name: 'Sál', type: 'enum', options: ['Zahrádka', 'zahrádka'] },
  ]).success, false)
  assert.equal(CommsServiceFieldsSchema.safeParse([
    { name: 'Sál', type: 'enum', options: Array.from({ length: 21 }, (_, index) => `Stůl ${index}`) },
  ]).success, false)
})

test('a valid request comes back normalised', () => {
  const result = validateServiceInput(bookingFields, {
    Datum: '2026-11-14', 時間: '19:30', 'Počet hostů': ' 4 ', Sál: 'Zahrádka', Poznámka: '  bezlepkové menu ',
  })
  assert.deepEqual(result, {
    ok: true,
    input: { Datum: '2026-11-14', 時間: '19:30', 'Počet hostů': 4, Sál: 'Zahrádka', Poznámka: 'bezlepkové menu' },
  })
})

test('absent optional fields are omitted, absent required ones refused', () => {
  const result = validateServiceInput(bookingFields, { Datum: '2026-11-14', 時間: '', 'Počet hostů': 2, Sál: null })
  assert.deepEqual(result, { ok: false, issues: [{ field: '時間', code: 'missing' }] })
  assert.deepEqual(validateServiceInput(bookingFields, { Datum: '2026-11-14', 時間: '08:05', 'Počet hostů': 2 }), {
    ok: true, input: { Datum: '2026-11-14', 時間: '08:05', 'Počet hostů': 2 },
  })
})

test('an over-long text field is refused, counted in characters', () => {
  const fields = CommsServiceFieldsSchema.parse([{ name: 'Poznámka', type: 'text', maxLength: 5 }])
  assert.deepEqual(validateServiceInput(fields, { Poznámka: 'ありがとう' }), { ok: true, input: { Poznámka: 'ありがとう' } })
  assert.deepEqual(validateServiceInput(fields, { Poznámka: 'ありがとうね' }), {
    ok: false, issues: [{ field: 'Poznámka', code: 'too_long' }],
  })
  assert.deepEqual(validateServiceInput(bookingFields, {
    Datum: '2026-11-14', 時間: '19:30', 'Počet hostů': 2, Poznámka: 'x'.repeat(41),
  }), { ok: false, issues: [{ field: 'Poznámka', code: 'too_long' }] })
})

test('each type refuses what does not fit it, structurally', () => {
  const result = validateServiceInput(bookingFields, {
    Datum: '2026-02-30', 時間: '7pm', 'Počet hostů': 'čtyři', Sál: 'zahradka', Poznámka: 'řádek\nřádek',
  })
  assert.deepEqual(result, {
    ok: false,
    issues: [
      { field: 'Datum', code: 'invalid_date' },
      { field: '時間', code: 'invalid_time' },
      { field: 'Počet hostů', code: 'invalid_type' },
      { field: 'Sál', code: 'not_an_option' },
      { field: 'Poznámka', code: 'control_characters' },
    ],
  })
  assert.deepEqual(validateServiceInput(bookingFields, {
    Datum: 20261114, 時間: '24:00', 'Počet hostů': 2.5,
  }), {
    ok: false,
    issues: [
      { field: 'Datum', code: 'invalid_type' },
      { field: '時間', code: 'invalid_time' },
      { field: 'Počet hostů', code: 'invalid_integer' },
    ],
  })
})

test('unknown fields and non-objects are refused', () => {
  assert.deepEqual(validateServiceInput(bookingFields, ['2026-11-14']), {
    ok: false, issues: [{ field: null, code: 'not_an_object' }],
  })
  assert.deepEqual(validateServiceInput(bookingFields, null), {
    ok: false, issues: [{ field: null, code: 'not_an_object' }],
  })
  const result = validateServiceInput(bookingFields, {
    Datum: '2026-11-14', 時間: '19:30', 'Počet hostů': 2, adminEmail: 'mallory@example.com',
  })
  assert.deepEqual(result, { ok: false, issues: [{ field: 'adminEmail', code: 'unknown_field' }] })
})

test('a service with no fields takes an empty request only', () => {
  assert.deepEqual(validateServiceInput([], {}), { ok: true, input: {} })
  assert.equal(validateServiceInput([], { cokoli: 'x' }).ok, false)
})

test('a browser capability names exact https origins, at most ten', () => {
  const parsed = CommsServiceCapabilitySchema.parse({
    kind: 'team_browser', origins: ['https://Booking.Example.com/', 'https://rezervace.example.cz:8443'],
  })
  assert.deepEqual(parsed, {
    kind: 'team_browser', origins: ['https://booking.example.com', 'https://rezervace.example.cz:8443'],
  })
  for (const origin of [
    'http://booking.example.com', 'https://booking.example.com/admin', 'https://booking.example.com?x=1',
    'https://booking.example.com/#top', 'https://user:pass@booking.example.com', 'https://*.example.com',
    'booking.example.com', 'javascript:alert(1)', '',
  ]) {
    assert.equal(exactHttpsOrigin(origin), null, origin)
    assert.equal(CommsServiceCapabilitySchema.safeParse({ kind: 'team_browser', origins: [origin] }).success, false, origin)
  }
  assert.equal(CommsServiceCapabilitySchema.safeParse({ kind: 'team_browser', origins: [] }).success, false)
  assert.equal(CommsServiceCapabilitySchema.safeParse({
    kind: 'team_browser', origins: Array.from({ length: 11 }, (_, index) => `https://s${index}.example.com`),
  }).success, false)
  assert.equal(CommsServiceCapabilitySchema.safeParse({
    kind: 'team_browser', origins: ['https://example.com', 'https://EXAMPLE.com/'],
  }).success, false, 'the same origin twice once normalised')
})

test('connector and calendar capabilities name exactly what they reach', () => {
  assert.equal(CommsServiceCapabilitySchema.safeParse({
    kind: 'connector', instanceId: uuid(1), toolNames: ['orders_lookup'],
  }).success, true)
  assert.equal(CommsServiceCapabilitySchema.safeParse({ kind: 'connector', instanceId: uuid(1), toolNames: [] }).success, false)
  assert.equal(CommsServiceCapabilitySchema.safeParse({
    kind: 'connector', instanceId: uuid(1), toolNames: ['a', 'a'],
  }).success, false)
  assert.equal(CommsServiceCapabilitySchema.safeParse({
    kind: 'calendar', accountId: uuid(2), calendarId: 'primary', operations: ['freebusy', 'create'],
  }).success, true)
  assert.equal(CommsServiceCapabilitySchema.safeParse({
    kind: 'calendar', accountId: uuid(2), calendarId: 'primary', operations: ['delete'],
  }).success, false)
  assert.equal(CommsServiceCapabilitySchema.safeParse({ kind: 'executor', machineId: uuid(3) }).success, false)
})

test('limits default to the plan’s and are capped', () => {
  assert.deepEqual(CommsServiceLimitsSchema.parse({}), COMMS_SERVICE_RATE_DEFAULTS)
  assert.deepEqual(COMMS_SERVICE_RATE_DEFAULTS, { perCustomerPerDay: 5, perEndpointPerHour: 20 })
  assert.equal(CommsServiceLimitsSchema.safeParse({ perCustomerPerDay: 20, perEndpointPerHour: 100 }).success, true)
  assert.equal(CommsServiceLimitsSchema.safeParse({ perCustomerPerDay: 21 }).success, false)
  assert.equal(CommsServiceLimitsSchema.safeParse({ perEndpointPerHour: 101 }).success, false)
  assert.equal(CommsServiceLimitsSchema.safeParse({ perCustomerPerDay: 0 }).success, false)
})

const service = {
  name: 'Rezervace stolu',
  procedure: 'Open the booking page, pick the date and time, book for the party size.',
  fields: [{ name: 'Datum', type: 'date' }],
  capability: { kind: 'team_browser', origins: ['https://booking.example.com'] },
  identity: 'sender',
}

test('an act service asks first and a read service runs at once, unless the manager chooses', () => {
  const act = CommsEndpointServiceInputSchema.parse({ ...service, effect: 'act' })
  assert.equal(act.approval, 'ask')
  assert.deepEqual(act.limits, COMMS_SERVICE_RATE_DEFAULTS)
  assert.equal(CommsEndpointServiceInputSchema.parse({ ...service, effect: 'read' }).approval, 'automatic')
  assert.equal(CommsEndpointServiceInputSchema.parse({ ...service, effect: 'act', approval: 'automatic' }).approval, 'automatic')
  assert.equal(CommsEndpointServiceInputSchema.safeParse({ ...service, effect: 'act', id: uuid(1) }).success, false)
  assert.equal(CommsEndpointServiceInputSchema.safeParse({ ...service, effect: 'act', procedure: 'x'.repeat(4001) }).success, false)
  assert.equal(CommsEndpointServiceInputSchema.safeParse({ ...service, effect: 'act', identity: 'claimed' }).success, false)
  assert.equal(CommsEndpointServicePauseInputSchema.safeParse({ paused: true }).success, true)
  assert.equal(CommsEndpointServicePauseInputSchema.safeParse({ paused: 'yes' }).success, false)
})

test('a list item carries today’s count and the last failure', () => {
  const parsed = CommsEndpointServicesSchema.parse({
    services: [{
      id: uuid(1), name: 'Rezervace stolu', procedure: service.procedure,
      fields: [{ name: 'Datum', type: 'date', required: true }],
      capability: service.capability, effect: 'act', identity: 'sender', approval: 'ask',
      limits: COMMS_SERVICE_RATE_DEFAULTS, revision: 3, pausedAt: null, healthReason: null, authorized: true,
      originsWithoutTeamSignIn: [], todayCount: 2,
      lastFailure: { requestId: uuid(9), status: 'failed', reason: 'off_origin', at: '2026-11-03T10:00:00.000Z' },
      updatedAt: '2026-11-03T09:00:00.000Z',
    }],
  })
  assert.equal(parsed.services[0]!.lastFailure?.reason, 'off_origin')
  assert.equal(CommsEndpointServicesSchema.safeParse({
    services: [{ ...parsed.services[0], lastFailure: { ...parsed.services[0]!.lastFailure, status: 'done' } }],
  }).success, false)
})

test('the result is typed and bounded', () => {
  assert.equal(CommsServiceResultSchema.safeParse({
    outcome: 'done', summary: 'Stůl pro 4 v sobotu v 19:30 je rezervovaný.', reference: 'R-2041',
  }).success, true)
  assert.equal(CommsServiceResultSchema.safeParse({ outcome: 'needs_person', summary: '満席です' }).success, true)
  assert.equal(CommsServiceResultSchema.safeParse({ outcome: 'done', summary: 'x'.repeat(501) }).success, false)
  assert.equal(CommsServiceResultSchema.safeParse({ outcome: 'done', summary: 'ok', reference: 'x'.repeat(121) }).success, false)
  assert.equal(CommsServiceResultSchema.safeParse({ outcome: 'cancelled', summary: 'ok' }).success, false)
  assert.equal(CommsServiceResultSchema.safeParse({ outcome: 'done', summary: '  ' }).success, false)
})

test('a request proposal names one service and its values', () => {
  assert.equal(ClientsServiceRequestInputSchema.safeParse({
    replyToken: 't', serviceId: uuid(1), input: { Datum: '2026-11-14', 'Počet hostů': 4 },
  }).success, true)
  assert.equal(ClientsServiceRequestInputSchema.safeParse({
    replyToken: 't', serviceId: 'booking', input: {},
  }).success, false)
  assert.equal(ClientsServiceRequestInputSchema.safeParse({
    replyToken: 't', serviceId: uuid(1), input: { Datum: { $gt: '' } },
  }).success, false)
  assert.equal(ClientsServiceRequestInputSchema.safeParse({
    replyToken: 't', serviceId: uuid(1), input: {}, customerAddress: '+420777000000',
  }).success, false, 'the sender comes from the stream, never the run')
})

test('a start job names who released it', () => {
  assert.equal(ClientsServiceStartJobSchema.safeParse({ requestId: uuid(1), startedBy: 'grant' }).success, true)
  assert.equal(ClientsServiceStartJobSchema.safeParse({
    requestId: uuid(1), startedBy: 'approval', approverUserId: uuid(2),
  }).success, true)
  assert.equal(ClientsServiceStartJobSchema.safeParse({ requestId: uuid(1), startedBy: 'approval' }).success, false)
  assert.equal(ClientsServiceStartJobSchema.safeParse({
    requestId: uuid(1), startedBy: 'grant', approverUserId: uuid(2),
  }).success, false)
  assert.equal(ClientsServiceStartJobSchema.safeParse({ requestId: uuid(1), startedBy: 'customer' }).success, false)
})

test('a service_request activity carries ids and status only', () => {
  assert.equal(CommsServiceRequestActivityDetailSchema.safeParse({
    requestId: uuid(1), serviceId: uuid(2), status: 'awaiting_approval',
  }).success, true)
  assert.equal(CommsServiceRequestActivityDetailSchema.safeParse({
    requestId: uuid(1), serviceId: uuid(2), status: 'done', input: { Datum: '2026-11-14' },
  }).success, false)
})
