import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Prisma, type PrismaClient } from '@prisma/client'
import { createFileService, getStorage, type FileService } from '@nessie/runtime'
import type { CrmProfileDeps } from '../src/services/comms/crm-records/access.js'
import { FinanceNativeArtifactError } from '../src/services/finance-native-artifacts/contract.js'
import { financeDocumentLifecycleFor } from '../src/services/finance-native-legal/lifecycle.js'

export async function financeFixtureFiles(prisma: PrismaClient) {
  const root = fileURLToPath(new URL('../../.artifacts/finance-fixtures/', import.meta.url))
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'documents-'))
  const files = createFileService({ prisma, storage: getStorage({ provider: 'filesystem', localPath: directory }),
    maxUploadBytes: 16 * 1024 * 1024 })
  return { files, close: () => rm(directory, { recursive: true, force: true }) }
}

// The public artifact operation recovers its original upload on retry. A saturated test database
// can time out in FileService's quota transaction during setup.
export function financeFixtureLifecycle(crm: CrmProfileDeps, files: FileService) {
  const lifecycle = financeDocumentLifecycleFor(crm, files)
  const prepare = async (...args: Parameters<typeof lifecycle.artifacts.prepare>) => {
    try { return await lifecycle.artifacts.prepare(...args) } catch (error) {
      if (!(error instanceof FinanceNativeArtifactError) || error.code !== 'storage_unavailable') throw error
      const cause = error.cause
      const code = cause instanceof Prisma.PrismaClientKnownRequestError ? cause.code
        : cause instanceof Prisma.PrismaClientInitializationError ? cause.errorCode : undefined
      if (code !== 'P2028' && code !== 'P1001' && code !== 'P2024') throw error
      return lifecycle.artifacts.prepare(...args)
    }
  }
  return { ...lifecycle, artifacts: { ...lifecycle.artifacts, prepare } }
}
