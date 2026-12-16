import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { TaskEventOriginSchema, TaskStatusSchema } from '@nessie/schemas'
import type { LockedBoardSource, LockedSourceLink } from './board-source-item-lock.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { resolveHomeColumnId, recordColumnEntered } from './task-column-events.js'

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
/** Excludes only audit evidence and the separately checked source relation. */
export const managedLocalPin = (link: object): string => hash(Object.fromEntries(Object.entries(link)
  .filter(([key]) => key !== 'source' && key !== 'managedWriteOutcome')))
export const managedSourcePin = (source: LockedBoardSource): string => hash({
  id: source.id, organizationId: source.organizationId, projectId: source.projectId, boardId: source.boardId,
  connectionId: source.connectionId, provider: source.provider, containerKey: source.containerKey,
  container: source.container, config: source.linearBoardConfig, states: source.stateMapping,
  fields: source.fieldMappings, writeMode: source.writeMode,
})
const OutcomeSchema = z.object({ attemptId: z.string().uuid(), fingerprint: z.string(),
  authorityEpochId: z.string().uuid().optional(),
  providerUpdatedAt: z.string().datetime(),
  sourcePin: z.string(), baselinePin: z.string(), reconciledPin: z.string().nullable(),
  projectId: z.string().uuid(), boardId: z.string().uuid(), beforeStatus: TaskStatusSchema,
  fromColumnId: z.string().uuid().nullable(), authorship: z.object({
    by: z.string(), origin: TaskEventOriginSchema,
  }),
}).strict()
export type ManagedWriteOutcome = z.infer<typeof OutcomeSchema>
export const readManagedOutcome = (link: LockedSourceLink, source: LockedBoardSource) => {
  const parsed = OutcomeSchema.safeParse(link.managedWriteOutcome)
  if (!parsed.success) return null
  const data = parsed.data
  return data.attemptId === link.managedWriteAttemptId && data.sourcePin === managedSourcePin(source)
    && data.projectId === link.task.projectId && data.boardId === link.task.boardId ? data : null
}
/** Called only after ordinary canonical authority checks, while the task is locked.
 * The accepted effect's actor is historical lineage, never permission for a new action. */
export const reconcileManagedOutcome = async (
  tx: Prisma.TransactionClient, taskId: string, evidence: ManagedWriteOutcome,
): Promise<void> => {
  const include = { task: { include: { board: { select: { archivedAt: true } } } } } as const
  const link = await tx.taskExternalLink.findUniqueOrThrow({ where: { taskId }, include })
  const scope = { organizationId: link.organizationId, projectId: evidence.projectId }
  if (evidence.beforeStatus !== link.task.status) await recordTaskEvent(tx, { taskId, scope,
    eventType: 'status_changed', payload: { ...evidence.authorship, from: evidence.beforeStatus,
      to: link.task.status, boardId: link.task.boardId, remoteStateId: link.remoteStateId } })
  await recordColumnEntered(tx, { taskId, scope, authorship: evidence.authorship,
    fromColumnId: evidence.fromColumnId, toColumnId: await resolveHomeColumnId(tx, link.task) })
  // Only committed local apply earns an echo marker. Retain evidence until a newer change/attempt.
  const marked = await tx.taskExternalLink.update({ where: { id: link.id }, data: {
    outboundFingerprint: evidence.fingerprint, lastOutboundAt: new Date(),
  }, include })
  // Recording the column event updates the task's admission pointer.
  await tx.taskExternalLink.update({ where: { id: link.id }, data: {
    managedWriteOutcome: { ...evidence, reconciledPin: managedLocalPin(marked) },
    updatedAt: marked.updatedAt,
  } })
}
