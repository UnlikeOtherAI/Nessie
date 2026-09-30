import assert from 'node:assert/strict'
import test from 'node:test'
import type { HubSpotSyncField } from '@nessie/schemas'
import { encodeField, fieldValue, makeBaseline, planFields } from '../src/services/hubspot-sync/fields.js'
import { validateGroup } from '../src/services/hubspot-sync/configuration.js'
import { defaultSyncConfig } from '../src/services/hubspot-sync/defaults.js'
import { HubSpotSyncError } from '../src/services/hubspot-sync/protocol.js'
import { field, record, ring } from './hubspot-sync-fixture.js'
const name: HubSpotSyncField = { hubspot: ['name'], deepcrm: 'name', codec: 'text', options: [] }
const schemas = { hubspot: [field('name', 'string')], deepcrm: [field('name')] }
const records = {
  hubspot: record('hubspot', '100', { name: 'Acme' }),
  deepcrm: record('deepcrm', '200', { name: 'Acme' }),
}
const plan = (direction: 'both' | 'to_hubspot' | 'from_hubspot', baseline?: unknown) =>
  planFields({
    fields: [name],
    records,
    schemas,
    ring,
    scope: 'connection:company:pair',
    direction,
    baseline,
  })
test('one-way updates only the selected destination; both-side changes need review', () => {
  records.hubspot.values.name = 'Acme PLC'
  records.deepcrm.values.name = 'Acme Group'
  assert.deepEqual(plan('from_hubspot').patches, { hubspot: {}, deepcrm: { name: 'Acme PLC' } })
  assert.deepEqual(plan('to_hubspot').patches, { hubspot: { name: 'Acme Group' }, deepcrm: {} })
  assert.deepEqual(plan('both').conflicts, ['name'])
  assert.deepEqual(
    planFields({
      fields: [name],
      records,
      schemas,
      ring,
      scope: 'pair',
      direction: 'both',
      choices: { name: 'deepcrm' },
    }).patches.hubspot,
    { name: 'Acme Group' },
  )
})
test('HMAC baselines detect one-side changes and key rotation without retaining text', () => {
  records.hubspot.values.name = 'Acme'
  records.deepcrm.values.name = 'Acme'
  const baseline = makeBaseline(ring, 'connection:company:pair', [name], records, schemas)
  assert.ok(!JSON.stringify(baseline).includes('Acme'))
  records.hubspot.values.name = 'Acme Ltd'
  assert.deepEqual(plan('both', baseline).patches.deepcrm, { name: 'Acme Ltd' })
  records.deepcrm.values.name = 'Acme Inc'
  assert.deepEqual(plan('both', baseline).conflicts, ['name'])
  assert.deepEqual(plan('both', { ...baseline, keyVersion: 'retired' }).conflicts, ['name'])
})
test('structured personal names are preserved; full names are never split', () => {
  const mapping: HubSpotSyncField = { ...name, hubspot: ['firstname', 'lastname'], codec: 'name' }
  const source = record('deepcrm', '200', { name: { full: '王小明' } })
  assert.deepEqual(fieldValue(source, mapping, []), { full: '王小明' })
  assert.throws(
    () => encodeField('hubspot', mapping, { full: '王小明' }, [field('firstname', 'string')]),
    (e: unknown) => e instanceof HubSpotSyncError && e.code === 'NAME_COMPONENTS_REQUIRED',
  )
  assert.deepEqual(
    encodeField('hubspot', mapping, { first: 'Anna', last: 'Nováková' }, [field('firstname', 'string')]),
    { firstname: 'Anna', lastname: 'Nováková' },
  )
})
test('lists, decimal currency, dates, options and JSON remain lossless or fail explicitly', () => {
  const list: HubSpotSyncField = { ...name, hubspot: ['email'], deepcrm: 'emails', codec: 'list' }
  assert.throws(
    () => encodeField('hubspot', list, ['one@test', 'two@test'], [field('email', 'string')]),
    HubSpotSyncError,
  )
  const currency: HubSpotSyncField = {
    ...name,
    deepcrm: 'amount',
    hubspot: ['amount'],
    codec: 'currency',
    currency: 'EUR',
  }
  assert.deepEqual(fieldValue(record('hubspot', '1', { amount: '100.0000' }), currency, []), {
    amount: '100',
    currency: 'EUR',
  })
  assert.throws(
    () => fieldValue(record('deepcrm', '2', { amount: { amount: '100', currency: 'USD' } }), currency, []),
    HubSpotSyncError,
  )
  assert.equal(
    fieldValue(record('hubspot', '1', { name: '1609459200000' }), { ...name, codec: 'datetime' }, []),
    '2021-01-01T00:00:00.000Z',
  )
  const option: HubSpotSyncField = {
    ...name,
    codec: 'option',
    options: [{ hubspot: 'stage_a', deepcrm: 'new' }],
  }
  assert.deepEqual(fieldValue(record('hubspot', '1', { name: 'stage_a' }), option, []), ['new'])
  assert.throws(() => fieldValue(record('hubspot', '1', { name: 'stage_b' }), option, []), HubSpotSyncError)
  assert.throws(
    () =>
      fieldValue(
        record('hubspot', '1', { name: JSON.stringify({ html: 'x'.repeat(70000) }) }),
        { ...name, codec: 'json' },
        [],
      ),
    (e: unknown) => e instanceof HubSpotSyncError && e.code === 'JSON_TOO_LARGE',
  )
})
test('restricted fields and private customers cannot be exported', () => {
  const privateRecord = { ...records.deepcrm, visibility: 'private' }
  assert.throws(
    () =>
      planFields({
        fields: [name],
        direction: 'to_hubspot',
        records: { ...records, deepcrm: privateRecord },
        schemas,
        ring,
        scope: 'pair',
      }),
    HubSpotSyncError,
  )
  assert.throws(() => fieldValue({ ...records.deepcrm, redacted: ['name'] }, name, []), HubSpotSyncError)
})
test('location components preserve country codes without interpreting country names', () => {
  const location: HubSpotSyncField = {
    ...name,
    deepcrm: 'location',
    codec: 'location',
    hubspot: ['address', 'address2', 'city', 'state', 'countrycode', 'zip'],
  }
  const value = fieldValue(
    record('hubspot', '1', { address: 'One Street', city: 'Praha', countrycode: 'cz', zip: '11000' }),
    location,
    [],
  )
  assert.deepEqual(value, { line1: 'One Street', city: 'Praha', country: 'CZ', postal: '11000' })
  assert.deepEqual(encodeField('hubspot', location, value, [field('address', 'string')]), {
    address: 'One Street',
    address2: '',
    city: 'Praha',
    state: '',
    countrycode: 'CZ',
    zip: '11000',
  })
  assert.throws(
    () => fieldValue(record('hubspot', '1', { countrycode: 'Czech Republic' }), location, []),
    HubSpotSyncError,
  )
  assert.throws(
    () => encodeField('hubspot', location, { ...(value as object), lat: 50 }, [field('address', 'string')]),
    HubSpotSyncError,
  )
})
test('schema-backed mappings reject owner fields, wrong types, ambiguous options and missing email metadata', () => {
  assert.throws(
    () =>
      validateGroup(
        'companies',
        { direction: 'both', fields: [{ ...name, deepcrm: 'owner' }] },
        { ...schemas, deepcrm: [field('owner', 'actor_reference')] },
      ),
    HubSpotSyncError,
  )
  assert.throws(
    () => validateGroup('companies', { direction: 'both', fields: [{ ...name, codec: 'number' }] }, schemas),
    HubSpotSyncError,
  )
  const emails = defaultSyncConfig().groups.emails!
  assert.throws(
    () => validateGroup('emails', { ...emails, direction: 'from_hubspot', fields: [] }, schemas),
    HubSpotSyncError,
  )
})
