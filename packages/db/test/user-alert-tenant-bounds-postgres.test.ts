import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { visibleUserAlertWhere } from '../src/user-alerts.js'

/*
 * Every arm of `visibleUserAlertWhere` bounds its resource subquery by tenant
 * (`user-alert-bounds.ts`). These cases pin that the bound changes nobody's
 * bell: an alert stays visible in its own team, stays out of the
 * organisation's other team, and another organisation's alerts and resources
 * never reach the reader — while that organisation's reader still sees theirs.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Scope = { organizationId: string; teamId: string; projectId: string; channelId: string; userId: string }
type World = { a1: Scope; a2: Scope; b: Scope; prisma: PrismaClient }

/** Org A with two teams (one reader, an owner) and org B with one team and its own owner reader. */
const withWorld = async (run: (world: World) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organizations: string[] = []
  const users: string[] = []
  const scope = async (organizationId: string, userId: string, name: string): Promise<Scope> => {
    const project = await prisma.project.create({ data: { name, organizationId } })
    const team = await prisma.team.create({ data: { name, projectId: project.id } })
    const channel = await prisma.channel.create({ data: {
      label: name, slug: `bounds-${name}-${suffix}`, organizationId, projectId: project.id, teamId: team.id,
      members: { create: [{ userId }] },
    } })
    return { organizationId, teamId: team.id, projectId: project.id, channelId: channel.id, userId }
  }
  try {
    const orgA = await prisma.organization.create({ data: { name: `bounds a ${suffix}` } })
    const orgB = await prisma.organization.create({ data: { name: `bounds b ${suffix}` } })
    organizations.push(orgA.id, orgB.id)
    const readerA = await prisma.user.create({ data: { displayName: 'Ana', email: `bounds-a-${suffix}@example.test` } })
    const readerB = await prisma.user.create({ data: { displayName: 'Bo', email: `bounds-b-${suffix}@example.test` } })
    users.push(readerA.id, readerB.id)
    await prisma.organizationMember.createMany({ data: [
      { organizationId: orgA.id, userId: readerA.id, role: 'owner' },
      { organizationId: orgB.id, userId: readerB.id, role: 'owner' },
    ] })
    await run({
      prisma,
      a1: await scope(orgA.id, readerA.id, 'a-one'),
      a2: await scope(orgA.id, readerA.id, 'a-two'),
      b: await scope(orgB.id, readerB.id, 'b-one'),
    })
  } finally {
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.$disconnect()
  }
}

const visibleIds = async (prisma: PrismaClient, scope: Scope): Promise<string[]> =>
  (await prisma.userAlert.findMany({
    where: visibleUserAlertWhere({ organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId }),
    select: { id: true },
  })).map(row => row.id).sort()

/** One alert of the arm under test in each scope; each is seen exactly in its own team. */
const assertBoundedArm = async (
  world: World, create: (scope: Scope) => Promise<string>,
): Promise<void> => {
  const ids = { a1: await create(world.a1), a2: await create(world.a2), b: await create(world.b) }
  assert.deepEqual(await visibleIds(world.prisma, world.a1), [ids.a1], 'own team only')
  assert.deepEqual(await visibleIds(world.prisma, world.a2), [ids.a2], 'the other team keeps its own')
  assert.deepEqual(await visibleIds(world.prisma, world.b), [ids.b], 'another organisation reads only its own')
  // Org A's reader asking with org B's tenant sees nothing: rows and resources are B's, the reader is not.
  assert.deepEqual(await visibleIds(world.prisma, { ...world.b, userId: world.a1.userId }), [])
}

const alert = async (prisma: PrismaClient, scope: Scope, data: Record<string, unknown> & { kind: string }) =>
  (await prisma.userAlert.create({ data: {
    organizationId: scope.organizationId, userId: scope.userId, eventKey: `bounds:${randomUUID()}`, ...data,
  } as never })).id

const agentIn = (prisma: PrismaClient, scope: Scope) =>
  prisma.agent.create({ data: { name: 'Watcher', organizationId: scope.organizationId, teamId: scope.teamId } })

runDatabaseTest('trigger health alerts stay in their own team and organisation', async () => {
  await withWorld(async (world) => {
    const { prisma } = world
    await assertBoundedArm(world, async (scope) => {
      const agent = await agentIn(prisma, scope)
      const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'interval', status: 'error' } })
      return alert(prisma, scope, { kind: 'trigger_health', triggerId: trigger.id })
    })
  })
})

runDatabaseTest('trigger machine-access alerts stay in their own team and organisation', async () => {
  await withWorld(async (world) => {
    const { prisma } = world
    await assertBoundedArm(world, async (scope) => {
      const agent = await agentIn(prisma, scope)
      const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'ticket_changed' } })
      return alert(prisma, scope, { kind: 'trigger_machine_access', triggerId: trigger.id })
    })
  })
})

runDatabaseTest('automatic membership health alerts stay in their own team and organisation', async () => {
  await withWorld(async (world) => {
    const { prisma } = world
    const now = new Date()
    await assertBoundedArm(world, async (scope) => {
      const domain = await prisma.automaticMembershipDomain.create({ data: {
        challenge: `challenge-${randomUUID()}`, challengeExpiresAt: new Date(now.getTime() + 60_000),
        challengeIssuedAt: now, domain: `bounds-${randomUUID()}.example.com`,
        organizationId: scope.organizationId, status: 'active',
      } })
      const rule = await prisma.automaticMembershipRule.create({ data: {
        authorizedAt: now, authorizedByUoaSub: `uoa-${randomUUID()}`, authorizedTeamId: `team-${randomUUID()}`,
        authorizedTokenVersion: 1, createdScope: 'organization', domainId: domain.id,
        healthState: 'needs_reauthorization', healthRevision: 1, teamId: scope.teamId,
      } })
      return alert(prisma, scope, { kind: 'automatic_membership_health', automaticMembershipRuleId: rule.id })
    })
  })
})

runDatabaseTest('board source health alerts stay in their own team and organisation', async () => {
  await withWorld(async (world) => {
    const { prisma } = world
    await assertBoundedArm(world, async (scope) => {
      const connection = await prisma.boardSourceConnection.create({ data: {
        externalAccountId: `lin-${randomUUID()}`, organizationId: scope.organizationId,
        ownerUserId: scope.userId, provider: 'linear',
      } })
      const source = await prisma.boardSource.create({ data: {
        connectionId: connection.id, container: {}, containerKey: `team-${randomUUID()}`,
        createdByUserId: scope.userId, name: 'Linear', organizationId: scope.organizationId,
        projectId: scope.projectId, provider: 'linear', healthState: 'error',
      } })
      return alert(prisma, scope, { kind: 'board_source_health', boardSourceId: source.id, projectId: scope.projectId })
    })
  })
})

runDatabaseTest('approval alerts stay in their own team and organisation', async () => {
  await withWorld(async (world) => {
    const { prisma } = world
    await assertBoundedArm(world, async (scope) => {
      const agent = await agentIn(prisma, scope)
      const approval = await prisma.approvalRequest.create({ data: {
        action: 'tool.invoke', agentId: agent.id, channelId: scope.channelId, continuationToken: randomUUID(),
        expiresAt: new Date(Date.now() + 3_600_000), organizationId: scope.organizationId,
        reason: 'Needs a person.', requesterId: agent.id,
      } })
      return alert(prisma, scope, { kind: 'approval_requested', approvalRequestId: approval.id, channelId: scope.channelId })
    })
  })
})

runDatabaseTest('workflow failure alerts stay in their own team and organisation', async () => {
  await withWorld(async (world) => {
    const { prisma } = world
    await assertBoundedArm(world, async (scope) => {
      const actor = { createdByActorId: scope.userId, createdByActorType: 'user' }
      const template = await prisma.workflowTemplate.create({ data: {
        ...actor, graphJson: { steps: [] }, name: `Bounds ${randomUUID()}`, organizationId: scope.organizationId,
      } })
      const installation = await prisma.workflowInstallation.create({ data: {
        ...actor, channelId: scope.channelId, organizationId: scope.organizationId, status: 'active',
        workflowTemplateId: template.id, workflowTemplateVersion: 1,
      } })
      const run = await prisma.workflowRun.create({ data: {
        installationId: installation.id, organizationId: scope.organizationId, startedByActorId: scope.userId,
        startedByActorType: 'user', status: 'failed', startedAt: new Date(), finishedAt: new Date(),
      } })
      return alert(prisma, scope, { kind: 'workflow_run_failed', workflowRunId: run.id, channelId: scope.channelId })
    })
  })
})

runDatabaseTest('missed call alerts stay in their own team and organisation', async () => {
  await withWorld(async (world) => {
    const { prisma } = world
    await assertBoundedArm(world, async (scope) => {
      const call = await prisma.call.create({ data: { channelId: scope.channelId, startedById: scope.userId } })
      return alert(prisma, scope, { kind: 'call_missed', callId: call.id, channelId: scope.channelId })
    })
  })
})

runDatabaseTest('organisation budget alerts stay in their own organisation', async () => {
  await withWorld(async (world) => {
    const { prisma, a1, a2, b } = world
    const budget = async (scope: Scope) => {
      const marker = await prisma.budgetAlert.create({ data: {
        kind: 'threshold', organizationId: scope.organizationId, percentUsed: 85, period: 'monthly',
        periodStart: new Date('2026-09-01T00:00:00Z'), scopeId: scope.organizationId, scopeType: 'organization',
      } })
      return alert(prisma, scope, { kind: 'budget_alert', budgetAlertId: marker.id })
    }
    const orgA = await budget(a1)
    const orgB = await budget(b)
    // An organisation's budget is every one of its teams' concern, and no other organisation's.
    assert.deepEqual(await visibleIds(prisma, a1), [orgA])
    assert.deepEqual(await visibleIds(prisma, a2), [orgA])
    assert.deepEqual(await visibleIds(prisma, b), [orgB])
    assert.deepEqual(await visibleIds(prisma, { ...b, userId: a1.userId }), [])
  })
})
