import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'

import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import {
  createSpreadsheetModelCache,
  createSpreadsheetService,
  type SpreadsheetServiceDeps,
} from '../src/spreadsheet/index.js'
import { originalKnowledgeFixture, type OriginalKnowledgeFixture } from './original-knowledge-fixture.js'
import { registerOriginalSpreadsheetService } from './original-spreadsheet-operations.js'

/**
 * The seed and the doubles every spreadsheet test shares.
 *
 * Each case uses an original issued SSO person in its own organization and
 * Team. The protected database parent retains journals until disposal.
 */

export const dbAvailable = Boolean(process.env['DATABASE_URL'])

export type SpreadsheetSeed = {
  prisma: PrismaClient
  contentPrisma: PrismaClient
  run: OriginalKnowledgeFixture['run']
  provider: OriginalKnowledgeFixture['provider']
  organizationId: string
  teamId: string
  projectId: string
  spaceId: string
  userId: string
  otherUserId: string
  files: FakeFileService
  teardown: () => Promise<void>
}

/**
 * A `FileService` that keeps bytes in memory but writes **real** `Attachment`
 * rows: `addFileVersion` reads the row back to decide whether the attachment is
 * Markdown, and `purgeKnowledgePageFiles` walks the same table, so a double
 * that skipped the rows would pass tests the production path fails.
 */
export type FakeFileService = FileService & {
  bytes: Map<string, Buffer>
  deleted: string[]
}

export const createFakeFileService = (prisma: PrismaClient): FakeFileService => {
  const bytes = new Map<string, Buffer>()
  const deleted: string[] = []

  const service = {
    bytes,
    deleted,
    store: async (input: Parameters<FileService['store']>[0]) => {
      const chunks: Buffer[] = []
      for await (const chunk of input.body) chunks.push(Buffer.from(chunk as Buffer))
      const body = Buffer.concat(chunks)
      const attachment = await prisma.attachment.create({
        data: {
          organizationId: input.organizationId,
          ...(input.scope?.teamId ? { teamId: input.scope.teamId } : {}),
          uploaderId: input.uploaderId ?? null,
          knowledgePageId: input.knowledgePageId ?? null,
          kind: 'file',
          mime: input.mime,
          filename: input.filename,
          sizeBytes: BigInt(body.byteLength),
          storageKey: `memory/${randomUUID()}`,
        },
      })
      bytes.set(attachment.id, body)
      return { attachment, bytesWritten: body.byteLength }
    },
    openStream: async (attachmentId: string, organizationId: string) => {
      const attachment = await prisma.attachment.findFirst({
        where: { id: attachmentId, organizationId },
      })
      const body = bytes.get(attachmentId)
      if (!attachment || !body) return null
      return { stream: Readable.from([body]), attachment }
    },
    openDownload: async () => null,
    delete: async (attachmentId: string, organizationId: string) => {
      deleted.push(attachmentId)
      bytes.delete(attachmentId)
      await prisma.attachment.deleteMany({ where: { id: attachmentId, organizationId } })
      return true
    },
    purgeKnowledgePageFiles: async (pageId: string, organizationId: string) => {
      const pageAttachments = await prisma.attachment.findMany({
        where: { knowledgePageId: pageId, organizationId },
        select: { id: true },
      })
      const versions = await prisma.knowledgePageVersion.findMany({
        where: { pageId, attachmentId: { not: null } },
        select: { attachmentId: true },
      })
      for (const id of [
        ...pageAttachments.map((row) => row.id),
        ...versions.map((row) => row.attachmentId).filter((id): id is string => Boolean(id)),
      ]) {
        deleted.push(id)
        bytes.delete(id)
        await prisma.attachment.deleteMany({ where: { id, organizationId } })
      }
    },
    purgeEmailMessageFiles: async () => undefined,
    checkQuota: async () => ({ allowed: true }),
    currentUsage: async () => ({ usedBytes: 0n, limitBytes: null }),
    usageForScope: async () => 0n,
    setThumbnail: async () => undefined,
  } as unknown as FakeFileService

  return service
}

export const seedSpreadsheetFixture = async (label: string): Promise<SpreadsheetSeed> => {
  const f = await originalKnowledgeFixture(label)
  const { prisma, contentPrisma, project } = f
  const organizationId = f.organization.id
  const userId = f.user.id
  const otherUserId = f.otherUser.id
  const space = await prisma.knowledgeSpace.create({
    data: {
      organizationId,
      teamId: f.team.id,
      projectId: project.id,
      name: `${label} space`,
      visibility: 'project',
      createdBy: userId,
    },
  })

  return {
    prisma,
    contentPrisma,
    run: f.run,
    provider: f.provider,
    organizationId,
    teamId: f.team.id,
    projectId: project.id,
    spaceId: space.id,
    userId,
    otherUserId,
    files: createFakeFileService(contentPrisma),
    teardown: f.teardown,
  }
}

export type TestService = ReturnType<typeof createSpreadsheetService> & {
  published: { event: string; pageId: string; data: unknown }[]
  compactions: { pageId: string; seq: number }[]
}

/**
 * A service instance. Tests that prove the cache is not an authority build
 * two of them over one database, which is only meaningful because the cache is
 * closure state of this factory rather than module scope.
 */
export const createTestService = (
  seed: SpreadsheetSeed,
  options: { cache?: SpreadsheetServiceDeps['cache'] } = {},
): TestService => {
  const provider = createNativeKnowledgeProvider(seed.contentPrisma)
  const published: TestService['published'] = []
  const compactions: TestService['compactions'] = []
  const service = createSpreadsheetService({
    prisma: seed.contentPrisma,
    fileService: seed.files,
    cache: options.cache ?? createSpreadsheetModelCache(),
    createPage: (input) => provider.createPage(input),
    addFileVersion: (input) => provider.addFileVersion(input),
    publish: async (event, input) => {
      published.push({ event, pageId: input.pageId, data: input.data })
    },
    enqueueCompaction: async (input) => {
      compactions.push({ pageId: input.pageId, seq: input.seq })
    },
  })
  registerOriginalSpreadsheetService(service, seed.run)
  return Object.assign(service, { published, compactions })
}

export const attributionFor = (seed: SpreadsheetSeed) =>
  ({
    organizationId: seed.organizationId,
    actorType: 'user',
    actorId: seed.userId,
  }) as unknown as Parameters<
    typeof import('../src/spreadsheet/snapshot.js').createSpreadsheetSnapshot
  >[1]['attribution']

export const userActor = (seed: SpreadsheetSeed) =>
  ({ type: 'user' as const, id: seed.userId, displayName: 'Sheet tester' })
