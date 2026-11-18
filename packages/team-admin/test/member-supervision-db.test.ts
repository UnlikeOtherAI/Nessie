import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { MEMBER_SUPERVISION_SETTING_KEY } from '@nessie/schemas'

import {
  buildAccessibleChannelWhere,
  buildSupervisedConversationChannelWhere,
  readMemberSupervision,
  readSupervisedMemberIds,
  writeMemberSupervision,
} from '../src/index.js'

/**
 * The one read and the one write of a supervised member, and the arm itself
 * (docs/standards/member-supervision.md): one team's mark never touches
 * another's, two teams writing at once keep both, and the arm reaches a room
 * only with the member and an agent in it, in the selected team.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('supervision is one team’s, read and written without touching another team’s', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `sup-ta-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `sup-ta-${suffix}`, organizationId: organization.id } })
  const otherProject = await prisma.project.create({ data: { name: `sup-ta2-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `one-${suffix}`, projectId: project.id } })
  const otherTeam = await prisma.team.create({ data: { name: `two-${suffix}`, projectId: otherProject.id } })
  const [child, admin] = await Promise.all(['child', 'admin'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })))
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [child!.id, admin!.id] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: child!.id, role: 'member' } })
  const target = (teamId: string) => ({ organizationId: organization.id, teamId, userId: child!.id })

  assert.equal(await readMemberSupervision(prisma, target(team.id)), null)
  // Two teams marking the same person at once keep both entries.
  await Promise.all([
    writeMemberSupervision(prisma, { ...target(team.id), supervised: true, ageBand: '8-9', updatedByUserId: admin!.id }),
    writeMemberSupervision(prisma, { ...target(otherTeam.id), supervised: true, ageBand: null, updatedByUserId: admin!.id }),
  ])
  assert.deepEqual(await readMemberSupervision(prisma, target(team.id)), { ageBand: '8-9' })
  assert.deepEqual(await readMemberSupervision(prisma, target(otherTeam.id)), { ageBand: null })
  assert.equal(await prisma.scopedSetting.count({
    where: { organizationId: organization.id, userId: child!.id, key: MEMBER_SUPERVISION_SETTING_KEY },
  }), 1)
  // Unmarking one team leaves the other.
  await writeMemberSupervision(prisma, { ...target(otherTeam.id), supervised: false, ageBand: null, updatedByUserId: admin!.id })
  assert.equal(await readMemberSupervision(prisma, target(otherTeam.id)), null)
  assert.deepEqual(await readMemberSupervision(prisma, target(team.id)), { ageBand: '8-9' })
  assert.deepEqual([...await readSupervisedMemberIds(prisma, {
    organizationId: organization.id, teamId: team.id, userIds: [child!.id, admin!.id],
  })], [child!.id])

  // A malformed stored value reads as not supervised, never as a guess.
  await prisma.scopedSetting.updateMany({
    where: { organizationId: organization.id, userId: child!.id, key: MEMBER_SUPERVISION_SETTING_KEY },
    data: { value: 'yes' },
  })
  assert.equal(await readMemberSupervision(prisma, target(team.id)), null)
  await writeMemberSupervision(prisma, { ...target(team.id), supervised: true, ageBand: null, updatedByUserId: admin!.id })
  assert.deepEqual(await readMemberSupervision(prisma, target(team.id)), { ageBand: null })

  // The arm: the member and an agent in a room of the selected team.
  const agent = await prisma.agent.create({ data: {
    name: `a-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id,
  } })
  const room = async (label: string, withAgent: boolean, projectId = project.id, teamId = team.id) => {
    const channel = await prisma.channel.create({ data: {
      label, slug: `${label}-${suffix.slice(0, 8)}`, type: 'standard', visibility: 'private',
      organizationId: organization.id, projectId, teamId,
    } })
    await prisma.channelMember.create({ data: { channelId: channel.id, userId: child!.id } })
    if (withAgent) await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    return channel.id
  }
  const withAgent = await room('with-agent', true)
  const peopleOnly = await room('people-only', false)
  const otherTeamRoom = await room('other-team', true, otherProject.id, otherTeam.id)
  const reached = new Set((await prisma.channel.findMany({
    where: buildSupervisedConversationChannelWhere({ organizationId: organization.id, teamId: team.id, memberUserId: child!.id }),
    select: { id: true },
  })).map((channel) => channel.id))
  assert.deepEqual([...reached], [withAgent])
  assert.equal(reached.has(peopleOnly), false)
  assert.equal(reached.has(otherTeamRoom), false)
  // The ordinary predicate is untouched: an admin who is not in the room does not reach it.
  assert.equal(await prisma.channel.count({ where: { id: withAgent, ...buildAccessibleChannelWhere({
    organizationId: organization.id, teamId: team.id, userId: admin!.id, includeAllOrgChannels: false,
  }) } }), 0)
})
