import type { PrismaClient } from '@prisma/client'
import {
  formatCorrectionsBlock,
  listActiveCorrections,
  type CorrectionRecord,
} from '@nessie/memory'
import type { Pool } from 'pg'
import type { ConsumedSourceSink } from './disclosure-basis.js'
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
  sessionId?: string
  teamId?: string | null
}

/**
 * Retrieve active, disclosure-safe project/org corrections when a run starts
 * (including `ticket.work` runs where general thread/DM recall is skipped).
 */
export const loadSessionCorrectionsBlock = async (
  pool: Pool | undefined,
  scope: SessionCorrectionsScope,
  query?: string,
): Promise<{ block: string | null; corrections: CorrectionRecord[] }> => {
  if (!pool) return { block: null, corrections: [] }
  try {
    const corrections = await listActiveCorrections(
      {
        agentId: scope.agentId,
        channelId: scope.channelId,
        logRecall: {
          outputAudienceId: scope.projectId ?? scope.organizationId,
          outputAudienceType: scope.projectId ? 'project' : 'organization',
          requesterUserId: scope.requesterUserId ?? undefined,
          sessionId: scope.sessionId,
        },
        organizationId: scope.organizationId,
        projectId: scope.projectId ?? null,
        query,
      },
      pool,
    )
    return { block: formatCorrectionsBlock(corrections), corrections }
  } catch {
    return { block: null, corrections: [] }
  }
}

/**
 * Assemble compact, disclosure-safe engineering session context for a run:
 * - Two-tier team + project `development.md` docs (auto-loaded whenever the
 *   run is ticket work, holds coding/executor tools, or has engineering skills)
 * - Active remembered corrections for this project/org
 */
export const loadSessionEngineeringContext = async (input: {
  consumedSources?: ConsumedSourceSink
  enabledSkillSlugs: readonly string[]
  hasExecutorTools: boolean
  isTicketWork: boolean
  pool: Pool | undefined
  prisma: PrismaClient | undefined
  query?: string
  scope: SessionCorrectionsScope
}): Promise<{
  block: string | null
  corrections: CorrectionRecord[]
  developmentDocs: LoadedDevelopmentDoc[]
}> => {
  const autoLoadDocs = shouldAutoLoadDevelopmentDocs({
    enabledSkillSlugs: input.enabledSkillSlugs,
    hasExecutorTools: input.hasExecutorTools,
    isTicketWork: input.isTicketWork,
  })
  const [devDocsResult, correctionsResult] = await Promise.all([
    autoLoadDocs
      ? loadDevelopmentDocsBlock(input.prisma, {
        consumedSources: input.consumedSources,
        organizationId: input.scope.organizationId,
        projectId: input.scope.projectId ?? null,
        teamId: input.scope.teamId ?? null,
      })
      : Promise.resolve({ block: null, docs: [] as LoadedDevelopmentDoc[] }),
    loadSessionCorrectionsBlock(input.pool, input.scope, input.query),
  ])

  const block = [devDocsResult.block, correctionsResult.block]
    .filter((value): value is string => Boolean(value))
    .join('\n\n') || null

  return {
    block,
    corrections: correctionsResult.corrections,
    developmentDocs: devDocsResult.docs,
  }
}

/**
 * Append compact team + project `development.md` guidelines and remembered
 * corrections to a `coding_session_start` task so every coding agent session
 * starts with how this team and project build — without bloating the CTO's
 * cached prompt anchor.
 */
export const enrichCodingSessionStartTask = async (
  pool: Pool | undefined,
  scope: SessionCorrectionsScope,
  task: string,
  prisma?: PrismaClient,
): Promise<string> => {
  const trimmed = task.trim()
  if (!trimmed) return task

  const needsDocs = Boolean(prisma) && !trimmed.includes(DEVELOPMENT_DOCS_HEADER)
  const needsCorrections = !trimmed.includes('Past corrections to remember')
  if (!needsDocs && !needsCorrections) return task

  const [devDocs, corrections] = await Promise.all([
    needsDocs
      ? loadDevelopmentDocsBlock(prisma, {
        organizationId: scope.organizationId,
        projectId: scope.projectId ?? null,
        teamId: scope.teamId ?? null,
      })
      : Promise.resolve({ block: null, docs: [] as LoadedDevelopmentDoc[] }),
    needsCorrections
      ? loadSessionCorrectionsBlock(pool, scope, trimmed)
      : Promise.resolve({ block: null, corrections: [] as CorrectionRecord[] }),
  ])

  const additions = [devDocs.block, corrections.block].filter((v): v is string => Boolean(v))
  if (additions.length === 0) return task
  return `${trimmed}\n\n${additions.join('\n\n')}`
}
