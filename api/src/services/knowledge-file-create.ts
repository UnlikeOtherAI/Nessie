import { Readable } from 'node:stream'
import { isMarkdownAttachment, KnowledgeInferenceOriginError, MARKDOWN_IMPORT_MAX_BYTES, type KnowledgeProvider,
  type KnowledgeSpaceRecord } from '@nessie/knowledge'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { readStreamCapped } from '../lib/markdown.js'
import { emitAuditEvent } from './audit.js'
import { enqueueKnowledgeExtract } from './knowledge-file-extract.js'
import { storeFileWithRollback, type StoreFileWithRollbackInput } from './knowledge-file-store.js'

export const createKnowledgeFilePage = async (
  { prisma, provider, fileService }: { prisma: PrismaClient; provider: KnowledgeProvider; fileService: FileService },
  input: { actor: AuthorizedActionContext; space: KnowledgeSpaceRecord; parentPageId?: string | undefined;
    title?: string | undefined; filename: string; mime: string; body: StoreFileWithRollbackInput['body'];
    auditRequest?: { ipAddress: string; userAgent?: string | undefined } | undefined },
) => {
  const { actor, space, filename, mime } = input
  const { organizationId } = actor.tenant
  const authorId = actor.actor.actorId
  const markdown = isMarkdownAttachment({ filename, mime })
  let body = input.body
  if (markdown) {
    const bytes = await readStreamCapped(body, MARKDOWN_IMPORT_MAX_BYTES, { drain: true })
    if (!bytes || body.truncated) return { kind: 'truncated', markdown } as const
    body = Object.assign(Readable.from([bytes]), { truncated: false })
  }
  const outcome = await storeFileWithRollback(fileService, {
    attribution: attributionFromActorContext(actor), body, filename, mime, organizationId, uploaderId: authorId,
    scope: { projectId: space.projectId, teamId: space.teamId, spaceId: space.id },
  }, (attachmentId) => provider.createPage({
    attachmentId, authorId, authorType: actor.actor.actorType === 'agent' ? 'agent' : 'user', createdBy: authorId,
    kind: 'file', organizationId, parentPageId: input.parentPageId ?? null, projectId: space.projectId,
    spaceId: space.id, title: input.title ?? filename,
  }))
  if (outcome.kind === 'truncated') return { ...outcome, markdown }
  const { attachmentId, row: page } = outcome
  await emitAuditEvent(prisma, {
    actorContext: actor, action: 'kb.page.created', resourceType: 'knowledge_page', resourceId: page.id,
    outcome: 'success', metadata: { spaceId: space.id, title: page.title, kind: 'file',
      ...(markdown ? { importedFrom: 'markdown' } : {}) },
    ...input.auditRequest,
  })
  if (!markdown && page.kind === 'file' && page.latestVersion) {
    try {
      await enqueueKnowledgeExtract(prisma, {
        organizationId, pageId: page.id, versionId: page.latestVersion.id, attachmentId, filename, mime,
      })
    } catch (error) {
      // The extractor compensates a missing inference origin by rolling back
      // the page or version. Clean up the now-unreferenced bytes as well.
      if (error instanceof KnowledgeInferenceOriginError) {
        await fileService.delete(attachmentId, organizationId, attributionFromActorContext(actor), undefined,
          { onlyUnreferenced: true }).catch(() => undefined)
      }
      throw error
    }
  }
  return outcome
}
