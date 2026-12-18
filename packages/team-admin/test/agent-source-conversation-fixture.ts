import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient, type AgentTriggerType } from '@prisma/client'

import { ensureSharedAgentDm } from '../src/agent-conversation.js'
import type { BoundConversationOutcome } from '../src/agent-source-conversation.js'
import { ensureDefaultThread } from '../src/channel-records.js'

/**
 * One organisation with a person's DM with a shared agent, the conversations
 * in it, and the rooms a move must refuse. Cleanup is scoped to this
 * organisation and its people.
 */
export type SourceSeed = {
  organizationId: string
  teamId: string
  otherTeamId: string
  projectId: string
  /** The DM's person, a teammate who is not in it, and an organisation admin who is not in it. */
  personId: string
  teammateId: string
  adminId: string
  agentId: string
  otherAgentId: string
  dmId: string
  generalId: string
  chatId: string
  secondChatId: string
  roomId: string
  roomThreadId: string
}

export const seedSourceRoom = async (prisma: PrismaClient): Promise<SourceSeed> => {
  const suffix = randomUUID()
  const [person, teammate, admin] = await Promise.all(['person', 'teammate', 'admin'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })))
  const organization = await prisma.organization.create({ data: { name: `sources-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: person!.id, role: 'member' },
    { organizationId: organization.id, userId: teammate!.id, role: 'member' },
    { organizationId: organization.id, userId: admin!.id, role: 'admin' },
  ] })
  const project = await prisma.project.create({ data: { name: `Launch ${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: project.id } })
  const otherProject = await prisma.project.create({ data: { name: 'Elsewhere', organizationId: organization.id } })
  const otherTeam = await prisma.team.create({ data: { name: 'Other team', projectId: otherProject.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: person!.id } })
  const agent = await prisma.agent.create({ data: {
    name: 'Scout', organizationId: organization.id, projectId: project.id, role: 'assistant', visibility: 'team',
  } })
  const otherAgent = await prisma.agent.create({ data: {
    name: 'Other', organizationId: organization.id, projectId: project.id, role: 'assistant', visibility: 'team',
  } })
  const dmId = await ensureSharedAgentDm(prisma, {
    agentId: agent.id, agentName: agent.name, organizationId: organization.id, projectId: project.id,
    teamId: team.id, userId: person!.id,
  })
  const generalId = await ensureDefaultThread(prisma, dmId)
  const chat = await prisma.thread.create({ data: { channelId: dmId, agentId: agent.id, startedByUserId: person!.id,
    title: 'Planning' } })
  const secondChat = await prisma.thread.create({ data: { channelId: dmId, agentId: agent.id,
    startedByUserId: person!.id, title: 'Later' } })
  const room = await prisma.channel.create({ data: { label: 'room', slug: `room-${suffix}`,
    organizationId: organization.id, projectId: project.id, teamId: team.id } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: room.id } })
  const roomThread = await prisma.thread.create({ data: { channelId: room.id, agentId: agent.id } })
  return {
    organizationId: organization.id, teamId: team.id, otherTeamId: otherTeam.id, projectId: project.id,
    personId: person!.id, teammateId: teammate!.id, adminId: admin!.id, agentId: agent.id,
    otherAgentId: otherAgent.id, dmId, generalId, chatId: chat.id, secondChatId: secondChat.id, roomId: room.id,
    roomThreadId: roomThread.id,
  }
}

export const cleanupSourceRoom = async (prisma: PrismaClient, seed: SourceSeed): Promise<void> => {
  await prisma.organization.deleteMany({ where: { id: seed.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [seed.personId, seed.teammateId, seed.adminId] } } })
}

export const withSourceRoom = async (run: (prisma: PrismaClient, seed: SourceSeed) => Promise<void>) => {
  const prisma = new PrismaClient()
  const seed = await seedSourceRoom(prisma)
  try {
    await run(prisma, seed)
  } finally {
    await cleanupSourceRoom(prisma, seed)
    await prisma.$disconnect()
  }
}

/** An agent trigger aimed at a thread of the seeded DM (or another room). */
export const createSourceTrigger = async (
  prisma: PrismaClient,
  seed: SourceSeed,
  input: {
    config?: Record<string, unknown>
    name?: string
    /** When the scheduler fires it next: a pending one-off carries its `at`, as `schedule_task` writes it. */
    nextRunAt?: Date
    reportThreadId?: string | null
    targetChannelId?: string | null
    targetThreadId?: string | null
    type?: AgentTriggerType
  } = {},
) => prisma.agentTrigger.create({ data: {
  agentId: seed.agentId,
  type: input.type ?? 'scheduled',
  name: input.name ?? 'Weekly review',
  config: (input.config ?? { cron: '0 9 * * 1', createdByUserId: seed.personId }) as Prisma.InputJsonValue,
  targetChannelId: input.targetChannelId === undefined ? seed.dmId : input.targetChannelId,
  targetThreadId: input.targetThreadId === undefined ? seed.chatId : input.targetThreadId,
  ...(input.reportThreadId === undefined ? {} : { reportThreadId: input.reportThreadId }),
  ...(input.nextRunAt === undefined ? {} : { nextRunAt: input.nextRunAt }),
} })

/** The SQLSTATE a rejected raw statement raised (Prisma's P2010 carries it as `meta.code`). */
export const sqlState = (error: unknown): string | undefined =>
  error instanceof Prisma.PrismaClientKnownRequestError ? (error.meta as { code?: string } | undefined)?.code
    ?? error.code : undefined

/** Run a raw statement and answer with the SQLSTATE it failed with, or null when it succeeded. */
export const rejection = async (prisma: PrismaClient, sql: Prisma.Sql): Promise<string | null> => {
  try {
    await prisma.$executeRaw(sql)
    return null
  } catch (error) {
    return sqlState(error) ?? String(error)
  }
}

/**
 * Runs `start` while a transaction holds what `hold` locks, waits until it
 * queues on that, then takes the trigger's row too, as whoever locks in that
 * order does (`deleteAgent`: the agent, then its triggers). Work that held the
 * trigger while it waited would never let go of it, and work that never waits
 * fails here. `row` names the trigger, or takes another row instead. Answers with what `start` came to once `hold` committed.
 */
export const whileItWaits = async <T>(prisma: PrismaClient,
  row: string | ((tx: Prisma.TransactionClient) => Promise<unknown>),
  hold: (tx: Prisma.TransactionClient) => Promise<unknown>, start: () => Promise<T>): Promise<T> => {
  const work: { started?: Promise<T>; settled?: boolean } = {}
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`
      await hold(tx)
      const [{ pid }] = await tx.$queryRaw<[{ pid: number }]>`SELECT pg_backend_pid() AS pid`
      work.started = start()
      const settle = () => { work.settled = true }
      work.started.then(settle, settle)
      const deadline = Date.now() + 10_000
      for (;;) {
        const [{ waiting }] = await prisma.$queryRaw<[{ waiting: number }]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`
        if (waiting > 0) break
        if (work.settled) {
          await work.started
          throw new Error('it finished without waiting')
        }
        if (Date.now() > deadline) throw new Error('nothing waited')
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      await (typeof row === 'string'
        ? tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${row}::uuid FOR UPDATE` : row(tx))
    }, { timeout: 20_000 })
  } finally {
    await work.started?.catch(() => undefined)
  }
  return await work.started!
}

/** What `deleteAgent` holds first: the agent's row. `deleted` marks it deleted too. */
export const holdAgent = (agentId: string, options: { deleted?: boolean } = {}) => async (tx: Prisma.TransactionClient) => {
  await tx.$queryRaw`SELECT id FROM agents WHERE id = ${agentId}::uuid FOR UPDATE`
  if (options.deleted) await tx.agent.update({ where: { id: agentId }, data: { deletedAt: new Date() } })
}

export const reportThreadOf = async (prisma: PrismaClient, triggerId: string) =>
  (await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId },
    select: { reportThreadId: true, launchRevision: true, targetThreadId: true, targetChannelId: true } }))

/** The conversation an `ensureBoundConversation` call opened or found; a refusal fails the test. */
export const conversationOf = (outcome: BoundConversationOutcome) => {
  if (outcome.outcome !== 'conversation') throw new Error(`expected a conversation, got ${outcome.reason}`)
  return outcome
}
