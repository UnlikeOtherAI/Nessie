import assert from 'node:assert/strict'
import test from 'node:test'
import { CrmRecordLifecycleSchema, CrmRecordSchema, CrmRecordStateSchema } from '../comms-crm-records.js'

test('CRM recovery keeps active records compatible and deleted records explicit', () => {
  const active = { id: 'native-record', displayName: 'Workshop', version: '4', values: {}, redactedKeys: [] }
  assert.equal(CrmRecordSchema.parse(active).deletedAt, undefined)
  assert.equal(CrmRecordSchema.parse({ ...active, deletedAt: null }).deletedAt, null)
  assert.equal(CrmRecordSchema.parse({ ...active, deletedAt: '2026-11-09T10:00:00Z' }).deletedAt,
    '2026-11-09T10:00:00Z')
  assert.equal(CrmRecordSchema.safeParse({ ...active, deletedAt: 'not-a-date' }).success, false)
  for (const state of ['active', 'deleted']) assert.equal(CrmRecordStateSchema.parse(state), state)
  for (const state of ['both', 'all', 'erased']) assert.equal(CrmRecordStateSchema.safeParse(state).success, false)
})

test('human lifecycle mutations require explicit confirmation and the reviewed record version', () => {
  const input = { authorityVersion: 'authority-1', schemaVersion: 'schema-1', version: '4', confirmed: true }
  assert.deepEqual(CrmRecordLifecycleSchema.parse(input), input)
  for (const change of [{ confirmed: false }, { confirmed: undefined }, { version: null },
    { version: undefined }, { version: 'invalid' }, { erase: true }, { cascade: true }])
    assert.equal(CrmRecordLifecycleSchema.safeParse({ ...input, ...change }).success, false)
})
