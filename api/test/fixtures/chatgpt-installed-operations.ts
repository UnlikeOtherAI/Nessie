import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { AgentModelOptionSchema, ObservedLocalModelSchema, PersonalChatgptConnectIntentSchema,
  PersonalInferenceRunSnapshotSchema, POSTED_BY_RUN_METADATA_KEY } from '@nessie/schemas'
import { GoalBudgetStateSchema, rootInferenceInvocationId } from '@nessie/team-admin'
import { collectInstalledThreadStream, type InstalledThreadStream } from './chatgpt-installed-stream.js'
import { createInstalledNativeController } from './chatgpt-installed-native.js'
import { waitForInstalledFixture, type InstalledChatgptServer } from './chatgpt-installed-server.js'

const id = z.string().uuid(), timeout = z.number().int().min(100).max(120_000).optional()
const sourceChoice = { executorId: id, profileId: id, providerModelId: z.string().min(1).max(200), timeoutMs: timeout }
export const InstalledJourneyOperationSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('claim'), code: z.string().regex(/^[0-9]{8}$/),
    fingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/) }).strict(),
  z.object({ operation: z.literal('inventory'), ...sourceChoice }).strict(),
  z.object({ operation: z.literal('create'), ...sourceChoice }).strict(),
  z.object({ operation: z.literal('send'), agentId: id, content: z.string().min(1).max(16_000),
    clientMessageId: z.string().min(1).max(200).optional() }).strict(),
  z.object({ operation: z.literal('accepted'), messageId: id, timeoutMs: timeout }).strict(),
  z.object({ operation: z.literal('answer'), messageId: id, expectedAnswer: z.string().min(1).max(32_000),
    timeoutMs: timeout }).strict(),
  z.object({ operation: z.literal('unknown'), messageId: id, timeoutMs: timeout }).strict(),
  z.object({ operation: z.literal('disconnected'), executorId: id, profileId: id, timeoutMs: timeout }).strict(),
  z.object({ operation: z.literal('native-pair') }).strict(),
  z.object({ operation: z.literal('native-resume'), profileId: id.optional() }).strict(),
  z.object({ operation: z.literal('native-stop-daemon') }).strict(),
  z.object({ operation: z.literal('native-start') }).strict(),
  z.object({ operation: z.literal('native-status') }).strict(),
  z.object({ operation: z.literal('native-exited') }).strict(),
  z.object({ operation: z.literal('native-disconnect') }).strict(),
  z.object({ operation: z.literal('native-unpair') }).strict(),
  z.object({ operation: z.literal('status') }).strict(),
  z.object({ operation: z.literal('close') }).strict(),
])
export type InstalledJourneyOperation = z.infer<typeof InstalledJourneyOperationSchema>

/** Historical accounting belongs to the original Run's agent, not a nullable thread display agent. */
export const findInstalledOriginalMessage = (
  prisma: PrismaClient,
  scope: Pick<InstalledChatgptServer['publicScope'], 'ownerUserId' | 'organizationId' | 'teamId'>,
  messageId: string,
) => prisma.run.findFirst({ where: { triggerMessageId: messageId,
  triggerMessage: { userId: scope.ownerUserId, role: 'user' },
  thread: { channel: { organizationId: scope.organizationId, teamId: scope.teamId } },
  agent: { ownerUserId: scope.ownerUserId, visibility: 'private', systemManaged: false },
}, select: { triggerMessageId: true } })

export const createInstalledJourneyOperations = (server: InstalledChatgptServer) => {
  const { prisma, publicScope: scope } = server
  const native = createInstalledNativeController(server)
  const agents = new Map<string, string>(), messages = new Set<string>()
  const streams = new Map<string, InstalledThreadStream>()
  const observed = async (input: {
    executorId: string; profileId: string; providerModelId: string; timeoutMs?: number;
  }) => waitForInstalledFixture(async () => {
    const host = await prisma.localInferenceHost.findFirst({ where: { role: 'chatgpt',
      executorId: input.executorId, personalProfileId: input.profileId, personalTeamId: scope.teamId,
      organizationId: scope.organizationId, custodianUserId: scope.ownerUserId, revokedAt: null, pausedAt: null,
      inventoryObservedAt: { gt: new Date(Date.now() - 60_000) }, lastSeenAt: { gt: new Date(Date.now() - 60_000) },
    } })
    if (!host) return null
    const inventory = ObservedLocalModelSchema.array().safeParse(host.inventory)
    const model = inventory.success ? inventory.data.find(candidate => candidate.inferenceSource?.kind === 'chatgpt'
      && candidate.inferenceSource.profileId === input.profileId
      && candidate.providerModelId === input.providerModelId) : null
    if (!model) return null
    // Normal owner catalogue independently checks current principal/resource/team/cloud policy.
    const catalog = AgentModelOptionSchema.array().parse(await server.ownerRequest({ method: 'GET',
      url: '/api/agents/models?scope=private_create' }))
    const option = catalog.find(item => item.provider === 'executor/chatgpt' && item.localInferenceHostId === host.id
      && item.model === model.name && item.localManifestDigest === model.manifestDigest)
    return option ? { hostId: host.id, model } : null
  }, input.timeoutMs)
  const attemptsFor = async (messageId: string) => {
    if (!messages.has(messageId)) {
      // Explicit fixture resume may verify its original records, without
      // resetting a reservation or resending a message/provider request.
      const original = server.resumed && await findInstalledOriginalMessage(prisma, scope, messageId)
      if (!original) throw new Error('Message is outside this fixture namespace')
      messages.add(messageId)
    }
    const run = await prisma.run.findFirst({ where: { triggerMessageId: messageId,
      thread: { channel: { organizationId: scope.organizationId, teamId: scope.teamId } } },
      orderBy: { createdAt: 'asc' } })
    if (!run) return null
    const attempts = await prisma.localInferenceAttempt.findMany({ where: { runId: run.id },
      orderBy: { createdAt: 'asc' } })
    return { run, attempts }
  }
  const accounting = async (messageId: string, expected: 'confirmed' | 'unknown', timeoutMs?: number) =>
    waitForInstalledFixture(async () => {
      const current = await attemptsFor(messageId)
      if (!current || current.attempts.length === 0) return null
      if (expected === 'confirmed' && current.run.status !== 'completed') return null
      // Main + mandatory completion review are separately metered on this
      // fixture's same private source. A crashed main must have one attempt.
      assert.equal(current.attempts.length, expected === 'confirmed' ? 2 : 1)
      const pin = PersonalInferenceRunSnapshotSchema.parse(current.run.personalInferenceSnapshot)
      assert.equal(pin.personalAuthority.principal.ownerUserId, scope.ownerUserId)
      assert.equal(pin.personalAuthority.principal.teamId, scope.teamId)
      const root = await prisma.run.findUniqueOrThrow({ where: { id: pin.personalAuthority.rootRunId } })
      const reservations = GoalBudgetStateSchema.parse(root.goalBudgetState).reservations
      const ledger = await prisma.tokenLedgerEvent.findMany({ where: { runId: current.run.id } })
      let usageTokens = 0
      for (const attempt of current.attempts) {
        if (!attempt.acceptedAt || !attempt.resultDigest || !attempt.terminalAt) return null
        assert.equal(attempt.rootReservationRunId, pin.personalAuthority.rootRunId)
        assert.equal(attempt.rootReservationInvocationId, rootInferenceInvocationId(attempt.runId, attempt.invocationId))
        const reservation = reservations.find(item => item.invocationId === attempt.rootReservationInvocationId)
        if (!reservation || reservation.state !== expected) return null
        if (expected === 'confirmed') {
          const event = ledger.find(item => item.inferenceInvocationId === attempt.invocationId)
          if (!event) return null
          assert.equal(reservation.calls, 1)
          assert.ok(event.inputTokens !== null && event.outputTokens !== null)
          assert.equal(reservation.tokens, event.inputTokens! + event.outputTokens!)
          usageTokens += reservation.tokens!
        }
      }
      if (expected === 'confirmed') assert.equal(ledger.length, current.attempts.length)
      for (const event of ledger) {
        assert.equal(event.billingSource, 'personal_plan')
        assert.equal(event.provider, 'executor/chatgpt')
        const metadata = z.object({ nessieInferenceFee: z.literal(0) }).parse(event.metadata)
        assert.equal(metadata.nessieInferenceFee, 0)
        assert.equal(event.localInferenceHostId, pin.hostId)
        assert.equal(event.localInferenceBindingId, pin.bindingId)
        assert.ok(event.estimatedCostAmount === null || event.estimatedCostAmount.isZero())
      }
      if (expected === 'unknown') {
        // A signed original error receipt has an audit row with absent usage.
        // Unknown must never be transformed into measured zero or a new invocation.
        assert.equal(ledger.length, 1)
        const event = ledger[0]!
        assert.equal(event.inferenceInvocationId, current.attempts[0]!.invocationId)
        for (const value of [event.inputTokens, event.outputTokens, event.cachedInputTokens,
          event.cachedOutputTokens, event.cacheReadTokens, event.cacheWriteTokens, event.totalTokens,
          event.providerCostAmount, event.estimatedCostAmount]) assert.equal(value, null)
      }
      server.assertNoDeploymentCalls()
      return { ...current, attempt: current.attempts[0]!, reservationState: expected, usageTokens, ledger }
    }, timeoutMs)
  const run = async (input: InstalledJourneyOperation): Promise<unknown> => {
    if (input.operation === 'native-pair') return native.pair()
    if (input.operation === 'native-resume') return native.resume(input.profileId)
    if (input.operation === 'native-stop-daemon') return native.stopDaemon()
    if (input.operation === 'native-start') return native.start()
    if (input.operation === 'native-status') return native.status()
    if (input.operation === 'native-exited') return native.exited()
    if (input.operation === 'native-disconnect') return native.disconnect()
    if (input.operation === 'native-unpair') return native.unpair()
    if (input.operation === 'claim') {
      const result = z.object({ executorId: id }).parse(await server.ownerRequest({ method: 'POST',
        url: '/api/executor-pairing/claim', payload: { code: input.code, fingerprint: input.fingerprint,
          label: 'Installed Linux fixture', teamId: scope.teamId,
          scope: { kind: 'private', organizationId: scope.organizationId } } }))
      return { executorId: result.executorId, intent: PersonalChatgptConnectIntentSchema.parse({ version: 1,
        kind: 'personal-chatgpt-connect', apiOrigin: scope.apiOrigin, executorId: result.executorId,
        organizationId: scope.organizationId, teamId: scope.teamId }) }
    }
    if (input.operation === 'inventory') {
      const value = await observed(input)
      return { hostId: value.hostId, modelName: value.model.name, manifestDigest: value.model.manifestDigest,
        inferenceSource: value.model.inferenceSource }
    }
    if (input.operation === 'create') {
      const selected = await observed(input)
      const result = z.object({ id, homeChannelId: id, localInferenceBindingId: id }).parse(
        await server.ownerRequest({ method: 'POST', url: '/api/agents', payload: {
          name: `Installed private companion ${randomUUID().slice(0, 8)}`, visibility: 'private', effort: 'low',
          systemPrompt: 'Answer the private owner request directly using the requested language.',
          speakingStyle: 'Use a short complete answer.', executorModelSelection: {
            hostId: selected.hostId, modelName: selected.model.name, manifestDigest: selected.model.manifestDigest,
          },
        } }))
      const thread = await prisma.thread.findFirstOrThrow({ where: { channelId: result.homeChannelId } })
      const core = await prisma.agentCoreDocument.findMany({ where: { agentId: result.id },
        include: { page: { include: { versions: true } } } })
      assert.equal(core.length, 2)
      for (const document of core) assert.ok(document.page.versions.every(version =>
        version.embeddingSource === 'omitted_private_source'))
      server.assertNoDeploymentCalls()
      agents.set(result.id, thread.id)
      return { agentId: result.id, threadId: thread.id, bindingId: result.localInferenceBindingId,
        hostId: selected.hostId }
    }
    if (input.operation === 'send') {
      const threadId = agents.get(input.agentId)
      if (!threadId) throw new Error('Agent is outside this fixture namespace')
      if (!streams.has(threadId)) streams.set(threadId, await collectInstalledThreadStream(server, threadId))
      const result = z.object({ message: z.object({ id }) }).parse(await server.ownerRequest({ method: 'POST',
        url: `/api/threads/${threadId}/messages`, payload: { content: input.content,
          clientMessageId: input.clientMessageId ?? randomUUID(),
          agentMentions: [{ type: 'agent', agentId: input.agentId }] } }))
      messages.add(result.message.id)
      return { messageId: result.message.id, threadId }
    }
    if (input.operation === 'accepted') {
      const value = await waitForInstalledFixture(async () => {
        const current = await attemptsFor(input.messageId), attempt = current?.attempts.find(item => item.acceptedAt)
        return attempt ? { runId: attempt.runId, attemptId: attempt.id,
          originalReservationRunId: attempt.rootReservationRunId,
          originalReservationInvocationId: attempt.rootReservationInvocationId } : null
      }, input.timeoutMs)
      return value
    }
    if (input.operation === 'answer' || input.operation === 'unknown') {
      const result = await accounting(input.messageId, input.operation === 'answer' ? 'confirmed' : 'unknown',
        input.timeoutMs)
      if (input.operation === 'answer') {
        assert.equal(result.run.status, 'completed')
        const answer = await prisma.message.findFirstOrThrow({ where: { threadId: result.run.threadId,
          role: 'assistant',
          metadata: { path: [POSTED_BY_RUN_METADATA_KEY], equals: result.run.id },
          agentId: result.run.agentId, deletedAt: null }, orderBy: { createdAt: 'desc' } })
        assert.equal(answer.content, input.expectedAnswer)
        const stream = streams.get(result.run.threadId)
        assert.ok(stream)
        stream.assertHealthy()
        assert.equal(stream.output.get(result.run.id), input.expectedAnswer)
      }
      return { runId: result.run.id, attemptId: result.attempt.id, reservationState: result.reservationState,
        originalReservationInvocationId: result.attempt.rootReservationInvocationId,
        usageTokens: input.operation === 'unknown' ? null : result.usageTokens, inferenceFee: 0,
        deploymentCalls: server.deploymentCalls(),
        streamed: input.operation === 'answer', resultDigest: result.attempt.resultDigest }
    }
    if (input.operation === 'disconnected') return waitForInstalledFixture(async () => {
      const host = await prisma.localInferenceHost.findFirst({ where: { executorId: input.executorId,
        personalProfileId: input.profileId, organizationId: scope.organizationId, personalTeamId: scope.teamId,
        custodianUserId: scope.ownerUserId, role: 'chatgpt', revokedAt: { not: null } } })
      return host ? { hostId: host.id, disconnected: true } : null
    }, input.timeoutMs)
    if (input.operation === 'status') {
      // Observation reports failed evidence too; answer/unknown enforce zero wire calls.
      const attempts = await prisma.localInferenceAttempt.findMany({ where: { organizationId: scope.organizationId },
        select: { id: true, runId: true, hostId: true, state: true, acceptedAt: true,
          personalTransportReleasedAt: true, personalProviderTerminatedAt: true } })
      return { fixtureId: server.fixtureId, deploymentCalls: server.deploymentCalls(), wireCalls: server.wireCalls(), attempts }
    }
    native.assertDrained()
    for (const stream of streams.values()) await stream.close()
    await server.close()
    return { closed: true, evidencePreserved: true }
  }
  return { run }
}
