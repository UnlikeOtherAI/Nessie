import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import { createRealtimeDeliveryEntitlements } from '../src/realtime/delivery-entitlements.js'

test('document organization admission needs a real selected team and refuses a bound local owner mirror', async () => {
  let bound = false
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: bound ? 'external-org' : null }) },
  } as unknown as PrismaClient
  const gate = createRealtimeDeliveryEntitlements(prisma).canAccessDocumentOrganization!
  const actor = { organizationId: 'organization', userId: 'person', teamId: 'selected-team' }
  assert.equal(await gate({ ...actor, teamId: undefined }), false)
  assert.equal(await gate({ ...actor, teamId: NO_SELECTED_TEAM_ID }), false)
  assert.equal(await gate(actor), true, 'local mode remains admitted without a UOA assertion')
  bound = true
  assert.equal(await gate(actor), false, 'a bound connection without its original proof is refused')
})
