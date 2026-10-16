import assert from 'node:assert/strict'
import test from 'node:test'

import { materializeExternalOrganizationInTransaction } from '../src/services/external-organization.js'

test('materializing a UOA binding stores no local organization name', async () => {
  const creates: Array<{ data: unknown }> = []
  const transaction = {
    organization: {
      findUnique: async () => null,
      create: async (input: { data: unknown }) => {
        creates.push(input)
        return { id: 'local-org-id' }
      },
    },
  }

  assert.deepEqual(
    await materializeExternalOrganizationInTransaction(transaction as never, 'uoa-org-id'),
    { id: 'local-org-id' },
  )
  assert.deepEqual(creates, [{ data: { externalOrgId: 'uoa-org-id', name: null } }])
})
