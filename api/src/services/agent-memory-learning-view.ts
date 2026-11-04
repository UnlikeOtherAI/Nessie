import { thoughtOfRecord } from '@nessie/memory'
import type { AgentMemoryItem, RememberRevision } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

type EvidenceView = NonNullable<AgentMemoryItem['learning']>
const REASONS = new Set(['passed_in_runs', 'failed_in_run', 'failed_trial', 'marked_reliable',
  'marked_unreliable', 'corrected', 'forgotten'])
export const memoryStateReason = (code: unknown): EvidenceView['stateReason'] =>
  typeof code === 'string' && REASONS.has(code) ? code as EvidenceView['stateReason'] : null

/** Only product-specific use evidence is read locally; lifecycle state comes from the current revision. */
export const learnedRevisionView = async (prisma: PrismaClient,
  revision: RememberRevision, organizationId: string, teamId: string, canEdit: boolean,
): Promise<EvidenceView | undefined> => {
  if (!['procedure', 'template', 'example'].includes(revision.role)) return undefined
  const id = thoughtOfRecord(revision.recordId)
  const thought = id ? await prisma.thought.findFirst({ where: { id, organizationId, teamId, deletedAt: null },
    select: { appliedCount: true, passedCount: true, failedCount: true,
      recalls: { where: { appliedAt: { not: null } }, orderBy: { appliedAt: 'desc' }, take: 1, select: { runId: true } } } }) : null
  return { applied: thought?.appliedCount ?? 0, passed: thought?.passedCount ?? 0, failed: thought?.failedCount ?? 0,
    lastAppliedRunId: thought?.recalls[0]?.runId ?? null,
    canSetReliable: canEdit && !['superseded', 'tombstoned'].includes(revision.state),
    stateReason: memoryStateReason(revision.stateReason?.code) }
}
