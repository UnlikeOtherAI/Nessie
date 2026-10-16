import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  ExecutorCapabilityDescriptorSchema,
  PERSON_MESSAGE_AUTHORSHIP,
  RunExecuteJobPayloadSchema,
  type AuthorizedActionContext,
  type RunExecuteJobPayload,
} from '@nessie/schemas'

import {
  bindExecutorCandidateBundleInTransaction,
  createExecutorConversationLeaseInTransaction,
  ensureExecutorLogicalTools,
  EXECUTOR_LOCAL_APPS_OPERATION_KEYS,
  prepareExecutorAuthorizationRead,
  resolveExecutorAvailabilityCandidates,
} from '../src/index.js'

/**
 * One organisation with an online, organisation-scoped executor whose reviewed
 * policy offers the local-apps pair, an agent granted it and bound to one
 * channel, and three people: the holder who launches, another member, and an
 * owner who manages the executor. `LeaseWorldOptions` scope it to the project
 * or make it private, have the holder pair it, and offer the coding bridge.
 * Every id is fresh, so suites sharing the database never see each other's rows.
 */
export type LeaseWorld = {
  adminContext: AuthorizedActionContext
  adminId: string
  agentId: string
  channelId: string
  cleanup: () => Promise<void>
  contextFor: (userId: string, extra?: Partial<AuthorizedActionContext['actionContext']>) => AuthorizedActionContext
  executorId: string
  holderContext: AuthorizedActionContext
  holderId: string
  memberContext: AuthorizedActionContext
  memberId: string
  organizationId: string
  prisma: PrismaClient
  projectId: string
  scope: 'organization' | 'project' | 'private'
  threadId: string
}

export const LOCAL_APPS = [...EXECUTOR_LOCAL_APPS_OPERATION_KEYS]

/**
 * A client on a bounded pool. Node's runner runs this package's suites side by
 * side and each lease test opens its own client; at Prisma's default pool
 * (`num_cpus * 2 + 1`) the package reached 85 of a local Postgres's 100
 * connections on a 16-core machine, and a neighbouring worktree's suite on the
 * same server then failed the lease tests with "too many clients". None of
 * them runs more than one transaction at a time, so four connections are
 * plenty.
 */
export const leaseTestPrisma = (): PrismaClient => {
  const url = new URL(process.env.DATABASE_URL as string)
  url.searchParams.set('connection_limit', '4')
  return new PrismaClient({ datasources: { db: { url: url.toString() } } })
}

/** The built-in coding bridge's power facts, as a descriptor that offers it states them. */
export const CODING_SESSIONS_FACTS = {
  agents: ['claude'], allowedToolCount: 3, configDigest: `sha256:${'c'.repeat(64)}`, environmentNames: [],
  permissionMode: { claude: 'acceptEdits' }, rootNames: ['nessie'], serverName: 'coding-sessions',
} as const

export const localAppsDescriptor = (
  revision: number,
  operationKeys: string[] = LOCAL_APPS,
  extra: Record<string, unknown> = {},
) =>
  ExecutorCapabilityDescriptorSchema.parse({
    ...extra,
    protocolVersion: 1, revision, profiles: ['workspace_sandbox'], operationKeys,
    platform: { architecture: 'x64', os: 'windows', osMajorVersion: 26100 },
    supervisor: 'service', sandboxBackend: 'none', localPolicyDigest: `sha256:${String(revision).repeat(64).slice(0, 64)}`,
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 2 },
  })

export type LeaseWorldOptions = {
  agentConversation?: boolean
  /** The reviewed descriptor also offers the coding-sessions bridge, beside `kelpie`. */
  codingSessions?: boolean
  /** Who paired the machine: its owner (the default) or the holder who launches. */
  pairingOwner?: 'admin' | 'holder'
  /** The executor's scope (organisation by default); a private one rosters the owner, the holder and the agent. */
  scope?: 'organization' | 'project' | 'private'
}

/** Fixture-only local roster for unbound install tests. Production supplies the current exact-team UOA roster. */
export const localPeopleForTeam = async (prisma: PrismaClient, organizationId: string, teamId: string) => {
  const members = await prisma.teamMember.findMany({
    where: { teamId, user: { organizationMembers: {
      some: { organizationId, deactivatedAt: null },
    } } },
    select: { role: true, user: { select: {
      id: true, displayName: true, email: true,
      organizationMembers: { where: { organizationId, deactivatedAt: null }, take: 1,
        select: { role: true } },
    } } },
  })
  return members.map((entry) => ({
    userId: entry.user.id, displayName: entry.user.displayName, email: entry.user.email,
    orgRole: entry.user.organizationMembers[0]?.role ?? null, teamRole: entry.role,
  }))
}

export const seedLeaseWorld = async (
  prisma: PrismaClient,
  options: LeaseWorldOptions = {},
): Promise<LeaseWorld> => {
  const organizationId = randomUUID()
  const [holderId, memberId, adminId] = [randomUUID(), randomUUID(), randomUUID()]
  const agentId = randomUUID()
  const executorId = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: `lease ${organizationId}` } })
  await prisma.user.createMany({
    data: [holderId, memberId, adminId].map((id) => ({ id, email: `${id}@example.test`, displayName: id.slice(0, 8) })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, userId: holderId, role: 'member' },
      { organizationId, userId: memberId, role: 'member' },
      { organizationId, userId: adminId, role: 'owner' },
    ],
  })
  const project = await prisma.project.create({ data: { name: 'p', organizationId } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: [
    { teamId: team.id, userId: holderId, role: 'member' },
    { teamId: team.id, userId: memberId, role: 'member' },
    { teamId: team.id, userId: adminId, role: 'admin' },
  ] })
  const channel = await prisma.channel.create({
    data: { label: 'c', slug: `c-${randomUUID()}`, organizationId, projectId: project.id, teamId: team.id },
  })
  const tools = await ensureExecutorLogicalTools(prisma, organizationId)
  await prisma.agent.create({
    data: {
      id: agentId, name: 'CTO', organizationId,
      toolPolicy: Object.fromEntries(LOCAL_APPS.map((key) => [tools.get(key as never)!, true])),
    },
  })
  await prisma.agentBinding.create({ data: { agentId, channelId: channel.id } })
  const thread = await prisma.thread.create({
    data: { channelId: channel.id, ...(options.agentConversation ? { agentId, startedByUserId: holderId } : {}) },
  })
  const scope = options.scope ?? 'organization'
  const pairingOwnerUserId = options.pairingOwner === 'holder' ? holderId : adminId
  if (scope === 'project') {
    await prisma.projectMember.createMany({ data: [
      { projectId: project.id, userId: holderId, role: 'member' },
      { projectId: project.id, userId: adminId, role: 'owner' },
    ] })
  }
  await prisma.executor.create({
    data: {
      id: executorId, organizationId, pairingOwnerUserId, pairingTeamId: team.id, label: 'Minis', scopeKind: scope,
      status: 'online', lastSeenAt: new Date(), profiles: ['workspace_sandbox'],
      ...(scope === 'project' ? { projectId: project.id } : {}),
      ...(scope === 'private'
        ? { privateAssignments: { create: [
            { principalKind: 'user' as const, role: 'admin' as const, userId: adminId },
            { principalKind: 'user' as const, role: pairingOwnerUserId === holderId ? 'admin' as const : 'use' as const, userId: holderId },
            { agentId, principalKind: 'agent' as const, role: 'use' as const },
          ] } }
        : {}),
    },
  })
  const descriptor = localAppsDescriptor(1, LOCAL_APPS, options.codingSessions
    ? { codingSessions: CODING_SESSIONS_FACTS, mcpServers: ['coding-sessions', 'kelpie'] }
    : {})
  await prisma.executorCapabilityRevision.create({
    data: {
      executorId, revision: 1, descriptor, signature: 'reviewed-test-descriptor',
      localPolicyDigest: descriptor.localPolicyDigest, reviewStatus: 'active', reviewedByUserId: adminId,
    },
  })
  await prisma.executorAgentOperationGrant.createMany({
    data: LOCAL_APPS.map((operationKey) => ({
      agentId, authorizationRevision: 1, executorId, operationKey, state: 'allowed' as const, updatedByUserId: adminId,
    })),
  })
  const contextFor = (
    userId: string,
    extra: Partial<AuthorizedActionContext['actionContext']> = {},
  ): AuthorizedActionContext => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId }, tenant: { organizationId, teamId: team.id },
    actionContext: { requestId: randomUUID(), ...extra },
  })
  const cleanup = async () => {
    await prisma.executorCommand.deleteMany({ where: { binding: { executorId } } })
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `lease-test:${executorId}` } } })
    await prisma.run.deleteMany({ where: { threadId: thread.id } })
    await prisma.executorConversationLease.deleteMany({ where: { organizationId } })
    await prisma.executorAvailabilityCandidate.deleteMany({ where: { executorId } })
    await prisma.executor.deleteMany({ where: { id: executorId } })
    await prisma.message.deleteMany({ where: { threadId: thread.id } })
    await prisma.thread.deleteMany({ where: { channelId: channel.id } })
    await prisma.channel.deleteMany({ where: { id: channel.id } })
    await prisma.agent.deleteMany({ where: { id: agentId } })
    await prisma.teamMember.deleteMany({ where: { teamId: team.id } })
    await prisma.project.updateMany({ where: { id: project.id, teamId: team.id }, data: { teamId: null } })
    await prisma.team.deleteMany({ where: { id: team.id } })
    await prisma.project.deleteMany({ where: { id: project.id } })
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [holderId, memberId, adminId] } } })
  }
  return {
    adminContext: contextFor(adminId), adminId, agentId, channelId: channel.id, cleanup, contextFor,
    executorId, holderContext: contextFor(holderId), holderId, memberContext: contextFor(memberId), memberId,
    organizationId, prisma, projectId: project.id, scope, threadId: thread.id,
  }
}

/** The launch as `launchExecutorRun` performs it: message, run, bundle, lease. */
export const launchLocalApps = async (world: LeaseWorld) => {
  const { prisma } = world
  const message = await prisma.message.create({
    data: {
      content: 'Open the project in Kelpie', metadata: { executorLaunch: { operationKeys: LOCAL_APPS } },
      role: 'user', threadId: world.threadId, userId: world.holderId,
    },
  })
  const run = await prisma.run.create({
    data: { agentId: world.agentId, status: 'completed', threadId: world.threadId, triggerMessageId: message.id },
  })
  const availability = await resolveExecutorAvailabilityCandidates(prisma, world.holderContext, {
    agentId: world.agentId, operationKeys: LOCAL_APPS as never,
    // A project executor is offered only to a launch in its own project.
    ...(world.scope === 'project' ? { projectId: world.projectId } : {}),
  })
  const candidate = availability.candidates[0]
  if (!candidate) throw new Error(`No local-apps candidate: ${JSON.stringify(availability.explanations)}`)
  const authorizationRead = await prepareExecutorAuthorizationRead(prisma, world.holderContext)
  return prisma.$transaction(async (tx) => {
    const bindings = await bindExecutorCandidateBundleInTransaction(tx, {
      actorUserId: world.holderId, candidateHandle: candidate.handle,
      operationKeys: LOCAL_APPS as never, runId: run.id,
    }, { authorizationRead, uoaIdentity: world.holderContext.actionContext.uoaIdentity })
    const lease = await createExecutorConversationLeaseInTransaction(tx, {
      actorContext: world.holderContext, agentId: world.agentId,
      bindingIds: bindings.map((binding) => binding.bindingId), executorId: world.executorId,
      launchRunId: run.id, rootMessageId: message.id, threadId: world.threadId,
    })
    return { bindings, lease, message, run }
  })
}

export const postMessage = (
  world: LeaseWorld,
  input: {
    authorship?: boolean
    metadata?: Record<string, unknown>
    role?: 'user' | 'system'
    rootMessageId?: string
    userId?: string | null
  },
) => world.prisma.message.create({
  data: {
    content: 'And now check the pricing page',
    metadata: {
      ...(input.metadata ?? {}),
      ...(input.authorship === false ? {} : { authorship: PERSON_MESSAGE_AUTHORSHIP }),
    } as Prisma.InputJsonValue,
    role: input.role ?? 'user',
    threadId: world.threadId,
    ...(input.rootMessageId ? { rootMessageId: input.rootMessageId } : {}),
    ...(input.userId === null ? {} : { userId: input.userId ?? world.holderId }),
  },
})

export const createRun = (
  world: LeaseWorld,
  input: { continuationOfRunId?: string; restartOfRunId?: string; triggerMessageId: string },
) => world.prisma.run.create({
  data: { agentId: world.agentId, status: 'running', threadId: world.threadId, ...input },
})

export const jobFor = (
  world: LeaseWorld,
  input: {
    actorContext?: AuthorizedActionContext
    batchMessageIds?: string[]
    interactive?: boolean
    messageId: string
    /** Who pressed the Continue, card or approval behind a continuation. */
    resumedByUserId?: string
    runId: string
  },
): RunExecuteJobPayload => RunExecuteJobPayloadSchema.parse({
  actorContext: input.actorContext ?? world.contextFor(world.holderId),
  agentId: world.agentId,
  ...(input.batchMessageIds ? { batchMessageIds: input.batchMessageIds } : {}),
  interactive: input.interactive ?? true,
  messageId: input.messageId,
  ...(input.resumedByUserId ? { resumedByUserId: input.resumedByUserId } : {}),
  runId: input.runId,
  taskId: randomUUID(),
  threadId: world.threadId,
})

export const leaseRow = (world: LeaseWorld, id: string) =>
  world.prisma.executorConversationLease.findUniqueOrThrow({ where: { id } })

export const auditRows = (world: LeaseWorld, action: string) => world.prisma.auditLog.findMany({
  where: { action, organizationId: world.organizationId }, orderBy: { createdAt: 'asc' },
})
