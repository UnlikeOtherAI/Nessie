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
  supervisedReadableSince,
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
  const bandIn = async (teamId: string) => (await readMemberSupervision(prisma, target(teamId)))?.ageBand

  assert.equal(await readMemberSupervision(prisma, target(team.id)), null)
  // Two teams marking the same person at once keep both entries.
  await Promise.all([
    writeMemberSupervision(prisma, { ...target(team.id), supervised: true, ageBand: '8-9', updatedByUserId: admin!.id }),
    writeMemberSupervision(prisma, { ...target(otherTeam.id), supervised: true, ageBand: null, updatedByUserId: admin!.id }),
  ])
  assert.equal(await bandIn(team.id), '8-9')
  assert.equal(await bandIn(otherTeam.id), null)
  assert.equal(await prisma.scopedSetting.count({
    where: { organizationId: organization.id, userId: child!.id, key: MEMBER_SUPERVISION_SETTING_KEY },
  }), 1)
  // Unmarking one team leaves the other.
  await writeMemberSupervision(prisma, { ...target(otherTeam.id), supervised: false, ageBand: null, updatedByUserId: admin!.id })
  assert.equal(await readMemberSupervision(prisma, target(otherTeam.id)), null)
  assert.equal(await bandIn(team.id), '8-9')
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
  assert.equal(await bandIn(team.id), null)

  // When the team marked them: kept when only the age band changes, started
  // afresh after the mark is removed, and never another team's.
  const sinceIn = async (teamId: string) => (await readMemberSupervision(prisma, target(teamId)))?.since
  const marked = new Date(Date.UTC(2026, 10, 1, 8))
  await writeMemberSupervision(prisma, { ...target(team.id), supervised: false, ageBand: null, updatedByUserId: admin!.id })
  await writeMemberSupervision(prisma, {
    ...target(team.id), supervised: true, ageBand: null, updatedByUserId: admin!.id, now: marked })
  assert.equal(await sinceIn(team.id), marked.toISOString())
  const rebanded = await writeMemberSupervision(prisma, {
    ...target(team.id), supervised: true, ageBand: '10-12', updatedByUserId: admin!.id })
  assert.deepEqual(rebanded, { ageBand: '10-12', since: marked.toISOString() })
  assert.equal(await sinceIn(team.id), marked.toISOString())
  await writeMemberSupervision(prisma, { ...target(otherTeam.id), supervised: true, ageBand: null, updatedByUserId: admin!.id })
  assert.notEqual(await sinceIn(otherTeam.id), marked.toISOString())
  assert.equal(await sinceIn(team.id), marked.toISOString())
  await writeMemberSupervision(prisma, { ...target(team.id), supervised: false, ageBand: null, updatedByUserId: admin!.id })
  await writeMemberSupervision(prisma, { ...target(team.id), supervised: true, ageBand: null, updatedByUserId: admin!.id })
  assert.ok(new Date((await sinceIn(team.id))!).getTime() > marked.getTime(), 'marking again starts afresh')
  // A time that is not one leaves the mark standing, and reads as nothing readable.
  await prisma.$executeRaw`UPDATE scoped_settings SET value = jsonb_set(value, ARRAY[${team.id}::text, 'since'], '7'::jsonb)
    WHERE organization_id = ${organization.id}::uuid AND user_id = ${child!.id}::uuid AND key = ${MEMBER_SUPERVISION_SETTING_KEY}`
  const broken = await readMemberSupervision(prisma, target(team.id))
  assert.ok(broken, 'still supervised')
  assert.equal(broken.since, undefined)
  assert.equal(supervisedReadableSince(broken!), null)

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
