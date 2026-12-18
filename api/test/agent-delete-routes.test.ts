import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type LightMyRequestResponse } from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  parseOrganizationId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { buildVisibleAgentWhere } from '@nessie/db'

import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import { registerAgentDeleteRoutes } from '../src/routes/agent-delete.js'
import { updateAgentAvatar } from '@nessie/team-admin'
import { createNativeKnowledgeProvider, ensureAgentDocsSpace } from '@nessie/knowledge'

import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

import { deleteAgent as deleteUnpreparedAgent } from '../src/services/agent-delete.js'

/**
 * Deleting an agent, against a real database.
 *
 * The soft delete itself is one column. Everything that matters is the
 * revocation around it: **a row that still exists is a row that still works**,
 * so a delete that only stamps `deletedAt` leaves an agent that keeps waking in
 * channels, keeps firing triggers and keeps authorising tools. Each case below
 * asserts a capability is GONE rather than that the timestamp is set.
 *
 * A Prisma fake could not hold any of this: the cascade behaviour, the
 * `onDelete: NoAction` knowledge-space foreign key and the `@unique` mailbox
 * constraint are all database facts.
 */

const deleteAgent = async (prisma: PrismaClient, actor: AuthorizedActionContext, id: string) =>
  deleteUnpreparedAgent(prisma, await createLocalHumanAuthorityFixture(prisma).prepare(actor), id)

const suite = 'd7b2'
const orgId = `00000000-0000-4000-8000-${suite}00000001`
const projectId = `00000000-0000-4000-8000-${suite}00000002`
const teamId = `00000000-0000-4000-8000-${suite}00000003`
const channelId = `00000000-0000-4000-8000-${suite}00000004`
// A second team of the same organisation: where the cross-team caller stands.
const otherProjectId = `00000000-0000-4000-8000-${suite}00000005`
const otherTeamId = `00000000-0000-4000-8000-${suite}00000006`

const agentId = `00000000-0000-4000-8000-${suite}00000010`
const systemAgentId = `00000000-0000-4000-8000-${suite}00000011`
const privateAgentId = `00000000-0000-4000-8000-${suite}00000012`
const teamOwnedAgentId = `00000000-0000-4000-8000-${suite}00000013`

const stewardUserId = `00000000-0000-4000-8000-${suite}00000020`
const memberUserId = `00000000-0000-4000-8000-${suite}00000021`
const adminUserId = `00000000-0000-4000-8000-${suite}00000022`
const ownerUserId = `00000000-0000-4000-8000-${suite}00000023`

const userIds = [stewardUserId, memberUserId, adminUserId, ownerUserId]
const roleOf = (userId: string): string =>
  userId === adminUserId ? 'admin' : userId === ownerUserId ? 'owner' : 'member'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/** The caller as the session puts them: their role, standing in `selectedTeamId`. */
const actorIn = (userId: string, selectedTeamId: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: [roleOf(userId)] },
  tenant: { organizationId: parseOrganizationId(orgId), teamId: parseTeamId(selectedTeamId) },
  actionContext: { requestId: `req-agent-delete-${userId}`, teamId: parseTeamId(selectedTeamId) },
})

const actorFor = (userId: string, role = 'member'): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: [role] },
  tenant: { organizationId: parseOrganizationId(orgId), teamId: parseTeamId(teamId) },
  actionContext: { requestId: `req-agent-delete-${userId}`, teamId: parseTeamId(teamId) },
})

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `agent-delete-${suite}` } })
  await prisma.user.createMany({
    data: userIds.map((id, index) => ({
      displayName: `Agent delete ${index}`,
      email: `agent-delete-${suite}-${index}@test.local`,
      id,
    })),
  })
  await prisma.organizationMember.createMany({
    data: userIds.map((userId) => ({
      organizationId: orgId,
      role: roleOf(userId),
      userId,
    })),
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: teamId, name: `t-${suite}`, projectId } })
  await prisma.project.create({ data: { id: otherProjectId, name: `p2-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: otherTeamId, name: `t2-${suite}`, projectId: otherProjectId } })
  await prisma.channel.create({
    data: {
      id: channelId,
      label: `room-${suite}`,
      organizationId: orgId,
      projectId,
      slug: `room-${suite}`,
      teamId,
      visibility: 'public',
    },
  })

  await prisma.agent.createMany({
    data: [
      { id: agentId, name: `Researcher ${suite}`, organizationId: orgId, ownerUserId: stewardUserId, teamId },
      {
        id: systemAgentId,
        name: `System ${suite}`,
        organizationId: orgId,
        systemManaged: true,
      },
      {
        id: privateAgentId,
        name: `Private ${suite}`,
        organizationId: orgId,
        ownerUserId: stewardUserId,
        // Every creation path records the selected team, a private agent's too.
        teamId,
        visibility: 'private',
      },
      // No steward: any member who can reach it may edit it, and so delete it.
      { id: teamOwnedAgentId, name: `Shared ${suite}`, organizationId: orgId, teamId },
    ],
  })

  // The live capabilities the delete has to revoke.
  await prisma.agentBinding.create({ data: { agentId, channelId } })
  await prisma.agentBinding.create({ data: { agentId: teamOwnedAgentId, channelId } })
  await prisma.agentTrigger.create({
    data: { agentId, name: `trigger-${suite}`, type: 'scheduled' },
  })
  await prisma.knowledgeSpace.create({
    data: {
      id: `00000000-0000-4000-8000-${suite}00000030`,
      name: `Researcher ${suite} — Documents`,
      organizationId: orgId,
      ownerAgentId: agentId,
      projectId,
      createdBy: stewardUserId,
      // Agent-owned homes remain private through retirement and byte cleanup.
      visibility: 'private',
    },
  })
}

const cleanup = async (prisma: PrismaClient) => {
  await prisma.knowledgeSpace.updateMany({
    where: { organizationId: orgId },
    data: { ownerAgentId: null },
  })
  await prisma.knowledgeSpace.deleteMany({ where: { organizationId: orgId } })
  await prisma.agentTrigger.deleteMany({ where: { agent: { organizationId: orgId } } })
  await prisma.agentBinding.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.agent.deleteMany({ where: { organizationId: orgId } })
  await prisma.channelMember.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.thread.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.channel.deleteMany({ where: { organizationId: orgId } })
  await prisma.team.deleteMany({ where: { id: { in: [teamId, otherTeamId] } } })
  await prisma.project.deleteMany({ where: { organizationId: orgId } })
  await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const withDb = async (run: (prisma: PrismaClient) => Promise<void>) => {
  const prisma = new PrismaClient()
  try {
    await cleanup(prisma)
    await seed(prisma)
    await run(prisma)
  } finally {
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

dbTest('the delete revokes every live capability and keeps the row', async () => {
  await withDb(async (prisma) => {
    await prisma.agentMailbox.create({ data: {
      organizationId: orgId, agentId, teamId, channelId, address: `test-${suite}@example.test`,
    } })
    const thread = await prisma.thread.create({ data: { channelId, agentId } })
    const message = await prisma.message.create({ data: {
      threadId: thread.id, agentId, role: 'assistant', content: 'Keep the historical conversation.',
    } })
    const pending = await prisma.runThreadPendingMessage.create({ data: {
      agentId, channelId, threadId: thread.id, messageId: message.id, actorContext: actorFor(stewardUserId),
    } })
    const otherHome = await prisma.knowledgeSpace.create({ data: {
      organizationId: orgId, projectId, name: 'Other agent documents', ownerAgentId: teamOwnedAgentId,
      visibility: 'private', createdBy: stewardUserId,
    } })
    const outcome = await deleteAgent(prisma, actorFor(stewardUserId), agentId)
    assert.equal(outcome.kind, 'deleted')
    assert.equal(await prisma.runThreadPendingMessage.count({ where: { seq: pending.seq } }), 0)
    const historical = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, include: { agent: true } })
    assert.equal(historical.content, message.content)
    assert.equal(historical.agent?.name, 'Retired Agent')
    assert.equal((await prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: otherHome.id } })).deletedAt, null)


    // The row survives — this is what makes the audit history readable.
    const row = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
    assert.notEqual(row.deletedAt, null)

    // …and every live capability is gone.
    assert.equal(await prisma.agentBinding.count({ where: { agentId } }), 0, 'bindings')
    assert.equal(await prisma.agentTrigger.count({ where: { agentId } }), 0, 'triggers')

    const space = await prisma.knowledgeSpace.findFirstOrThrow({
      where: { organizationId: orgId, ownerAgentId: agentId },
    })
    assert.ok(space.deletedAt, 'the document home is deleted with its agent')
    assert.equal(await createNativeKnowledgeProvider(prisma).getSpace(orgId, space.id), null)
    await assert.rejects(ensureAgentDocsSpace(prisma, {
      agentId, organizationId: orgId, projectId, agentName: 'Cannot revive',
    }), /unavailable/)

  })
})

/**
 * The filter that actually makes the agent disappear. `buildVisibleAgentWhere`
 * is the single predicate every agent list composes, so this is the one place
 * the exclusion has to hold.
 */
dbTest('a soft-deleted agent is gone from every entitled read', async () => {
  await withDb(async (prisma) => {
    const visible = async () =>
      (await prisma.agent.findMany({
        where: buildVisibleAgentWhere({ organizationId: orgId, teamId, userId: stewardUserId }),
        select: { id: true },
      })).map((agent) => agent.id)

    assert.ok((await visible()).includes(agentId), 'listed while live')
    await deleteAgent(prisma, actorFor(stewardUserId), agentId)
    assert.ok(!(await visible()).includes(agentId), 'and gone once deleted')
  })
})

dbTest('deleting twice is not found the second time, and discloses nothing', async () => {
  await withDb(async (prisma) => {
    assert.equal((await deleteAgent(prisma, actorFor(stewardUserId), agentId)).kind, 'deleted')
    assert.equal((await deleteAgent(prisma, actorFor(stewardUserId), agentId)).kind, 'not_found')
  })
})

dbTest('a system-managed agent is refused with its own code, never merely hidden', async () => {
  await withDb(async (prisma) => {
    const outcome = await deleteAgent(prisma, actorFor(adminUserId, 'admin'), systemAgentId)
    assert.equal(outcome.kind, 'refused')
    assert.equal(outcome.kind === 'refused' && outcome.code, 'SYSTEM_AGENT_IMMUTABLE')
    const row = await prisma.agent.findUniqueOrThrow({ where: { id: systemAgentId } })
    assert.equal(row.deletedAt, null, 'and it is still there')
  })
})

dbTest('an ordinary member cannot delete somebody else\'s person-owned agent', async () => {
  await withDb(async (prisma) => {
    const outcome = await deleteAgent(prisma, actorFor(memberUserId), agentId)
    assert.equal(outcome.kind, 'refused')
    const row = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
    assert.equal(row.deletedAt, null)
  })
})

/**
 * The widening, and its limit. An organisation admin deletes a person-owned
 * agent they did not create; a PRIVATE agent stays its live owner's alone,
 * because an admin cannot even see it.
 */
dbTest('an organisation admin deletes a person-owned agent but never a private one', async () => {
  await withDb(async (prisma) => {
    assert.equal(
      (await deleteAgent(prisma, actorFor(adminUserId, 'admin'), agentId)).kind,
      'deleted',
    )

    const refusal = await deleteAgent(prisma, actorFor(adminUserId, 'admin'), privateAgentId)
    assert.equal(refusal.kind, 'refused')
    assert.equal(
      refusal.kind === 'refused' && refusal.code,
      'AGENT_EDIT_PRIVATE_OWNER_ONLY',
    )
    const kept = await prisma.agent.findUniqueOrThrow({ where: { id: privateAgentId } })
    assert.equal(kept.deletedAt, null)
  })
})

dbTest('an agent in another organisation is not found', async () => {
  await withDb(async (prisma) => {
    const stranger: AuthorizedActionContext = {
      ...actorFor(adminUserId, 'admin'),
      tenant: { organizationId: parseOrganizationId(projectId), teamId: parseTeamId(teamId) },
    }
    assert.equal((await deleteUnpreparedAgent(prisma, stranger, agentId)).kind, 'not_found')
    const row = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
    assert.equal(row.deletedAt, null)
  })
})

/** `DELETE /api/v1/agents/:agentId` over the real database, as `state.actor` asks it. */
const withDeleteRoute = async (
  prisma: PrismaClient,
  state: { actor: AuthorizedActionContext },
  run: (remove: (id: string) => Promise<LightMyRequestResponse>) => Promise<void>,
) => {
  const app = Fastify({ logger: false })
  registerAgentDeleteRoutes(app, {
    prisma,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: createLocalHumanAuthorityFixture(prisma).install(app, () => state.actor),
    requireUserActor: () => true,
  } as never)
  try {
    await run((id) => app.inject({ method: 'DELETE', url: `/api/v1/agents/${id}?deleteDocuments=true` }))
  } finally {
    await app.close()
  }
}

/**
 * The team is the data boundary (docs/standards/team-model.md), for a delete
 * too. Whoever stands in another team of the organisation — an organisation
 * admin or owner, or the agent's own steward — finds no agent there: the
 * answer is exactly the one an unknown id gets, and nothing is revoked.
 * Standing in the agent's own team, the same person deletes it as before.
 */
const crossTeamCallers = [
  ['an organisation admin', adminUserId],
  ['an organisation owner', ownerUserId],
  ['the agent\'s own steward', stewardUserId],
] as const

for (const [who, userId] of crossTeamCallers) {
  dbTest(`${who} standing in another team gets 404 for the agent, exactly as for a missing one`, async () => {
    await withDb(async (prisma) => {
      const state = { actor: actorIn(userId, otherTeamId) }
      await withDeleteRoute(prisma, state, async (remove) => {
        const missing = await remove(randomUUID())
        assert.equal(missing.statusCode, 404, missing.body)
        for (const id of [agentId, teamOwnedAgentId]) {
          const refused = await remove(id)
          assert.equal(refused.statusCode, 404, `${who} deleted a team's agent from another team: ${refused.statusCode}`)
          assert.deepEqual(refused.json(), missing.json(), 'a sibling team\'s agent answers as a missing one')
        }

        // Nothing was deleted, and nothing the agent can do was revoked.
        for (const id of [agentId, teamOwnedAgentId]) {
          const row = await prisma.agent.findUniqueOrThrow({ where: { id }, select: { deletedAt: true } })
          assert.equal(row.deletedAt, null, 'still undeleted')
          assert.equal(await prisma.agentBinding.count({ where: { agentId: id } }), 1, 'still in its room')
        }
        assert.equal(await prisma.agentTrigger.count({ where: { agentId } }), 1, 'its trigger still fires')
        const space = await prisma.knowledgeSpace.findFirstOrThrow({ where: { organizationId: orgId } })
        assert.equal(space.ownerAgentId, agentId, 'its documents are still its own')
        assert.equal(
          await prisma.auditLog.count({ where: { action: 'agent.deleted', organizationId: orgId } }),
          0,
        )

        // In the agent's own team, the same person deletes it as today.
        state.actor = actorIn(userId, teamId)
        const deleted = await remove(agentId)
        assert.equal(deleted.statusCode, 204, deleted.body)
        const gone = await prisma.agent.findUniqueOrThrow({ where: { id: agentId }, select: { deletedAt: true } })
        assert.notEqual(gone.deletedAt, null)
      })
    })
  })
}

dbTest('a member with edit authority in the agent\'s own team still deletes it', async () => {
  await withDb(async (prisma) => {
    // An ordinary member reaches the team-owned agent through its public room,
    // which is the edit entitlement — asked inside the team they stand in.
    await withDeleteRoute(prisma, { actor: actorIn(memberUserId, teamId) }, async (remove) => {
      const deleted = await remove(teamOwnedAgentId)
      assert.equal(deleted.statusCode, 204, deleted.body)
    })
    const row = await prisma.agent.findUniqueOrThrow({
      where: { id: teamOwnedAgentId },
      select: { deletedAt: true },
    })
    assert.notEqual(row.deletedAt, null)
    assert.equal(await prisma.agentBinding.count({ where: { agentId: teamOwnedAgentId } }), 0)
  })
})


dbTest('a team move after preflight prevents deletion and capability revocation', async () => {
  await withDb(async (prisma) => {
    const transaction = prisma.$transaction.bind(prisma)
    let moved = false
    // Move at the transaction boundary: the preflight already authorized Team A.
    const original = prisma.$transaction
    prisma.$transaction = (async (...args: unknown[]) => {
      if (!moved) {
        moved = true
        await prisma.agent.update({ where: { id: agentId }, data: { teamId: otherTeamId } })
      }
      return Reflect.apply(transaction, prisma, args)
    }) as typeof prisma.$transaction
    try {
      assert.deepEqual(await deleteAgent(prisma, actorIn(adminUserId, teamId), agentId), { kind: 'not_found' })
      assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).deletedAt, null)
      assert.equal(await prisma.agentBinding.count({ where: { agentId } }), 1)
      assert.equal(await prisma.agentTrigger.count({ where: { agentId } }), 1)
    } finally {
      prisma.$transaction = original
    }
  })
})


dbTest('a team move after avatar preflight prevents changing the portrait', async () => {
  await withDb(async (prisma) => {
    await prisma.agent.update({ where: { id: agentId }, data: { avatarBackgroundColor: '#F8D7DA' } })
    const update = prisma.agent.update.bind(prisma.agent)
    const original = prisma.agent.update
    let moved = false
    prisma.agent.update = (async (...args: unknown[]) => {
      if (!moved) {
        moved = true
        await update({ where: { id: agentId }, data: { teamId: otherTeamId } })
      }
      return Reflect.apply(update, prisma.agent, args)
    }) as typeof prisma.agent.update
    try {
      assert.equal(await updateAgentAvatar(prisma, agentId, {
        organizationId: orgId, teamId, userId: adminUserId,
      }, null, '#F3D7EB'), null)
      assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).avatarBackgroundColor, '#F8D7DA')
    } finally {
      prisma.agent.update = original
    }
  })
})


dbTest('retired identity lookup stays inside the team and excludes somebody else’s private agent', async () => {
  await withDb(async prisma => {
    await prisma.agent.updateMany({ where: { id: { in: [agentId, privateAgentId, teamOwnedAgentId] } },
      data: { deletedAt: new Date(), name: 'Retired Agent' } })
    await prisma.agent.update({ where: { id: teamOwnedAgentId }, data: { teamId: otherTeamId } })
    const admission = createLocalHumanAuthorityFixture(prisma)
    let actor = await admission.prepare(actorIn(adminUserId, teamId))
    const app = Fastify()
    registerAgentIndexRoutes(app, { prisma, requireActorContext: () => actor } as never)
    try {
      const identities = async () => {
        const result = await app.inject({ url: '/api/v1/agents/retired-identities' })
        assert.equal(result.statusCode, 200, result.body)
        return result.json().data.sort()
      }
      assert.deepEqual(await identities(), [agentId])
      actor = await admission.prepare(actorIn(stewardUserId, teamId))
      assert.deepEqual(await identities(), [agentId, privateAgentId].sort())
      actor = await admission.prepare(actorIn(memberUserId, teamId))
      assert.deepEqual(await identities(), [], 'unreachable retired agents are not a team directory')
      const history = await prisma.thread.create({ data: { channelId } })
      await prisma.message.create({ data: { threadId: history.id, agentId, role: 'assistant', content: 'History' } })
      assert.deepEqual(await identities(), [agentId], 'a visible historical author has its retired identity')
      actor = await admission.prepare(actorIn(adminUserId, otherTeamId))
      assert.deepEqual(await identities(), [teamOwnedAgentId])
    } finally { await app.close() }
  })
})


dbTest('revocation after preflight rolls back retirement and leaves the document home intact', async () => {
  await withDb(async prisma => {
    const original = prisma.$transaction
    const transaction = prisma.$transaction.bind(prisma)
    prisma.$transaction = (async (...args: unknown[]) => {
      await prisma.organizationMember.update({
        where: { organizationId_userId: { organizationId: orgId, userId: stewardUserId } },
        data: { deactivatedAt: new Date() },
      })
      return Reflect.apply(transaction, prisma, args)
    }) as typeof prisma.$transaction
    try {
      const result = await deleteAgent(prisma, actorFor(stewardUserId), agentId)
      assert.equal(result.kind, 'refused')
      const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
      assert.equal(agent.deletedAt, null)
      assert.notEqual(agent.name, 'Retired Agent')
      assert.equal((await prisma.knowledgeSpace.findFirstOrThrow({ where: { ownerAgentId: agentId } })).deletedAt, null)
      assert.equal(await prisma.agentBinding.count({ where: { agentId } }), 1)
    } finally { prisma.$transaction = original }
  })
})
