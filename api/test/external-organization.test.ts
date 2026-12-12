import assert from 'node:assert/strict'
import test from 'node:test'
import { materializeExternalOrganizationInTransaction } from '../src/services/external-organization.js'

test('UOA organisation materialization retains stable references without names', async () => {
  let existing: { id: string } | null = null
  const writes: unknown[] = []
  const tx = { organization: { findUnique: async () => existing,
    create: async (input: unknown) => { writes.push(input); return { id: 'stable-container' } } } }
  assert.deepEqual(await materializeExternalOrganizationInTransaction(tx as never, 'upstream-org'),
    { id: 'stable-container' })
  assert.deepEqual(writes, [{ data: { externalOrgId: 'upstream-org', name: null }, select: { id: true } }])
  existing = { id: 'stable-container' }
  assert.deepEqual(await materializeExternalOrganizationInTransaction(tx as never, 'upstream-org'), existing)
  assert.equal(writes.length, 1)
})
