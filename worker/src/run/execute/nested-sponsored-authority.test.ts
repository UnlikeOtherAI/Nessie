import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { HumanAuthorityDeferredError } from '../human-authority.js'
import { assertNestedSponsoredAuthority } from './nested-sponsored-authority.js'

for (const source of ['personal_sms.booking_request', 'personal_voice.booking_request']) {
  test(`a reply leaves a retained ${source} to its own resume flow`, async () => {
    let reads = 0
    const prisma = {
      $queryRaw: async () => {
        assert.equal(++reads, 1, 'stop before revalidating any sponsored operation')
        return [{ source: 'channel_policy', rootId: 'policy' }, { source, rootId: 'booking' }]
      },
    } as unknown as PrismaClient
    await assert.rejects(assertNestedSponsoredAuthority({ prisma }, 'reply', 'reply_claim'),
      error => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied')
    assert.equal(reads, 1)
  })
}
