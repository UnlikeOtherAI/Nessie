import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'

export type BoardSourceSyncDeps = {
  prisma: PrismaClient
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  /** Public callback base, for registering vendor webhooks. Null disables them. */
  publicApiUrl: string | null
  enqueueHealthAlert: (input: { sourceId: string; revision: number }) => Promise<void>
  publishBoardUpdated: (input: { organizationId: string; projectId: string }) => Promise<void>
  /**
   * The file chokepoint provider files are stored through. Absent, files are
   * recorded `pending` and wait for a worker that has one.
   */
  fileService?: Pick<FileService, 'store'>
  /**
   * `task.activity` for one ticket whose comments or files a job changed —
   * content-free, once per ticket per job. Absent, the board's own
   * `board.updated` is the only refresh.
   */
  publishTaskActivity?: (input: {
    organizationId: string
    projectId: string
    taskId: string
  }) => Promise<void>
}
