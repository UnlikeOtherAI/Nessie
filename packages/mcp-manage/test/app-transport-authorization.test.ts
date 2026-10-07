import assert from 'node:assert/strict'
import test from 'node:test'

import { canEditCustomAppTransport } from '../src/apps/app-store-detail.js'
import { actorCtx, makeRow, makeStub, ADMIN, ORG_A, USER_A } from './mcp-catalog-fixture.js'

test('custom-app Manage follows the catalogue owner and tenant-admin decision', async () => {
  const entry = { ...makeRow({ organizationId: ORG_A, ownerUserId: USER_A }), appSource: 'custom' }
  const { prisma } = makeStub([entry])
  assert.equal(await canEditCustomAppTransport(prisma, actorCtx(USER_A), entry), true)
  assert.equal(await canEditCustomAppTransport(prisma, actorCtx(ADMIN, ['owner']), entry), true)
  assert.equal(await canEditCustomAppTransport(prisma, actorCtx(ADMIN), entry), false)
  assert.equal(await canEditCustomAppTransport(prisma, actorCtx(USER_A), {
    ...entry, appSource: 'mcp_registry',
  }), false)
})

test('an organisation admin cannot edit an instance-global custom app through Manage', async () => {
  const global = {
    ...makeRow({ organizationId: null, ownerUserId: null }), appSource: 'custom',
    organizationId: null,
    ownerUserId: null,
  }
  const ordinaryAdmin = makeStub([global])
  assert.equal(await canEditCustomAppTransport(
    ordinaryAdmin.prisma, actorCtx(ADMIN, ['owner']), global,
  ), false)
  const superAdmin = makeStub([global], [ADMIN])
  assert.equal(await canEditCustomAppTransport(
    superAdmin.prisma, actorCtx(ADMIN, ['owner']), global,
  ), true)
})

test('legacy human-authored rows are editable without including registry or system rows', async () => {
  const legacy = { ...makeRow({ organizationId: ORG_A, ownerUserId: USER_A }), appSource: 'nessie' }
  const { prisma } = makeStub([legacy])
  assert.equal(await canEditCustomAppTransport(prisma, actorCtx(USER_A), legacy), true)
  assert.equal(await canEditCustomAppTransport(prisma, actorCtx(ADMIN, ['owner']), legacy), true)
  assert.equal(await canEditCustomAppTransport(prisma, actorCtx(USER_A), {
    ...legacy, ownerUserId: null,
  }), false)
  assert.equal(await canEditCustomAppTransport(prisma, actorCtx(ADMIN, ['owner']), {
    ...legacy, organizationId: null,
  }), false)
})
