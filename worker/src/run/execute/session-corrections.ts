import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import {
  formatCorrectionsBlock,
  listActiveCorrections,
  logCorrectionRecallsInjected,
  type CorrectionRecord,
} from '@nessie/memory'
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
  organizationId: string
  projectId?: string | null
  requesterUserId?: string | null
  runId?: string | null
  sessionId?: string
  teamId?: string | null
}

/**
 * Retrieve active, disclosure-safe project and team corrections inside the
 * selected team. Recall injection logging is intentionally deferred until the
 * caller confirms the block entered the prompt.
 */
export const loadSessionCorrectionsBlock = async (
  pool: Pool | undefined,
  scope: SessionCorrectionsScope,
): Promise<{ block: string | null; corrections: CorrectionRecord[] }> => {
  if (!pool || !isSelectedTeam(scope.teamId)) return { block: null, corrections: [] }
  try {
    const corrections = await listActiveCorrections(
      {
        agentId: scope.agentId,
        channelId: scope.channelId,
        organizationId: scope.organizationId,
        projectId: scope.projectId ?? null,
        teamId: scope.teamId,
      },
      pool,
    )
    return { block: formatCorrectionsBlock(corrections), corrections }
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
    const tag = item.status === 'regressed'
      ? `[RECURRED ${item.recurrenceCount}x] `
      : item.checkedCount > 0
        ? `[kept ${item.cleanStreak}/${item.checkedCount}] `
        : ''
    blocks.push({
      applies: true,
      memoryId: item.id,
      section: 'memory_procedures',
      text: `Past correction to remember: ${tag}${item.rule.trim()} [memory ${item.id}]`,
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
      organizationId: input.scope.organizationId,
      projectId: input.scope.projectId ?? null,
      teamId: input.scope.teamId,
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
 * Append compact team + project `development.md` guidelines and remembered
 * corrections to a `coding_session_start` or `dev_thread_start` task, stamping
 * consumed sources on the parent run sink and clamping to `maxChars` so schema
 * limits are never breached.
 */
export const enrichCodingSessionStartTask = async (
  pool: Pool | undefined,
  scope: SessionCorrectionsScope,
  task: string,
  prisma?: PrismaClient,
  consumedSources?: ConsumedSourceSink,
  maxChars = DEFAULT_MAX_ENRICHED_TASK_CHARS,
): Promise<string> => {
  const trimmed = task.trim()
  if (!trimmed || !isSelectedTeam(scope.teamId)) return task
  const available = maxChars - trimmed.length - 2
  if (available < 160) return task

  const needsDocs = Boolean(prisma) && !trimmed.includes(DEVELOPMENT_DOCS_HEADER)
  const needsCorrections = !trimmed.includes('Past corrections to remember')
  if (!needsDocs && !needsCorrections) return task

  const [devDocs, corrections] = await Promise.all([
    needsDocs
      ? loadDevelopmentDocsBlock(prisma, {
        consumedSources,
        organizationId: scope.organizationId,
        projectId: scope.projectId ?? null,
        teamId: scope.teamId,
      })
      : Promise.resolve({ block: null, docs: [] as LoadedDevelopmentDoc[] }),
    needsCorrections
      ? loadSessionCorrectionsBlock(pool, scope)
      : Promise.resolve({ block: null, corrections: [] as CorrectionRecord[] }),
  ])

  stampCorrectionSources(consumedSources, corrections.corrections, scope.teamId)
  const additions = [devDocs.block, corrections.block].filter((v): v is string => Boolean(v))
  if (additions.length === 0) return task
  const suffix = additions.join('\n\n')
  const clipped = suffix.length <= available ? suffix : `${suffix.slice(0, available - 3).trimEnd()}...`
  if (corrections.block) {
    await recordSessionCorrectionsInjected(pool, scope, corrections.corrections)
  }
  return `${trimmed}\n\n${clipped}`
}
