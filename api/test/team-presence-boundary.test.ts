import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { getPresenceEntry, listOrganizationPresence, recordHeartbeat, setManualState } from '../src/services/presence.js'
import {
  clearActiveUserStatus, createUserStatusRule, getUserStatus, listUserStatuses, setActiveUserStatus,
} from '../src/services/user-statuses.js'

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
    const activeLegacy = await prisma.userStatus.create({ data: { organizationId: org.id, userId: user.id,
      label: 'Owner-private active template', isActive: true } })
    await setActiveUserStatus(prisma, owner, activeLegacy.id)
    assert.equal(await prisma.userStatus.count({ where: { organizationId: org.id, userId: user.id,
      teamId: teamA, isActive: true } }), 1)
    assert.equal((await prisma.userStatus.findUniqueOrThrow({ where: { id: privateB.id } })).isActive, true)
    const foreignTemplate = await prisma.userStatus.create({ data: { organizationId: org.id, userId: user.id,
      label: 'Saved foreign target', rules: { create: { scope: 'project', projectId: projectB.id,
        instructions: 'Owner saved rule' } } } })
    await assert.rejects(setActiveUserStatus(prisma, owner, foreignTemplate.id), /project not found/i)
    assert.equal((await prisma.userStatus.findUniqueOrThrow({ where: { id: foreignTemplate.id } })).teamId, null)
    assert.equal(await prisma.userStatusRule.count({ where: { statusId: foreignTemplate.id } }), 1,
      'refusing activation preserves the saved rule for its owner to correct')
    const validTemplate = await prisma.userStatus.create({ data: { organizationId: org.id, userId: user.id,
      label: 'Saved current target', rules: { create: { scope: 'project', projectId: projectA.id,
        instructions: 'Current team rule' } } } })
    await setActiveUserStatus(prisma, owner, validTemplate.id)
    assert.equal((await prisma.userStatus.findUniqueOrThrow({ where: { id: validTemplate.id } })).teamId, teamA)
    const racingTemplate = await prisma.userStatus.create({ data: { organizationId: org.id,
      userId: user.id, label: 'One owner template' } })
    const outcomes = await Promise.allSettled([
      setActiveUserStatus(prisma, owner, racingTemplate.id),
      setActiveUserStatus(prisma, { ...owner, teamId: teamB }, racingTemplate.id),
    ])
    assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1)
    assert.equal(outcomes.filter((outcome) => outcome.status === 'rejected').length, 1,
      'the losing team cannot silently rehome a claimed template')
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const editedTemplate = await prisma.userStatus.create({ data: { organizationId: org.id,
        userId: user.id, label: 'Edit versus activation' } })
      const editRace = await Promise.allSettled([
        createUserStatusRule(prisma, { ...owner, teamId: teamB }, editedTemplate.id,
          { scope: 'project', projectId: projectB.id, instructions: 'Saved team B target' }),
        setActiveUserStatus(prisma, owner, editedTemplate.id),
      ])
      assert.equal(editRace.filter((outcome) => outcome.status === 'fulfilled').length, 1,
        'a foreign-target edit and selected-team activation cannot both commit')
      const retained = await prisma.userStatus.findUniqueOrThrow({ where: { id: editedTemplate.id },
        include: { rules: true } })
      if (retained.teamId === teamA) assert.equal(retained.rules.length, 0)
      else {
        assert.equal(retained.teamId, null)
        assert.equal(retained.rules[0]?.projectId, projectB.id)
        assert.equal(retained.rules[0]?.instructions, 'Saved team B target', 'the saved edit remains intact')
      }
    }
    const alternatives = await Promise.all(['First', 'Second'].map((label) => prisma.userStatus.create({
      data: { organizationId: org.id, userId: user.id, teamId: teamA, label },
    })))
    const sameTeamActivations = await Promise.allSettled(alternatives.map((status) =>
      setActiveUserStatus(prisma, owner, status.id)))
    assert.equal(sameTeamActivations.filter((outcome) => outcome.status === 'fulfilled').length, 2,
      'same-team requests serialize into one active status without a unique-constraint failure')
    assert.equal(await prisma.userStatus.count({ where: { organizationId: org.id,
      userId: user.id, teamId: teamA, isActive: true } }), 1)
    assert.equal(await prisma.userStatus.count({ where: { id: { in: alternatives.map((status) => status.id) } } }), 2)
    await clearActiveUserStatus(prisma, owner)
    assert.equal(await prisma.userStatus.count({ where: { organizationId: org.id,
      userId: user.id, teamId: teamA, isActive: true } }), 0)
    assert.equal(await prisma.userStatus.count({ where: { organizationId: org.id,
      userId: user.id, teamId: teamB, isActive: true } }), 1, 'clearing this team cannot clear a sibling team')
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
