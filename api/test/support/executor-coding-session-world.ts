import { createHash, randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import Fastify, { type FastifyInstance } from 'fastify'
import {
  AuthorizedActionContextSchema, ExecutorCapabilityDescriptorSchema, type AuthorizedActionContext,
} from '@nessie/schemas'
import { registerExecutorRoutes } from '../../src/routes/executors.js'
import type { RouteDeps } from '../../src/routes/types.js'

/** An isolated private Computer with its owner, co-admin, outsider and two agent bindings. */
export type World = {
  app: FastifyInstance
  as: (userId: string) => void
  cleanup: () => Promise<void>
  contextFor: (userId: string) => AuthorizedActionContext
  coadminId: string
  ctoKey: string
  executorId: string
  outsiderId: string
  ownerId: string
  prisma: PrismaClient
  researcherKey: string
  sessions: { closed: string; cto: string; researcher: string; stranger: string }
}

const ownerKeyOf = (executorId: string, agentId: string, actorUserId: string): string =>
  `sha256:${createHash('sha256').update(`${executorId}|${agentId}|${actorUserId}`).digest('hex')}`

const STRANGER_KEY = `sha256:${'e'.repeat(64)}`

const seed = async (prisma: PrismaClient): Promise<World> => {
  const organizationId = randomUUID()
  const [ownerId, coadminId, outsiderId] = [randomUUID(), randomUUID(), randomUUID()]
  const [ctoId, researcherId] = [randomUUID(), randomUUID()]
  const executorId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `coding session routes ${organizationId}` } })
  await prisma.user.createMany({ data: [
    { id: ownerId, email: `${ownerId}@example.test`, displayName: 'Owner' },
    { id: coadminId, email: `${coadminId}@example.test`, displayName: 'Co-admin' },
    { id: outsiderId, email: `${outsiderId}@example.test`, displayName: 'Outsider' },
  ] })
  await prisma.organizationMember.createMany({ data: [ownerId, coadminId, outsiderId].map((userId) => ({
    organizationId, role: 'member' as const, userId,
  })) })
  const project = await prisma.project.create({ data: { name: 'p', organizationId } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  const privateRoom = await prisma.channel.create({ data: {
    label: 'cto', slug: `cto-${randomUUID()}`, organizationId, projectId: project.id, teamId: team.id,
    visibility: 'private', members: { create: [{ userId: ownerId }] },
  } })
  const publicRoom = await prisma.channel.create({ data: {
    label: 'research', slug: `research-${randomUUID()}`, organizationId, projectId: project.id, teamId: team.id,
  } })
  await prisma.agent.createMany({ data: [
    { id: ctoId, name: 'CTO', organizationId, teamId: team.id },
    { id: researcherId, name: 'Researcher', organizationId, teamId: team.id },
  ] })
  await prisma.agentBinding.createMany({ data: [
    { agentId: ctoId, channelId: privateRoom.id },
    { agentId: researcherId, channelId: publicRoom.id },
  ] })
  const sessions = { closed: randomUUID(), cto: randomUUID(), researcher: randomUUID(), stranger: randomUUID() }
  const ctoKey = ownerKeyOf(executorId, ctoId, ownerId)
  const researcherKey = ownerKeyOf(executorId, researcherId, ownerId)
  const observedAt = new Date().toISOString()
  const listed = (sessionId: string, ownerKey: string, title: string, status: string) => ({
    agent: 'claude', ownerKey, root: 'nessie', sessionId, status, title, updatedAt: observedAt,
    ...(sessionId === sessions.cto ? { pending: { kind: 'question', count: 2, answerable: true, since: observedAt } } : {}),
  })
  await prisma.executor.create({ data: {
    id: executorId,
    pairingTeamId: team.id, label: 'Workstation', organizationId, pairingOwnerUserId: ownerId, profiles: ['workspace_sandbox'],
    scopeKind: 'private', status: 'online', lastSeenAt: new Date(),
    privateAssignments: { create: [
      { principalKind: 'user', role: 'admin', userId: ownerId },
      { principalKind: 'user', role: 'admin', userId: coadminId },
    ] },
    localMcp: [{
      available: true,
      codingSessions: [
        listed(sessions.cto, ctoKey, 'Fix the pricing page', 'working'),
        listed(sessions.researcher, researcherKey, 'Summarise the benchmarks', 'waiting_for_input'),
        listed(sessions.stranger, STRANGER_KEY, 'An older session', 'interrupted'),
        listed(sessions.closed, ctoKey, 'Already finished', 'closed'),
      ],
      observedAt,
      server: 'coding-sessions',
    }] as unknown as Prisma.InputJsonValue,
    localMcpObservedAt: new Date(observedAt),
  } })
  await prisma.executorHostSession.createMany({ data: [
    [sessions.cto, ctoKey], [sessions.researcher, researcherKey],
    [sessions.stranger, STRANGER_KEY], [sessions.closed, ctoKey],
  ].map(([sessionId, ownerKey]) => ({
    executorId, sessionId: sessionId!, ownerKey: ownerKey!, title: 'Indexed session', agent: 'claude', root: 'nessie',
    status: sessionId === sessions.closed ? 'closed' : 'working', reportedAt: new Date(observedAt),
    requestedUntil: new Date(0),
  })) })
  const descriptor = ExecutorCapabilityDescriptorSchema.parse({
    protocolVersion: 1, revision: 1, profiles: ['workspace_sandbox'], operationKeys: ['mcp.tools', 'mcp.call'],
    platform: { architecture: 'x64', os: 'windows', osMajorVersion: 26100 },
    supervisor: 'desktop', sandboxBackend: 'none', localPolicyDigest: `sha256:${'7'.repeat(64)}`,
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 2 },
  })
  const revision = await prisma.executorCapabilityRevision.create({ data: {
    executorId, revision: 1, descriptor, signature: 'reviewed', localPolicyDigest: descriptor.localPolicyDigest,
    reviewStatus: 'active', reviewedByUserId: ownerId,
  } })
  // What a binding leaves behind: the consumed choice that names the person
  // and the agent, from which the owner key is derived again.
  await prisma.executorAvailabilityCandidate.createMany({ data: [ctoId, researcherId].map((agentId) => ({
    actorUserId: ownerId, agentId, authorizationRevision: 1, capabilityRevisionId: revision.id,
    consumedAt: new Date(), executorId, expiresAt: new Date(Date.now() + 60_000),
    handleDigest: randomUUID(), operationKeys: ['mcp.tools', 'mcp.call'],
  })) })

  const contextFor = (userId: string): AuthorizedActionContext => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId }, tenant: { organizationId, teamId: team.id },
    actionContext: { requestId: randomUUID() },
  })
  let current = ownerId
  const app = Fastify()
  registerExecutorRoutes(app, {
    config: { storage: { maxUploadBytes: 5 * 1024 ** 3 } },
    prisma,
    requireActorContext: () => contextFor(current),
    requireUserActor: () => true,
  } as unknown as RouteDeps)
  await app.ready()
  const cleanup = async () => {
    await app.close()
    await prisma.executorAvailabilityCandidate.deleteMany({ where: { executorId } })
    await prisma.executor.deleteMany({ where: { id: executorId } })
    await prisma.channel.deleteMany({ where: { id: { in: [privateRoom.id, publicRoom.id] } } })
    await prisma.agent.deleteMany({ where: { id: { in: [ctoId, researcherId] } } })
    await prisma.team.deleteMany({ where: { id: team.id } })
    await prisma.project.deleteMany({ where: { id: project.id } })
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, coadminId, outsiderId] } } })
  }
  return {
    app, as: (userId) => { current = userId }, cleanup, contextFor,
    coadminId, ctoKey, executorId, outsiderId, ownerId, prisma,
    researcherKey, sessions,
  }
}

export const withWorld = async (run: (world: World) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const world = await seed(prisma)
  try {
    await run(world)
  } finally {
    try { await world.cleanup() } finally { await prisma.$disconnect() }
  }
}
