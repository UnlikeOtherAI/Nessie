import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createLocalBrowserMembers } from './local-browser-members.js'

import { listCloudBrowserConnectionMetadata } from '../src/connection-directory.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * The browser account list follows the selected team (docs/standards/team-model.md):
 * a sibling team's account is never listed, for an owner either, while the
 * company's own account and the viewer's personal one are.
 */
dbTest('the browser account list holds the selected team, never a sibling team', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const ownerId = randomUUID()
  const memberId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Directory test' } })
    await prisma.user.createMany({ data: [ownerId, memberId].map((id) => ({
      id, email: `${id}@example.test`, displayName: 'Directory test',
    })) })
    await createLocalBrowserMembers(prisma, [
      { organizationId, userId: ownerId, role: 'owner' as const },
      { organizationId, userId: memberId, role: 'member' as const },
    ])
    const project = await prisma.project.create({ data: { organizationId, name: 'Directory project' } })
    const teamA = await prisma.team.create({ data: { projectId: project.id, name: 'A' } })
    const teamB = await prisma.team.create({ data: { projectId: project.id, name: 'B' } })
    await prisma.teamMember.createMany({ data: [
      { teamId: teamA.id, userId: memberId },
      { teamId: teamB.id, userId: memberId },
    ] })
    const account = (data: Record<string, unknown>) => prisma.cloudBrowserConnection.create({
      data: { organizationId, createdByUserId: ownerId, apiKeyRef: `ref-${randomUUID()}`, ...data } as never,
    })
    const inA = await account({ scope: 'team', teamId: teamA.id })
    const inB = await account({ scope: 'team', teamId: teamB.id })
    const company = await account({ scope: 'organization' })
    const personal = await account({ scope: 'user', userId: memberId })

    for (const userId of [ownerId, memberId]) {
      const ids = (await listCloudBrowserConnectionMetadata(prisma, {
        organizationId, teamId: teamA.id, userId,
      })).map((row) => row.id).sort()
      const expected = [inA.id, company.id, ...(userId === memberId ? [personal.id] : [])].sort()
      assert.deepEqual(ids, expected, `${userId === ownerId ? 'owner' : 'member'} sees team A only`)
      assert.ok(!ids.includes(inB.id))
    }
    const fromB = (await listCloudBrowserConnectionMetadata(prisma, {
      organizationId, teamId: teamB.id, userId: memberId,
    })).map((row) => row.id)
    assert.ok(fromB.includes(inB.id) && !fromB.includes(inA.id), 'standing in B swaps the team account')
  } finally {
    await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
