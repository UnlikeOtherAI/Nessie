import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient, type TaskStatus } from '@prisma/client'
import {
  parseOrganizationId, parseTeamId, projectKickoffSendKey, projectQualitySettingKey, type AuthorizedActionContext,
} from '@nessie/schemas'
import { PROJECT_BRIEF_TITLE, PROJECT_KICKOFF_SKILL_SLUG } from '@nessie/team-admin'

import { readProjectKickoff } from '../src/services/project-kickoff.js'
import { readProjectQualityReadiness } from '../src/services/project-quality-readiness.js'

// What Overview offers a new project and what it says about its stalled tickets
// (docs/standards/project-kickoff.md, docs/standards/ticket-stalls.md).

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const DAY = 24 * 60 * 60_000

/** The skill published for the test; a row that was already there is put back as it was. */
const publishSkill = async (prisma: PrismaClient) => {
  const id = randomUUID()
  await prisma.platformSkillCategory.create({ data: { id, name: `Kickoff ${id}`, slug: `kickoff-${id}` } })
  const existing = await prisma.platformSkill.findUnique({ where: { slug: PROJECT_KICKOFF_SKILL_SLUG } })
  const skill = existing ?? await prisma.platformSkill.create({ data: {
    categoryId: id, description: 'Method', name: PROJECT_KICKOFF_SKILL_SLUG, slug: PROJECT_KICKOFF_SKILL_SLUG,
  } })
  const release = await prisma.platformSkillRelease.create({ data: {
    category: 'kickoff', description: 'Method', documents: [], name: PROJECT_KICKOFF_SKILL_SLUG, skillId: skill.id,
  } })
  const publish = (releaseId: string | null) =>
    prisma.platformSkill.update({ where: { id: skill.id }, data: { publishedReleaseId: releaseId } })
  await publish(release.id)
  return {
    publish: () => publish(release.id),
    unpublish: () => publish(null),
    restore: async () => {
      await publish(existing?.publishedReleaseId ?? null)
      await prisma.platformSkillRelease.delete({ where: { id: release.id } })
      if (!existing) await prisma.platformSkill.delete({ where: { id: skill.id } })
      await prisma.platformSkillCategory.delete({ where: { id } })
    },
  }
}

const seed = async (prisma: PrismaClient) => {
  const org = await prisma.organization.create({ data: { name: 'Kickoff' } })
  const [owner, member] = await Promise.all([prisma.user.create({ data: {} }), prisma.user.create({ data: {} })])
  const anchor = await prisma.project.create({ data: { organizationId: org.id, name: 'Anchor', channelRoot: true } })
  const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Product' } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: org.id, userId: owner.id, role: 'owner' },
    { organizationId: org.id, userId: member.id, role: 'member' },
  ] })
  await prisma.teamMember.createMany({ data: [
    { teamId: team.id, userId: owner.id, role: 'owner' }, { teamId: team.id, userId: member.id, role: 'member' },
  ] })
  const project = await prisma.project.create({ data: {
    organizationId: org.id, teamId: team.id, name: 'New app', visibility: 'public',
    members: { create: { userId: member.id, role: 'member' } },
  } })
  const channel = await prisma.channel.create({ data: {
    organizationId: org.id, teamId: team.id, projectId: project.id, label: 'general', slug: 'general',
    type: 'standard', visibility: 'public',
  } })
  const agent = (name: string, data: { recruitKey?: string } = {}) => prisma.agent.create({ data: {
    organizationId: org.id, teamId: team.id, visibility: 'team', name, role: 'engineering', ownerUserId: owner.id, ...data,
  } })
  const actor = (userId: string, role: 'member' | 'owner'): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: userId, roles: [role] },
    tenant: { organizationId: parseOrganizationId(org.id), teamId: parseTeamId(team.id) },
    actionContext: { requestId: randomUUID() },
  })
  const kickoff = (actorContext: AuthorizedActionContext) => readProjectKickoff(prisma, {
    actorContext, organizationId: org.id, projectId: project.id, teamId: team.id,
  })
  return {
    actor, agent, channel, kickoff, member, org, owner, project, team,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.deleteMany({ where: { id: { in: [owner.id, member.id] } } })
    },
  }
}

databaseTest('a new project offers its interview only when pressing the button would work', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const skill = await publishSkill(prisma)
  try {
    const [asMember, asOwner] = [s.actor(s.member.id, 'member'), s.actor(s.owner.id, 'owner')]
    await s.agent('Writer')
    assert.equal(await s.kickoff(asOwner), null, 'an agent that merely inherits the catalogue leads nothing')

    const cto = await s.agent('CTO', { recruitKey: 'cto' })
    assert.equal(await s.kickoff(asMember), null, 'only an owner or admin places an agent in a room')
    const offered = { agentId: cto.id, agentName: 'CTO', channelId: s.channel.id, needsJoin: true, started: null }
    assert.deepEqual(await s.kickoff(asOwner), { ...offered, needsBinding: true })

    await prisma.agentBinding.create({ data: { agentId: cto.id, channelId: s.channel.id } })
    assert.deepEqual(await s.kickoff(asMember), { ...offered, needsBinding: false })
    await prisma.channelMember.create({ data: { channelId: s.channel.id, userId: s.member.id } })
    assert.deepEqual(await s.kickoff(asMember), { ...offered, needsBinding: false, needsJoin: false })

    await skill.unpublish()
    assert.equal(await s.kickoff(asMember), null, 'an unpublished skill offers nothing')
    await skill.publish()
    await prisma.agentSkillPolicy.create({ data: { agentId: cto.id, mode: 'selected_only' } })
    assert.equal(await s.kickoff(asMember), null, 'nor one this agent may not read')
    await prisma.agentSkillPolicy.delete({ where: { agentId: cto.id } })

    const thread = await prisma.thread.create({ data: { channelId: s.channel.id, agentId: cto.id, title: 'Plan New app' } })
    await prisma.agentConversationStartReceipt.create({ data: {
      agentId: cto.id, channelId: s.channel.id, clientMessageId: `${projectKickoffSendKey(s.project.id)}en-GB`,
      inputHash: '0'.repeat(64), messageId: randomUUID(), teamId: s.team.id, threadId: thread.id, userId: s.member.id,
    } })
    assert.deepEqual((await s.kickoff(asMember))?.started, { channelId: s.channel.id, threadId: thread.id })
    assert.equal((await s.kickoff(asOwner))?.started, null, 'each person continues their own interview')
  } finally {
    await s.cleanup()
    await skill.restore()
    await prisma.$disconnect()
  }
})

databaseTest('a brief, a person who declined it, or an established project ends the offer', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const skill = await publishSkill(prisma)
  try {
    const actor = s.actor(s.member.id, 'member')
    const cto = await s.agent('CTO', { recruitKey: 'cto' })
    await prisma.agentBinding.create({ data: { agentId: cto.id, channelId: s.channel.id } })
    assert.ok(await s.kickoff(actor))

    const setting = await prisma.scopedSetting.create({ data: {
      organizationId: s.org.id, scope: 'team', teamId: s.team.id, key: projectQualitySettingKey(s.project.id),
      value: { hidden: false, enabled: false, dismissed: ['project_brief'] },
      updatedByUserId: s.owner.id,
    } })
    assert.equal(await s.kickoff(actor), null)
    await prisma.scopedSetting.delete({ where: { id: setting.id } })

    const space = await prisma.knowledgeSpace.create({ data: {
      name: 'Docs', organizationId: s.org.id, projectId: s.project.id, teamId: s.team.id, visibility: 'project',
      createdBy: s.member.id,
    } })
    const page = await prisma.knowledgePage.create({ data: {
      organizationId: s.org.id, projectId: s.project.id, spaceId: space.id, title: PROJECT_BRIEF_TITLE.toUpperCase(),
      createdBy: s.member.id, visibility: 'project',
    } })
    assert.equal(await s.kickoff(actor), null)
    await prisma.knowledgePage.update({ where: { id: page.id }, data: { deletedAt: new Date() } })
    assert.ok(await s.kickoff(actor), 'a deleted brief is no brief')

    await prisma.project.update({ where: { id: s.project.id }, data: { createdAt: new Date(Date.now() - 31 * DAY) } })
    assert.ok(await s.kickoff(actor), 'an old project nobody has started on is still new')
    await prisma.task.create({ data: { organizationId: s.org.id, projectId: s.project.id, title: 'First', status: 'inbox' } })
    assert.equal(await s.kickoff(actor), null)
  } finally {
    await s.cleanup()
    await skill.restore()
    await prisma.$disconnect()
  }
})

databaseTest('Overview lists a ticket In progress that stopped moving, once, with its reason', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const board = await prisma.board.create({ data: {
      organizationId: s.org.id, projectId: s.project.id, name: 'Main', position: 0,
    } })
    const ticket = (title: string, status: TaskStatus, daysAgo: number) => prisma.task.create({ data: {
      organizationId: s.org.id, projectId: s.project.id, boardId: board.id, title, status,
      createdAt: new Date(Date.now() - daysAgo * DAY), updatedAt: new Date(Date.now() - daysAgo * DAY),
    } })
    const quiet = await ticket('Nobody touched this', 'in_progress', 5)
    await ticket('Started today', 'in_progress', 0)
    await ticket('Waiting its turn', 'inbox', 5)

    const readiness = await readProjectQualityReadiness(prisma, {
      actorContext: s.actor(s.member.id, 'member'), canManage: false, liveVerificationTarget: null,
      liveVerificationTargetRevision: 0, organizationId: s.org.id, projectId: s.project.id, teamId: s.team.id,
    })
    assert.deepEqual(readiness.needsAction.map(({ href, kind, reason, title }) => ({ href, kind, reason, title })), [{
      href: `/projects/${s.project.id}/board?task=${quiet.id}`, kind: 'stuck_ticket', reason: 'quiet', title: quiet.title,
    }])
    assert.equal(readiness.needsAction[0]?.since, quiet.updatedAt.toISOString())
    assert.equal(readiness.kickoff, null)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})
