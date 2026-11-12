import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'

export const memoryFileService = (prisma: PrismaClient): FileService => {
  const bytes = new Map<string, Buffer>()
  return {
    store: async (input: Parameters<FileService['store']>[0]) => {
      const chunks: Buffer[] = []
      for await (const chunk of input.body) chunks.push(Buffer.from(chunk as Buffer))
      const body = Buffer.concat(chunks)
      const attachment = await prisma.$transaction(async tx => {
        const stored = await tx.attachment.create({
        data: {
          organizationId: input.organizationId,
          uploaderId: input.uploaderId ?? null,
          knowledgePageId: input.knowledgePageId ?? null,
          kind: 'file',
          mime: input.mime,
          filename: input.filename,
          sizeBytes: BigInt(body.byteLength),
          storageKey: `memory/${randomUUID()}`,
        },
      })
        await input.onStored?.(tx, stored, {})
        return stored
      })
      bytes.set(attachment.id, body)
      return { attachment, bytesWritten: body.byteLength }
    },
    openStream: async (attachmentId: string, organizationId: string, range?: { start: number; end: number }) => {
      const attachment = await prisma.attachment.findFirst({
        where: { id: attachmentId, organizationId },
      })
      const body = bytes.get(attachmentId)
      const chunk = range ? body?.subarray(range.start, range.end + 1) : body
      return attachment && chunk ? { stream: Readable.from([chunk]), attachment } : null
    },
    openDownload: async () => null,
    delete: async (attachmentId: string) => {
      bytes.delete(attachmentId)
      await prisma.attachment.deleteMany({ where: { id: attachmentId } })
      return true
    },
    purgeKnowledgePageFiles: async () => undefined,
    scheduleKnowledgePageFileCleanup: async () => undefined,
    purgeEmailMessageFiles: async () => undefined,
    checkQuota: async () => ({ allowed: true }),
    currentUsage: async () => ({ usedBytes: 0n, limitBytes: null }),
    usageForScope: async () => 0n,
    setThumbnail: async () => undefined,
  } as unknown as FileService
}
