import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { writeMemberSupervision } from '@nessie/team-admin'

import { runWorksForSupervisedMember, supervisedRunRefusal } from '../../src/run/execute/supervised-run-confinement.js'

/**
 * A run works for a supervised member when the person it acts for is
 * supervised in the run's own team (docs/standards/member-supervision.md):
 * then email, calls, Clients, the browser, apps and agent design are refused
 * per call as well as withheld from its catalogue.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a run for a supervised member is refused what reaches outside the team', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `sup-run-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `sup-run-${suffix}`, organizationId: organization.id } })
  const [teamOne, teamTwo] = await Promise.all(['one', 'two'].map((name) =>
    prisma.team.create({ data: { name: `${name}-${suffix}`, projectId: project.id } })))
  const [child, parent] = await Promise.all(['child', 'parent'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })))
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [child!.id, parent!.id] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: child!.id, role: 'member' } })
  await writeMemberSupervision(prisma, {
    organizationId: organization.id, teamId: teamOne!.id, userId: child!.id, supervised: true,
    ageBand: '10-12', updatedByUserId: parent!.id,
  })
  const actorFor = (userId: string, effectiveUserId?: string): Pick<AuthorizedActionContext, 'actor' | 'actionContext'> => ({
    actor: { actorId: userId, actorType: effectiveUserId ? 'agent' : 'user', roles: [] },
    actionContext: { requestId: suffix, ...(effectiveUserId ? { effectiveUserId } : {}) },
  } as Pick<AuthorizedActionContext, 'actor' | 'actionContext'>)
  const run = (actorContext: ReturnType<typeof actorFor>, teamId: string) =>
    ({ actorContext, organizationId: organization.id, teamId })

  assert.equal(await runWorksForSupervisedMember(prisma, run(actorFor(child!.id), teamOne!.id)), true)
  // A run acting for the member through an agent's credential works for them too.
  assert.equal(await runWorksForSupervisedMember(prisma, run(actorFor(randomUUID(), child!.id), teamOne!.id)), true)
  // Supervision is one team's.
  assert.equal(await runWorksForSupervisedMember(prisma, run(actorFor(child!.id), teamTwo!.id)), false)
  assert.equal(await runWorksForSupervisedMember(prisma, run(actorFor(parent!.id), teamOne!.id)), false)

  // Setup's answer drives the per-call refusal.
  const childRun = await runWorksForSupervisedMember(prisma, run(actorFor(child!.id), teamOne!.id))
  const parentRun = await runWorksForSupervisedMember(prisma, run(actorFor(parent!.id), teamOne!.id))
  for (const toolName of ['browser_open', 'agent_create']) {
    assert.ok(supervisedRunRefusal(toolName, childRun), toolName)
    assert.equal(supervisedRunRefusal(toolName, parentRun), null)
  }
  assert.equal(supervisedRunRefusal('kb_page_read', childRun), null)

  await writeMemberSupervision(prisma, {
    organizationId: organization.id, teamId: teamOne!.id, userId: child!.id, supervised: false,
    ageBand: null, updatedByUserId: parent!.id,
  })
  assert.equal(await runWorksForSupervisedMember(prisma, run(actorFor(child!.id), teamOne!.id)), false)
})
