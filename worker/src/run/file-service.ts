import { loadConfig } from '@nessie/config'
import { createFileService, getStorage, type FileService } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'

/**
 * The most a tool may bring in from outside and store as a file — a browser
 * download, a mail attachment saved from a mailbox. Big enough for reports,
 * exports and receipts; small enough not to bloat a run.
 */
export const FETCHED_FILE_MAX_BYTES = 25 * 1024 * 1024

/**
 * The worker's handle on the single FileService chokepoint (storage bytes +
 * Attachment row + stored-bytes accounting), shared by every worker path that
 * touches attachment bytes: the `attachment_*` tools and the prompt builder
 * that inlines a message's images for the model.
 *
 * Built from config per call — the service is a stateless facade over prisma
 * and the storage backend — so nothing in the worker has a reason to reach for
 * `getStorage` or `prisma.attachment` on its own.
 */
export const fileServiceFor = (prisma: PrismaClient): FileService => {
  const config = loadConfig()
  return createFileService({
    prisma,
    storage: getStorage(config.storage),
    maxUploadBytes: config.storage.maxUploadBytes,
    signedDownloadMinBytes: config.storage.signedDownloadMinBytes,
  })
}
