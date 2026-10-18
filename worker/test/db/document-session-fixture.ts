import { captureRunAuthorityOrigin } from '@nessie/db'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { attributionFromActorContext, KB_DOCUMENT_COMPOSE_TOOL_ID, type PgRealtimeTransport } from '@nessie/runtime'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { createDocumentStreamRecorder } from '../../src/run/execute/document-stream.js'
import { fileServiceFor } from '../../src/run/file-service.js'
import { createWorkerKnowledgeProvider } from '../../src/run/pa-tools/knowledge-provider.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

type Fixture = {
  actorContext: RunExecuteJobPayload['actorContext']
  agentId: string
  channelId: string
  organizationId: string
  prisma: PrismaClient
  projectId: string
  realtimeTransport: PgRealtimeTransport
  runId: string
  spaceId: string
  teamId: string
  threadId: string
  userId: string
}

/** A no-op transport: none of these assertions is about what was published. */
const silentTransport = {
  publishSse: async () => undefined as never,
  publishSseEphemeral: async () => undefined as never,
} as unknown as PgRealtimeTransport

export const seed = async (prisma: PrismaClient): Promise<Fixture> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Claim author', email: `doc-claim-${suffix}@example.com` },
  })
  const organization = await prisma.organization.create({ data: { name: `doc-claim-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'member', userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'member' } })
  const channel = await prisma.channel.create({
    data: {
      label: `channel-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      slug: `claim-${suffix.slice(0, 8)}`,
      teamId: team.id,
      type: 'standard',
      visibility: 'public',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({
    data: {
      name: `agent-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
    },
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const run = await prisma.run.create({
    data: { agentId: agent.id, status: 'running', threadId: thread.id },
  })
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: agent.id,
      name: `space-${suffix}`,
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      visibility: 'private',
    },
  })
  await prisma.knowledgeSpaceMember.create({
    data: { organizationId: organization.id, spaceId: space.id, userId: user.id },
  })

  const actorContext = await prepareLocalFixtureActor(prisma, {
      actionContext: {
        effectiveUserId: user.id,
        requestId: `doc-claim-${suffix}`,
        teamId: team.id,
      },
      actor: { actorId: user.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
    } as unknown as RunExecuteJobPayload['actorContext'])
  await captureRunAuthorityOrigin(prisma, run.id, actorContext)

  return {
    actorContext,
    agentId: agent.id,
    channelId: channel.id,
    organizationId: organization.id,
    prisma,
    projectId: project.id,
    realtimeTransport: silentTransport,
    runId: run.id,
    spaceId: space.id,
    teamId: team.id,
    threadId: thread.id,
    userId: user.id,
  }
}

export const cleanup = async (fixture: Fixture): Promise<void> => {
  const { prisma } = fixture
  const files = fileServiceFor(prisma)
  const attachments = await prisma.attachment.findMany({
    select: { id: true },
    where: { organizationId: fixture.organizationId },
  })
  for (const attachment of attachments) {
    await files
      .delete(
        attachment.id,
        fixture.organizationId,
        attributionFromActorContext(fixture.actorContext),
      )
      .catch(() => undefined)
  }
  await prisma.run.deleteMany({ where: { threadId: fixture.threadId } })
  await prisma.thread.deleteMany({ where: { channelId: fixture.channelId } })
  await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
  await prisma.user.deleteMany({ where: { id: fixture.userId } })
}

/** Stamp the run with an executor claim, the way `claimRunForExecution` does. */
export const holdRun = async (fixture: Fixture, token: string): Promise<void> => {
  await fixture.prisma.$executeRawUnsafe(
    `UPDATE runs SET executor_token = $2::uuid, executor_heartbeat_at = now() WHERE id = $1::uuid`,
    fixture.runId,
    token,
  )
}

export const contextFor = (
  fixture: Fixture,
  documentStream: BuiltinToolRuntimeContext['documentStream'],
  toolCallId: string,
): BuiltinToolRuntimeContext => ({
  actorContext: fixture.actorContext,
  agentId: fixture.agentId,
  agentKind: 'shared',
  channel: {
    id: fixture.channelId,
    organizationId: fixture.organizationId,
    systemChannelType: null,
  },
  documentStream,
  ledgerIdentity: null,
  prisma: fixture.prisma,
  realtimeTransport: fixture.realtimeTransport,
  run: {
    id: fixture.runId,
    messageId: randomUUID(),
    originatingUserId: fixture.userId,
    threadId: fixture.threadId,
  },
  toolCallId,
})

/**
 * A client that hands every session write out as a promise.
 *
 * The recorder's own terminaliser is fire-and-forget by design — `beginInvocation`
 * is called from the provider's synchronous chunk callback and cannot await a
 * database round trip — so a test that read the row straight afterwards would be
 * asserting on a race rather than on the fence. Collecting the statements lets
 * the assertion wait for the write to have actually happened.
 */
const trackingClient = (
  prisma: PrismaClient,
  writes: Promise<unknown>[],
): PrismaClient => ({
  knowledgePage: prisma.knowledgePage,
  knowledgeSpace: prisma.knowledgeSpace,
  runDocumentChunk: prisma.runDocumentChunk,
  runDocumentSession: {
    create: prisma.runDocumentSession.create.bind(prisma.runDocumentSession),
    findUnique: prisma.runDocumentSession.findUnique.bind(prisma.runDocumentSession),
    updateMany: (args: Parameters<PrismaClient['runDocumentSession']['updateMany']>[0]) => {
      const write = prisma.runDocumentSession.updateMany(args)
      writes.push(write.catch(() => undefined))
      return write
    },
  },
  $transaction: prisma.$transaction.bind(prisma),
} as unknown as PrismaClient)

/** A real recorder holding `token`, already streaming one compose call. */
export const composeRecorder = (
  fixture: Fixture,
  input: {
    markdown: string
    title: string
    token: string | null
    toolCallId: string
    writes?: Promise<unknown>[]
  },
): ReturnType<typeof createDocumentStreamRecorder> => {
  const recorder = createDocumentStreamRecorder({
    claimToken: () => input.token,
    getRestrictionBasis: () => [],
    isRestricted: () => false,
    persistRestrictionBasis: async () => undefined,
    prisma: input.writes
      ? trackingClient(fixture.prisma, input.writes)
      : fixture.prisma,
    realtimeTransport: fixture.realtimeTransport,
    run: {
      agentId: fixture.agentId,
      id: fixture.runId,
      organizationId: fixture.organizationId,
      threadId: fixture.threadId,
    },
  })
  const invocationId = randomUUID()
  recorder.beginInvocation(invocationId)
  recorder.handleToolCallDelta({
    id: input.toolCallId,
    index: 0,
    invocationId,
    text: JSON.stringify({
      markdown: input.markdown,
      spaceId: fixture.spaceId,
      title: input.title,
    }),
    toolName: KB_DOCUMENT_COMPOSE_TOOL_ID,
  })
  return recorder
}

export const sessionFor = (fixture: Fixture, toolCallId: string) =>
  fixture.prisma.runDocumentSession.findFirstOrThrow({
    where: { runId: fixture.runId, toolCallId },
  })

/**
 * A knowledge provider that runs `interrupt` in the middle of the save, after
 * the page (or version) exists and before the tool writes the session row. That
 * gap is the whole subject: it is the only moment at which a document can be
 * real and its session record not yet written.
 */
export const interruptingProvider = (
  context: BuiltinToolRuntimeContext,
  hook: { at: 'addFileVersion' | 'createPage'; interrupt: () => Promise<void> },
): KnowledgeProvider => {
  const provider = createWorkerKnowledgeProvider(context)
  return {
    ...provider,
    addFileVersion: async (input) => {
      const version = await provider.addFileVersion(input)
      if (hook.at === 'addFileVersion') await hook.interrupt()
      return version
    },
    createPage: async (input) => {
      const page = await provider.createPage(input)
      if (hook.at === 'createPage') await hook.interrupt()
      return page
    },
  }
}
