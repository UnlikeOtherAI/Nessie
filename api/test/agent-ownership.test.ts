import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  AGENT_BINDING_ERROR_CODES,
  AgentBindingError,
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentManagementError,
  bindAgentToChannel as bindAgentToChannelService,
  createAgentRecord as createAgentRecordService,
  isAgentAccessibleToActor as isAgentAccessibleToActorService,
  listAgentsForUser as listAgentsForUserService,
  isAgentVisibleToUser as isAgentVisibleToUserService,
  resolveLocalUserIdsByUoaSub as resolveLocalUserIdsByUoaSubService,
} from '@nessie/team-admin'
import { listChannelsForUser as listChannelsForUserService } from '../src/services/channels.js'
import { updateAgentRecord as updateAgentRecordService } from '../src/services/agent-management.js'
import { bindHarnessPrismaToSession, createOriginalContentSessionFixture } from './original-session-content-fixture.js'
import { originalContentSuiteFixture } from './original-content-suite-fixture.js'

/**
 * Agent stewardship, exercised against a real database because every guarantee
 * here is a database guarantee: a composite foreign key, a CHECK constraint,
 * and predicates that join across membership. A stubbed client would assert the
 * shape of the query rather than that the constraint bites.
 *
 * Seed-scoped throughout: each row is created under ids unique to this suite and
 * removed in the same order, because these suites share one database and run
 * concurrently (docs/standards/testing.md).
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const originalForSuite = originalContentSuiteFixture()
type Original = Awaited<ReturnType<typeof createOriginalContentSessionFixture>>
type Issued = Original['session']

const suite = 'agent-ownership'
let orgId = ''
let otherOrgId = ''
let projectId = ''
let teamId = ''
let ownerUserId = ''
let strangerUserId = ''
let memberUserId = ''
let strangerUoaSub = ''
let adminUserId = ''
let orgOwnerUserId = ''
let channelId = ''
let original: Original
const issuedByUserId = new Map<string, Issued>()

const runAs = <T>(userId: string, body: () => Promise<T>): Promise<T> => {
  const issued = issuedByUserId.get(userId)
  assert.ok(issued, 'Every actor must be an original UOA-issued session.')
  return original.runSession(issued, body)
}

const prismaAs = (userId: string): PrismaClient =>
  bindHarnessPrismaToSession(original.prisma, (body) => runAs(userId, body))

const createAgentAs = (
  userId: string,
  input: Parameters<typeof createAgentRecordService>[1],
) => runAs(userId, () => createAgentRecordService(original.prisma, input))

const bindAgentAs = (userId: string, input: Parameters<typeof bindAgentToChannelService>[1]) =>
  runAs(userId, () => bindAgentToChannelService(original.prisma, input))

const listAgentsForUser = (...args: Parameters<typeof listAgentsForUserService>) =>
  runAs(args[1], () => listAgentsForUserService(original.prisma, args[1], args[2], args[3]))

const isAgentVisibleToUser = (...args: Parameters<typeof isAgentVisibleToUserService>) =>
  runAs(args[1], () => isAgentVisibleToUserService(original.prisma, args[1], args[2], args[3]))

const isAgentAccessibleToActor = (...args: Parameters<typeof isAgentAccessibleToActorService>) =>
  runAs(args[1].actor.actorId, () => isAgentAccessibleToActorService(original.prisma, args[1], args[2]))

const listChannelsForUser = (...args: Parameters<typeof listChannelsForUserService>) =>
  runAs(args[1], () => listChannelsForUserService(original.prisma, args[1], args[2]))

const updateAgentRecord = (...args: Parameters<typeof updateAgentRecordService>) =>
  runAs(args[2].userId, () => updateAgentRecordService(original.prisma,
    args[1], args[2], args[3]))

const actorFor = (userId: string, role: 'admin' | 'member' | 'owner'): AuthorizedActionContext => {
  const issued = issuedByUserId.get(userId)
  assert.ok(issued, 'The action context must come from an original issued fixture person.')
  assert.ok(issued.claims.roles.includes(role), 'The requested actor role must match the issued UOA role.')
  return {
    actionContext: { requestId: `agent-visibility-${role}`, uoaIdentity: issued.claims.uoaIdentity },
    actor: { actorId: issued.claims.sub, actorType: 'user', roles: issued.claims.roles },
    tenant: { organizationId: issued.claims.org, teamId: issued.claims.team },
  } as AuthorizedActionContext
}

const withDb = async (run: (prisma: PrismaClient) => Promise<void>) => {
  original = originalForSuite()
  orgId = original.session.claims.org
  orgOwnerUserId = original.session.claims.sub
  teamId = original.session.claims.team
  const ownerSubject = `${suite}-steward-${randomUUID()}`
  const memberSubject = `${suite}-member-${randomUUID()}`
  const adminSubject = `${suite}-admin-${randomUUID()}`
  original.state.roles.set(ownerSubject, 'member')
  original.state.roles.set(memberSubject, 'member')
  original.state.roles.set(adminSubject, 'admin')
  const steward = await original.login(original.teams[0]!, ownerSubject)
  const member = await original.login(original.teams[0]!, memberSubject)
  const admin = await original.login(original.teams[0]!, adminSubject)
  const other = original.addOrganization()
  const strangerSubject = `${suite}-stranger-${randomUUID()}`
  original.state.roles.set(strangerSubject, 'member')
  const stranger = await original.login(other.teams[0]!, strangerSubject, other.organizationId)
  ownerUserId = steward.claims.sub
  memberUserId = member.claims.sub
  adminUserId = admin.claims.sub
  strangerUserId = stranger.claims.sub
  otherOrgId = stranger.claims.org
  strangerUoaSub = stranger.claims.uoaIdentity!.subject
  issuedByUserId.clear()
  for (const issued of [original.session, steward, member, admin, stranger]) {
    issuedByUserId.set(issued.claims.sub, issued)
  }

  const prisma = bindHarnessPrismaToSession(original.prisma, original.run)
  projectId = randomUUID()
  channelId = randomUUID()
  await original.run(async () => {
    await original.prisma.project.create({ data: { id: projectId, name: `${suite}-project`, organizationId: orgId,
      teamId } })
    await original.prisma.channel.create({ data: { id: channelId, label: `${suite}-channel`, organizationId: orgId,
      projectId, slug: `${suite}-${randomUUID().slice(0, 8)}`, teamId, visibility: 'public' } })
  })
  await run(prisma)
}

dbTest('a team agent stays visible to its steward and a member through a public channel', async () => {
  await withDb(async (prisma) => {
    const agent = await createAgentAs(ownerUserId, {
      name: `steward-${suite}`,
      organizationId: orgId,
      ownerUserId,
      role: 'assistant',
    })

    assert.equal(agent.ownerUserId, ownerUserId)
    assert.equal(agent.visibility, 'team')
    assert.equal(agent.owner?.ownerState, 'active')
    assert.equal(agent.owner?.displayName,
      `Live ${issuedByUserId.get(ownerUserId)!.claims.uoaIdentity!.subject}`)

    // `includeUnbound` is false: this is the ordinary member path, which before
    // stewardship could not see an agent that was not bound to a channel yet.
    const visible = await listAgentsForUser(prismaAs(ownerUserId), ownerUserId, orgId, false)
    assert.ok(
      visible.some((entry) => entry.id === agent.id),
      'a member should see the unbound agent they own',
    )
    assert.equal(await isAgentVisibleToUser(prismaAs(ownerUserId), ownerUserId, orgId, agent.id), true)

    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId } })
    const memberVisible = await listAgentsForUser(prismaAs(memberUserId), memberUserId, orgId, false)
    assert.equal(memberVisible.some((entry) => entry.id === agent.id), true)
    assert.equal(await isAgentVisibleToUser(prismaAs(memberUserId), memberUserId, orgId, agent.id), true)
  })
})

dbTest('private visibility beats member, admin, and org-owner entitlement', async () => {
  await withDb(async (_prisma) => {
    const agent = await createAgentAs(ownerUserId, {
      name: `private-${suite}`,
      organizationId: orgId,
      ownerUserId,
      role: 'assistant',
      teamId,
      visibility: 'private',
    })

    assert.equal(agent.visibility, 'private')
    assert.ok(agent.homeChannelId)
    const home = await prismaAs(ownerUserId).channel.findUniqueOrThrow({
      where: { id: agent.homeChannelId },
      include: {
        agentBindings: true,
        members: true,
        threads: true,
      },
    })
    assert.equal(home.dmKey, `agent:${orgId}:${ownerUserId}:${agent.id}`)
    assert.equal(home.type, 'dm')
    assert.equal(home.visibility, 'private')
    assert.equal(home.systemChannelType, null)
    assert.deepEqual(home.members.map((member) => member.userId), [ownerUserId])
    assert.equal(home.threads.length, 1)
    assert.deepEqual(home.agentBindings.map((binding) => binding.agentId), [agent.id])

    const ownerChannels = await listChannelsForUser(prismaAs(ownerUserId), ownerUserId, orgId)
    const otherChannels = await listChannelsForUser(prismaAs(memberUserId), memberUserId, orgId)
    assert.equal(ownerChannels.some((channel) => channel.id === agent.homeChannelId), true)
    assert.equal(otherChannels.some((channel) => channel.id === agent.homeChannelId), false)

    await assert.rejects(
      () => prismaAs(memberUserId).channelMember.create({
        data: { channelId: agent.homeChannelId!, userId: memberUserId },
      }),
      (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2004',
    )
    for (const viewer of [
      { includeUnbound: false, role: 'member' as const, userId: memberUserId },
      { includeUnbound: false, role: 'admin' as const, userId: adminUserId },
      { includeUnbound: true, role: 'owner' as const, userId: orgOwnerUserId },
    ]) {
      const viewerPrisma = prismaAs(viewer.userId)
      const visible = await listAgentsForUser(viewerPrisma, viewer.userId, orgId, viewer.includeUnbound)
      assert.equal(visible.some((entry) => entry.id === agent.id), false)
      assert.equal(
        await isAgentVisibleToUser(viewerPrisma, viewer.userId, orgId, agent.id),
        false,
      )
      assert.equal(
        await isAgentAccessibleToActor(
          viewerPrisma,
          actorFor(viewer.userId, viewer.role),
          agent.id,
        ),
        false,
      )
    }

    const ownerPrisma = prismaAs(ownerUserId)
    const ownerVisible = await listAgentsForUser(ownerPrisma, ownerUserId, orgId, false)
    assert.equal(ownerVisible.some((entry) => entry.id === agent.id), true)
    assert.equal(await isAgentVisibleToUser(ownerPrisma, ownerUserId, orgId, agent.id), true)
    assert.equal(
      await isAgentAccessibleToActor(
        ownerPrisma,
        actorFor(ownerUserId, 'member'),
        agent.id,
      ),
      true,
    )
  })
})

dbTest('private agent transfer is refused before its owner-only home can break', async () => {
  await withDb(async (_prisma) => {
    const privateAgent = await createAgentAs(ownerUserId, {
      name: `private-transfer-${suite}`,
      organizationId: orgId,
      ownerUserId,
      role: 'assistant',
      teamId,
      visibility: 'private',
    })

    // The agent's own live owner is the ONE person who may edit a private
    // agent, so this refusal is about the transfer itself rather than about who
    // is asking.
    for (const nextOwnerUserId of [memberUserId, null]) {
      await assert.rejects(
        () => updateAgentRecord(
          prismaAs(ownerUserId), privateAgent.id, { organizationId: orgId, userId: ownerUserId },
          { organizationId: orgId, ownerUserId: nextOwnerUserId },
        ),
        (error: unknown) =>
          error instanceof AgentManagementError
          && error.code === AGENT_MANAGEMENT_ERROR_CODES.PRIVATE_TRANSFER_UNSUPPORTED,
      )
    }

    const unchanged = await prismaAs(ownerUserId).agent.findUniqueOrThrow({
      where: { id: privateAgent.id },
      select: { ownerUserId: true },
    })
    assert.equal(unchanged.ownerUserId, ownerUserId)
  })
})

dbTest('deactivating the owner withdraws the ownership-only visibility', async () => {
  await withDb(async (_prisma) => {
    const agent = await createAgentAs(ownerUserId, {
      name: `steward-deact-${suite}`,
      organizationId: orgId,
      ownerUserId,
      role: 'assistant',
      teamId,
      visibility: 'private',
    })

    const ownerSubject = issuedByUserId.get(ownerUserId)!.claims.uoaIdentity!.subject
    original.excludePersonFromOrganization(ownerSubject, original.org)
    await assert.rejects(() => runAs(ownerUserId, async () => {
      await listAgentsForUser(original.prisma, ownerUserId, orgId, false)
    }), (error: unknown) => error instanceof Error, 'A session withdrawn by UOA must no longer be admitted.')

    // UOA revocation is observed at the next original-session admission. A
    // still-admitted teammate cannot see the private agent after reconciliation.
    const visible = await listAgentsForUser(prismaAs(memberUserId), memberUserId, orgId, false)
    assert.equal(
      visible.some((entry) => entry.id === agent.id),
      false,
      'a teammate must not inherit a revoked owner\'s private agent',
    )
    assert.equal(await isAgentVisibleToUser(prismaAs(memberUserId), memberUserId, orgId, agent.id), false)
    assert.equal(
      await isAgentAccessibleToActor(
        prismaAs(memberUserId),
        actorFor(memberUserId, 'member'),
        agent.id,
      ),
      false,
    )
  })
})

dbTest('private agents are refused by the binding service and database trigger', async () => {
  await withDb(async (_prisma) => {
    const agent = await createAgentAs(ownerUserId, {
      name: `private-bind-${suite}`,
      organizationId: orgId,
      ownerUserId,
      role: 'assistant',
      teamId,
      visibility: 'private',
    })

    assert.equal(
      await bindAgentAs(orgOwnerUserId, {
        agentId: agent.id,
        channelId,
        organizationId: orgId,
        userId: orgOwnerUserId,
      }),
      null,
      'another org owner gets the same not-found result as an unknown agent',
    )

    await assert.rejects(
      () => bindAgentAs(ownerUserId, {
        agentId: agent.id,
        channelId,
        organizationId: orgId,
        userId: ownerUserId,
      }),
      (error: unknown) =>
        error instanceof AgentBindingError
        && error.code === AGENT_BINDING_ERROR_CODES.PRIVATE_VISIBILITY,
    )

    await assert.rejects(
      () => prismaAs(ownerUserId).agentBinding.create({
        data: { agentId: agent.id, channelId },
      }),
      /Private agents can only be bound to their owner home DM/,
    )

    const otherAgent = await createAgentAs(memberUserId, {
      name: `private-bind-other-${suite}`,
      organizationId: orgId,
      ownerUserId: memberUserId,
      role: 'assistant',
      teamId,
      visibility: 'private',
    })
    assert.ok(otherAgent.homeChannelId)
    await assert.rejects(
      () => prismaAs(memberUserId).agentBinding.create({
        data: { agentId: agent.id, channelId: otherAgent.homeChannelId! },
      }),
      /Private agents can only be bound to their owner home DM/,
    )
  })
})

dbTest('private creation requires an owner in the service and storage', async () => {
  await withDb(async (prisma) => {
    await assert.rejects(
      () => createAgentAs(ownerUserId, {
        name: `private-ownerless-${suite}`,
        organizationId: orgId,
        role: 'assistant',
        visibility: 'private',
      }),
      (error: unknown) =>
        error instanceof AgentManagementError
        && error.code === AGENT_MANAGEMENT_ERROR_CODES.PRIVATE_OWNER_REQUIRED,
    )

    await assert.rejects(
      () => prisma.agent.create({
        data: {
          name: `private-ownerless-raw-${suite}`,
          organizationId: orgId,
          visibility: 'private',
        },
      }),
    )
  })
})

dbTest('a spawned subtask child never enters its owner\'s agent list', async () => {
  await withDb(async (_prisma) => {
    const parent = await createAgentAs(ownerUserId, {
      name: `steward-parent-${suite}`,
      organizationId: orgId,
      ownerUserId,
      role: 'assistant',
    })

    // Exactly what `spawn_subtask` writes: a permanent row inheriting the
    // parent's owner, distinguished only by `parentAgentId`.
    const child = await prismaAs(ownerUserId).agent.create({
      data: {
        name: `steward-child-${suite}`,
        organizationId: orgId,
        ownerUserId,
        parentAgentId: parent.id,
        role: 'researcher',
      },
      select: { id: true },
    })

    const visible = await listAgentsForUser(prismaAs(ownerUserId), ownerUserId, orgId, false)
    assert.equal(
      visible.some((entry) => entry.id === child.id),
      false,
      'subtask children are run workers, not staff, and must stay out of the list',
    )
    assert.equal(await isAgentVisibleToUser(prismaAs(ownerUserId), ownerUserId, orgId, child.id), false)
  })
})

dbTest('an owner from another organization is refused', async () => {
  await withDb(async (prisma) => {
    await assert.rejects(
      () =>
        createAgentAs(orgOwnerUserId, {
          name: `steward-cross-${suite}`,
          organizationId: orgId,
          ownerUserId: strangerUserId,
          role: 'assistant',
        }, prisma),
      (error: unknown) =>
        error instanceof AgentManagementError
        && error.code === AGENT_MANAGEMENT_ERROR_CODES.OWNER_NOT_A_MEMBER,
      'a user with no membership in this organization cannot steward its agents',
    )
  })
})

dbTest('the database refuses cross-tenant stewardship even without the service check', async () => {
  await withDb(async (prisma) => {
    // Bypass the service entirely: the composite foreign key is the guarantee,
    // because one writer (spawn_subtask) creates agents outside the chokepoint.
    await assert.rejects(
      () =>
        prisma.agent.create({
          data: {
            name: `steward-raw-${suite}`,
            organizationId: orgId,
            ownerUserId: strangerUserId,
            role: 'assistant',
          },
        }),
      (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003',
      'the composite FK must reject an owner who is not a member of this org',
    )
  })
})

dbTest('uoaSub resolution is scoped to the calling organization', async () => {
  await withDb(async (_prisma) => {
    const sub = strangerUoaSub
    // The original UOA subject belongs only to the separately issued organization.

    const inCallerOrg = await runAs(orgOwnerUserId, () =>
      resolveLocalUserIdsByUoaSubService(prismaAs(orgOwnerUserId), orgId, [sub]))
    assert.equal(
      inCallerOrg.get(sub),
      undefined,
      'a subject whose only membership is elsewhere must not resolve here',
    )

    const inOwnOrg = await runAs(strangerUserId, () =>
      resolveLocalUserIdsByUoaSubService(prismaAs(strangerUserId), otherOrgId, [sub]))
    assert.equal(inOwnOrg.get(sub), strangerUserId)
  })
})
