import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { personalAssistantHomeKey } from '@nessie/schemas'

import {
  postApprovalCards,
  resolveApprovalCardTargets,
  updateApprovalCardsStatus,
} from '../src/approval-card.js'
import { ensurePersonalAssistantHome } from '../src/personal-assistant-home.js'

/**
 * Where an approval is answerable, now that a list of them no longer exists.
 *
 * An approval belongs in the conversation it came from — which is also the
 * requester's conversation for a delegated run, because a sub-agent run is
 * created on its parent's thread. An approver who cannot see that conversation
 * gets the same card in their own Personal Assistant conversation, because an
 * owner-gated proposal is raised in whatever channel the agent was working in
 * and an organisation owner is not automatically a member of it.
 *
 * The team is the boundary (docs/standards/team-model.md → "The team is the
 * data boundary"): that copy goes only to an approver who is a member of the
 * approval's team, in their assistant conversation in that team — created if
 * they never opened it there — and to nobody outside the team.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  agentId: string
  cleanup: () => Promise<void>
  insiderId: string
  organizationId: string
  originChannelId: string
  originThreadId: string
  outsiderId: string
  strangerId: string
  teamAId: string
  teamBId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({
    data: { name: `approval-card-${suffix}` },
  })
  const team = async (name: string) => {
    const anchor = await prisma.project.create({
      data: { name: `${name} ${suffix}`, organizationId: organization.id },
    })
    const row = await prisma.team.create({ data: { name: `${name} ${suffix}`, projectId: anchor.id } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: row.id } })
    return { projectId: anchor.id, teamId: row.id }
  }
  const teamA = await team('Team A')
  const teamB = await team('Team B')
  const user = (label: string) => prisma.user.create({
    data: { displayName: label, email: `card-${label.replace(/\W/g, '-')}-${suffix}@example.test` },
  })
  const insider = await user('In the room')
  const outsider = await user('In the team, not the room')
  const stranger = await user('Owner in another team')
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'member', userId: insider.id },
      { organizationId: organization.id, role: 'admin', userId: outsider.id },
      { organizationId: organization.id, role: 'owner', userId: stranger.id },
    ],
  })
  await prisma.teamMember.createMany({
    data: [
      { teamId: teamA.teamId, userId: insider.id },
      { teamId: teamA.teamId, userId: outsider.id },
      { teamId: teamB.teamId, userId: stranger.id },
    ],
  })
  const agent = await prisma.agent.create({
    data: {
      agentKind: 'personal_assistant',
      delegationMode: 'act_as_requesting_user',
      name: 'Personal Assistant',
      organizationId: organization.id,
      role: 'assistant',
      surfacePolicy: 'dm_only',
      systemManaged: true,
    },
  })

  // A private channel in Team A the outsider is not a member of — the shape an
  // owner-gated proposal is actually raised in.
  const origin = await prisma.channel.create({
    data: {
      label: 'work',
      members: { create: [{ userId: insider.id }] },
      organizationId: organization.id,
      projectId: teamA.projectId,
      slug: `work-${suffix.slice(0, 8)}`,
      teamId: teamA.teamId,
      type: 'standard',
      visibility: 'private',
    },
  })
  const originThread = await prisma.thread.create({
    data: { channelId: origin.id, title: 'General' },
  })

  return {
    agentId: agent.id,
    cleanup: async () => {
      await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
      await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: [insider.id, outsider.id, stranger.id] } } })
    },
    insiderId: insider.id,
    organizationId: organization.id,
    originChannelId: origin.id,
    originThreadId: originThread.id,
    outsiderId: outsider.id,
    strangerId: stranger.id,
    teamAId: teamA.teamId,
    teamBId: teamB.teamId,
  }
}

const withSeed = (body: (prisma: PrismaClient, context: Seed) => Promise<void>) => async () => {
  const prisma = new PrismaClient()
  const context = await seed(prisma)
  try {
    await body(prisma, context)
  } finally {
    await context.cleanup()
    await prisma.$disconnect()
  }
}

const assistantHomesOf = (prisma: PrismaClient, context: Seed, userId: string) =>
  prisma.channel.findMany({
    select: { dmKey: true, id: true },
    where: { dmKey: { startsWith: `pa:${context.organizationId}:${userId}:` } },
  })

runDatabaseTest('an approver in the room answers on the card already in front of them', withSeed(async (prisma, context) => {
  const targets = await resolveApprovalCardTargets(prisma, {
    approverUserIds: [context.insiderId],
    organizationId: context.organizationId,
    originChannelId: context.originChannelId,
    originThreadId: context.originThreadId,
    teamId: context.teamAId,
  })

  assert.deepEqual(targets.map((target) => [target.placement, target.threadId]), [['origin', context.originThreadId]])
}))

runDatabaseTest(
  'a team member who cannot see the room gets the card in their assistant in that team, opened for them',
  withSeed(async (prisma, context) => {
    assert.equal((await assistantHomesOf(prisma, context, context.outsiderId)).length, 0, 'never opened')
    const targets = await resolveApprovalCardTargets(prisma, {
      approverUserIds: [context.outsiderId],
      organizationId: context.organizationId,
      originChannelId: context.originChannelId,
      originThreadId: context.originThreadId,
      teamId: context.teamAId,
    })

    assert.deepEqual(targets.map((target) => [target.placement, target.userId]), [
      ['origin', null],
      ['assistant', context.outsiderId],
    ])
    const copy = await prisma.channel.findUniqueOrThrow({
      where: { id: targets[1]?.channelId ?? '' },
      select: {
        agentBindings: { select: { agentId: true } },
        dmKey: true,
        members: { select: { userId: true } },
        project: { select: { channelRoot: true, teamId: true } },
        systemChannelType: true,
      },
    })
    assert.equal(copy.dmKey, personalAssistantHomeKey({
      organizationId: context.organizationId, teamId: context.teamAId, userId: context.outsiderId,
    }))
    assert.deepEqual(copy.project, { channelRoot: true, teamId: context.teamAId }, 'in Team A’s channel root')
    assert.deepEqual(copy.members.map((member) => member.userId), [context.outsiderId])
    assert.deepEqual(copy.agentBindings.map((binding) => binding.agentId), [context.agentId])
    assert.equal(copy.systemChannelType, 'personal_assistant')
  }),
)

runDatabaseTest('an approver already in their assistant there gets the copy in that conversation', withSeed(async (prisma, context) => {
  const home = await ensurePersonalAssistantHome(prisma, {
    agentId: context.agentId,
    organizationId: context.organizationId,
    teamId: context.teamAId,
    userId: context.outsiderId,
  })
  const targets = await resolveApprovalCardTargets(prisma, {
    approverUserIds: [context.outsiderId],
    organizationId: context.organizationId,
    originChannelId: context.originChannelId,
    originThreadId: context.originThreadId,
    teamId: context.teamAId,
  })

  assert.equal(targets[1]?.threadId, home.threadId)
  assert.equal((await assistantHomesOf(prisma, context, context.outsiderId)).length, 1)
}))

runDatabaseTest('an approver outside the team is reached nowhere; the room still holds the card', withSeed(async (prisma, context) => {
  const targets = await resolveApprovalCardTargets(prisma, {
    approverUserIds: [context.strangerId],
    organizationId: context.organizationId,
    originChannelId: context.originChannelId,
    originThreadId: context.originThreadId,
    teamId: context.teamAId,
  })

  assert.deepEqual(targets.map((target) => target.placement), ['origin'])
  assert.deepEqual(await assistantHomesOf(prisma, context, context.strangerId), [], 'no conversation opened for them')

  // A request with no room of its own reaches only a member of its team.
  assert.deepEqual(await resolveApprovalCardTargets(prisma, {
    approverUserIds: [context.strangerId],
    organizationId: context.organizationId,
    originChannelId: null,
    originThreadId: null,
    teamId: context.teamAId,
  }), [])
}))

runDatabaseTest('a request with no channel of its own lives only in the approver’s assistant', withSeed(async (prisma, context) => {
  const targets = await resolveApprovalCardTargets(prisma, {
    approverUserIds: [context.outsiderId],
    organizationId: context.organizationId,
    originChannelId: null,
    originThreadId: null,
    teamId: context.teamAId,
  })

  assert.deepEqual(targets.map((target) => [target.placement, target.userId]), [['assistant', context.outsiderId]])
}))

runDatabaseTest('answering stamps every copy, not the one in the room', withSeed(async (prisma, context) => {
  const approvalId = randomUUID()
  const targets = await resolveApprovalCardTargets(prisma, {
    approverUserIds: [context.outsiderId, context.strangerId],
    organizationId: context.organizationId,
    originChannelId: context.originChannelId,
    originThreadId: context.originThreadId,
    teamId: context.teamAId,
  })
  const written = await postApprovalCards(prisma, {
    agentId: null,
    content: 'A to-do template is waiting for approval.',
    gate: {
      action: 'agent.todo_template.publish',
      approvalId,
      status: 'pending',
    },
    targets,
  })
  assert.equal(written.length, 2)

  assert.equal(await updateApprovalCardsStatus(prisma, { approvalId, status: 'approved' }), 2)

  const cards = await prisma.message.findMany({
    select: { metadata: true },
    where: { id: { in: written.map((card) => card.messageId) } },
  })
  assert.equal(cards.length, 2)
  for (const card of cards) {
    const gate = (card.metadata as Record<string, Record<string, unknown>>)['approvalGate']
    // A card still offering Approve after somebody else answered is a lie
    // about what the button will do.
    assert.equal(gate?.['status'], 'approved')
    assert.equal(gate?.['action'], 'agent.todo_template.publish')
  }
}))
