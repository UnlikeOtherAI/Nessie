import { createRememberLearningClient, resolveLearningCohort,
  loadRememberSource, rememberActorIdentity,
  type RememberClientDependencies } from '@nessie/memory'
import { BindingSchema, RememberLearningError, type RememberLearningClient, type LearningOutput,
  type MemoryDescriptor, requestHash } from '@remember-ninja/learning'
import { completeLedgerAttribution, type ProviderMessage } from '@nessie/runtime'
import { AuthorizedActionContextSchema, parseAgentId, type RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import { estimateTokens } from '../context-management.js'
import { selectLearningDescriptors } from '../learning-descriptor-selection.js'
import { createMemoryUtilityInference } from '../memory-inference.js'
import { resolveLearningRecallScopes } from './learning-recall-scopes.js'

const GUIDANCE_MARKER = '[Version-pinned learned guidance]\n'
const BUDGET = 4_000

type Materialised = Extract<LearningOutput<'materialise'>, { status: 'materialised' }>
export class LearningGuidanceWithdrawnError extends Error {
  readonly code = 'learned_guidance_withdrawn'
  constructor(readonly revisionId: string, readonly reason: string) {
    super('Previously loaded learned guidance is no longer authorized or eligible. Start a fresh task context.')
  }
}

/** Ephemeral canonical bytes. Only exact IDs/hashes and use metadata survive in Nessie. */
export class LearningRunGuidance {
  private bundles: Materialised[] = []
  private injected = new Set<string>()
  constructor(
    private readonly deps: ExecutionDependencies,
    private readonly context: RunContext,
    private readonly client: RememberLearningClient,
    private readonly payload: RunExecuteJobPayload,
    private readonly loadSource: typeof loadRememberSource = loadRememberSource,
    private readonly selectOverride?: (query: string, descriptors: MemoryDescriptor[]) => Promise<MemoryDescriptor[]>,
  ) {}

  private async use(bundle: Materialised, kind: 'retrieved' | 'injected' | 'withdrawn', reason: string | null = null) {
    await this.client.call('use', {
      eventId: `${this.context.run.id}:${bundle.revision.revisionId}:${kind}`,
      revisionId: bundle.revision.revisionId, runId: this.context.run.id,
      kind, bundleHash: bundle.revision.bundleHash, mode: 'production',
      sourceSpans: kind === 'injected' ? [...new Map([bundle.revision, ...bundle.dependencies].map(revision => ({
        kind: 'memory_revision' as const, id: revision.revisionId, rootId: revision.revisionId,
        revision: revision.canonicalHash, epoch: 0,
      })).map(source => [requestHash(source), source])).values()] : [],
      toolCallIds: [], outcome: null, interventions: 0, elapsedMs: 0,
      contextTokens: bundle.estimatedTokens, cost: 0, reason,
    })
  }

  async load(query: string): Promise<void> {
    const pins = await this.deps.prisma.learningRunMemory.findMany({
      where: { runId: this.context.run.id }, orderBy: { createdAt: 'asc' },
    })
    if (pins.some((pin) => pin.state === 'withdrawn')) {
      throw new LearningGuidanceWithdrawnError(pins.find((pin) => pin.state === 'withdrawn')!.revisionId, 'withdrawn')
    }
    const scopes = await resolveLearningRecallScopes(this.deps.prisma, { actorContext: this.payload.actorContext,
      agentId: this.context.agent.id, threadId: this.context.run.threadId })
    const descriptors: MemoryDescriptor[] = []
    if (!pins.length) {
      for (const scope of scopes) {
        const result = await this.client.call('discover', {
          query: query.slice(0, 2_000), limit: 10, mode: 'production', scope,
        })
        descriptors.push(...result.descriptors.filter(descriptor => descriptor.cohort.scope === scope))
      }
    }
    const candidates = pins.length ? pins.map((pin) => ({ revisionId: pin.revisionId, bundleHash: pin.bundleHash }))
      : await this.selectRelevant(query, descriptors)
    await this.loadCandidates(candidates, pins.length > 0)
  }

  private async selectRelevant(query: string, descriptors: MemoryDescriptor[]): Promise<MemoryDescriptor[]> {
    if (!descriptors.length) return []
    if (this.selectOverride) return this.selectOverride(query, descriptors)
    const { actor, identity, userId, teamId } = rememberActorIdentity(this.payload.actorContext)
    const attribution = completeLedgerAttribution({ actorType: 'system', actorId: userId,
      organizationId: actor.tenant.organizationId, userId, teamId, agentId: null, runId: null, agentKind: 'system',
      requestId: `learning-recall:${this.context.run.id}`, systemComponent: 'memory-consolidation',
      threadId: this.context.run.threadId, channelId: this.context.channel.id,
      projectId: actor.tenant.projectId, uoaIdentity: identity, toolCallId: `${this.context.run.id}:select-memory` })
    const actorContext = AuthorizedActionContextSchema.parse({ ...actor,
      actor: { actorType: 'agent', actorId: attribution.agentId },
      actionContext: { ...actor.actionContext, agentId: parseAgentId(attribution.agentId),
        requestId: attribution.requestId, effectiveUserId: userId } })
    return selectLearningDescriptors({ query, descriptors, attribution, decisionClient: this.deps.decisionClient,
      infer: createMemoryUtilityInference(this.deps, { attribution, actorContext }) })
  }

  private async loadCandidates(candidates: readonly { revisionId: string; bundleHash: string }[], required: boolean) {
    let remaining = BUDGET - this.bundles.reduce((sum, bundle) => sum + bundle.estimatedTokens, 0)
    for (const candidate of candidates) {
      if (this.bundles.some(bundle => bundle.revision.revisionId === candidate.revisionId)) continue
      const result = await this.client.call('materialise', {
        revisionId: candidate.revisionId, maxTokens: remaining, mode: 'production',
      })
      if (result.status !== 'materialised') {
        if (required) throw new LearningGuidanceWithdrawnError(candidate.revisionId, result.reason)
        continue
      }
      if (result.revision.bundleHash !== candidate.bundleHash || result.estimatedTokens > remaining) {
        throw new LearningGuidanceWithdrawnError(candidate.revisionId, 'bundle_mismatch')
      }
      await this.admitSourceLineage(result)
      this.bundles.push(result)
      remaining -= result.estimatedTokens
      await this.use(result, 'retrieved')
      await this.deps.prisma.learningRunMemory.upsert({
        where: { runId_revisionId: { runId: this.context.run.id, revisionId: candidate.revisionId } },
        create: { organizationId: this.context.channel.organizationId, runId: this.context.run.id,
          revisionId: candidate.revisionId, bundleHash: candidate.bundleHash,
          contextTokens: result.estimatedTokens, state: 'selected' },
        update: {},
      })
    }
  }

  /** A resumed note can derive from withdrawn instructions even if it has no memory title. */
  async inheritCheckpoint(checkpointId: string): Promise<void> {
    const checkpoint = await this.deps.prisma.runCheckpoint.findFirstOrThrow({
      where: { id: checkpointId, organizationId: this.context.channel.organizationId }, select: { runId: true },
    })
    const pins = await this.deps.prisma.learningRunMemory.findMany({ where: { runId: checkpoint.runId } })
    const withdrawn = pins.find(pin => pin.state === 'withdrawn')
    if (withdrawn) throw new LearningGuidanceWithdrawnError(withdrawn.revisionId, 'withdrawn_checkpoint')
    await this.loadCandidates(pins, true)
    await this.assertEligible()
  }

  private async admitSourceLineage(bundle: Materialised): Promise<void> {
    const { actor, userId, identity, teamId } = rememberActorIdentity(this.payload.actorContext)
    const binding = BindingSchema.parse({ subject: identity.subject, organizationId: identity.organizationId,
      teamId: identity.teamId, tokenVersion: identity.tokenVersion, localOrganizationId: actor.tenant.organizationId,
      localTeamId: teamId, agentId: this.context.agent.id, requestId: actor.actionContext.requestId,
      runId: this.context.run.id, destinationId: this.context.run.threadId,
      operation: 'memory.read', bodyHash: bundle.revision.bundleHash, grantId: this.context.run.id })
    for (const graph of bundle.sourceGraph) {
      if (graph.cohort.scope === 'personal') this.context.consumedSources.add({ scopeType: 'user', scopeId: userId })
      for (const source of graph.sources) {
        const content = await this.loadSource(this.deps.prisma, source, binding, actor)
        if (!content) throw new LearningGuidanceWithdrawnError(bundle.revision.revisionId, 'source_unavailable')
        this.context.consumedSources.addAll(content.basis)
        if (content.publicChannel && content.channelId !== this.context.channel.id) {
          this.context.consumedSources.addOrganizationWideRead(actor.tenant.organizationId)
        }
        for (const privateSource of content.disclosureSources) {
          this.context.consumedSources.addPrivateConversationSource(privateSource)
        }
      }
    }
  }

  contextText(): string | null {
    if (!this.bundles.length) return null
    return GUIDANCE_MARKER + this.bundles.flatMap(bundle => [
      bundle.revision, ...bundle.dependencies]).map(revision => [
      `Revision ${revision.revisionId}; bundle ${revision.bundleHash}.`,
      `Applicability: ${revision.applicability}`, revision.markdown,
    ].join('\n\n')).join('\n\n')
  }

  inputTokens(): number { return estimateTokens(this.contextText() ?? '') }

  async assertEligible(): Promise<void> {
    const scopes = this.bundles.length ? await resolveLearningRecallScopes(this.deps.prisma, {
      actorContext: this.payload.actorContext, agentId: this.context.agent.id, threadId: this.context.run.threadId,
    }) : []
    for (const bundle of this.bundles) {
      const eligibility = await this.client.call('eligibility', {
        revisionId: bundle.revision.revisionId, bundleHash: bundle.revision.bundleHash,
      })
      if (eligibility.eligible && scopes.includes(bundle.revision.cohort.scope)) continue
      const reason = scopes.includes(bundle.revision.cohort.scope) ? eligibility.reason : 'cohort_read_mode_changed'
      await this.deps.prisma.learningRunMemory.updateMany({
        where: { runId: this.context.run.id, revisionId: bundle.revision.revisionId }, data: { state: 'withdrawn' },
      })
      await this.use(bundle, 'withdrawn', reason)
      throw new LearningGuidanceWithdrawnError(bundle.revision.revisionId, reason ?? 'ineligible')
    }
  }

  async preserveCompleteUnits(messages: ProviderMessage[]): Promise<ProviderMessage[]> {
    await this.assertEligible()
    const text = this.contextText()
    if (!text) return messages
    for (const bundle of this.bundles) {
      if (this.injected.has(bundle.revision.revisionId)) continue
      await this.use(bundle, 'injected')
      await this.deps.prisma.learningRunMemory.updateMany({
        where: { runId: this.context.run.id, revisionId: bundle.revision.revisionId, state: 'selected' },
        data: { state: 'injected' },
      })
      this.injected.add(bundle.revision.revisionId)
    }
    const retained = messages.filter((message) => message.role !== 'system'
      || !message.content.startsWith(GUIDANCE_MARKER))
    const component = { content: text, role: 'system' as const }
    // Every complete unit is carried through compaction, with exact version metadata.
    return [coverProviderInputComponent(component, 'memory'), ...retained]
  }
}

export const prepareLearningGuidance = async (
  deps: ExecutionDependencies,
  context: RunContext,
  payload: RunExecuteJobPayload,
  query: string,
  brokerOverrides?: Partial<RememberClientDependencies>,
): Promise<{ mode: 'legacy' | 'remember' | 'disabled'; context: string | null }> => {
  const resolution = await resolveLearningCohort(deps.prisma, {
    actorContext: payload.actorContext, agentId: context.agent.id, threadId: context.run.threadId,
  })
  if (resolution.mode !== 'remember') return { mode: resolution.mode, context: null }
  if (!resolution.cohort) {
    await deps.prisma.taskEvent.create({ data: { taskId: context.task.id, eventType: 'learning.recall.unavailable',
      payload: { reason: resolution.unavailableReason ?? 'cohort_unavailable' } } })
    return { mode: 'remember', context: null }
  }
  const client = createRememberLearningClient({ prisma: deps.prisma, ...brokerOverrides }, {
    actorContext: payload.actorContext, agentId: context.agent.id,
    runId: context.run.id, destinationId: context.run.threadId,
  })
  const guidance = new LearningRunGuidance(deps, context, client, payload)
  try { await guidance.load(query) } catch (error) {
    if (!(error instanceof RememberLearningError) || !['learning_ranker_setup_required',
      'learning_ranker_unavailable', 'learning_processor_consent_required'].includes(error.code)) throw error
    await deps.prisma.taskEvent.create({ data: { taskId: context.task.id, eventType: 'learning.recall.unavailable',
      payload: { reason: error.code } } })
    context.learningGuidance = guidance
    return { mode: 'remember', context: null }
  }
  context.learningGuidance = guidance
  // Main inference materialises this once; avoid duplicating it in the generic prompt.
  return { mode: 'remember', context: null }
}

export const admitCheckpointLearning = async (
  deps: ExecutionDependencies, context: RunContext, checkpointId: string,
): Promise<void> => {
  if (context.learningGuidance) return context.learningGuidance.inheritCheckpoint(checkpointId)
  const checkpoint = await deps.prisma.runCheckpoint.findFirstOrThrow({
    where: { id: checkpointId, organizationId: context.channel.organizationId }, select: { runId: true },
  })
  const pins = await deps.prisma.learningRunMemory.findMany({ where: { runId: checkpoint.runId }, take: 1 })
  if (pins.length) throw new LearningGuidanceWithdrawnError(pins[0]!.revisionId, 'remember_recall_unavailable')
}
