import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Prisma, PrismaClient } from '@prisma/client'
import { loadEmailAttachments, type EmailAttachment, type FileService } from '@nessie/runtime'
import { z } from 'zod'

const FileSchema = z.object({
  sourceId: z.string(), filename: z.string(), mime: z.string(), digest: z.string(),
  snapshotId: z.string().nullable(),
})
const FilesSchema = z.array(FileSchema)

export const outboundFileManifest = (files: readonly EmailAttachment[] = []) => files.map((file) => ({
  sourceId: file.id, filename: file.filename, mime: file.mime,
  digest: createHash('sha256').update(file.bytes).digest('hex'), snapshotId: null,
}))

class AlreadyStaged extends Error {}

/** Snapshot each file before the row becomes dispatchable. Storage and its manifest commit together. */
export const stageOutboundFiles = async (
  deps: { prisma: PrismaClient; files?: FileService },
  emailId: string,
  files: readonly EmailAttachment[],
  recovering = false,
): Promise<void> => {
  const email = await deps.prisma.emailMessage.findUniqueOrThrow({ where: { id: emailId },
    select: { deliveryState: true, organizationId: true, outboundAttachments: true,
      mailbox: { select: { agentId: true, channel: { select: { teamId: true, projectId: true } } } } } })
  const manifest = FilesSchema.parse(email.outboundAttachments)
  const expected = outboundFileManifest(files)
  if (recovering) {
    for (const file of expected) {
      const copied = manifest.find((entry) => entry.sourceId === file.sourceId && entry.snapshotId)
      if (copied) file.digest = copied.digest
    }
  }
  if (JSON.stringify(manifest.map(({ snapshotId: _snapshotId, ...file }) => file))
    !== JSON.stringify(expected.map(({ snapshotId: _snapshotId, ...file }) => file))) {
    throw new Error('This email send request changed its attachments')
  }
  if (email.deliveryState !== null || manifest.length === 0) return
  if (!deps.files) throw new Error('Email file storage is unavailable')
  for (const file of files) {
    const current = await deps.prisma.emailMessage.findUniqueOrThrow({ where: { id: emailId },
      select: { outboundAttachments: true } })
    if (FilesSchema.parse(current.outboundAttachments).find((entry) => entry.sourceId === file.id)?.snapshotId) continue
    await deps.files.store({
      organizationId: email.organizationId, uploaderId: null, emailMessageId: emailId,
      filename: file.filename, mime: file.mime, body: Readable.from(file.bytes), scope: email.mailbox.channel,
      attribution: { organizationId: email.organizationId, actorId: email.mailbox.agentId,
        actorType: 'agent', agentId: email.mailbox.agentId, systemComponent: 'agent-email.outbound' },
      admit: async (tx, snapshotId) => {
        await tx.$queryRaw`SELECT id FROM email_messages WHERE id = ${emailId}::uuid FOR UPDATE`
        const latest = await tx.emailMessage.findUniqueOrThrow({ where: { id: emailId },
          select: { outboundAttachments: true, deliveryState: true } })
        const entries = FilesSchema.parse(latest.outboundAttachments)
        const entry = entries.find((candidate) => candidate.sourceId === file.id)
        if (!entry || entry.snapshotId || latest.deliveryState !== null) throw new AlreadyStaged()
        entry.snapshotId = snapshotId
        await tx.emailMessage.update({ where: { id: emailId },
          data: { outboundAttachments: entries as Prisma.InputJsonValue } })
      },
    }).catch((error: unknown) => { if (!(error instanceof AlreadyStaged)) throw error })
  }
  const ready = await deps.prisma.emailMessage.findUniqueOrThrow({ where: { id: emailId },
    select: { outboundAttachments: true } })
  if (FilesSchema.parse(ready.outboundAttachments).some((file) => !file.snapshotId)) {
    throw new Error('Email attachments are still being prepared')
  }
  await deps.prisma.emailMessage.updateMany({ where: { id: emailId, deliveryState: null },
    data: { deliveryState: 'queued' } })
}

export const readOutboundFiles = async (
  deps: { prisma: PrismaClient; files?: FileService },
  email: { id: string; organizationId: string; outboundAttachments: Prisma.JsonValue },
) => {
  const entries = FilesSchema.parse(email.outboundAttachments)
  if (!entries.length) return []
  if (!deps.files || entries.some((file) => !file.snapshotId)) throw new Error('Email attachments are unavailable')
  const files = await loadEmailAttachments({ prisma: deps.prisma, files: deps.files }, {
    organizationId: email.organizationId, attachmentIds: entries.map((file) => file.snapshotId!),
    authorize: async (file) => {
      if (file.emailMessageId !== email.id) throw new Error('Email attachment is unavailable')
    },
  })
  return files.map((file) => ({ filename: file.filename, contentType: file.mime, content: file.bytes }))
}

/** The durable send intent can resume preparation even when its original tool process died. */
export const resumeOutboundFiles = async (
  deps: { prisma: PrismaClient; files?: FileService },
  email: { id: string; organizationId: string; outboundAttachments: Prisma.JsonValue },
) => {
  const manifest = FilesSchema.parse(email.outboundAttachments)
  if (!deps.files) throw new Error('Email file storage is unavailable')
  const files = await loadEmailAttachments({ prisma: deps.prisma, files: deps.files }, {
    organizationId: email.organizationId, attachmentIds: manifest.map((file) => file.snapshotId ?? file.sourceId),
    // Admission occurred before the durable send intent was written. Only the
    // exact immutable files named there may finish this already-authorized copy.
    authorize: async (file) => {
      if (manifest.some((entry) => entry.snapshotId === file.id) && file.emailMessageId !== email.id) {
        throw new Error('Email attachment snapshot is unavailable')
      }
    },
  })
  const expected = outboundFileManifest(files)
  if (expected.some((file, index) => (!manifest[index]?.snapshotId && file.digest !== manifest[index]?.digest)
    || file.filename !== manifest[index]?.filename || file.mime !== manifest[index]?.mime)) {
    throw new Error('Email attachments changed during preparation')
  }
  const sources = files.map((file, index) => ({ ...file, id: manifest[index]!.sourceId }))
  await stageOutboundFiles(deps, email.id, sources, true)
}
