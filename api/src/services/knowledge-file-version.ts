import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import { isHtmlFilePage, type KnowledgePageRecord, type KnowledgeProvider } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { Readable } from 'node:stream'

import { enqueueKnowledgeFileExtraction } from './knowledge-file-indexing.js'
import { storeFileWithRollback } from './knowledge-file-store.js'
import { withKnowledgeInferenceActorContext } from './knowledge-inference-origin.js'

export class FileVersionPageNotFound extends Error {}

/** The upload and MCP adapters admit access first, then use this one version writer. */
export const writeKnowledgeFileVersion = async (input: {
  actor: AuthorizedActionContext
  body: Readable & { truncated: boolean }
  fileService: FileService
  filename: string
  markdown: boolean
  mime: string
  page: KnowledgePageRecord
  prisma: PrismaClient
  provider: KnowledgeProvider
  expectedLatestVersionId?: string
  expectedDraftRevision?: number
  versionIntent?: Parameters<KnowledgeProvider['addFileVersion']>[0]['versionIntent']
  onCleanupError?: (error: unknown, attachmentId: string) => void
}) => withKnowledgeInferenceActorContext(input.actor, async () => {
  const { actor, fileService, page } = input
  const attribution = attributionFromActorContext(actor)
  const outcome = await storeFileWithRollback(fileService, {
    attribution, organizationId: actor.tenant.organizationId, uploaderId: actor.actor.actorId,
    filename: input.filename, mime: input.mime, body: input.body,
    scope: { projectId: page.projectId, teamId: page.teamId, spaceId: page.spaceId },
  }, async attachmentId => {
    const version = await input.provider.addFileVersion({
      organizationId: actor.tenant.organizationId, pageId: page.id, attachmentId,
      authorId: actor.actor.actorId, authorType: actor.actor.actorType === 'agent' ? 'agent' : 'user',
      expectedLatestVersionId: input.expectedLatestVersionId,
      expectedDraftRevision: input.expectedDraftRevision,
      requireObservedDraft: true,
      expectedRevision: input.expectedLatestVersionId === undefined ? page.revision : undefined,
      expectedSpaceId: page.spaceId,
      invalidateHtmlPreview: isHtmlFilePage(page),
      onVersionWritten: input.markdown ? undefined : (tx, written) => enqueueKnowledgeFileExtraction(tx, {
        organizationId: actor.tenant.organizationId, pageId: page.id, versionId: written.id,
        draftRevision: written.draftRevision, attachmentId, filename: input.filename, mime: input.mime,
      }),
      ...(input.versionIntent ? { versionIntent: input.versionIntent } : {}),
    })
    if (!version) throw new FileVersionPageNotFound()
    return version
  })
  if (outcome.kind === 'truncated') return outcome
  const { releasedAttachmentId, ...written } = outcome.row
  if (releasedAttachmentId) {
    // A committed version remains valid even if storage cleanup needs a later retry.
    await fileService.delete(releasedAttachmentId, actor.tenant.organizationId, attribution,
      undefined, { onlyUnreferenced: true })
      .catch(error => input.onCleanupError?.(error, releasedAttachmentId))
  }
  return { ...outcome, row: written }
})
