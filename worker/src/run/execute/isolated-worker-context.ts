import { createHash } from 'node:crypto'
import { assertSnapshotIncludesView, blockInvestigationMap, inheritedInvestigationsForRun,
  investigationsForBlocks, mergeStoredInvestigations, recheckContextInvestigations } from './context-investigations.js'
import { admitNarrativeInvestigations } from './narrative-investigation.js'
import { investigationReceipts } from './investigation-receipts.js'
import { hashJsonValue } from '@deep/agent'
import { Prisma } from '@prisma/client'
import type { InvocationRecord } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { LoopResumeState } from '../loop-resume.js'
import type { AgenticToolResult } from '../tools.js'
import { redactToolOriginalOutput } from '../tool-original-output.js'
import { authorizeContextSources, currentContextSourceReceipt } from './context-source-authority.js'
import { receiptsForContextBlocks } from './context-source-dependencies.js'
import { createRunContextController, contextViewDescriptor } from './context-controller.js'
import { ContextDurabilityError, holdContextExecutor, readContextEvidence, readContextView, retainContextEvidence } from './context-state-store.js'
import { checkpointPurpose, decodeCrashState, encodeCrashState } from './crash-state-codec.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import type { RunInference } from './run-inference.js'

const INLINE_CRASH_BYTES = 8_000_000
export type IsolatedWorkerContext = Awaited<ReturnType<typeof createIsolatedWorkerContextController>>

/**
 * Same controller and source authority; only the per-work storage key differs.
 * A `delegate` or history worker is keyed by its outer tool call; a capability
 * worker by its capability and group, so its working view holds that worker's
 * transcript for the whole run and `restoreView` hands it to the next call.
 */
export const createIsolatedWorkerContextController = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, parent: RunContext, input: { workerKey: string; inference: RunInference }) => {
  if (!input.workerKey || input.workerKey.length > 2000) throw new ContextDurabilityError('Worker needs its stable outer tool call id')
  const contextKey = `inline:${hashJsonValue(input.workerKey)}`
  const inherited = await readContextView(deps.prisma, parent.run.id)
  if (!inherited) throw new ContextDurabilityError('Worker needs the parent’s admitted assignment')
  const protectedBlocks = inherited.manifest.blocks.filter(block => block.retention === 'protected'
    && ['request','assignment','amendment'].includes(block.kind))
  const protectedReceipts = receiptsForContextBlocks(inherited, protectedBlocks)
  await authorizeContextSources(deps, payload, parent, protectedReceipts)
  await recheckContextInvestigations(deps, payload, parent, investigationsForBlocks(inherited, protectedBlocks))
  const context: RunContext = { ...parent, run: { ...parent.run },
    get investigationCitations() { return parent.investigationCitations },
    set investigationCitations(value) { parent.investigationCitations = value },
    get inheritedInvestigationReceipts() { return parent.inheritedInvestigationReceipts },
    set inheritedInvestigationReceipts(value) { parent.inheritedInvestigationReceipts = value },
  }
  const scope = { ...inherited.manifest.scope, work: `${parent.run.id}:${contextKey}` }
  const controller = await createRunContextController(deps, payload, context, { contextKey,
    inherited: { blocks: protectedBlocks.map(block => ({
      ...structuredClone(block), scope, evidenceRef: undefined,
    })), sourceReceipts: protectedReceipts, investigations: blockInvestigationMap(inherited, protectedBlocks) } })
  const row = await deps.prisma.runWorkerContext.findUnique({
    where: { runId_workerKey: { runId: parent.run.id, workerKey: contextKey } } })
  const purpose = checkpointPurpose(parent.run.id, contextKey)
  const resumed = await decodeCrashState(row?.crashState, row?.crashArchive, purpose, deps.atRestEncryptionKeyRing)
  const resume = resumed == null ? null : resumed as unknown as LoopResumeState
  if (resume && (!Array.isArray(resume.messages) || !Array.isArray(resume.invocations))) {
    throw new ContextDurabilityError('Worker checkpoint is unreadable')
  }
  if (resume) {
    const attestation = row?.crashState
    const preselection = row?.crashArchive && attestation && typeof attestation === 'object'
      && !Array.isArray(attestation)
      && attestation.preselectionArchiveSha256 === createHash('sha256').update(row.crashArchive).digest('hex')
    const receipts = mergeStoredInvestigations([preselection && resume.investigationReceipts === undefined
      ? [] : resume.investigationReceipts])
    const stored = await readContextView(deps.prisma, parent.run.id, contextKey)
    if (stored) {
      assertSnapshotIncludesView(stored, receipts)
      await admitNarrativeInvestigations(deps, payload, context, inheritedInvestigationsForRun(stored))
    }
    await recheckContextInvestigations(deps, payload, context, receipts)
  }
  const invocationSink: InvocationRecord[] = []
  const onCheckpoint = async (state: LoopResumeState): Promise<void> => {
    const snapshot = { ...state, investigationReceipts: investigationReceipts(context.investigationCitations) }
    const bytes = Buffer.byteLength(JSON.stringify(snapshot), 'utf8')
    if (bytes > INLINE_CRASH_BYTES) throw new ContextDurabilityError('Worker checkpoint exceeds its durable allowance')
    const encoded = await encodeCrashState(snapshot, purpose, deps.atRestEncryptionKeyRing)
    await deps.prisma.$transaction(async tx => {
      await holdContextExecutor(tx, parent.run.id)
      const others = await tx.runWorkerContext.aggregate({ where: { runId: parent.run.id,
        workerKey: { not: contextKey } }, _sum: { crashBytes: true } })
      if (bytes + (others._sum.crashBytes ?? 0) > INLINE_CRASH_BYTES) {
        throw new ContextDurabilityError('Inline worker checkpoints exceed their aggregate allowance')
      }
      const data = { crashBytes: bytes,
        crashState: Prisma.DbNull,
        crashArchive: encoded }
      await tx.runWorkerContext.upsert({ where: { runId_workerKey: { runId: parent.run.id, workerKey: contextKey } },
        create: { runId: parent.run.id, workerKey: contextKey, ...data }, update: data })
    })
  }
  const generateNote = async (prompt: string): Promise<string | null> => {
    const messages = [coverProviderInputComponent({ role: 'user', content: prompt }, 'loop_instruction')]
    const admitted = await context.admitProviderContext!(messages)
    const result = await input.inference.runUtility(admitted, [])
    invocationSink.push(...result.invocations)
    return result.outputText || null
  }
  const generateEdit = async (messages: import('@nessie/runtime').ProviderMessage[]): Promise<string> => {
    const admitted = await context.admitProviderContext!(messages)
    const result = await input.inference.runWorker(admitted, [])
    invocationSink.push(...result.invocations)
    return result.outputText
  }
  const retainResult = async (toolCallId: string, result: AgenticToolResult) => {
    const evidenceRef = await retainContextEvidence({ prisma: deps.prisma,
      allowanceBytes: deps.contextEvidenceAllowanceBytes, runId: parent.run.id, contextKey,
      investigations: investigationReceipts(context.investigationCitations),
      payload: { toolCallId, output: redactToolOriginalOutput(result.output),
        originalOutputs: result.originalOutputs ?? [],
        ...('imageRefs' in result ? { imageRefs: result.imageRefs } : {}) },
          sourceReceipts: [currentContextSourceReceipt(context)] })
    const presentation = { ...result }
    delete presentation.originalOutputs
    return { ...presentation, evidenceRef }
  }
  const evidenceReceipt = async () => {
    const where = { runId: parent.run.id, contextKey, retiredAt: null }
    const [rows, count] = await Promise.all([
      deps.prisma.runContextEvidence.findMany({ where, orderBy: { createdAt: 'desc' }, take: 16,
        select: { id: true } }), deps.prisma.runContextEvidence.count({ where }),
    ])
    for (const row of rows) await readContextEvidence({ prisma: deps.prisma, runId: parent.run.id,
      contextKey, evidenceId: row.id,
      authorizeInvestigations: receipts => recheckContextInvestigations(deps, payload, context, receipts),
      authorize: receipts => authorizeContextSources(deps, payload, context, receipts) })
    return { runId: parent.run.id, contextKey, refs: rows.map(row => row.id), count }
  }
  return { evidenceReceipt, controller: { prepare: controller.prepare, captureTerminal: controller.captureTerminal,
    maintain: (messages: import('@nessie/runtime').ProviderMessage[], targetTokens: number) =>
      controller.maintain(messages, targetTokens, generateNote, generateEdit) },
    resume, onCheckpoint, invocationSink, retainResult,
    /** The admitted working view's messages, or null before this key's first call. */
    restoreView: controller.restore,
    admitProviderContext: context.admitProviderContext!,
    executeContextView: controller.execute, toolDescriptor: contextViewDescriptor(controller.strategy === 'agent_managed') }
}
