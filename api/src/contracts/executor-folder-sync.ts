import {
  FolderSyncComputersResponseSchema,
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
  FolderSyncHeldDeletesDecisionRequestSchema,
  FolderSyncResolveConflictRequestSchema,
  FolderSyncResolveConflictResponseSchema,
  FolderSyncStatusQuerySchema,
  FolderSyncStatusResponseSchema,
  FolderSyncTransitionRequestSchema,
}

/**
 * `POST …/confirm`: the owner allows sync on this computer, and there is
 * nothing to choose — every document they can read is mirrored. An admin
 * release a native app still holds may send its retired `includeSensitive`;
 * it is accepted and never read.
 */
export const FolderSyncConfirmBodySchema = z.object({ includeSensitive: z.boolean().optional() }).strict()

export const FolderSyncExecutorParamsSchema = z.object({ executorId: z.string().uuid() })

export const FolderSyncConflictParamsSchema = FolderSyncExecutorParamsSchema.extend({
  conflictId: z.string().uuid(),
})
