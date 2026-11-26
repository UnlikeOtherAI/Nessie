import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PrismaClient } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'

export async function financeFixtureFiles(prisma: PrismaClient) {
  const root = fileURLToPath(new URL('../../.artifacts/finance-fixtures/', import.meta.url))
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'documents-'))
  const files = createFileService({ prisma, storage: getStorage({ provider: 'filesystem', localPath: directory }),
    maxUploadBytes: 16 * 1024 * 1024 })
  return { files, close: () => rm(directory, { recursive: true, force: true }) }
}
