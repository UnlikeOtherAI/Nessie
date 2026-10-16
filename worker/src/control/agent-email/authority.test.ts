import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { QueueRetryAfterError, UoaEntitlementAuthorizationError } from '@nessie/runtime'
import { readMailboxExecutionAuthority } from './authority.js'

const reader = { mailboxId: '00000000-0000-4000-8000-000000000001',
  organizationId: '00000000-0000-4000-8000-000000000002',
  teamId: '00000000-0000-4000-8000-000000000003', userId: '00000000-0000-4000-8000-000000000004' }

for (const failure of ['UOA_AUTHORIZATION_UNAVAILABLE', 'UOA_AUTHORIZATION_DENIED']) {
  test(`mail source authority distinguishes ${failure}`, async () => {
    const kind = failure === 'UOA_AUTHORIZATION_UNAVAILABLE' ? 'unavailable' : 'denied'
    const prisma = { organization: { findUnique: async () => {
      throw new UoaEntitlementAuthorizationError(kind)
    } } } as unknown as PrismaClient
    if (failure === 'UOA_AUTHORIZATION_UNAVAILABLE') {
      await assert.rejects(readMailboxExecutionAuthority(prisma, reader), error =>
        error instanceof QueueRetryAfterError && error.reason === 'email_authority_unavailable')
    } else assert.equal(await readMailboxExecutionAuthority(prisma, reader), false)
  })
}
