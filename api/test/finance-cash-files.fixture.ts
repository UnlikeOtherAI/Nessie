import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PrismaClient } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'

/** The ordinary FileService over a throwaway directory, where uploaded receipt originals go. */
export const createReceiptFiles = async (prisma: PrismaClient) => {
  const localPath = await mkdtemp(join(tmpdir(), 'nessie-receipts-'))
  return {
    files: createFileService({ prisma, storage: getStorage({ provider: 'filesystem', localPath }),
      maxUploadBytes: 10 * 1024 * 1024 }),
    close: () => rm(localPath, { recursive: true, force: true }),
  }
}
