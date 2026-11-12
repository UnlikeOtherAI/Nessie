import { Readable } from 'node:stream'
import { Prisma, type PrismaClient } from '@prisma/client'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import { lockKnowledgeCreation, knowledgeTransformationKey, lockKnowledgeTransformationSource,
  pinKnowledgeTransformationSource, type KnowledgePageRecord, type KnowledgePageVersionRecord,
  type NativeKnowledgeProvider } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { archiveExtractionPlan, type readArchive } from '../lib/archive.js'
import { createKnowledgePageWithReceiptInTransaction, knowledgeCreationHashes,
  knowledgeCreationScope, isKnowledgeCreationStaging } from './knowledge-page-creations.js'

type Member = { path: string; attachmentId: string }
export const stagedArchiveMembers = (value: Prisma.JsonValue | null): Member[] => {
  if (value === null) return []
  if (!Array.isArray(value) || !value.every(item => item && typeof item === 'object' && !Array.isArray(item)
    && typeof item['path'] === 'string' && typeof item['attachmentId'] === 'string')) {
    throw new Error('Invalid archive staging receipt')
  }
  return value as Member[]
}

class StagedElsewhere extends Error {}
export class ArchiveSiblingExists extends Error {}

/** Stored members belong to the ordinary creation receipt until the whole tree commits. */
export const extractKnowledgeArchive = async (deps: {
  prisma: PrismaClient; fileService: FileService; provider: NativeKnowledgeProvider
}, input: {
  actor: AuthorizedActionContext; page: KnowledgePageRecord; version: KnowledgePageVersionRecord
  history: KnowledgePageVersionRecord[]; title: string; key?: string
  unpacked: Awaited<ReturnType<typeof readArchive>>; revalidate: () => Promise<void>
}): Promise<{ folderId: string; title: string }> => {
  const { prisma, fileService, provider } = deps
  const { actor, page, title } = input
  const source = pinKnowledgeTransformationSource(page, input.version, input.history)
  const body = { operation: 'unarchive', source, title, parentPageId: page.parentPageId }
  const key = input.key ?? knowledgeTransformationKey(body)
  const scope = knowledgeCreationScope(actor, page.spaceId, key)
  const hashes = knowledgeCreationHashes(body)
  const plan = archiveExtractionPlan(input.unpacked.entries)
  if (!plan.files.length) throw new Error('Archive contains no files')
  const checkReceipt = async (tx: Prisma.TransactionClient) => {
    await lockKnowledgeCreation(tx, scope)
    const receipt = await tx.knowledgePageCreationReceipt.findFirst({ where: scope })
    if (receipt && receipt.inputHash !== hashes.inputHash) throw new Error('Archive creation key conflict')
    return receipt
  }
  // No visible page exists while this receipt only owns uploaded members.
  await prisma.$transaction(async tx => {
    const receipt = await checkReceipt(tx)
    if (!receipt) await tx.knowledgePageCreationReceipt.create({ data: {
      ...scope, ...hashes, parentPageId: page.parentPageId, createdRevision: 0,
      stagedAttachments: [], stagedAt: new Date(),
    } })
  })
  for (const entry of plan.files) {
    const receipt = await prisma.knowledgePageCreationReceipt.findFirstOrThrow({ where: scope })
    const staged = stagedArchiveMembers(receipt.stagedAttachments)
    if (!isKnowledgeCreationStaging(receipt) || staged.some(m => m.path === entry.name)) continue
    const bytes = input.unpacked.files.get(entry.name)
    if (!bytes) throw new Error('Missing archive member')
    try {
      await fileService.store({ organizationId: scope.organizationId, uploaderId: actor.actor.actorId,
        filename: entry.name.split('/').at(-1) ?? entry.name, mime: 'application/octet-stream',
        attribution: attributionFromActorContext(actor), body: Readable.from([bytes]),
        scope: { projectId: page.projectId, teamId: scope.teamId, spaceId: page.spaceId },
        onStored: async (tx, attachment) => {
          const current = await checkReceipt(tx)
          if (!current) throw new Error('Archive receipt missing')
          const members = stagedArchiveMembers(current.stagedAttachments)
          if (!isKnowledgeCreationStaging(current) || members.some(m => m.path === entry.name)) {
            throw new StagedElsewhere()
          }
          await tx.knowledgePageCreationReceipt.update({ where: { id: current.id }, data: {
            stagedAttachments: [...members, { path: entry.name, attachmentId: attachment.id }], stagedAt: new Date(),
          } })
        },
      })
    } catch (error) {
      if (!(error instanceof StagedElsewhere)) throw error
    }
  }
  const result = await prisma.$transaction(async tx => {
    const receipt = await checkReceipt(tx)
    if (!receipt) throw new Error('Archive receipt missing')
    await lockKnowledgeTransformationSource(tx, scope.organizationId, source)
    await input.revalidate()
    if (!isKnowledgeCreationStaging(receipt)) {
      const root = receipt.pageId ? await tx.knowledgePage.findFirst({ where: {
        id: receipt.pageId, organizationId: scope.organizationId, deletedAt: null, status: { not: 'archived' },
        spaceId: scope.spaceId,
      }, select: { id: true, title: true } }) : null
      if (!root) throw new Error('Extracted folder is no longer available')
      return { folderId: root.id, title: root.title }
    }
    // Serialize sibling admission with canonical create/move writers, not only retries of this receipt.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${page.spaceId}), hashtext('knowledge_tree_move'))`
    const sibling = await tx.knowledgePage.findFirst({ where: { organizationId: scope.organizationId,
      spaceId: page.spaceId, parentPageId: page.parentPageId, title, deletedAt: null, status: { not: 'archived' } } })
    if (sibling) throw new ArchiveSiblingExists()
    const members = new Map(stagedArchiveMembers(receipt.stagedAttachments).map(m => [m.path, m.attachmentId]))
    const base = { organizationId: scope.organizationId, projectId: page.projectId, spaceId: page.spaceId,
      authorId: actor.actor.actorId, authorType: actor.actor.actorType === 'agent' ? 'agent' as const : 'user' as const,
      createdBy: actor.actor.actorId, ...source.disclosure, metadataDisclosure: source.disclosure }
    const created = await createKnowledgePageWithReceiptInTransaction(tx, provider, actor, key, body,
      { ...base, kind: 'folder', title, parentPageId: page.parentPageId }, async (client, root) => {
        const folders = new Map<string, string>([['', root.id]])
        for (const path of plan.folders) {
          const parts = path.split('/')
          const folder = await provider.createPageInTransaction(client, { ...base, kind: 'folder',
            title: parts.at(-1) ?? path, parentPageId: folders.get(parts.slice(0, -1).join('/')) ?? root.id })
          folders.set(path, folder.id)
        }
        for (const entry of plan.files) {
          const attachmentId = members.get(entry.name)
          if (!attachmentId) throw new Error('Archive staging expired; retry extraction')
          const parts = entry.name.split('/')
          await provider.createPageInTransaction(client, { ...base, kind: 'file', title: parts.at(-1) ?? entry.name,
            parentPageId: folders.get(parts.slice(0, -1).join('/')) ?? root.id, attachmentId })
        }
      })
    if (!created.page) throw new Error('Archive creation did not commit')
    return { folderId: created.page.id, title: created.page.title }
  }, { timeout: 30_000 })
  return result
}

/** Abandoned staging never leaves visible placeholders; its file owner retires exact keys durably. */
export const sweepArchiveStaging = async (prisma: PrismaClient, files: FileService): Promise<void> => {
  const expired = await prisma.knowledgePageCreationReceipt.findMany({ where: {
    createdRevision: 0, stagedAt: { lt: new Date(Date.now() - 3_600_000) },
  }, orderBy: { stagedAt: 'asc' }, take: 25 })
  for (const candidate of expired) await prisma.$transaction(async tx => {
    const scope = { organizationId: candidate.organizationId, teamId: candidate.teamId, actorId: candidate.actorId,
      actorType: candidate.actorType, spaceId: candidate.spaceId, key: candidate.key }
    await lockKnowledgeCreation(tx, scope)
    const row = await tx.knowledgePageCreationReceipt.findUniqueOrThrow({ where: { id: candidate.id } })
    if (!isKnowledgeCreationStaging(row) || !row.stagedAt || row.stagedAt.getTime() >= Date.now() - 3_600_000) return
    for (const member of stagedArchiveMembers(row.stagedAttachments)) {
      await files.retireUnreferencedFileInTransaction(tx, member.attachmentId, row.organizationId, {
        organizationId: row.organizationId, actorId: row.actorId, actorType: 'service',
        systemComponent: 'archive-staging-cleanup',
      })
    }
    await tx.knowledgePageCreationReceipt.update({
      where: { id: row.id }, data: { stagedAttachments: [], stagedAt: null },
    })
  })
}
