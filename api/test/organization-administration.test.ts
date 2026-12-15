import assert from 'node:assert/strict'
import test from 'node:test'
import type { FastifyReply } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createServerContext, ServerConfigurationError } from '../src/lib/server-context.js'

test('a missing auth secret in a hosted mode throws instead of exiting the process', t => {
  const prior = process.env
  process.env = { ...prior, NESSIE_MODE: 'selfHosted', NESSIE_STORAGE_PROVIDER: 's3',
    NESSIE_STORAGE_BUCKET: 'nessie', DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused' }
  delete process.env.NESSIE_AUTH_SECRET
  t.after(() => { process.env = prior })
  assert.throws(() => createServerContext(), (error: unknown) =>
    error instanceof ServerConfigurationError && /NESSIE_AUTH_SECRET/.test(error.message))
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the common API management guard admits owners/admins and refuses members/viewers', () => {
  const context = createServerContext()
  for (const role of ['owner', 'admin', 'member', 'viewer']) {
    let status: number | undefined
    let response: unknown
    const reply = {
      code: (value: number) => { status = value; return reply },
      send: (value: unknown) => { response = value; return reply },
    } as unknown as FastifyReply
    const actor = {
      actor: { actorId: 'person', actorType: 'user', roles: [role] },
      actionContext: { requestId: 'management-role-test' },
      tenant: { organizationId: '11111111-1111-4111-8111-111111111111' },
    } as AuthorizedActionContext
    const manager = role === 'owner' || role === 'admin'
    assert.equal(context.requireOrgAdmin(actor, reply), manager)
    assert.deepEqual(actor.actor.roles, [role])
    if (manager) assert.equal(response, undefined)
    else {
      assert.equal(status, 403)
      assert.match(JSON.stringify(response), /Owner or admin access required/)
    }
  }
})

dbTest('live admins can transfer shared agents and enable to-dos, with private and demotion boundaries', async () => {
  const { PrismaClient } = await import('@prisma/client')
  const { assertAgentFieldAuthority, AgentEditAuthorityError } = await import('@nessie/runtime')
  const prisma = new PrismaClient()
  const orgId = 'eac11929-0000-4000-8000-000000000001'
  const userId = 'eac11929-0000-4000-8000-000000000002'
  const actor = { organizationId: orgId, userId }
  const agent = {
    id: 'eac11929-0000-4000-8000-000000000003', organizationId: orgId,
    ownerUserId: 'eac11929-0000-4000-8000-000000000004',
    systemManaged: false, visibility: 'team', todosEnabled: false,
  }
  const cleanup = async () => {
    await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.organization.deleteMany({ where: { id: orgId } })
  }
  try {
    await cleanup()
    await prisma.organization.create({ data: { id: orgId, name: 'Administration role matrix' } })
    await prisma.user.create({ data: {
      id: userId, displayName: 'Role matrix', email: 'administration-role-matrix@test.local',
    } })
    await prisma.organizationMember.create({ data: { organizationId: orgId, userId, role: 'owner' } })
    for (const role of ['owner', 'admin', 'member', 'viewer'] as const) {
      await prisma.organizationMember.update({
        where: { organizationId_userId: { organizationId: orgId, userId } }, data: { role },
      })
      const patch = { ownerUserId: userId, todosEnabled: true }
      if (role === 'owner' || role === 'admin') {
        const authority = await assertAgentFieldAuthority(prisma, actor, agent, patch)
        assert.equal(authority.isOrgAdmin, true)
      } else await assert.rejects(assertAgentFieldAuthority(prisma, actor, agent, patch), AgentEditAuthorityError)
      await assert.rejects(assertAgentFieldAuthority(prisma, actor, { ...agent, visibility: 'private' }, patch), AgentEditAuthorityError)
    }
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId: orgId, userId } },
      data: { role: 'admin', deactivatedAt: new Date() },
    })
    await assert.rejects(assertAgentFieldAuthority(prisma, actor, agent, { todosEnabled: true }), AgentEditAuthorityError)
  } finally {
    await cleanup()
    await prisma.$disconnect()
  }
})
