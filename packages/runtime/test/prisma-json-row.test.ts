import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { decodePrismaJsonRow } from '../src/prisma-json-row.js'

test('table JSON retains exact custody epochs, native dates and opaque JSON keys', () => {
  const model = Prisma.dmmf.datamodel.models.find(item => item.name === 'Executor')!
  const source = Object.fromEntries(model.fields.filter(field => field.kind !== 'object')
    .map(field => [field.dbName ?? field.name, null]))
  Object.assign(source, { active_connection_epoch: '9007199254740993',
    created_at: '2026-11-16T12:00:00.000Z', pairing_uoa_identity: { untouched_key: 'value' } })
  const row = decodePrismaJsonRow<{ activeConnectionEpoch: bigint; createdAt: Date;
    pairingUoaIdentity: { untouched_key: string } }>('Executor', source)!
  assert.equal(row.activeConnectionEpoch, 9007199254740993n)
  assert.equal(row.createdAt.toISOString(), '2026-11-16T12:00:00.000Z')
  assert.deepEqual(row.pairingUoaIdentity, { untouched_key: 'value' })
  assert.throws(() => decodePrismaJsonRow('Executor', { ...source,
    active_connection_epoch: 9007199254740992 }), /LOSSY_PRISMA_JSON_BIGINT/)
  assert.equal(decodePrismaJsonRow('Executor', null), null)
  assert.throws(() => decodePrismaJsonRow('Executor', {}), /MISSING_PRISMA_JSON_COLUMN/)
})
