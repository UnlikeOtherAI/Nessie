import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { LiveEntitlementDecision, ResolveLiveEntitlementsInput } from '@nessie/runtime'

import { loadPushBadgeCount, type PushBadgePrisma } from '../../src/control/push-badge.js'
import { runDatabaseTest } from './support.js'

const readLiveTeams = (localTeamIds: string[]) => async (
  _prisma: PushBadgePrisma,
  input: ResolveLiveEntitlementsInput,
): Promise<LiveEntitlementDecision> => ({
  status: 'allowed',
  entitlements: {
    kind: 'uoa',
    organizationId: input.organizationId,
    organizationRole: 'member',
    teamIds: localTeamIds,
    teamRoles: Object.fromEntries(localTeamIds.map((teamId) => [teamId, 'member'])),
    userId: input.userId,
  },
})

runDatabaseTest('push badge counts current-team messages and alerts only', async () => {
  const prisma = new PrismaClient()
  const externalOrgId = `uoa-org-${randomUUID()}`
  let organizationId: string | undefined
  const userIds: string[] = []

  try {
    const organization = await prisma.organization.create({ data: { externalOrgId } })
    organizationId = organization.id
    const recipient = await prisma.user.create({
      data: { displayName: null, email: null, uoaSub: `recipient-${randomUUID()}` },
    })
    const author = await prisma.user.create({
      data: { displayName: null, email: null, uoaSub: `author-${randomUUID()}` },
    })
    userIds.push(recipient.id, author.id)
    await prisma.organizationPrincipal.createMany({
      data: [recipient, author].map((user) => ({
        organizationId: organization.id,
        userId: user.id,
        uoaSub: user.uoaSub,
      })),
    })
    const makeTeam = async (label: string, externalTeamId: string) => {
      const anchor = await prisma.project.create({
        data: { name: null, organizationId: organization.id },
      })
      const team = await prisma.team.create({
        data: { externalOrgId, externalTeamId, name: null, projectId: anchor.id },
      })
      const project = await prisma.project.create({
        data: { name: `${label} project`, organizationId: organization.id, teamId: team.id },
      })
      return { project, team }
    }
    const current = await makeTeam('Current', `team-current-${randomUUID()}`)
    const sibling = await makeTeam('Sibling', `team-sibling-${randomUUID()}`)

    for (const project of [current.project, sibling.project]) {
      await prisma.projectMember.create({ data: { projectId: project.id, userId: recipient.id } })
    }
    const makeChannel = async (teamId: string, projectId: string, visibility: 'public' | 'private') =>
      prisma.channel.create({
        data: {
          label: `Badge ${visibility} ${randomUUID()}`,
          organizationId: organization.id,
          projectId,
          slug: `badge-${randomUUID()}`,
          teamId,
          visibility,
        },
      })
    const [currentPublic, currentPrivateMember, currentPrivateOther, siblingPublic] = await Promise.all([
      makeChannel(current.team.id, current.project.id, 'public'),
      makeChannel(current.team.id, current.project.id, 'private'),
      makeChannel(current.team.id, current.project.id, 'private'),
      makeChannel(sibling.team.id, sibling.project.id, 'public'),
    ])
    await prisma.channelMember.create({
      data: { channelId: currentPrivateMember.id, userId: recipient.id },
    })

    const makeMessage = async (channelId: string) => {
      const thread = await prisma.thread.create({ data: { channelId } })
      await prisma.message.create({
        data: { content: 'Unread', role: 'user', threadId: thread.id, userId: author.id },
      })
    }
    await Promise.all([
      makeMessage(currentPublic.id),
      makeMessage(currentPrivateMember.id),
      makeMessage(currentPrivateOther.id),
      makeMessage(siblingPublic.id),
    ])

    const makeTaskAlert = async (projectId: string) => {
      const task = await prisma.task.create({
        data: { organizationId: organization.id, projectId, title: 'Assigned' },
      })
      await prisma.task.update({ where: { id: task.id }, data: { assigneeUserId: recipient.id } })
      await prisma.userAlert.create({
        data: {
          eventKey: `badge:${randomUUID()}`,
          kind: 'task_assigned',
          organizationId: organization.id,
          taskId: task.id,
          userId: recipient.id,
        },
      })
    }
    await Promise.all([makeTaskAlert(current.project.id), makeTaskAlert(sibling.project.id)])

    const input = { organizationId: organization.id, userId: recipient.id }
    const scoped = await loadPushBadgeCount(
      prisma as unknown as PushBadgePrisma,
      input,
      readLiveTeams([current.team.id]),
    )
    assert.equal(scoped, 3, 'one public and one member-only private message plus one current-team task')

    const revoked = await loadPushBadgeCount(
      prisma as unknown as PushBadgePrisma,
      input,
      readLiveTeams([]),
    )
    assert.equal(revoked, 0, 'a current directory with no entitled teams yields an empty badge')
  } finally {
    try {
      if (organizationId) {
        await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
      }
      await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined)
    } finally {
      await prisma.$disconnect()
    }
  }
})

runDatabaseTest('local push badge applies the same per-team scope and membership predicate', async () => {
  const prisma = new PrismaClient()
  let organizationId: string | undefined
  const userIds: string[] = []

  try {
    const organization = await prisma.organization.create({ data: { name: `Local badge ${randomUUID()}` } })
    organizationId = organization.id
    const recipient = await prisma.user.create({
      data: { displayName: 'Recipient', email: `local-badge-${randomUUID()}@example.test` },
    })
    const author = await prisma.user.create({
      data: { displayName: 'Author', email: `local-badge-author-${randomUUID()}@example.test` },
    })
    userIds.push(recipient.id, author.id)
    const makeTeam = async (label: string) => {
      const anchor = await prisma.project.create({ data: { name: `${label} anchor`, organizationId: organization.id } })
      const team = await prisma.team.create({ data: { name: label, projectId: anchor.id } })
      const project = await prisma.project.create({
        data: { name: `${label} project`, organizationId: organization.id, teamId: team.id },
      })
      return { project, team }
    }
    const current = await makeTeam('Current')
    const sibling = await makeTeam('Sibling')

    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: recipient.id } })
    await prisma.teamMember.create({ data: { teamId: current.team.id, userId: recipient.id } })
    for (const project of [current.project, sibling.project]) {
      await prisma.projectMember.create({ data: { projectId: project.id, userId: recipient.id } })
    }
    for (const [teamId, projectId] of [
      [current.team.id, current.project.id],
      [sibling.team.id, sibling.project.id],
    ]) {
      const channel = await prisma.channel.create({ data: {
        label: `Local badge ${randomUUID()}`,
        organizationId: organization.id,
        projectId,
        slug: `local-badge-${randomUUID()}`,
        teamId,
        visibility: 'public',
      } })
      const thread = await prisma.thread.create({ data: { channelId: channel.id } })
      await prisma.message.create({
        data: { content: 'Unread', role: 'user', threadId: thread.id, userId: author.id },
      })
    }
    for (const project of [current.project, sibling.project]) {
      const task = await prisma.task.create({
        data: { organizationId: organization.id, projectId: project.id, title: 'Assigned' },
      })
      await prisma.task.update({ where: { id: task.id }, data: { assigneeUserId: recipient.id } })
      await prisma.userAlert.create({
        data: {
          eventKey: `local-badge:${randomUUID()}`,
          kind: 'task_assigned',
          organizationId: organization.id,
          taskId: task.id,
          userId: recipient.id,
        },
      })
    }

    const localDecision = async (
      _prisma: PushBadgePrisma,
      input: ResolveLiveEntitlementsInput,
    ): Promise<LiveEntitlementDecision> => ({
      status: 'allowed',
      entitlements: { kind: 'local', organizationId: input.organizationId, userId: input.userId },
    })
    const input = { organizationId: organization.id, userId: recipient.id }
    assert.equal(await loadPushBadgeCount(prisma as unknown as PushBadgePrisma, input, localDecision), 2)

    await prisma.teamMember.deleteMany({ where: { teamId: current.team.id, userId: recipient.id } })
    assert.equal(await loadPushBadgeCount(prisma as unknown as PushBadgePrisma, input, localDecision), 0)
  } finally {
    try {
      if (organizationId) {
        await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
      }
      await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined)
    } finally {
      await prisma.$disconnect()
    }
  }
})
