import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

export type TodoToolFixture = {
  agentId: string
  channelId: string
  otherAgentId: string
  organizationId: string
  teamId: string
  threadId: string
}

const createFixture = async (prisma: PrismaClient): Promise<TodoToolFixture> => {
  const agentId = randomUUID()
  const channelId = randomUUID()
  const organizationId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const threadId = randomUUID()

  await prisma.organization.create({
    data: { id: organizationId, name: `todo-tool-${organizationId}` },
  })
  await prisma.project.create({
    data: { id: projectId, name: 'To-do tool project', organizationId },
  })
  await prisma.team.create({
    data: { id: teamId, name: 'To-do tool team', projectId },
  })
  await prisma.channel.create({
    data: {
      id: channelId,
      label: 'todo-tool-channel',
      organizationId,
      projectId,
      slug: `todo-tool-${channelId.slice(0, 8)}`,
      teamId,
      visibility: 'private',
    },
  })
  await prisma.thread.create({
    data: { channelId, id: threadId, title: 'To-do tool thread' },
  })
  const otherAgentId = randomUUID()
  await prisma.agent.create({
    data: { id: agentId, name: 'To-do tool agent', organizationId, todosEnabled: true },
  })
  await prisma.agent.create({
    data: {
      id: otherAgentId,
      name: 'Other to-do tool agent',
      organizationId,
      todosEnabled: true,
    },
  })

  return { agentId, channelId, otherAgentId, organizationId, teamId, threadId }
}

const cleanupFixture = async (prisma: PrismaClient, fixture: TodoToolFixture): Promise<void> => {
  await prisma.organization.delete({ where: { id: fixture.organizationId } })
}

export const withDatabase = async (
  run: (prisma: PrismaClient, fixture: TodoToolFixture) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  let fixture: TodoToolFixture | undefined
  try {
    fixture = await createFixture(prisma)
    await run(prisma, fixture)
  } finally {
    if (fixture) await cleanupFixture(prisma, fixture)
    await prisma.$disconnect()
  }
}

export const contextFor = (
  prisma: PrismaClient,
  fixture: TodoToolFixture,
  runId: string,
  agentId = fixture.agentId,
): BuiltinToolRuntimeContext => ({
  actorContext: {
    actionContext: { requestId: `todo-tool-${runId}` },
    actor: { actorId: randomUUID(), actorType: 'user' },
    tenant: { organizationId: parseOrganizationId(fixture.organizationId), teamId: parseTeamId(fixture.teamId) },
  },
  agentId,
  agentKind: 'shared',
  channel: { id: fixture.channelId, organizationId: parseOrganizationId(fixture.organizationId) },
  ledgerIdentity: null,
  prisma,
  realtimeTransport: {
    publishWs: async () => undefined,
  } as unknown as BuiltinToolRuntimeContext['realtimeTransport'],
  run: { id: runId, messageId: randomUUID(), threadId: fixture.threadId },
  toolCallId: null,
})

export const createRun = async (
  prisma: PrismaClient,
  fixture: TodoToolFixture,
  status: 'completed' | 'running' = 'running',
  agentId = fixture.agentId,
): Promise<string> => {
  const run = await prisma.run.create({
    data: { agentId, status, threadId: fixture.threadId },
  })
  return run.id
}
