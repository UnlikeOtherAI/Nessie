import assert from 'node:assert/strict'
import test from 'node:test'
import { CrmFieldSchema, MessageTemplateSchema } from '@nessie/schemas'
import { CrmRecordError } from '../src/services/comms/crm-records/provider.js'
import { outreachNativeFieldValue } from '../src/services/comms/outreach/record-fields.js'
import { outreachWorld, ROOT } from './outreach-fixture.js'

const field = CrmFieldSchema.parse({ key: 'custom', label: 'Custom', type: 'text', description: '',
  multiple: false, required: false, readOnly: false, custom: true, archivable: true, hasDefault: false, options: [] })

test('native merge values retain zero, false, precise decimals, choice labels and typed names without JSON', () => {
  assert.equal(outreachNativeFieldValue({ ...field, type: 'number' }, 0), '0')
  assert.equal(outreachNativeFieldValue({ ...field, type: 'boolean' }, false), 'false')
  assert.equal(outreachNativeFieldValue({ ...field, type: 'decimal' }, '123456789012345678.125'),
    '123456789012345678.125')
  assert.equal(outreachNativeFieldValue({ ...field, type: 'select', multiple: true,
    options: [{ value: 'a', label: 'Ovesné' }, { value: 'b', label: 'Bez kofeinu' }] }, ['a', 'b']),
  'Ovesné, Bez kofeinu')
  assert.equal(outreachNativeFieldValue({ ...field, type: 'personal_name' }, { first: 'Jana', last: 'Nováková' }),
    'Jana Nováková')
  assert.equal(outreachNativeFieldValue(field, { secret: 'must not stringify' }), undefined)
  assert.equal(outreachNativeFieldValue({ ...field, type: 'json' }, { value: 'native JSON' }), undefined)
  assert.equal(outreachNativeFieldValue(field, 'x'.repeat(501)), undefined)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('review reads custom native fields as the person, honours redaction and keeps only chosen-language values', async (t) => {
  const f = await outreachWorld(t)
  f.nativeFields.push({ ...field, key: 'favorite_drink', label: 'Favourite drink' })
  for (const id of ['r1', 'r2', 'r3', 'r4']) {
    f.person(id, `Cafe guest ${id}`)
    f.nativeValues.set(id, { values: { favorite_drink: 'Ovesné flat white', private_unused: 'Do not copy' },
      redactedKeys: id === 'r3' ? ['favorite_drink'] : [] })
    await f.speaks('email', `${id}@example.test`, id === 'r2' ? 'en' : 'cs')
  }
  const originalGet = f.nativeProvider.get
  f.nativeProvider.get = async (id) => {
    if (id === 'r4') throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
    return originalGet(id)
  }
  const response = await f.send('POST', `${ROOT}/templates`, { name: 'Coffee pickup', purpose: 'service',
    defaultLanguage: 'en', mergeFields: [{ key: 'drink', label: 'Drink', source: 'crm:favorite_drink' },
      { key: 'unused', label: 'Unused', source: 'crm:private_unused' }], variants: [
      { channel: 'email', language: 'cs', subject: 'Káva', body: 'Čau, {{drink}} bude zejtra v osm, platí?' },
      { channel: 'email', language: 'en', subject: 'Coffee', body: 'Hi {{first_name}}, ready tomorrow.' },
    ] })
  assert.equal(response.statusCode, 201, response.body)
  const template = MessageTemplateSchema.parse(response.json().data.template)
  const list = await f.list('Coffee guests', ['r1', 'r2', 'r3', 'r4'])
  const batch = await f.create({ audience: { kind: 'list', listId: list.id },
    endpointId: f.seed.endpoints.mail.id, templateId: template.id, translate: true })
  const reviewed = (await f.review(batch.id)).at(-1)!
  assert.equal(reviewed.preview?.recipients, 2)
  assert.equal(reviewed.preview?.skipped.missingField, 1)
  assert.equal(reviewed.preview?.skipped.restricted, 1)
  const recipients = await f.prisma.outreachRecipient.findMany({ where: { batchId: batch.id } })
  assert.deepEqual(recipients.find((row) => row.providerRecordId === 'r1')?.fields, { drink: 'Ovesné flat white' })
  assert.deepEqual(recipients.find((row) => row.providerRecordId === 'r2')?.fields, { first_name: 'Cafe' })
  assert(!f.nativeCalls.some((call) => call.recordId === 'r2'), 'Unused native fields caused a record fetch')
  assert.deepEqual(f.nativeCalls.filter((call) => call.method === 'resolve'), [
    { method: 'resolve', userId: f.seed.manager.id, teamId: f.seed.teamA },
  ])

  // The same unsent batch recovers after a transient native provider outage.
  f.nativeProvider.get = async () => { throw new CrmRecordError(503, 'CRM_SCHEMA_UNAVAILABLE') }
  const failed = await f.send('POST', `${ROOT}/batches/${batch.id}/review`, { restart: true })
  assert(failed.statusCode >= 500, failed.body)
  assert.equal(await f.prisma.outreachRecipient.count({ where: { batchId: batch.id } }), 0)
  f.nativeProvider.get = originalGet
  assert.equal((await f.review(batch.id)).at(-1)?.preview?.recipients, 3)
})
