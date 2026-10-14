import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { getPresenceEntry, listOrganizationPresence, recordHeartbeat, setManualState } from '../src/services/presence.js'
import { getUserStatus, listUserStatuses, setActiveUserStatus } from '../src/services/user-statuses.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('dual-team heartbeats and status text stay in their own team; legacy schedules remain with their owner', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `presence-boundary-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@test.local`, displayName: 'Dual member' } })
  const projectA = await prisma.project.create({ data: { organizationId: org.id, name: 'Team A project' } })
  const projectB = await prisma.project.create({ data: { organizationId: org.id, name: 'Team B project' } })
  const teamA = (await prisma.team.create({ data: { projectId: projectA.id, name: 'Team A' } })).id
  const teamB = (await prisma.team.create({ data: { projectId: projectB.id, name: 'Team B' } })).id
  try {
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id } })
    await prisma.teamMember.createMany({ data: [
      { userId: user.id, teamId: teamA }, { userId: user.id, teamId: teamB },
    ] })
    await prisma.project.update({ where: { id: projectA.id }, data: { teamId: teamA } })
    await prisma.project.update({ where: { id: projectB.id }, data: { teamId: teamB } })
    await recordHeartbeat(prisma, user.id, org.id, true, teamA)
    await recordHeartbeat(prisma, user.id, org.id, true, teamB)
    await setManualState(prisma, user.id, org.id, 'away', teamA)
    assert.equal((await getPresenceEntry(prisma, org.id, user.id, teamA)).state, 'away')
    assert.equal((await getPresenceEntry(prisma, org.id, user.id, teamB)).state, 'online')
    assert.equal(await prisma.userTeamPresence.count({ where: { userId: user.id } }), 2)

    const legacy = await prisma.userStatus.create({ data: { organizationId: org.id, userId: user.id,
      label: 'Legacy owner schedule', schedules: { create: { kind: 'date_range',
        startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 60_000) } } } })
    const privateB = await prisma.userStatus.create({ data: { organizationId: org.id,
      userId: user.id, teamId: teamB, label: 'Team B confidential status', isActive: true } })
    const owner = { organizationId: org.id, userId: user.id, teamId: teamA }
    const ownStatuses = await listUserStatuses(prisma, owner)
    assert.ok(ownStatuses.some((status) => status.id === legacy.id
      && status.activeNow && status.schedules.length === 1))
    assert.equal(ownStatuses.some((status) => status.id === privateB.id), false)
    await assert.rejects(getUserStatus(prisma, owner, privateB.id), /not found/i)
    const beforePublish = await listOrganizationPresence(prisma, org.id, teamA, [user.id])
    assert.equal(beforePublish[0]?.statusLabel, null, 'an unsourced legacy status is owner-private')
    await setActiveUserStatus(prisma, owner, legacy.id)
    assert.equal((await listOrganizationPresence(prisma, org.id, teamA, [user.id]))[0]?.statusLabel,
      'Legacy owner schedule')
    assert.equal((await listOrganizationPresence(prisma, org.id, teamB, [user.id]))[0]?.statusLabel,
      'Team B confidential status')
    assert.equal((await prisma.userStatusSchedule.findFirstOrThrow({ where: { statusId: legacy.id } })).enabled, true)
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
