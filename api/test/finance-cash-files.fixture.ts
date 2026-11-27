import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PrismaClient } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'

export async function financeCashFileFixture(prisma: PrismaClient) {
  const localPath = await mkdtemp(join(tmpdir(), 'nessie-cash-test-'))
  const storage = getStorage({ provider: 'filesystem', localPath })
  return {
    service: createFileService({ prisma, storage, maxUploadBytes: 5 * 1024 * 1024 }),
    close: () => rm(localPath, { recursive: true, force: true }),
  }
}
