import assert from 'node:assert/strict'
import test from 'node:test'
import { materializeExternalOrganizationInTransaction } from '../src/services/external-organization.js'

test('UOA tenant materialization retains only the stable reference and no name', async () => {
  let written: unknown
  const transaction = { organization: {
    findUnique: async () => null,
    create: async (input: unknown) => { written = input; return { id: 'local-org' } },
  } }
  assert.deepEqual(await materializeExternalOrganizationInTransaction(transaction as never, 'uoa-org'), { id: 'local-org' })
  assert.deepEqual(written, { data: { externalOrgId: 'uoa-org', name: null }, select: { id: true } })
})
