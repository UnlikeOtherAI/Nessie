import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import {
  CORRECTIONS_BLOCK_HEADER,
  DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
  formatCorrectionMemoryBlockText,
  formatCorrectionsBlockWithDelivered,
  listActiveCorrections,
  logCorrectionRecallsInjected,
  type CorrectionRecord,
} from '@nessie/memory'
import type { DisclosureViewer } from '@nessie/runtime'
import type { Pool } from 'pg'
import type { ConsumedSourceSink } from './disclosure-basis.js'
import type { MemoryBlock } from './memory-budget.js'
import {
  DEVELOPMENT_DOCS_HEADER,
  loadDevelopmentDocsBlock,
  shouldAutoLoadDevelopmentDocs,
  type LoadedDevelopmentDoc,
} from './development-docs.js'

export type SessionCorrectionsScope = {
  agentId: string
  channelId: string
  includeTeamScope?: boolean
  organizationId: string
  projectId?: string | null
  requesterUserId?: string | null
  runId?: string | null
  sessionId?: string
  teamId?: string | null
  viewer?: DisclosureViewer | null
}

/**
 * Retrieve active, disclosure-safe project and team corrections inside the
 * selected team. Recall injection logging is intentionally deferred until the
 * caller confirms the block entered the prompt.
 */
export const loadSessionCorrectionsBlock = async (
  pool: Pool | undefined,
  scope: SessionCorrectionsScope,
  maxChars = DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
): Promise<{ block: string | null; corrections: CorrectionRecord[] }> => {
  if (!pool || !isSelectedTeam(scope.teamId)) return { block: null, corrections: [] }
  try {
    const loaded = await listActiveCorrections(
      {
        agentId: scope.agentId,
        channelId: scope.channelId,
        includeTeamScope: scope.includeTeamScope,
        organizationId: scope.organizationId,
        projectId: scope.projectId ?? null,
        teamId: scope.teamId,
      },
      pool,
    )
    const { block, delivered } = formatCorrectionsBlockWithDelivered(loaded, maxChars)
    return { block, corrections: delivered }
  } catch (error) {
    console.warn('[session-corrections] failed to load active corrections:', error)
    return { block: null, corrections: [] }
  }
}

export const buildSessionEngineeringMemoryBlocks = (input: {
  corrections: readonly CorrectionRecord[]
  devDocsBlock: string | null
}): MemoryBlock[] => {
  const blocks: MemoryBlock[] = []
  if (input.devDocsBlock) {
    blocks.push({ section: 'memory_procedures', text: input.devDocsBlock })
  }
  for (const item of input.corrections) {
    blocks.push({
      applies: true,
      memoryId: item.id,
      section: 'memory_procedures',
      text: formatCorrectionMemoryBlockText(item),
    })
  }
  return blocks
}

export const recordSessionCorrectionsInjected = async (
  pool: Pool | undefined,
  scope: SessionCorrectionsScope,
  corrections: readonly CorrectionRecord[],
): Promise<void> => {
  if (!pool || corrections.length === 0 || !isSelectedTeam(scope.teamId)) return
  try {
    await logCorrectionRecallsInjected(
      {
        channelId: scope.channelId,
        corrections,
        outputAudienceId: scope.projectId ?? scope.teamId,
        outputAudienceType: scope.projectId ? 'project' : 'team',
        requesterUserId: scope.requesterUserId ?? null,
        runId: scope.runId ?? null,
        sessionId: scope.sessionId,
      },
      pool,
    )
  } catch (error) {
    console.warn('[session-corrections] failed to record correction injection:', error)
  }
}

/**
 * Assemble compact, disclosure-safe engineering session context for a run:
 * - Two-tier team + project `development.md` docs
 * - Active remembered corrections for this project/team
 *
 * Both are gated by the same structural engineering-run predicate so
 * non-engineering runs spend zero queries and zero tokens. Returns both a
 * combined string and attributed `MemoryBlock[]` for `agent_managed` runs.
 */
const stampCorrectionSources = (
  sink: ConsumedSourceSink | undefined,
  corrections: readonly CorrectionRecord[],
  fallbackTeamId: string,
): void => {
  if (!sink) return
  for (const item of corrections) {
    if (item.scope === 'project' && item.projectId) {
      sink.add({ scopeId: item.projectId, scopeType: 'project' })
    } else {
      sink.add({ scopeId: item.teamId ?? fallbackTeamId, scopeType: 'team' })
    }
  }
}

export const loadSessionEngineeringContext = async (input: {
  consumedSources?: ConsumedSourceSink
  hasDevTools?: boolean
  hasExplicitEngineeringSkill?: boolean
  hasExecutorTools: boolean
  isTicketWork: boolean
  pool: Pool | undefined
  prisma: PrismaClient | undefined
  scope: SessionCorrectionsScope
}): Promise<{
  block: string | null
  corrections: CorrectionRecord[]
  developmentDocs: LoadedDevelopmentDoc[]
  memoryBlocks: MemoryBlock[]
}> => {
  const autoLoad = shouldAutoLoadDevelopmentDocs({
    hasDevTools: input.hasDevTools,
    hasExplicitEngineeringSkill: input.hasExplicitEngineeringSkill,
    hasExecutorTools: input.hasExecutorTools,
    isTicketWork: input.isTicketWork,
  })
  if (!autoLoad || !isSelectedTeam(input.scope.teamId)) {
    return { block: null, corrections: [], developmentDocs: [], memoryBlocks: [] }
  }

  const [devDocsResult, correctionsResult] = await Promise.all([
    loadDevelopmentDocsBlock(input.prisma, {
      consumedSources: input.consumedSources,
      includeTeamScope: input.scope.includeTeamScope,
      organizationId: input.scope.organizationId,
      projectId: input.scope.projectId ?? null,
      teamId: input.scope.teamId,
      viewer: input.scope.viewer ?? null,
    }),
    loadSessionCorrectionsBlock(input.pool, input.scope),
  ])

  stampCorrectionSources(input.consumedSources, correctionsResult.corrections, input.scope.teamId)

  const block = [devDocsResult.block, correctionsResult.block]
    .filter((value): value is string => Boolean(value))
    .join('\n\n') || null

  const memoryBlocks = buildSessionEngineeringMemoryBlocks({
    corrections: correctionsResult.corrections,
    devDocsBlock: devDocsResult.block,
  })

  return {
    block,
    corrections: correctionsResult.corrections,
    developmentDocs: devDocsResult.docs,
    memoryBlocks,
  }
}

const DEFAULT_MAX_ENRICHED_TASK_CHARS = 31_500

/**
 * Prepare a compact, disclosure-safe task message for `coding_session_start`
 * or `dev_thread_start`, allocating explicit budgets so corrections that do
 * not fit in `maxChars` are never stamped or logged as delivered.
 */
export const prepareEnrichedCodingSessionStartTask = async (
  pool: Pool | undefined,
  scope: SessionCorrectionsScope,
  task: string,
  prisma?: PrismaClient,
  consumedSources?: ConsumedSourceSink,
  maxChars = DEFAULT_MAX_ENRICHED_TASK_CHARS,
): Promise<{ deliveredCorrections: CorrectionRecord[]; message: string }> => {
  const trimmed = task.trim()
  if (!trimmed || !isSelectedTeam(scope.teamId)) return { deliveredCorrections: [], message: task }
  const available = maxChars - trimmed.length - 2
  if (available < 160) return { deliveredCorrections: [], message: task }

  const needsDocs = Boolean(prisma) && !trimmed.includes(DEVELOPMENT_DOCS_HEADER)
  const needsCorrections = !trimmed.includes(CORRECTIONS_BLOCK_HEADER)
    && !trimmed.includes('Past corrections to remember')
  if (!needsDocs && !needsCorrections) return { deliveredCorrections: [], message: task }

  // Reserve guaranteed space for corrections if both fit, otherwise budget docs first cleanly.
  const correctionsReserve = needsCorrections && available >= 600
    ? Math.min(DEFAULT_SESSION_CORRECTIONS_MAX_CHARS, Math.floor(available * 0.35))
    : 0
  const docsBudget = needsDocs ? Math.max(0, available - correctionsReserve) : 0

  const devDocs = needsDocs && docsBudget >= 240
    ? await loadDevelopmentDocsBlock(
      prisma,
      {
        consumedSources,
        includeTeamScope: scope.includeTeamScope,
        organizationId: scope.organizationId,
        projectId: scope.projectId ?? null,
        teamId: scope.teamId,
        viewer: scope.viewer ?? null,
      },
      { totalMaxChars: Math.min(4_200, docsBudget) },
    )
    : { block: null, docs: [] as LoadedDevelopmentDoc[] }

  const remainingForCorrections = available - (devDocs.block ? devDocs.block.length + 2 : 0)
  const corrections = needsCorrections && remainingForCorrections >= 180
    ? await loadSessionCorrectionsBlock(
      pool,
      scope,
      Math.min(DEFAULT_SESSION_CORRECTIONS_MAX_CHARS, remainingForCorrections),
    )
    : { block: null, corrections: [] as CorrectionRecord[] }

  const additions = [devDocs.block, corrections.block].filter((v): v is string => Boolean(v))
  if (additions.length === 0) return { deliveredCorrections: [], message: task }
  const suffix = additions.join('\n\n')
  if (suffix.length > available) {
    // Only keep what fits verbatim without clipping corrections off the tail.
    if (devDocs.block && devDocs.block.length <= available) {
      return { deliveredCorrections: [], message: `${trimmed}\n\n${devDocs.block}` }
    }
    return { deliveredCorrections: [], message: task }
  }
  stampCorrectionSources(consumedSources, corrections.corrections, scope.teamId)
  return { deliveredCorrections: corrections.corrections, message: `${trimmed}\n\n${suffix}` }
}

export const enrichCodingSessionStartTask = async (
  pool: Pool | undefined,
  scope: SessionCorrectionsScope,
  task: string,
  prisma?: PrismaClient,
  consumedSources?: ConsumedSourceSink,
  maxChars = DEFAULT_MAX_ENRICHED_TASK_CHARS,
): Promise<string> => {
  const prepared = await prepareEnrichedCodingSessionStartTask(
    pool,
    scope,
    task,
    prisma,
    consumedSources,
    maxChars,
  )
  if (prepared.deliveredCorrections.length > 0) {
    await recordSessionCorrectionsInjected(pool, scope, prepared.deliveredCorrections)
  }
  return prepared.message
}
