import type { PrismaClient } from '@prisma/client'
import {
  computeReplyBasis,
  seedToolCatalog,
  TOOL_CATALOG_NAME,
  type BasisScopeRow,
  type PreloadRequest,
  type ToolCatalog,
} from '@nessie/runtime'
import { RunPreparationSchema, type PreloadReceipt, type PreloadSource, type RunPreparation } from '@nessie/schemas'

import type { McpToolEntry } from '../mcp-toolset.js'
import { DEEP_CRM_CAPABILITY_ID } from '../tool-catalog-adapter.js'
import { destinationFor } from './agent-message.js'
import type { RunContext } from './types.js'

/**
 * Run preparation (docs/standards/run-preparation.md): the one step before a
 * run's first model call that fixes its tool set from structural facts,
 * keeps one record, and shows one quiet line. The reads start beside setup's
 * own; the seed is awaited once, at the seed point, under one budget.
 */

export type ToolPreloadMode = 'off' | 'structural' | 'jev'

const TOOL_PRELOAD_MODES: ReadonlySet<string> = new Set<ToolPreloadMode>(['off', 'structural', 'jev'])

/** `NESSIE_TOOL_PRELOAD`, read once per run; structural preloads are the default, `off` the escape hatch. */
export const readToolPreloadMode = (env: NodeJS.ProcessEnv = process.env): ToolPreloadMode => {
  const value = (env['NESSIE_TOOL_PRELOAD'] ?? '').trim().toLowerCase()
  return TOOL_PRELOAD_MODES.has(value) ? value as ToolPreloadMode : 'structural'
}

/** One budget for the whole step, measured from its start: the figure every run decision uses. */
export const RUN_PREPARATION_TIMEOUT_MS = 4_000

/** The anchor's runs whose calls count as history. */
const HISTORY_RUN_COUNT = 5

/** What preparation reads from the database; one prisma surface, fakeable. */
export type PreparationPrisma = {
  run: Pick<PrismaClient['run'], 'findFirst' | 'findMany'>
  toolCall: Pick<PrismaClient['toolCall'], 'findMany'>
  runPreparation: Pick<PrismaClient['runPreparation'], 'upsert'>
}

type PreparationContext = Pick<
  RunContext,
  'agent' | 'boundAgentIds' | 'channel' | 'consumedSources' | 'emailConversationId' | 'replyRootMessageId'
  | 'run' | 'soleReaderScopes' | 'soleReaderUserId'
>

/** A connector operation's name and the scope its content carries: all the disclosure check reads. */
export type PreloadScopedEntry = Pick<McpToolEntry, 'exposedName' | 'scopeId' | 'scopeType'>

/** What the seed point hands in once the catalog exists. */
export type SeedPointInput = {
  catalog: ToolCatalog
  mcpToolset: { entries: ReadonlyArray<PreloadScopedEntry> }
  /** A pressed card button's prepared call: its tool is seeded (source `prepared`). */
  preparedToolName?: string | null
  /** The picked skill's operations, when a skill was picked (source `skill`). */
  skillToolIds?: readonly string[]
}

export type RunPreparationOutcome = {
  record: RunPreparation
  /** Whether the seed admitted anything: a run with nothing seeded draws no line. */
  seeded: boolean
}

export type RunPreparationHandle = {
  /** The run's flag, read once; the workers' seeds follow it too. */
  mode: ToolPreloadMode
  startedAt: number
  /** Await once, at the seed point. Seeds the catalog, writes the record, returns it. */
  settle: (input: SeedPointInput) => Promise<RunPreparationOutcome | null>
}

/** How the run's tools were used: the `run.timing` fields the loop reports. */
export type RunToolSetOutcome = {
  /** The run's final active set, written on its row at completion. */
  activeToolIds: string[]
  /** Model-issued `tool_catalog` calls. */
  catalogRounds: number
  preloadedCount: number
  /** Distinct preloaded operations the run went on to call. */
  preloadedUsedCount: number
  /** When the first call of anything but `tool_catalog` was dispatched. */
  firstUsefulToolAt: Date | null
}

/** A read that has not returned by the deadline counts as empty: nothing changes the set after the first call. */
const byDeadline = async <T>(read: Promise<T>, empty: T, remainingMs: number): Promise<T> => {
  if (remainingMs <= 0) return empty
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(empty), remainingMs) })
  try {
    return await Promise.race([read.catch(() => empty), deadline])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The sticky set (Rule 2): the previous completed run's final active ids in
 * the same conversation key — thread, reply root, agent and scope.
 */
const readStickySet = async (prisma: PreparationPrisma, context: PreparationContext): Promise<string[]> => {
  const previous = await prisma.run.findFirst({
    orderBy: { finishedAt: 'desc' },
    select: { activeToolIds: true },
    where: {
      agentId: context.agent.id,
      id: { not: context.run.id },
      principalUserId: context.run.principalUserId ?? null,
      replyRootMessageId: context.replyRootMessageId ?? null,
      status: 'completed',
      threadId: context.run.threadId,
    },
  })
  return previous?.activeToolIds ?? []
}

/**
 * History: for a run with an anchor — a trigger — the operations called in
 * the anchor's last five completed runs, ranked by how many of those runs
 * called them; the gateway never counts.
 */
const readHistory = async (prisma: PreparationPrisma, context: PreparationContext): Promise<string[]> => {
  const triggerId = context.run.triggerId
  if (!triggerId) return []
  const runs = await prisma.run.findMany({
    orderBy: { finishedAt: 'desc' },
    select: { id: true },
    take: HISTORY_RUN_COUNT,
    where: { id: { not: context.run.id }, status: 'completed', triggerId },
  })
  if (runs.length === 0) return []
  const calls = await prisma.toolCall.findMany({
    select: { runId: true, toolName: true },
    where: { runId: { in: runs.map((run) => run.id) }, toolName: { not: TOOL_CATALOG_NAME } },
  })
  const runsCalling = new Map<string, Set<string>>()
  for (const call of calls) {
    if (call.toolName === TOOL_CATALOG_NAME) continue
    ;(runsCalling.get(call.toolName) ?? runsCalling.set(call.toolName, new Set()).get(call.toolName)!).add(call.runId)
  }
  return [...runsCalling].sort(([leftName, left], [rightName, right]) =>
    right.size - left.size || (leftName < rightName ? -1 : leftName > rightName ? 1 : 0))
    .map(([toolName]) => toolName)
}

/**
 * A preload is a `load` and stamps the same connector scope, so a connected
 * app's or DeepCRM's operation is preloaded only when its scope adds nothing
 * to the reply's basis: the destination implies it, or the run already
 * consumed it. Structural: it compares scope rows, never content.
 */
export const preloadAdmitsScope = (context: PreparationContext, scope: BasisScopeRow): boolean => {
  const consumed = context.consumedSources.list()
  const destination = destinationFor(context)
  const before = computeReplyBasis(consumed, destination, context.boundAgentIds, context.emailConversationId ?? null)
  const after = computeReplyBasis([...consumed, scope], destination, context.boundAgentIds,
    context.emailConversationId ?? null)
  return after.length === before.length
}

/**
 * The seed's admission: an operation of a connected app or DeepCRM passes
 * only when its connector scope adds nothing to the reply; a builtin always
 * does. One verdict per id, whatever source asks.
 */
const preloadAdmission = (
  context: PreparationContext,
  entries: ReadonlyArray<PreloadScopedEntry>,
): ((id: string) => boolean) => {
  const scopes = new Map(entries.map((entry) =>
    [entry.exposedName, { scopeId: entry.scopeId, scopeType: entry.scopeType }]))
  const verdicts = new Map<string, boolean>()
  return (id) => {
    const scope = scopes.get(id)
    if (!scope) return true
    const known = verdicts.get(id)
    if (known !== undefined) return known
    const verdict = preloadAdmitsScope(context, scope)
    verdicts.set(id, verdict)
    return verdict
  }
}

const request = (ids: readonly string[], source: PreloadSource): PreloadRequest[] =>
  ids.length ? [{ ids, source }] : []

/**
 * Start preparation as soon as the run's context is in hand. The reads run
 * beside setup's own; `settle` is awaited once at the seed point. A resume
 * settles to nothing: the checkpointed active set and the run's existing
 * record stand. With the flag `off` nothing is seeded and the record says so.
 */
export const startRunPreparation = (
  prisma: PreparationPrisma,
  context: PreparationContext,
  input: { mode: ToolPreloadMode; resumed: boolean },
): RunPreparationHandle => {
  const startedAt = Date.now()
  const reads = input.resumed || input.mode === 'off'
    ? null
    : { history: readHistory(prisma, context), sticky: readStickySet(prisma, context) }
  return {
    mode: input.mode,
    settle: async (seed) => {
      if (input.resumed) return null
      const remaining = (): number => RUN_PREPARATION_TIMEOUT_MS - (Date.now() - startedAt)
      const sticky = reads ? await byDeadline(reads.sticky, [], remaining()) : []
      const history = reads ? await byDeadline(reads.history, [], remaining()) : []
      const structural: PreloadRequest[] = input.mode === 'off' ? [] : [
        ...request(sticky, 'sticky'),
        ...request(seed.skillToolIds ?? [], 'skill'),
        ...request(history, 'history'),
        ...request(seed.catalog.openingSet(DEEP_CRM_CAPABILITY_ID), 'deep-crm'),
        ...request(seed.preparedToolName ? [seed.preparedToolName] : [], 'prepared'),
      ]
      const receipt = input.mode === 'off'
        ? emptyReceipt(seed.catalog)
        : seedToolCatalog(seed.catalog, structural, { admit: preloadAdmission(context, seed.mcpToolset.entries) })
      const record = RunPreparationSchema.parse({
        context: { source: 'raw' },
        jev: {
          choices: [], ms: Date.now() - startedAt, outcome: 'skipped',
          reason: input.mode === 'off' ? 'off' : 'structural',
        },
        skill: null,
        tokenRatio: null,
        tools: receipt,
      } satisfies RunPreparation)
      await prisma.runPreparation.upsert({
        create: { record, runId: context.run.id },
        update: { record },
        where: { runId: context.run.id },
      })
      return { record, seeded: receipt.seeded.length > 0 }
    },
    startedAt,
  }
}

/** The receipt of a run that seeds nothing: the catalog as it is, which is empty. */
const emptyReceipt = (catalog: ToolCatalog): PreloadReceipt => ({
  bySource: {}, capabilities: [], dropped: [], revision: catalog.snapshot().revision, seeded: [], shrunk: [],
})
