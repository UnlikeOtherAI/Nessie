import type { PrismaClient } from '@prisma/client'
import type { InvocationRecord, ProviderMessage, ToolSchemaDescriptor } from '@nessie/runtime'

import { estimateMessageTokens, estimateTokens, estimateToolSchemaTokens } from '../context-management.js'
import type { MemoryBlock, MemorySectionLabel, PromptSectionLabel } from './memory-budget.js'
import { providerInputAdapterOf } from './provenanced-provider-input.js'

/**
 * Where one run's wall-clock went, stage by stage, as millisecond offsets from
 * the moment the person's message was committed (`triggerMessageAt`). Recorded
 * once per run at its terminal state as a `run.stages` TaskEvent beside
 * `run.timing`. Wall-clock only: no cost, no content.
 */
export type RunStagePurpose = 'main' | 'utility' | 'reviewer' | 'follow_up_review' | 'worker'
export type RunStageLane = 'local' | 'cloud' | 'subscription'

export type RunStageAttempt = {
  /**
   * Absent only for a local call that never returned a result: its purpose
   * lives in the sealed request, which timing never opens.
   */
  purpose?: RunStagePurpose
  lane: RunStageLane
  /** Local: the attempt row was persisted. Cloud: result minus the call's own latency. */
  dispatchedMs: number
  /** Local: the host took the attempt (its lease instant on the attempt row). */
  leasedMs?: number
  /** Local: the host accepted it and generation began. */
  acceptedMs?: number
  /** Local: the first streamed frame reached the API (its instant on the attempt row). */
  firstFrameMs?: number
  resultMs: number
  /** Local: the host's own model time from its receipt, so transport and model are told apart. */
  generationMs?: number
  /** Main calls: estimated prompt tokens per source adapter (`length / 4`). */
  promptTokensByAdapter?: Record<string, number>
  /** Main calls: the memory block's budget for the run's window (`memorySectionBudgetTokens`). */
  memoryBudgetTokens?: number
}

export type RunStageTiming = {
  version: 1
  triggerMessageAt: string
  decideClaimedMs?: number
  decidedMs?: number
  runCreatedMs?: number
  runClaimedMs: number
  /** No timed result in the final attempt to measure delivery from. */
  deliveryUnmeasured?: true
  /** Absent when setup was interrupted or this worker resumed the run. */
  setupDoneMs?: number
  /** Automatic memory lookup and packing, measured even when it returned no entries. */
  memoryRecallLatencyMs?: number
  attempts: RunStageAttempt[]
  deliveredMs: number
}

/**
 * What the run's local attempt rows say about one model call. `leasedAt` and
 * `firstFrameAt` are the row's own instants, one `UPDATE` each by the
 * transport; frames themselves are never stored.
 */
export type LocalAttemptTiming = {
  invocationId: string
  createdAt: Date
  leasedAt?: Date | null
  acceptedAt: Date | null
  firstFrameAt?: Date | null
  terminalAt: Date | null
}

/** One entry of the run's invocation sink and the instant the run recorded it. */
export type RecordedInvocation = { invocation: InvocationRecord; recordedAt: Date | null }

const PROMPT_TOOLS_KEY = 'tool_schemas'
const UNCLASSIFIED_KEY = 'unclassified'

/**
 * Sections measured inside a provider component, keyed by that component's
 * exact content: the memory block's four sections, the to-do facts inside the
 * stable anchor, and the admitted checkpoint note. Keyed by bytes rather than
 * by adapter because the working view re-admits every component under its own
 * label (`managed_view`); the bytes of a section it kept are unchanged, and a
 * section it compacted away is simply no longer counted.
 */
export type PromptSectionLedger = ReadonlyMap<string, Readonly<Partial<Record<PromptSectionLabel, number>>>>

export const measurePromptSections = (
  messages: readonly ProviderMessage[],
  input: { memory: Partial<Record<MemorySectionLabel, number>>; todoFacts: string | null
    /** Set when the memory entered as one block per memory: each is then measured under its own section. */
    memoryBlocks?: readonly Pick<MemoryBlock, 'section' | 'text'>[] },
): PromptSectionLedger => {
  const ledger = new Map<string, Partial<Record<PromptSectionLabel, number>>>()
  for (const message of messages) {
    if (typeof message.content !== 'string') continue
    const adapter = providerInputAdapterOf(message)
    if (adapter === 'memory') {
      const block = input.memoryBlocks?.find((candidate) => candidate.text === message.content)
      if (block) ledger.set(message.content, { [block.section]: estimateTokens(block.text) })
      else if (!input.memoryBlocks) ledger.set(message.content, input.memory)
    }
    if (adapter === 'admitted_checkpoint') {
      ledger.set(message.content, { admitted_checkpoint: estimateMessageTokens(message) })
    }
    if (adapter === 'generated_utility' && message.content === input.todoFacts) {
      ledger.set(message.content, { todo_facts: estimateMessageTokens(message) })
    }
  }
  return ledger
}

/**
 * The prompt a main call sends, estimated per source adapter with the run's
 * own `length / 4` estimator. Tool descriptors are not provider-input
 * components and are counted under `tool_schemas`; a section the run measured
 * (`PromptSectionLedger`) is counted under its own label and taken out of the
 * component it sits in.
 */
export const estimatePromptTokensByAdapter = (
  messages: ProviderMessage[],
  tools: ToolSchemaDescriptor[],
  sections?: PromptSectionLedger,
): Record<string, number> => {
  const totals: Record<string, number> = {}
  for (const message of messages) {
    const adapter = providerInputAdapterOf(message) ?? UNCLASSIFIED_KEY
    let tokens = estimateMessageTokens(message)
    const measured = typeof message.content === 'string' ? sections?.get(message.content) : undefined
    for (const [label, sectionTokens] of Object.entries(measured ?? {})) {
      totals[label] = (totals[label] ?? 0) + sectionTokens
      tokens -= sectionTokens
    }
    if (tokens > 0 || !measured) totals[adapter] = (totals[adapter] ?? 0) + Math.max(0, tokens)
  }
  if (tools.length > 0) totals[PROMPT_TOOLS_KEY] = estimateToolSchemaTokens(tools)
  return totals
}

/**
 * The purpose a call was made for, from the labels `createRunInference` puts
 * on its invocations: `taskWorker` on `runWorker` calls, `utilityPurpose` on
 * `runUtility` calls (the ledger's own purpose; any label other than the two
 * reviews is a utility call); every other call went through `runMain`. These
 * are the labels the ledger rows already carry, so a stage and its ledger row
 * never disagree about what a call was for.
 */
export const stagePurposeOf = (invocation: InvocationRecord): RunStagePurpose => {
  const metadata = invocation.metadata ?? {}
  if (metadata['taskWorker'] === true) return 'worker'
  const utility = metadata['utilityPurpose']
  if (utility === 'reviewer' || utility === 'follow_up_review') return utility
  return typeof utility === 'string' ? 'utility' : 'main'
}

const promptTokensOf = (invocation: InvocationRecord): Record<string, number> | undefined => {
  const value = invocation.metadata?.['promptTokensByAdapter']
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const entries = Object.entries(value).filter((entry): entry is [string, number] =>
    typeof entry[1] === 'number' && Number.isFinite(entry[1]))
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

const nonNegativeMetadata = (invocation: InvocationRecord, key: string): number | undefined => {
  const value = invocation.metadata?.[key]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined
}

const generationMsOf = (invocation: InvocationRecord): number | undefined =>
  nonNegativeMetadata(invocation, 'generationMs')

const offsetFrom = (origin: Date) => (at: Date): number => Math.round(at.getTime() - origin.getTime())

/**
 * The model calls of one run, in dispatch order. A local call is timed from
 * its attempt row (matched on `invocationId`, which the worker derives for
 * both); a cloud or subscription call has only its own latency, so its result
 * is the instant the run recorded it and its dispatch that minus the latency.
 * A call the run carried over from an earlier execution has no record instant
 * here and is listed only when an attempt row times it.
 */
export const buildRunStageAttempts = (input: {
  origin: Date
  runLane: RunStageLane | null
  calls: RecordedInvocation[]
  localAttempts: LocalAttemptTiming[]
}): RunStageAttempt[] => {
  const offset = offsetFrom(input.origin)
  const attemptByInvocation = new Map(input.localAttempts.map((attempt) => [attempt.invocationId, attempt]))
  const matched = new Set<string>()
  const local = (attempt: LocalAttemptTiming, resultAt: Date) => ({
    lane: 'local' as const,
    dispatchedMs: offset(attempt.createdAt),
    ...(attempt.leasedAt ? { leasedMs: offset(attempt.leasedAt) } : {}),
    ...(attempt.acceptedAt ? { acceptedMs: offset(attempt.acceptedAt) } : {}),
    ...(attempt.firstFrameAt ? { firstFrameMs: offset(attempt.firstFrameAt) } : {}),
    resultMs: offset(resultAt),
  })
  const attempts: RunStageAttempt[] = []
  for (const { invocation, recordedAt } of input.calls) {
    const attempt = attemptByInvocation.get(invocation.invocationId)
    const tokens = promptTokensOf(invocation)
    const memoryBudgetTokens = nonNegativeMetadata(invocation, 'memoryBudgetTokens')
    const labels = { purpose: stagePurposeOf(invocation), ...(tokens ? { promptTokensByAdapter: tokens } : {}),
      ...(memoryBudgetTokens === undefined ? {} : { memoryBudgetTokens }) }
    if (attempt) {
      const resultAt = attempt.terminalAt ?? recordedAt
      if (!resultAt) continue
      matched.add(attempt.invocationId)
      const generationMs = generationMsOf(invocation)
      attempts.push({ ...labels, ...local(attempt, resultAt), ...(generationMs === undefined ? {} : { generationMs }) })
      continue
    }
    if (!recordedAt) continue
    attempts.push({
      ...labels,
      lane: input.runLane === 'subscription' ? 'subscription' : 'cloud',
      dispatchedMs: offset(recordedAt) - Math.max(0, Math.round(invocation.latencyMs)),
      resultMs: offset(recordedAt),
    })
  }
  for (const attempt of input.localAttempts) {
    if (matched.has(attempt.invocationId) || !attempt.terminalAt) continue
    attempts.push(local(attempt, attempt.terminalAt))
  }
  return attempts.sort((left, right) => left.dispatchedMs - right.dispatchedMs)
}

export const buildRunStageTiming = (input: {
  triggerMessageAt: Date
  run: { createdAt: Date; decideClaimedAt: Date | null; decidedAt: Date | null }
  claimedAt: Date
  resumedAt?: Date
  setupDoneAt: Date | null
  finishedAt: Date
  attempts: RunStageAttempt[]
}): RunStageTiming => {
  const offset = offsetFrom(input.triggerMessageAt)
  // Earlier local receipts may still be present after a handover. Only a
  // result from this execution gives delivery a measurable starting point.
  const resumed = input.resumedAt ? offset(input.resumedAt) : undefined
  const unmeasured = resumed !== undefined && !input.attempts.some(call => call.resultMs >= resumed)
  return {
    version: 1,
    triggerMessageAt: input.triggerMessageAt.toISOString(),
    ...(input.run.decideClaimedAt ? { decideClaimedMs: offset(input.run.decideClaimedAt) } : {}),
    ...(input.run.decidedAt ? { decidedMs: offset(input.run.decidedAt) } : {}),
    runCreatedMs: offset(input.run.createdAt),
    runClaimedMs: offset(input.claimedAt),
    ...(!input.resumedAt && input.setupDoneAt ? { setupDoneMs: offset(input.setupDoneAt) } : {}),
    ...(unmeasured ? { deliveryUnmeasured: true as const } : {}),
    attempts: input.attempts,
    deliveredMs: offset(input.finishedAt),
  }
}

/**
 * The durable facts timing reads at the terminal state: the decide stamps the
 * orchestrator wrote on the run row, and — for a local run — the run's attempt
 * rows. The sealed request and result are never opened.
 */
export const loadRunStageFacts = async (
  prisma: PrismaClient,
  input: { runId: string; local: boolean },
): Promise<{
  run: { firstClaimedAt: Date | null; decideClaimedAt: Date | null; decidedAt: Date | null } | null
  localAttempts: LocalAttemptTiming[]
}> => {
  const [run, attempts] = await Promise.all([
    prisma.run.findUnique({
      where: { id: input.runId }, select: { firstClaimedAt: true, decideClaimedAt: true, decidedAt: true },
    }),
    input.local
      ? prisma.localInferenceAttempt.findMany({
        where: { runId: input.runId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          invocationId: true, createdAt: true, leasedAt: true, acceptedAt: true, firstFrameAt: true, terminalAt: true,
        },
      })
      : Promise.resolve([]),
  ])
  return { run, localAttempts: attempts }
}
