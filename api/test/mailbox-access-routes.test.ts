import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerMailboxRoutes } from '../src/routes/mailbox.js'

const organizationId = '11111111-1111-4111-8111-111111111111'
const teamId = '22222222-2222-4222-8222-222222222222'
const userId = '33333333-3333-4333-8333-333333333333'
const messageId = '44444444-4444-4444-8444-444444444444'

const actor: AuthorizedActionContext = {
  actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
  actionContext: { requestId: 'mailbox-access-test' },
  tenant: { organizationId, teamId },
}

for (const action of ['claim', 'deliver']) {
  test(`organization owners cannot ${action} or read a queue record outside their conversation audience`, async () => {
    const app = Fastify()
    let mutationCount = 0
    const prisma = {
      agentMailboxMessage: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => {
          assert.equal(where['organizationId'], organizationId)
          const scope = JSON.stringify(where['thread'])
          assert.ok(scope.includes(teamId), scope)
          assert.ok(scope.includes(userId), scope)
          return null
        },
        updateMany: async () => { mutationCount++; return { count: 1 } },
      },
    } as unknown as PrismaClient
    registerMailboxRoutes(app, {
      prisma, requireActorContext: () => actor, requireOrgAdmin: () => true,
    } as never)
    try {
      const response = await app.inject({ method: 'POST', url: `/api/v1/comms/mailbox/${messageId}/${action}` })
      assert.equal(response.statusCode, 404, response.body)
      assert.equal(response.json().error.code, 'MAILBOX_MESSAGE_NOT_FOUND')
      assert.equal(mutationCount, 0)
    } finally { await app.close() }
  })
}

test('mailbox list fails closed without a selected team', async () => {
  const app = Fastify()
  registerMailboxRoutes(app, {
    prisma: {},
    requireActorContext: () => ({ ...actor, tenant: { organizationId } }),
    requireOrgAdmin: () => true,
  } as never)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/v1/comms/mailbox' })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data, [])
  } finally { await app.close() }
})
