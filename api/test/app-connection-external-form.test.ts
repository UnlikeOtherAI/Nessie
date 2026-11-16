import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { ODOO_CATALOG_ID, type AuthorizedActionContext } from '@nessie/schemas'

import { recordExternalAppConnectionVerification } from '../src/services/app-connection-external-form.js'

const actor = { actor: { actorId: 'person' }, tenant: { organizationId: 'org', teamId: 'team-a' } } as unknown as AuthorizedActionContext
const instance = { id: 'connection', catalogEntryId: ODOO_CATALOG_ID, lifecycleState: 'active', scopeType: 'user', scopeId: 'person' }

test('verified Odoo form hands only this person’s pending requests in this team to the existing completion sweep', async () => {
  const writes: Array<{ where: Record<string, unknown>; data: unknown }> = []
  const prisma = { agentAppConnectionRequest: { updateMany: async (args: {
    where: Record<string, unknown>; data: unknown
  }) => {
    writes.push(args)
    return { count: 1 }
  } } } as unknown as PrismaClient
  await recordExternalAppConnectionVerification(prisma, actor, instance)
  assert.equal(writes.length, 1)
  const { where, data } = writes[0]
  assert.deepEqual(data, { status: 'awaiting_grant', failureCode: null })
  assert.equal(where.organizationId, 'org')
  assert.equal(where.requestedByUserId, 'person')
  assert.equal(where.mcpInstanceId, 'connection')
  assert.equal(where.selectedCatalogEntryId, ODOO_CATALOG_ID)
  assert.equal(where.status, 'needs_secret')
  assert.equal(where.continuationRunId, null)
  assert.ok((where.expiresAt as { gt: unknown }).gt instanceof Date)
  assert.ok(JSON.stringify(where.thread).includes('team-a'))
})

test('unverified, shared, another person’s or another provider’s connection cannot advance a card', async () => {
  const prisma = { agentAppConnectionRequest: { updateMany: async () => { assert.fail('must not advance a card') } } } as unknown as PrismaClient
  for (const changed of [{ lifecycleState: 'error' }, { scopeType: 'team' }, { scopeId: 'someone-else' }, { catalogEntryId: 'other-app' }]) {
    await recordExternalAppConnectionVerification(prisma, actor, { ...instance, ...changed })
  }
})
