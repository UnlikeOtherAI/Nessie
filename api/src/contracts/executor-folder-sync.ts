import {
  FolderSyncComputersResponseSchema,
  FolderSyncConfirmRequestSchema,
  FolderSyncHeldDeletesDecisionRequestSchema,
  FolderSyncResolveConflictRequestSchema,
  FolderSyncResolveConflictResponseSchema,
  FolderSyncStatusQuerySchema,
  FolderSyncStatusResponseSchema,
  FolderSyncTransitionRequestSchema,
} from '@nessie/schemas'
import { z } from 'zod'

// The person's folder-sync routes (docs/standards/folder-sync.md → "Person
// routes"). The bodies and answers are the shared contract the admin reads
// too, so they live in `@nessie/schemas`; this module re-exports them for the
// route and adds the path parameters.
export {
  FolderSyncComputersResponseSchema,
  FolderSyncConfirmRequestSchema,
  FolderSyncHeldDeletesDecisionRequestSchema,
  FolderSyncResolveConflictRequestSchema,
  FolderSyncResolveConflictResponseSchema,
  FolderSyncStatusQuerySchema,
  FolderSyncStatusResponseSchema,
  FolderSyncTransitionRequestSchema,
}

export const FolderSyncExecutorParamsSchema = z.object({ executorId: z.string().uuid() })

export const FolderSyncConflictParamsSchema = FolderSyncExecutorParamsSchema.extend({
  conflictId: z.string().uuid(),
})
