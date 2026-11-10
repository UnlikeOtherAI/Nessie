import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'

import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'

/** The ordinary CTO's real direct turn, backed by UOA custody rather than local memberships. */
export const seedUoaProjectOperator = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const world = await seedProjectOperatorWorld(prisma)
  let authority: Awaited<ReturnType<typeof createUoaWorkerAuthorityFixture>> | undefined
  t.after(async () => {
    await authority?.cleanup()
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs
      WHERE payload->>'organizationId' = ${world.organizationId}
      OR payload->'actorContext'->'tenant'->>'organizationId' = ${world.organizationId}
      OR payload->>'triggerId' IN (SELECT id::text FROM agent_triggers WHERE agent_id = ${world.ctoId}::uuid)`)
    await world.cleanup()
    await prisma.$disconnect()
  })
  const context = await operatorContext(prisma, world, world.ownerId, { channelId: world.dmId })
  const externalOrganizationId = `directory-org-${randomUUID()}`
  const externalTeamId = `directory-team-${randomUUID()}`
  await prisma.organization.update({ where: { id: world.organizationId },
    data: { externalOrgId: externalOrganizationId } })
  await prisma.team.update({ where: { id: world.teamId },
    data: { externalOrgId: externalOrganizationId, externalTeamId } })
  await prisma.project.update({ where: { id: world.projectId }, data: { teamId: world.teamId } })
  const users: Array<{ id: string; uoaSub: string | null }> = []
  // The shared provider fixture assigns its live owner role to the third subject.
  for (const id of [world.memberId, world.outsiderId, world.ownerId]) {
    users.push(await prisma.user.update({ where: { id }, data: {
      uoaSub: `directory-subject-${id}`, email: null, displayName: null, avatarUrl: null, passwordHash: null,
    }, select: { id: true, uoaSub: true } }))
  }
  await prisma.organizationMember.updateMany({ where: { organizationId: world.organizationId },
    data: { deactivatedAt: new Date() } })
  authority = await createUoaWorkerAuthorityFixture(prisma, {
    organizationId: world.organizationId, teamId: world.teamId,
    externalOrganizationId, externalTeamId, teamName: 'Live UOA team', users,
  })
  context.uoaAssuranceResolver = authority.resolver
  context.humanAuthorityAdmission = authority.admission
  context.actorContext = await authority.prepare({ ...context.actorContext,
    actionContext: { ...context.actorContext.actionContext, uoaIdentity: authority.identity(world.ownerId) },
  })
  return { prisma, world, context, authority }
}
