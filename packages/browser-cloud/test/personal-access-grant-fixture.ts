import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import {
  BROWSER_ACT_TOOL_ID,
  BROWSER_DOWNLOAD_TOOL_ID,
  BROWSER_OBSERVE_TOOL_ID,
  BROWSER_OPEN_TOOL_ID,
} from '@nessie/runtime'
import { createPersonalBrowserAccessGrant } from '../src/personal-access-grant.js'

const policy = {
  [BROWSER_ACT_TOOL_ID]: true,
  [BROWSER_DOWNLOAD_TOOL_ID]: true,
  [BROWSER_OBSERVE_TOOL_ID]: true,
  [BROWSER_OPEN_TOOL_ID]: true,
}

type Seed = {
  agentId: string
  organizationId: string
  runId: string
  threadId: string
  userId: string
  cleanup: () => Promise<void>
}

export const seedPrivateHome = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `grant-${suffix}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Grant owner', email: `grant-${suffix}@example.test` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: user.id },
  })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  const channel = await prisma.channel.create({
    data: {
      label: `private-${suffix}`,
      organizationId: organization.id,
      type: 'dm',
      projectId: project.id,
      slug: `private-${suffix.slice(0, 8)}`,
      teamId: team.id,
      visibility: 'private',
    },
  })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({
    data: {
      name: `private-${suffix}`,
      organizationId: organization.id,
      ownerUserId: user.id,
      projectId: project.id,
      teamId: team.id,
      toolPolicy: policy,
      visibility: 'private',
    },
  })
  await prisma.channel.update({
    where: { id: channel.id },
    data: { dmKey: `agent:${organization.id}:${user.id}:${agent.id}` },
  })
  await prisma.agentBinding.create({
    data: { agentId: agent.id, channelId: channel.id, principalUserId: null },
  })
  const run = await prisma.run.create({
    data: { agentId: agent.id, status: 'waiting_input', threadId: thread.id },
  })
  await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_test_${suffix}`,
      createdByUserId: user.id,
      organizationId: organization.id,
      scope: 'user',
      userId: user.id,
    },
  })
  return {
    agentId: agent.id,
    organizationId: organization.id,
    runId: run.id,
    threadId: thread.id,
    userId: user.id,
    cleanup: async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.delete({ where: { id: user.id } })
    },
  }
}

export const createGrant = (prisma: PrismaClient, seed: Seed) =>
  createPersonalBrowserAccessGrant(prisma, {
    agentId: seed.agentId,
    expiresAt: new Date(Date.now() + 60_000),
    organizationId: seed.organizationId,
    origins: ['https://app.example.test'],
    runId: seed.runId,
    threadId: seed.threadId,
    userId: seed.userId,
  })

export const createLongGrant = (prisma: PrismaClient, seed: Seed) =>
  createPersonalBrowserAccessGrant(prisma, {
    agentId: seed.agentId,
    expiresAt: new Date(Date.now() + 6 * 60 * 1000),
    organizationId: seed.organizationId,
    origins: ['https://app.example.test'],
    runId: seed.runId,
    threadId: seed.threadId,
    userId: seed.userId,
  })
