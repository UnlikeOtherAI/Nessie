import { blockInvestigationMap, indexContextInvestigations, investigationsForBlocks,
  recheckContextInvestigations } from './context-investigations.js'
import { investigationReceipts } from './investigation-receipts.js'
import { admitNarrativeInvestigations } from './narrative-investigation.js'
import { projectContextGroup, projectProviderView, withContextOrigins } from './context-message-origin.js'
import { fenceUntrusted } from '@deep/agent'
import { listReturnedWorkerEvidence, readReturnedWorkerEvidence } from './returned-worker-evidence.js'
import { listInheritedContextEvidence, readInheritedContextEvidence,
  readInheritedContextEvidenceEnvelope } from './inherited-context-evidence.js'
import { listContextEvidencePage } from './context-evidence-directory.js'
import { goalRevisionReceipt, retainGoalRevisionArchives } from './context-goal-archive.js'
import { loadRunContextPolicy } from './context-policy-store.js'
import {
  admitContextBlock, applyManagedContextEdit, assembleContextManifest, createContextManifest,
  hashContextContent, hashJsonValue, inspectManagedContext,
  type ContextBlock, type ContextManifest, type ContextSource, type ManagedContextEdit, type ManagedContextSourceText,
} from '@deep/agent'
import type { ProviderMessage, ToolSchemaDescriptor } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { z } from 'zod'
import { estimateMessagesTokens, groupMessages } from '../context-management.js'
import { isExpandableSpan } from './context-evidence-retirement.js'
import { compactWorkingContext, initialContextBlocks, orderManagedContextEdit,
  trimWorkingContext } from './context-working-view.js'
import { goalAttachedInstructionContext, goalContextBlocks, inheritProtectedRunContext, readRunGoalAssignment, runContextScope } from './context-assignment.js'
import { currentContextSourceReceipt, authorizeContextSources } from './context-source-authority.js'
import { receiptsForContextBlocks } from './context-source-dependencies.js'
import {
  commitContextView, ContextDurabilityError, readContextEvidence, readContextView, retainContextEvidence,
  type StoredContextView, type ContextSourceReceipt,
} from './context-state-store.js'
import { coverProviderInputComponent, providerInputAdapterOf, providerInputOriginOf, providerInputSourceReceiptsOf } from './provenanced-provider-input.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { assertEmailReplyPredecessor } from './email-trigger-reply-confinement.js'
import { MEMORY_GROUPS, memoryGroupId, recordKeptMemories } from './context-memory-blocks.js'

const EditSchema = z.object({ expectedRevision: z.number().int().nonnegative(),
  blocks: z.array(z.discriminatedUnion('type', [
  z.object({ type: z.literal('retain'), id: z.string().min(1) }).strict(),
  z.object({ type: z.literal('note'), content: z.string().min(1) }).strict(),
  z.object({ type: z.literal('span'), sourceId: z.string().min(1), start: z.number().int().nonnegative(),
    end: z.number().int().positive() }).strict(),
])).max(128) }).strict()
export const CONTEXT_VIEW_TOOL = 'context_view'
// A page asked larger than its bound is read at the bound; nextOffset or nextCursor continues it.
const pageLimit = (bound: number) => z.number().int().positive().default(bound)
  .transform(limit => Math.min(limit, bound))
export const contextViewDescriptor = (managed: boolean): ToolSchemaDescriptor => ({
  toolName: CONTEXT_VIEW_TOOL,
  description: 'Inspect the exact working context revision and evidence references, or retrieve retained evidence. '
    + 'Evidence reads return JSON text in bounded character ranges; continue with nextOffset to reach later content. '
    + 'For returned generic worker references include assignmentId; for inline references include the outer '
    + 'result parentEvidenceId. Returned archive directories stay in the exact completed work scope. '
    + 'Directory count describes only this authorized page. A full page returns nextCursor for a next-page probe; '
    + 'the probe may be empty. There is no archive total or promise of more entries. '
    + 'Inspect pages use offset and sourceOffset, at most 16 entries; follow nextOffset/nextSourceOffset. '
    + (managed ? 'Edit the broad working view: retain complete interaction groups in the chosen order, write bounded '
      + 'notes or exact spans. Retained groups stay on their original side of protected requests and amendments; '
      + 'new notes describe the current invocation. Protected instructions, requests and amendments cannot be edited. '
      + 'Omitted groups remain recoverable as evidence. Read the current revision before editing. ' + MEMORY_GROUPS : ''),
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: managed ? ['inspect', 'evidence', 'evidence_directory', 'edit'] : ['inspect', 'evidence', 'evidence_directory'] },
    cursor: { type: 'string' }, evidenceId: { type: 'string' }, assignmentId: { type: 'string' }, parentEvidenceId: { type: 'string' }, expectedRevision: { type: 'integer' },
    offset: { type: 'integer', minimum: 0 }, sourceOffset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 4000 },
    blocks: { type: 'array', items: { type: 'object', properties: {
      type: { type: 'string', enum: ['retain', 'note', 'span'] }, id: { type: 'string' },
      content: { type: 'string' }, sourceId: { type: 'string' }, start: { type: 'integer' }, end: { type: 'integer' },
    }, required: ['type'], additionalProperties: false } },
  }, required: ['action'], additionalProperties: false },
})

const projected = (manifest: ContextManifest): ProviderMessage[] => manifest.blocks
  .filter(block => block.retention !== 'archived').flatMap(block => block.messages)
const messageHash = (messages: ProviderMessage[]): string => hashJsonValue(messages)
// Inline workers receive their assigned task through loop_instruction. A user
// role alone also carries email, recalled data and tool images.
const isTaskTurn = (message: ProviderMessage): boolean => {
  const adapter = providerInputAdapterOf(message)
  return message.role === 'user' && (adapter === 'conversation' || adapter === 'direct_prompt'
    || adapter === 'steering_message' || adapter === 'loop_instruction')
}
const distinctSources = (sources: ContextSource[]): ContextSource[] => [...new Map(sources.map(source =>
  [hashJsonValue({ id: source.id, version: source.version, hash: source.hash }), source])).values()]

/** One admission/evidence/assembly path; Standard and Agent-managed differ only in edit policy. */
export const createRunContextController = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext, options: {
    contextKey?: string;
    inherited?: Awaited<ReturnType<typeof inheritProtectedRunContext>>;
  } = {}) => {
  const contextKey = options.contextKey ?? 'root'
  let view = await readContextView(deps.prisma, context.run.id, contextKey)
  const strategy = context.run.contextStrategy ?? 'standard'
  const policy = await loadRunContextPolicy(deps.prisma, context)
  const scope = { ...runContextScope(payload, context),
    work: contextKey === 'root' ? context.run.id : `${context.run.id}:${contextKey}` }
  const groupNamespace = hashJsonValue(scope)
  let goal = context.emailTriggerReply ? null : await readRunGoalAssignment(deps, payload, context, view?.goalRevision)
  const parentId = context.run.continuationOfRunId ?? context.run.restartOfRunId
  if (context.emailTriggerReply && parentId) {
    await assertEmailReplyPredecessor(deps.prisma, context.emailTriggerReply, parentId)
  }
  const inherited = view ? null : options.inherited ?? await inheritProtectedRunContext(deps, payload, context, goal)
  const authorizeInvestigations = (receipts: import('@nessie/schemas').InvestigationReceipt[], sourceRunId: string) =>
    sourceRunId === context.run.id ? recheckContextInvestigations(deps, payload, context, receipts)
      : admitNarrativeInvestigations(deps, payload, context, receipts)
  const authorizeViewInvestigations = (state: StoredContextView) =>
    recheckContextInvestigations(deps, payload, context,
      investigationsForBlocks(state, state.manifest.blocks.filter(b => b.retention !== 'archived')))
  let lastProjection: { hash: string; length: number } | null = null
  const receiptsFor = (state: StoredContextView): typeof state.sourceReceipts =>
    receiptsForContextBlocks(state, state.manifest.blocks.filter(block => block.retention !== 'archived'))
  const refreshGoal = async (): Promise<void> => {
    if (context.emailTriggerReply) return
    const current = await readRunGoalAssignment(deps, payload, context, view?.goalRevision ?? goal?.revision)
    if (current) {
      goal = current
      for (const block of current.admittedBlocks) {
        context.consumedSources.addAll(block.sourceLineage.basis)
        for (const source of block.sourceLineage.privateSources) {
          context.consumedSources.addPrivateConversationSource(source)
        }
      }
    }
  }
  const authorize = async (state: StoredContextView): Promise<void> => {
    await refreshGoal()
    await authorizeContextSources(deps, payload, context, receiptsFor(state))
    await authorizeViewInvestigations(state)
  }
  context.assertContextSources = async () => {
    await refreshGoal()
    await authorizeContextSources(deps, payload, context,
      view ? receiptsFor(view) : [currentContextSourceReceipt(context)])
    if (view) await authorizeViewInvestigations(view)
  }
  context.captureContextSourceReceipts = async () => {
    await refreshGoal()
    const receipts = [currentContextSourceReceipt(context),
      ...(view ? receiptsFor(view) : inherited?.sourceReceipts ?? []),
      ...(goal?.admittedBlocks.map(block => goalRevisionReceipt(goal!.owner, block)) ?? [])]
    await authorizeContextSources(deps, payload, context, receipts)
    if (view) await authorizeViewInvestigations(view)
    return structuredClone([...new Map(receipts.map(receipt => [hashJsonValue(receipt), receipt])).values()])
  }
  const save = async (next: StoredContextView): Promise<void> => {
    next.investigations = indexContextInvestigations(view, next, context, inherited?.investigations)
    next.sourceReceipts = [...new Map(next.sourceReceipts.map(receipt => [hashJsonValue(receipt), receipt])).values()]
    const spans = new Map((next.spanSources ?? []).map(span => [span.source.id, span]))
    const byBlock = blockInvestigationMap(next, next.manifest.blocks)
    for (const block of next.manifest.blocks) {
      block.evidenceRef ??= await retainContextEvidence({ prisma: deps.prisma,
      allowanceBytes: deps.contextEvidenceAllowanceBytes, runId: context.run.id, contextKey,
        investigations: byBlock.get(block.id)!,
        payload: { id: block.id, messages: block.messages }, sourceReceipts: receiptsForContextBlocks(next, [block]) })
      const content = block.messages.map(message => message.content ?? '').join('\n')
      spans.set(`block:${block.id}`, { source: { id: `block:${block.id}`, version: block.hash,
        hash: hashContextContent(content) }, dependencies: block.sources, evidenceRef: block.evidenceRef,
          length: content.length })
    }
    // PostgreSQL JSONB reorders object keys and drops undefined properties. Seal the
    // same JSON representation that will actually survive a restart, after evidence references exist.
    next.manifest = createContextManifest(JSON.parse(JSON.stringify(next.manifest)) as ContextManifest)
    next.spanSources = [...spans.values()]
    await commitContextView(deps.prisma, context.run.id, view?.manifest.revision ?? 0, next, contextKey)
    view = next
  }
  const admitGroups = async (messages: ProviderMessage[], initial: boolean) => {
    const receipt = currentContextSourceReceipt(context)
    // An inline worker's task is protected too. Imported context and recalled data cannot select a request.
    const request = initial ? messages.reduce((last, message, index) =>
      isTaskTurn(message) ? index : last, -1) : -1
    let offset = 0
    const blocks: ContextBlock[] = []
    const sourceReceipts = new Map<string, ContextSourceReceipt>()
    for (const group of groupMessages(messages)) {
      const adapter = providerInputAdapterOf(group[0]!)
      const skillDocument = adapter === 'catalogue_skill'
      const retainedSource = skillDocument || providerInputOriginOf(group[0]!) === 'run_facts'
      if (group.some(message => !providerInputAdapterOf(message))) throw new ContextDurabilityError('Unclassified context admission')
      const platform = group[0]!.role === 'system' && ['prompt_system', 'global_catalogue', 'wind_down',
        'loop_instruction']
        .includes(adapter ?? '')
      const protectedRequest = offset === request || adapter === 'steering_message' || adapter === 'direct_prompt'
      const normalizedRaw: ProviderMessage[] = group.map(message => message.role === 'system' && !platform
        ? { content: message.content, role: 'user' } : structuredClone(message))
      const normalized = JSON.parse(JSON.stringify(normalizedRaw)) as ProviderMessage[]
      // Repeated history is a new admission in this physical work. Carried blocks
      // keep their original IDs and lineage; identical bytes must not collide with them.
      const id = memoryGroupId(`group:${groupNamespace}:${hashContextContent(JSON.stringify(normalized))}:${view?.manifest.revision ?? 0}:${offset}`,
        adapter === 'memory' && group[0]!.content ? context.memoryBlocks?.get(group[0]!.content) : undefined)
      // New model-derived work depends on its exact admitted input; raw source components keep their own receipts.
      const derived = view && group[0]?.role === 'assistant' && !providerInputSourceReceiptsOf(group[0])
        ? receiptsFor(view) : []
      const groupReceipts = [...new Map(group.flatMap(message =>
        providerInputSourceReceiptsOf(message) ?? [receipt, ...derived])
        .map(source => [hashJsonValue(source), source])).values()]
      for (const source of groupReceipts) sourceReceipts.set(hashJsonValue(source), source)
      const evidenceRef = await retainContextEvidence({ prisma: deps.prisma,
      allowanceBytes: deps.contextEvidenceAllowanceBytes, runId: context.run.id, contextKey,
        investigations: investigationReceipts(context.investigationCitations),
        payload: { id, messages: normalized }, sourceReceipts: groupReceipts })
      const block = admitContextBlock({ id, messages: normalized, scope,
        kind: skillDocument ? 'instructions' : platform ? adapter === 'global_catalogue' ? 'directory' : 'instructions' : protectedRequest ? (initial ? 'request' : 'amendment') : 'exchange',
        trust: platform ? 'platform' : isTaskTurn(group[0]!) ? 'user'
          : retainedSource || normalized[0]?.role === 'user' ? 'source' : 'derived',
        retention: retainedSource || platform || protectedRequest ? 'protected' : 'editable', sources: groupReceipts.map(source => source.source), evidenceRef })
      blocks.push(withContextOrigins(block, group, request - offset))
      offset += group.length
    }
    return { blocks, sourceReceipts: [...sourceReceipts.values()] }
  }
  const ensureGoalBlocks = async (): Promise<void> => {
    await refreshGoal()
    if (goal) await retainGoalRevisionArchives(deps, context.run.id, contextKey, goal)
    if (!goal || !view) return
    const attached = await goalAttachedInstructionContext(deps, payload, context, goal, scope)
    const blocks = [...attached.blocks, ...goalContextBlocks(goal, scope)]
      .filter(block => !view!.manifest.blocks.some(existing => existing.id === block.id
        && existing.hash === block.hash))
    if (!blocks.length) return
    const priorProjection = view.priorProjection ?? lastProjection
      ?? { hash: messageHash(projected(view.manifest)), length: projected(view.manifest).length }
    await save({ ...view, goalRevision: goal.revision, priorProjection,
      sourceReceipts: [...view.sourceReceipts, ...attached.sourceReceipts,
        ...goal.admittedBlocks.map(block => goalRevisionReceipt(goal!.owner, block))],
        manifest: createContextManifest({ ...view.manifest,
        revision: view.manifest.revision + 1, blocks: [...view.manifest.blocks, ...blocks] }) })
  }
  context.archiveProviderRequest = async input => {
    if (!view) throw new ContextDurabilityError('Provider request requires an admitted assignment')
    await authorize(view)
    return retainContextEvidence({ prisma: deps.prisma,
      allowanceBytes: deps.contextEvidenceAllowanceBytes, runId: context.run.id, contextKey,
      investigations: investigationReceipts(context.investigationCitations),
      payload: { kind: 'provider_request', ...input }, sourceReceipts: receiptsFor(view) })
  }
  context.admitProviderContext = async messages => {
    await ensureGoalBlocks()
    if (!view) throw new ContextDurabilityError('Provider input requires an admitted assignment')
    await authorize(view)
    const missing = view.manifest.blocks.filter(block => block.retention === 'protected' && block.kind !== 'directory'
      && !groupMessages(messages).some(group => messageHash(group) === block.hash))
      .flatMap(projectContextGroup)
    if (!missing.length) return messages
    // Keep native platform instructions at the front and exact admitted requirements before working input.
    const firstData = messages.findIndex(message => message.role !== 'system')
    const cut = firstData < 0 ? messages.length : firstData
    return [...messages.slice(0, cut), ...missing, ...messages.slice(cut)]
  }
  const prepareView = async (messages: ProviderMessage[], terminal: boolean): Promise<ProviderMessage[]> => {
    if (!terminal) await ensureGoalBlocks()
    const receipt = currentContextSourceReceipt(context)
    if (!view) {
      const sources = [...(inherited?.sourceReceipts ?? []), receipt]
      const attached = goal ? await goalAttachedInstructionContext(deps, payload, context, goal, scope) : null
      sources.push(...(attached?.sourceReceipts ?? []),
        ...(goal?.admittedBlocks.map(block => goalRevisionReceipt(goal!.owner, block)) ?? []))
      const goals = goal ? [...(attached?.blocks ?? []), ...goalContextBlocks(goal, scope)] : []
      const incoming = await admitGroups(messages, true)
      sources.push(...incoming.sourceReceipts)
      const inheritedBlocks = (inherited?.blocks ?? []).filter(block => !goals.some(next => next.id === block.id))
      const blocks = initialContextBlocks(incoming.blocks, [...inheritedBlocks, ...goals])
      await save({ version: 1, ...(goal ? { goalRevision: goal.revision } : {}),
        manifest: createContextManifest({ revision: 1, strategy, scope, blocks,
        policyRevision: context.run.contextPolicyRevision ?? `${strategy}:1` }), sourceReceipts: sources,
        priorProjection: { hash: messageHash(messages), length: messages.length } })
    } else {
      if (view.manifest.scope.principal !== scope.principal || view.manifest.scope.team !== scope.team
        || view.manifest.scope.work !== scope.work) {
        throw new ContextDurabilityError('Working view belongs to another actor or team')
      }
      const candidates = [view.priorProjection, lastProjection, {
        hash: messageHash(projected(view.manifest)), length: projected(view.manifest).length }]
      // An earlier raw prompt can also prefix its longer admitted projection. Consume the fullest match.
      const prior = candidates.sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))
        .find(candidate => candidate && messageHash(messages.slice(0,
        candidate.length)) === candidate.hash)
      if (!prior) throw new ContextDurabilityError('Working transcript does not match its durable admitted revision')
      const appended = messages.slice(prior.length)
      if (appended.length || view.priorProjection) {
        const blocks = await admitGroups(appended, false)
        const sources = [...view.sourceReceipts, ...blocks.sourceReceipts]
        await save({ ...view, priorProjection: undefined, sourceReceipts: sources,
          manifest: createContextManifest({ ...view.manifest, revision: view.manifest.revision + 1,
            blocks: [...view.manifest.blocks, ...blocks.blocks] }) })
      }
    }
    if (terminal) {
      await authorizeContextSources(deps, payload, context, receiptsFor(view!))
      await authorizeViewInvestigations(view!)
    } else await authorize(view!)
    const result = projectProviderView(view!.manifest)
    lastProjection = { hash: messageHash(result), length: result.length }
    return result
  }
  // Only the executor's explicit same-run takeover path may discard a rebuilt prompt.
  const restore = async (): Promise<ProviderMessage[] | null> => {
    if (!view) return null
    if (view.manifest.scope.principal !== scope.principal || view.manifest.scope.team !== scope.team
        || view.manifest.scope.work !== scope.work) {
      throw new ContextDurabilityError('Working view belongs to another actor or team')
    }
    await ensureGoalBlocks()
    await authorize(view)
    const result = projectProviderView(view.manifest)
    lastProjection = { hash: messageHash(result), length: result.length }
    return result
  }
  const inlineEvidenceScope = async (parentEvidenceId: string) => {
    const origin = await readInheritedContextEvidenceEnvelope({ prisma: deps.prisma, runId: context.run.id,
      contextKey, scope, evidenceId: parentEvidenceId, authorizeInvestigations,
      authorize: receipts => authorizeContextSources(deps, payload, context, receipts) })
    const parent = z.object({ toolCallId: z.string(), workerKey: z.string().optional(),
      workerEvidence: z.object({ runId: z.string(),
      contextKey: z.string(), refs: z.array(z.string()).max(16), count: z.number().int().nonnegative() }) })
      .parse(origin.evidence)
    if (parent.workerEvidence.runId !== origin.runId
      // A capability worker's key is the server-recorded one its outer call retained.
      || parent.workerEvidence.contextKey !== `inline:${hashJsonValue(parent.workerKey ?? parent.toolCallId)}`) {
      throw new ContextDurabilityError('Evidence was not returned by this inline worker')
    }
    return { runId: origin.runId, contextKey: parent.workerEvidence.contextKey }
  }
  const resolveEvidence = async (evidenceId: string,
    route: { assignmentId?: string; parentEvidenceId?: string },
    authorize: (receipts: ContextSourceReceipt[]) => Promise<void>): Promise<unknown> => {
    if (route.assignmentId && route.parentEvidenceId) throw new ContextDurabilityError('Evidence route is ambiguous')
    if (route.assignmentId) return readReturnedWorkerEvidence({ deps, payload, context, authorizeInvestigations,
      assignmentId: route.assignmentId, evidenceId, authorize })
    if (route.parentEvidenceId) return readContextEvidence({ prisma: deps.prisma,
      ...await inlineEvidenceScope(route.parentEvidenceId), evidenceId, authorize, authorizeInvestigations })
    return readInheritedContextEvidence({ prisma: deps.prisma, runId: context.run.id, contextKey, scope,
      evidenceId, authorize, authorizeInvestigations })
  }
  const textSourcesForEdit = async (edit: ManagedContextEdit): Promise<ManagedContextSourceText[]> => {
    const texts: ManagedContextSourceText[] = []
    for (const selection of edit.blocks) {
      if (selection.type !== 'span') continue
      const span = view?.spanSources?.find(item => item.source.id === selection.sourceId)
      if (!span) throw new ContextDurabilityError('Span names an unadmitted source')
      // An evicted group's span is rejected by the edit validator; its original may be retired.
      if (!isExpandableSpan(view!.manifest.blocks, span)) continue
      const evidence = await resolveEvidence(span.evidenceRef, span,
        receipts => authorizeContextSources(deps, payload, context, receipts))
      const content = span.format === 'json' ? JSON.stringify(evidence)
        : z.object({ messages: z.array(z.object({ content: z.string().nullable() }).passthrough()) })
          .parse(evidence).messages.map(message => message.content ?? '').join('\n')
      texts.push({ source: span.source, content })
    }
    return texts
  }
  const editedView = async (edit: ManagedContextEdit): Promise<ContextManifest> => {
    const retained = new Set(edit.blocks.filter(block => block.type === 'retain').map(block => block.id))
    for (const block of view!.manifest.blocks.filter(block => block.retention === 'editable'
      && !retained.has(block.id))) {
      if (!block.evidenceRef) throw new ContextDurabilityError('Evidence did not commit before eviction')
      const evidence = await readContextEvidence({ prisma: deps.prisma, runId: context.run.id, contextKey,
        evidenceId: block.evidenceRef, authorizeInvestigations,
        authorize: receipts => authorizeContextSources(deps, payload, context, receipts) })
      if (!evidence || typeof evidence !== 'object' || !('messages' in evidence)
        || hashJsonValue(evidence.messages) !== block.hash) throw new ContextDurabilityError('Evicted group evidence does not resolve')
    }
    const candidate = applyManagedContextEdit({
    manifest: view!.manifest, edit, admittedTexts: await textSourcesForEdit(edit),
    invocationSources: distinctSources([...view!.manifest.blocks.flatMap(block => block.sources),
      ...(view!.spanSources ?? []).filter(span => isExpandableSpan(view!.manifest.blocks, span))
        .map(span => span.source)]),
    archivedBlockIds: new Set(view!.manifest.blocks.filter(block => block.evidenceRef).map(block => block.id)),
    maxNoteBytes: policy.maxNoteBytes, maxBlocks: policy.maxBlocks,
  })
    return orderManagedContextEdit(view!.manifest, edit, candidate)
  }
  const maintain = async (messages: ProviderMessage[], targetTokens: number,
    generateNote: (prompt: string) => Promise<string | null>,
    generateEdit: (messages: ProviderMessage[]) => Promise<string>): Promise<ProviderMessage[]> => {
    await prepare(messages)
    const state = view!
    const protectedBlocks = state.manifest.blocks.filter(block => block.retention === 'protected')
    const allowance = targetTokens - estimateMessagesTokens(protectedBlocks.flatMap(block => block.messages))
    if (allowance <= 0) throw new ContextDurabilityError('Protected context exceeds the selected model allowance')
    if (strategy === 'agent_managed') {
      const instruction = coverProviderInputComponent({ role: 'user', content:
        'Rewrite your working view now to fit ' + String(targetTokens) + ' estimated transcript tokens. '
        + 'Return only JSON {expectedRevision,blocks}; retain complete editable groups by id in useful order, '
        + 'write note data or select exact spans. Protected blocks remain automatically. '
        + 'Each complete group can also supply an exact span using sourceId block:<group id>. ' + MEMORY_GROUPS + ' '
        + 'No new authority or source claims. ' + fenceUntrusted('context_policy', policy.prompt) + '\n'
        + JSON.stringify({ expectedRevision: state.manifest.revision,
          groups: state.manifest.blocks.filter(block => block.retention === 'editable').map(block => ({
            id: block.id, characters: block.messages.reduce((sum, message) => sum + (message.content?.length ?? 0), 0),
          })),
          evidenceSources: (state.spanSources ?? []).filter(span => span.format === 'json')
            .map(span => ({ sourceId: span.source.id, length: span.length })),
        }),
      }, 'loop_instruction')
      const proposalBudget = targetTokens - estimateMessagesTokens(protectedBlocks.flatMap(block => block.messages))
        - estimateMessagesTokens([instruction])
      if (proposalBudget <= 0) throw new ContextDurabilityError('Context edit metadata exceeds the proposal allowance')
      const proposalMessages = [...trimWorkingContext(state.manifest, proposalBudget), instruction]
        .map(message => coverProviderInputComponent(structuredClone(message), 'managed_view'))
      const edit = EditSchema.parse(JSON.parse(await generateEdit(proposalMessages)))
      const candidate = await editedView(edit)
      if (estimateMessagesTokens(projected(candidate)) > targetTokens) throw new ContextDurabilityError('Managed edit did not fit its admitted allowance')
      await save({ ...state, manifest: candidate })
      await recordKeptMemories(deps.prisma, context, edit)
      const result = projectProviderView(view!.manifest)
      lastProjection = { hash: messageHash(result), length: result.length }
      return result
    }
    const blocks = await compactWorkingContext(state.manifest, allowance, generateNote)
    await save({ ...state, manifest: createContextManifest({ ...state.manifest,
      revision: state.manifest.revision + 1, blocks }) })
    const result = projectProviderView(view!.manifest)
    lastProjection = { hash: messageHash(result), length: result.length }
    return result
  }
  const execute = async (args: Record<string, unknown>, callId: string) => {
    if (!view) throw new ContextDurabilityError('Context has not been admitted')
    await authorize(view)
    if (args.action === 'inspect') {
      const page = z.object({ offset: z.number().int().nonnegative().default(0),
        sourceOffset: z.number().int().nonnegative().default(0),
        limit: pageLimit(16) }).parse(args)
      const inventory = inspectManagedContext(view.manifest)
      const spans = view.spanSources ?? []
      return { success: true, output: JSON.stringify({ ...inventory,
        blocks: inventory.blocks.slice(page.offset, page.offset + page.limit),
        totalBlocks: inventory.blocks.length,
        nextOffset: page.offset + page.limit < inventory.blocks.length ? page.offset + page.limit : null,
        spanSources: spans.slice(page.sourceOffset, page.sourceOffset + page.limit).map(span => ({
          source: span.source, evidenceRef: span.evidenceRef, length: span.length,
          assignmentId: span.assignmentId, parentEvidenceId: span.parentEvidenceId,
        })), totalSpanSources: spans.length,
        nextSourceOffset: page.sourceOffset + page.limit < spans.length ? page.sourceOffset + page.limit : null,
      }) }
    }
    if (args.action === 'evidence_directory') {
      const page = z.object({ assignmentId: z.string().uuid().optional(),
        parentEvidenceId: z.string().uuid().optional(),
        cursor: z.string().uuid().optional(), limit: pageLimit(16) }).parse(args)
      if (page.assignmentId && page.parentEvidenceId) throw new ContextDurabilityError('Evidence route is ambiguous')
      const authorize = (receipts: ContextSourceReceipt[]) => authorizeContextSources(deps, payload, context, receipts)
      if (page.assignmentId) return { success: true, output: JSON.stringify(await listReturnedWorkerEvidence({
        deps, payload, context, assignmentId: page.assignmentId, cursor: page.cursor, limit: page.limit,
        authorize, authorizeInvestigations })) }
      if (!page.parentEvidenceId) return { success: true, output: JSON.stringify(await listInheritedContextEvidence({
        prisma: deps.prisma, runId: context.run.id, contextKey, scope, cursor: page.cursor,
        limit: page.limit, authorize, authorizeInvestigations })) }
      const location = await inlineEvidenceScope(page.parentEvidenceId)
      return { success: true, output: JSON.stringify(await listContextEvidencePage({ prisma: deps.prisma,
        where: location, cursor: page.cursor, limit: page.limit, authorize, authorizeInvestigations })) }
    }
    if (args.action === 'evidence' && typeof args.evidenceId === 'string') {
      const range = z.object({ offset: z.number().int().nonnegative().default(0),
        limit: pageLimit(4000) }).parse({ offset: args.offset, limit: args.limit })
      let receipts: ContextSourceReceipt[] = []
      const route = z.object({ assignmentId: z.string().uuid().optional(),
        parentEvidenceId: z.string().uuid().optional() }).parse(args)
      const evidence = await resolveEvidence(args.evidenceId, route, async admitted => {
          await authorizeContextSources(deps, payload, context, admitted)
          receipts = admitted
        })
      const content = JSON.stringify(evidence)
      if (range.offset > content.length) throw new ContextDurabilityError('Evidence range starts beyond its content')
      const sourceId = `evidence:${args.evidenceId}`
      if (!view.spanSources?.some(span => span.source.id === sourceId)) {
        const source = { id: sourceId, hash: hashContextContent(content), version: hashContextContent(content) }
        await save({ ...view, sourceReceipts: [...view.sourceReceipts, ...receipts],
          spanSources: [...(view.spanSources ?? []), { source, dependencies: receipts.map(receipt => receipt.source),
            evidenceRef: args.evidenceId, length: content.length, format: 'json', ...route }],
          manifest: createContextManifest({ ...view.manifest, revision: view.manifest.revision + 1 }) })
      }
      const end = Math.min(content.length, range.offset + range.limit)
      return { success: true, output: JSON.stringify({ evidenceId: args.evidenceId, sourceId,
        start: range.offset, end, totalLength: content.length, text: content.slice(range.offset, end),
        nextOffset: end < content.length ? end : null }) }
    }
    if (args.action !== 'edit' || strategy !== 'agent_managed') return { output: 'This context action is unavailable.', success: false }
    const edit: ManagedContextEdit = EditSchema.parse({ expectedRevision: args.expectedRevision, blocks: args.blocks })
    const hash = hashJsonValue(edit)
    const prior = view.appliedEdits?.[callId]
    if (prior) {
      if (prior.hash !== hash) throw new ContextDurabilityError('A context edit id was replayed with different bytes')
      return { output: JSON.stringify({ revision: prior.revision, durable: true }), success: true }
    }
    const next = await editedView(edit)
    const priorProjection = lastProjection ?? { hash: messageHash(projected(view.manifest)),
      length: projected(view.manifest).length }
    await save({ ...view, manifest: next, priorProjection,
      appliedEdits: { ...view.appliedEdits, [callId]: { hash, revision: next.revision } } })
    await recordKeptMemories(deps.prisma, context, edit)
    return { output: JSON.stringify({ revision: next.revision, durable: true }), success: true }
  }
  const prepare = (messages: ProviderMessage[]) => prepareView(messages, false)
  // A first-boundary stop admits untouched input; there is no older view to reconcile.
  const captureTerminal = (messages: ProviderMessage[]) => prepareView(messages, view !== null)
  const assertCapacity = async (inputTokens: number, schemaTokens: number): Promise<void> => {
    if (!view) throw new ContextDurabilityError('Context has not been admitted')
    await authorize(view)
    const allowed = new Set([...view.sourceReceipts.map(receipt => receipt.source.id),
      ...(view.spanSources ?? []).map(span => span.source.id)])
    assembleContextManifest({ manifest: view.manifest, inputTokens, schemaTokens,
      estimate: estimateMessagesTokens, isSourceAllowed: source => allowed.has(source.id) })
  }
  // A model may issue several context_view calls in one tool batch. Each call
  // must observe the preceding call's committed view before deriving a new
  // revision; the database CAS still fences a different controller or executor.
  let toolTail: Promise<void> = Promise.resolve()
  const executeSerially = async (args: Record<string, unknown>, callId: string, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    const result = toolTail.then(() => {
      // A bounded call may expire while awaiting an earlier tool. It must not
      // mutate the view later after its allowance became unknown.
      signal?.throwIfAborted()
      return execute(args, callId)
    })
    toolTail = result.then(() => undefined, () => undefined)
    return result
  }
  return { prepare, captureTerminal, restore, maintain, execute: executeSerially, assertCapacity, strategy }
}
