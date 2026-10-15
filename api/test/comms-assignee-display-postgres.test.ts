import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import type { AuthorizedActionContext, CommsConversationSummary } from '@nessie/schemas'
import { UoaRosterRejectedError } from '@nessie/team-admin'

import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Clients GET routes retain assignments under canonical null and explicit display failures', async () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  // Allocate every durable reference before setup so partial failures can be located.
  const ids = { organizationId: randomUUID(), viewerId: randomUUID(), assigneeId: randomUUID(),
    projectId: randomUUID(), teamId: randomUUID(), endpointId: randomUUID(),
    conversationId: randomUUID(), streamId: randomUUID() }
  const externalOrgId = `assignee-org-${ids.organizationId}`
  const externalTeamId = `assignee-team-${ids.teamId}`
  const identity = { organizationId: externalOrgId, teamId: externalTeamId,
    subject: `viewer-${ids.viewerId}`, tokenVersion: 3 }
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: ids.viewerId, roles: ['member'] },
    tenant: { organizationId: ids.organizationId, teamId: ids.teamId },
    actionContext: { requestId: ids.conversationId, uoaIdentity: identity,
      uoaTeamRoles: { [externalTeamId]: 'member' } },
  }
  let status: 200 | 403 | 503 = 200
  let displayReads = 0
  let passed = false
  try {
    await prisma.organization.create({ data: { id: ids.organizationId, externalOrgId, name: 'Copied org' } })
    await prisma.user.createMany({ data: [
      { id: ids.viewerId, email: `${ids.viewerId}@example.test`, displayName: 'Copied viewer',
        uoaSub: identity.subject },
      { id: ids.assigneeId, email: `${ids.assigneeId}@example.test`, displayName: 'Local assignee',
        uoaSub: `assignee-${ids.assigneeId}` },
    ] })
    await prisma.project.create({ data: { id: ids.projectId, organizationId: ids.organizationId, name: 'Clients' } })
    await prisma.team.create({ data: { id: ids.teamId, projectId: ids.projectId,
      name: 'Support', externalOrgId, externalTeamId } })
    await prisma.commsEndpoint.create({ data: { id: ids.endpointId, organizationId: ids.organizationId,
      teamId: ids.teamId, provider: 'email', externalAccountId: ids.endpointId,
      label: 'Support', address: 'support@example.test' } })
    await prisma.commsEndpointGrant.create({ data: { endpointId: ids.endpointId,
      userId: ids.viewerId, role: 'manager', grantedByUserId: ids.viewerId } })
    await prisma.commsConversation.create({ data: { id: ids.conversationId,
      organizationId: ids.organizationId, assignedUserId: ids.assigneeId,
      topic: 'Retained customer history', state: 'resolved', revision: 7 } })
    await prisma.commsStream.create({ data: { id: ids.streamId, endpointId: ids.endpointId,
      externalStreamId: ids.streamId, customerAddress: 'customer@example.test',
      conversations: { create: { conversationId: ids.conversationId } } } })
    const deps = { prisma, requireActorContext: () => actor, requireUserActor: () => true,
      encryptionKeyRing: 'isolated-test-encryption-key',
      config: { mode: 'local', integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    } as unknown as RouteDeps
    registerApiErrorHandler(app)
    registerCustomerCommsConversationRoutes(app, deps, null, {
      lifecycle: async () => ({ state: 'ready', teamId: ids.teamId, provider: 'hubspot', stages: [], total: 0 }),
      historicalPeople: { readDisplay: async input => {
        displayReads += 1
        assert.deepEqual(input.identity, identity)
        assert.equal(input.externalOrgId, externalOrgId)
        assert.equal(input.subject, `assignee-${ids.assigneeId}`)
        if (status !== 200) throw new UoaRosterRejectedError('sensitive provider detail', status)
        return { id: input.subject, name: null, deleted: false }
      } },
    })
    const listUrl = '/api/comms/conversations?view=all'
    const detailUrl = `/api/comms/conversations/${ids.conversationId}`
    const readRows = async (expectedName: string | null) => {
      for (const url of [listUrl, detailUrl]) {
        const response = await app.inject({ method: 'GET', url })
        assert.equal(response.statusCode, 200, response.body)
        const body = response.json<{ data: { conversations?: CommsConversationSummary[];
          conversation?: CommsConversationSummary & { permissions: { canAssign: boolean } } } }>()
        const rows = body.data.conversations ?? [body.data.conversation!]
        assert.equal(rows.length, 1)
        assert.equal(rows[0]?.id, ids.conversationId)
        assert.equal(rows[0]?.assignedUserId, ids.assigneeId)
        assert.equal(rows[0]?.assignedUserLabel, expectedName)
        assert.equal(rows[0]?.topic, 'Retained customer history')
        assert.equal(rows[0]?.revision, 7)
        if (body.data.conversation) assert.equal(body.data.conversation.permissions.canAssign, true)
      }
    }
    await readRows(null)
    assert.equal(displayReads, 2, 'list and detail both traverse the historical transport')
    for (const refused of [403, 503] as const) {
      status = refused
      for (const url of [listUrl, detailUrl]) {
        const response = await app.inject({ method: 'GET', url })
        assert.equal(response.statusCode, refused, response.body)
        const body = response.json<{ error: { code: string; message: string }; data?: unknown }>()
        assert.equal(body.error.code, refused === 403 ? 'UOA_AUTHOR_ACCESS_REVOKED' : 'UOA_AUTHORS_UNAVAILABLE')
        assert.equal(body.data, undefined)
        assert.equal(response.body.includes('sensitive'), false)
        assert.equal(response.body.includes('Local assignee'), false)
      }
    }
    status = 200
    await readRows(null)
    // A genuine unbound install uses the same routes with its own local membership/name authority.
    await prisma.organization.update({ where: { id: ids.organizationId }, data: { externalOrgId: null } })
    await prisma.team.update({ where: { id: ids.teamId }, data: { externalOrgId: null, externalTeamId: null } })
    await prisma.user.updateMany({ where: { id: { in: [ids.viewerId, ids.assigneeId] } }, data: { uoaSub: null } })
    delete actor.actionContext.uoaIdentity
    delete actor.actionContext.uoaTeamRoles
    await prisma.organizationMember.create({ data: { organizationId: ids.organizationId,
      userId: ids.viewerId, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: ids.teamId, userId: ids.viewerId } })
    const beforeLocal = displayReads
    await readRows('Local assignee')
    assert.equal(displayReads, beforeLocal)
    const retained = await prisma.commsConversation.findUniqueOrThrow({ where: { id: ids.conversationId } })
    assert.equal(retained.assignedUserId, ids.assigneeId)
    assert.equal(retained.topic, 'Retained customer history')
    assert.equal(retained.revision, 7)
    passed = true
  } finally {
    if (!passed) console.warn('Failed Clients assignee route fixture retained', ids)
    try {
      await app.close()
      if (passed) {
        await prisma.organization.delete({ where: { id: ids.organizationId } })
        await prisma.user.deleteMany({ where: { id: { in: [ids.viewerId, ids.assigneeId] } } })
      }
    } finally { await prisma.$disconnect() }
  }
})
