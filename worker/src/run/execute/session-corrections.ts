import {
  formatCorrectionsBlock,
  listActiveCorrections,
  type CorrectionRecord,
} from '@nessie/memory'
import type { Pool } from 'pg'

export type SessionCorrectionsScope = {
  agentId: string
  channelId: string
  organizationId: string
  projectId?: string | null
  requesterUserId?: string | null
  sessionId?: string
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
 * Append compact remembered corrections to a `coding_session_start` task so
 * every coding agent session starts with the team's learned rules without
 * bloating the CTO's prompt anchor.
 */
export const enrichCodingSessionStartTask = async (
  pool: Pool | undefined,
  scope: SessionCorrectionsScope,
  task: string,
): Promise<string> => {
  if (!task.trim() || task.includes('Past corrections to remember')) return task
  const { block } = await loadSessionCorrectionsBlock(pool, scope, task)
  if (!block) return task
  return `${task.trim()}\n\n${block}`
}
