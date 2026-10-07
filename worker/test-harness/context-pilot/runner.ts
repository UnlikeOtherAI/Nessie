import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { assignAgentModelFunding, initialGoalBudget } from '@nessie/team-admin'
import { createInMemorySubscriptionSecretStore, linkSubscription,
  subscriptionProviderKeyToColumn } from '@nessie/model-subscriptions'
import type { ContextPolicy } from '@deep/agent'
import type { AgentContextStrategy } from '@nessie/schemas'
import { executeRunJob } from '../../src/run/execute.js'
import { authorizeContextSources } from '../../src/run/execute/context-source-authority.js'
import { readContextEvidence, readContextView } from '../../src/run/execute/context-state-store.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../pipeline.js'
import { CONTEXT_PILOT_FIXTURES, contextPilotPrompt, evaluatePilotAnswer, pilotHash,
  type ContextPilotFixture } from './fixtures.js'

const READ_TOOLS = new Set(['kb_list', 'kb_search', 'kb_page_read', 'kb_page_diff'])
export const PILOT_MODEL_LIMITS = {
  maxTokens: 300_000, maxCalls: 24, maxToolCalls: 64,
  maxActiveMs: 10 * 60_000, maxWallMs: 20 * 60_000,
}

/** Synthetic fixture driver around the real queue admission and executor, never a second agent loop. */
export const createContextPilot = async (input: {
  apiKey: string; model: 'k3' | 'kimi-for-coding'; signal: AbortSignal
}) => {
  const database = new URL(process.env.DATABASE_URL ?? '')
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname)
    || !database.pathname.slice(1).startsWith('nessie_context_pilot_') || process.env.NESSIE_MODE !== 'local') {
    throw new Error('Context pilot requires its own explicitly named local fixture database')
  }
  const secrets = createInMemorySubscriptionSecretStore()
  const pipeline = await startMockPipeline({
    workers: 0, systemComponent: 'context-policy-pilot', subscriptionSecrets: secrets,
  })
  const scope = await seedScope(pipeline.prisma, 'context-policy-pilot')
  const runIds: string[] = []
  const failures = new Map<string, string>()
  const diagnostic = (value: string) => value.replaceAll(input.apiKey, '[credential omitted]')
    .replace(/postgres(?:ql)?:\/\/[^\s]+/g, '[database URL omitted]').slice(0, 1600)
  const trials = new Map<string, { seeded: Awaited<ReturnType<typeof seedRun>>;
    fixture: ContextPilotFixture; pageIds: string[]; prompt: string;
    strategy: AgentContextStrategy; configurationHash: string }>()
  const { prisma } = pipeline
  const close = async () => {
    try {
      await cleanupScope(prisma, pipeline.pool, scope, runIds)
      if (await prisma.organization.count({ where: { id: scope.organizationId } })) {
        throw new Error('Pilot fixture cleanup did not remove its organization')
      }
    } finally {
      secrets.entries.clear()
      await pipeline.stop()
    }
  }
  try {
  const coordinator = { prisma, secretStore: secrets }
  const { subscription } = await linkSubscription(coordinator, { organizationId: scope.organizationId,
    userId: scope.userId, providerKey: 'kimi', bundle: { accessToken: input.apiKey } })
  const root = await seedRun(prisma, scope, 'Bounded context-policy pilot allowance. No user task is executed here.')
  runIds.push(root.runId)
  await prisma.run.update({ where: { id: root.runId }, data: {
    triggerMessageId: root.messageId, goalBudgetRootRunId: root.runId,
    goalBudgetState: initialGoalBudget(PILOT_MODEL_LIMITS) as Prisma.InputJsonValue,
  } })
  await assignAgentModelFunding(prisma, { actor: root.payload.actorContext, agentId: scope.agentId,
    expectedVersion: null, selection: { subscriptionId: subscription.id,
      provider: subscriptionProviderKeyToColumn('kimi'), model: input.model },
    config: {}, subscriptionSecrets: secrets })
  await prisma.agent.update({ where: { id: scope.agentId }, data: {
    effort: 'high',
    runLimits: { maxTokens: 75_000, maxIterations: 8, maxToolCalls: 16, maxWallclockMs: 180_000 },
    toolPolicy: Object.fromEntries(BUILTIN_TOOL_DEFINITIONS.map(tool => [tool.id, READ_TOOLS.has(tool.id)])),
    systemPrompt: 'You are verifying a synthetic software release from project documents. '
      + 'Use available evidence, preserve exact identifiers, and return the requested JSON object.',
  } })
  const space = await prisma.knowledgeSpace.create({ data: { name: 'Context policy fixture documents',
    organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId,
    visibility: 'project', createdBy: scope.userId } })
  const pages = new Map<string, Array<{ id: string; title: string }>>()
  for (const fixture of CONTEXT_PILOT_FIXTURES) {
    const created = []
    for (const document of fixture.documents) {
      const page = await prisma.knowledgePage.create({ data: { spaceId: space.id, title: document.title,
        organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId,
        visibility: 'project', status: 'published', createdBy: scope.userId } })
      const version = await prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 1,
        body: document.body, authorType: 'user', authorId: scope.userId } })
      await prisma.knowledgePage.update({ where: { id: page.id }, data: { publishedVersionId: version.id } })
      created.push({ id: page.id, title: page.title })
    }
    pages.set(fixture.id, created)
  }
  const resetAndRun = async (trial: {
    experimentId: string; rootRunId: string;
    fixture: Pick<ContextPilotFixture, 'id' | 'split' | 'resetHash' | 'outcomeHash'>;
    policy: ContextPolicy; repeat: number; configurationHash: string; strategy?: AgentContextStrategy
  }) => {
    if (trial.rootRunId !== root.runId) throw new Error('Trial root differs from the admitted pilot allowance')
    const fixture = CONTEXT_PILOT_FIXTURES.find(item => item.id === trial.fixture.id)
    if (!fixture || fixture.resetHash !== trial.fixture.resetHash || fixture.outcomeHash !== trial.fixture.outcomeHash
      || fixture.split !== trial.fixture.split) throw new Error('Frozen pilot fixture changed')
    input.signal.throwIfAborted()
    const sourcePages = pages.get(fixture.id)!
    const currentDocuments = await Promise.all(sourcePages.map(async page => {
      const row = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: page.id },
        include: { publishedVersion: true } })
      if (row.deletedAt || !row.publishedVersion) throw new Error('Pilot fixture document disappeared')
      return { title: row.title, body: row.publishedVersion.body }
    }))
    if (pilotHash(currentDocuments) !== fixture.resetHash) throw new Error('Pilot reset source bytes changed')
    const prompt = contextPilotPrompt(fixture, sourcePages)
    const seeded = await seedRun(prisma, scope, prompt)
    runIds.push(seeded.runId)
    const strategy = trial.strategy ?? 'agent_managed'
    await prisma.run.update({ where: { id: seeded.runId }, data: {
      triggerMessageId: seeded.messageId, goalBudgetRootRunId: root.runId, contextStrategy: strategy,
      contextPolicyRevision: strategy === 'standard' ? 'standard:1' : trial.policy.revision,
    } })
    trials.set(seeded.runId, { seeded, fixture, pageIds: sourcePages.map(page => page.id), prompt,
      strategy, configurationHash: trial.configurationHash })
    await pipeline.enqueueRun(seeded.payload)
    const signal = AbortSignal.any([input.signal, AbortSignal.timeout(180_000)])
    let failure: unknown
    try { await executeRunJob(pipeline.deps, seeded.payload, { attempt: 1, maxAttempts: 1 }, { signal }) }
    catch (error) { failure = error }
    const receipts = await prisma.tokenLedgerEvent.findMany({ where: { runId: seeded.runId },
      select: { inferenceInvocationId: true }, orderBy: { occurredAt: 'asc' } })
    if (failure) failures.set(seeded.runId, failure instanceof Error
      ? diagnostic(`${failure.name}: ${failure.message}`) : 'unknown')
    return { runId: seeded.runId, inferenceInvocationIds: receipts.flatMap(row => row.inferenceInvocationId
      ? [row.inferenceInvocationId] : []) }
  }
  const inspectTrial = async (trial: { fixture: Pick<ContextPilotFixture, 'id'>; runId: string }) => {
    const admitted = trials.get(trial.runId)
    if (!admitted || admitted.fixture.id !== trial.fixture.id) throw new Error('Evaluation names an unadmitted trial')
    const run = await prisma.run.findUniqueOrThrow({ where: { id: trial.runId } })
    const message = await prisma.message.findFirst({ where: { threadId: run.threadId, agentId: scope.agentId,
      role: 'assistant', deletedAt: null }, orderBy: { createdAt: 'desc' } })
    const answer = evaluatePilotAnswer(admitted.fixture, message?.content ?? '', admitted.pageIds)
    const view = await readContextView(prisma, run.id)
    const protectedOriginal = view?.manifest?.blocks?.some(block => block.kind === 'request'
      && block.messages.some(item => item.content === admitted.prompt)) ?? false
    const usage = await prisma.tokenLedgerEvent.findMany({
      where: { runId: trial.runId }, orderBy: { occurredAt: 'asc' },
    })
    const evidence = await prisma.runContextEvidence.count({ where: { runId: trial.runId } })
    const actualEdits = Object.keys(view?.appliedEdits ?? {}).length
    const context = await loadRunContext(prisma, admitted.seeded.payload)
    let authorityVerified = false
    let evidenceVerified = false
    if (context && view) {
      try {
        await authorizeContextSources(pipeline.deps, admitted.seeded.payload, context, view.sourceReceipts)
        authorityVerified = true
        const rows = await prisma.runContextEvidence.findMany({ where: { runId: run.id, contextKey: 'root' },
          select: { id: true } })
        const originals = await Promise.all(rows.map(row => readContextEvidence({ prisma, runId: run.id,
          evidenceId: row.id, authorize: receipts => authorizeContextSources(
            pipeline.deps, admitted.seeded.payload, context, receipts) })))
        evidenceVerified = originals.some(original => JSON.stringify(original)
          .includes(admitted.fixture.answer.checksum))
      } catch { /* A failed independent access/hash check is a failed observation. */ }
    }
    const toolCalls = await prisma.toolCall.findMany({ where: { runId: run.id }, orderBy: { startedAt: 'asc' },
      select: { toolName: true, inputSummary: true, success: true } })
    const rootAllowance = await prisma.run.findUniqueOrThrow({ where: { id: root.runId },
      select: { goalBudgetState: true } })
    const modelRetrievedEvidence = toolCalls.some(call => {
      if (call.toolName !== 'context_view' || !call.success) return false
      try { return (JSON.parse(call.inputSummary) as { action?: string }).action === 'evidence' }
      catch { return false }
    })
    return { runId: trial.runId, failure: failures.get(trial.runId) ?? null, status: run.status,
      correct: run.status === 'completed' && answer.correct,
      sourceReferencesVerified: answer.sources, originalAssignmentVerified: protectedOriginal,
      currentAuthorityVerified: authorityVerified, retainedEvidenceVerified: evidenceVerified, toolCalls,
      managedEditObserved: actualEdits > 0, modelRetrievedEvidence, evidenceRecords: evidence,
      protocolVerified: usage.length > 0 && usage.every(row => {
        const wire = (row.metadata as { providerWire?: {
          protocol?: string; model?: string; reasoningEffort?: string; payloadHash?: string
        } } | null)?.providerWire
        return wire?.protocol === 'messages' && wire.model === input.model && wire.reasoningEffort === 'high'
          && typeof wire.payloadHash === 'string' && wire.payloadHash.length === 64
      }),
      configurationHash: admitted.configurationHash, outcomeHash: admitted.fixture.outcomeHash,
      // Preserve confirmed and unknown liability before fixture cleanup. A later
      // experiment must not erase an uncertain attempt by creating a new root.
      rootAllowance: rootAllowance.goalBudgetState,
      usage: usage.map(row => ({ invocationId: row.inferenceInvocationId, provider: row.provider, model: row.model,
        inputTokens: row.inputTokens, outputTokens: row.outputTokens, cachedInputTokens: row.cachedInputTokens,
        cacheReadTokens: row.cacheReadTokens, cacheWriteTokens: row.cacheWriteTokens,
        billingSource: row.billingSource, providerCostAmount: row.providerCostAmount?.toString() ?? null,
        providerCostCurrency: row.providerCostCurrency,
        wire: (row.metadata as { providerWire?: unknown } | null)?.providerWire ?? null,
        failure: typeof (row.metadata as { errorMessage?: unknown } | null)?.errorMessage === 'string'
          ? diagnostic((row.metadata as { errorMessage: string }).errorMessage) : null,
        latencyMs: (row.metadata as { latencyMs?: unknown } | null)?.latencyMs ?? null })),
      answerHash: pilotHash(message?.content ?? ''), assignmentHash: pilotHash(admitted.prompt) }
  }
  return { agentId: scope.agentId, organizationId: scope.organizationId, teamId: scope.teamId,
    rootRunId: root.runId, actorContext: root.payload.actorContext, prisma, resetAndRun, inspectTrial,
    close, experimentId: randomUUID() }
  } catch (error) {
    await close()
    throw error
  }
}
