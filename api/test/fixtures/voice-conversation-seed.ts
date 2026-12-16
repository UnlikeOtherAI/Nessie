import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { requireVoiceOccurrence } from '../../src/services/voice/voice-occurrence.js'

export type Seed = {
  agentId: string
  channelId: string
  organizationId: string
  prisma: PrismaClient
  projectId: string
  published: { event: string; data: Record<string, unknown> }[]
  sessionId: string
  teamId: string
  threadId: string
  userId: string
}

export const actorContextFor = (seed: Seed): AuthorizedActionContext =>
  AuthorizedActionContextSchema.parse({
    actor: { actorId: seed.userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: seed.organizationId, projectId: seed.projectId, teamId: seed.teamId },
    actionContext: { requestId: randomUUID() },
  })

export const seed = async (label: string, kind: 'personal_assistant' | 'shared' = 'personal_assistant'): Promise<Seed> => {
  const shared = kind === 'shared'
  const name = shared ? 'CTO' : 'Personal Assistant'
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()

  await prisma.organization.create({
    data: { id: organizationId, name: `${label}-${organizationId}` },
  })
  await prisma.user.create({
    data: { displayName: 'Caller', email: `${userId}@voice.test`, id: userId },
  })
  await prisma.organizationMember.create({ data: { organizationId, role: 'owner', userId } })
  const project = await prisma.project.create({
    data: { name: `${label} project`, organizationId },
  })
  const team = await prisma.team.create({ data: { name: `${label} team`, projectId: project.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId } })

  const agent = await prisma.agent.create({
    data: {
      agentKind: kind,
      delegationMode: shared ? 'none' : 'act_as_requesting_user',
      name,
      organizationId,
      surfacePolicy: shared ? 'shared' : 'dm_only',
      systemManaged: !shared,
      ...(shared ? { ownerUserId: userId, visibility: 'team' as const } : {}),
      teamId: team.id,
    },
  })
  const channel = await prisma.channel.create({
    data: {
      dmKey: shared ? null : `pa:${organizationId}:${userId}`,
      label: name,
      members: { create: { userId } },
      organizationId,
      projectId: project.id,
      systemChannelType: shared ? null : 'personal_assistant',
      teamId: team.id,
      threads: { create: { title: name } },
      type: 'dm',
      visibility: 'private',
    },
    select: { id: true, threads: { select: { id: true } } },
  })
  // The PA's own DM carries a plain binding — a per-user *presence* is for a
  // shared channel, and the database refuses one on a system channel.
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const installation = await prisma.voiceInstallation.create({
    data: { organizationId, platform: 'ios', userId },
  })
  const session = await prisma.voiceSession.create({
    data: {
      agentId: agent.id,
      channelId: channel.id,
      credentialExpiresAt: new Date(Date.now() + 1_800_000),
      installationId: installation.id,
      ledgerSessionId: `ledger-${randomUUID()}`,
      maxDurationMs: 1_800_000,
      maxToolCalls: 3,
      model: 'gemini-live-test',
      organizationId,
      threadId: channel.threads[0]!.id,
      userId,
    },
  })

  const seeded: Seed = {
    agentId: agent.id,
    channelId: channel.id,
    organizationId,
    prisma,
    projectId: project.id,
    published: [],
    sessionId: session.id,
    teamId: team.id,
    threadId: channel.threads[0]!.id,
    userId,
  }
  await requireVoiceOccurrence(prisma, actorContextFor(seeded), session, true)
  return seeded
}

export const teardown = async (seeded: Seed): Promise<void> => {
  // Scoped to this seed's own rows. `queue_jobs` has no tenant column, so the
  // jobs are matched on the thread inside their own payload — never a `LIKE`
  // over a shared key prefix, which would delete another suite's work.
  await seeded.prisma.$executeRaw`
    DELETE FROM queue_jobs WHERE payload->>'threadId' = ${seeded.threadId}
  `
  await seeded.prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await seeded.prisma.user.deleteMany({ where: { id: seeded.userId } })
  await seeded.prisma.$disconnect()
}
