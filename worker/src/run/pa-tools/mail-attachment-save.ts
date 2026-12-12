import { Readable } from 'node:stream'
import { canWriteSpace, type KnowledgeProvider } from '@nessie/knowledge'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import { z } from 'zod'

import { formatNessieResourceLink } from '../nessie-resource-link.js'
import { FETCHED_FILE_MAX_BYTES, fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildSpaceViewerPrincipal, requireActingUserId, resolveRunTeamId } from './access.js'
import { resolveKnowledgeAccessViewers } from './knowledge-access-viewers.js'
import { versionDisclosureFromConsumedSources } from './knowledge-basis.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'

export const SaveToDocsSchema = z.object({
  spaceId: z.string().uuid(),
  parentPageId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(300).optional(),
  confirmSharedSpace: z.boolean().optional(),
}).strict()

export type SaveToDocsInput = z.infer<typeof SaveToDocsSchema>

export const CONFIRM_SHARED_SPACE_ERROR = 'CONFIRM_SHARED_SPACE_REQUIRED'

const FETCHED_FILE_MAX_MIB = `${FETCHED_FILE_MAX_BYTES / (1024 * 1024)} MiB`

export const attachmentTooLargeToSaveError = (sizeBytes: number | null): Error => new Error(
  `That attachment is ${sizeBytes === null ? `larger than ${FETCHED_FILE_MAX_MIB}` : `${sizeBytes} bytes`}; `
  + `a file saved from mail may be at most ${FETCHED_FILE_MAX_BYTES} bytes (${FETCHED_FILE_MAX_MIB}), so `
  + 'nothing was saved. Ask the person to download it themselves.',
)

const isPersonalOnlyDocsSpace = (
  space: {
    userId?: string | null
    visibility?: string | null
    memberUserIds?: readonly string[]
    memberAgentIds?: readonly string[]
  },
  userId: string,
): boolean =>
  space.visibility === 'private'
  && space.userId === userId
  && (space.memberUserIds ?? []).every((id) => id === userId)
  && (space.memberAgentIds ?? []).length === 0

export type SaveMailAttachmentDeps = {
  files?: FileService
  provider?: KnowledgeProvider
}

/**
 * Store an email attachment (up to 25 MiB) into FileService (`attachmentId`) and,
 * when `saveToDocs` is requested, file it into an entitled Nessie Documents space
 * in the selected team — refusing to copy personal mail into any shared space
 * unless the person explicitly confirmed (`confirmSharedSpace: true`).
 */
export const saveMailAttachmentToFileOrDocs = async (
  context: BuiltinToolRuntimeContext,
  input: {
    toolName: string
    inputSummary: string
    bytes: Buffer
    filename: string
    contentType: string
    isPersonalMail: boolean
    ownerUserId: string
    sourceTag: string
    saveToDocs?: SaveToDocsInput
  },
  deps: SaveMailAttachmentDeps = {},
): Promise<ToolExecutionResult> => {
  if (input.bytes.byteLength > FETCHED_FILE_MAX_BYTES) {
    throw attachmentTooLargeToSaveError(input.bytes.byteLength)
  }

  const fileService = deps.files ?? fileServiceFor(context.prisma)
  const attribution = attributionFromActorContext(context.actorContext)
  const organizationId = String(context.channel.organizationId)
  const mime = input.contentType || 'application/octet-stream'

  if (!input.saveToDocs) {
    const { attachment } = await fileService.store({
      attribution,
      body: Readable.from([input.bytes]),
      filename: input.filename,
      mime,
      organizationId,
      uploaderId: input.ownerUserId,
    })
    return {
      connectorUsage: {
        calls: 1,
        connectorType: 'storage',
        metadata: { attachmentId: attachment.id, source: input.sourceTag },
        operation: 'upload',
        target: 'attachment',
        unitType: 'bytes',
        units: Number(attachment.sizeBytes),
      },
      inputSummary: input.inputSummary,
      outputPreview: [
        `Saved ${attachment.filename} (${attachment.mime}, ${attachment.sizeBytes} bytes) from the mailbox.`,
        `attachment id=${attachment.id} — read it with attachment_read, or send it with send_message attachmentIds.`,
      ].join('\n'),
      toolName: input.toolName,
    }
  }

  const userId = requireActingUserId(context)
  const teamId = resolveRunTeamId(context)
  const provider = deps.provider ?? createWorkerKnowledgeProvider(context)
  const space = await provider.getSpace(organizationId, input.saveToDocs.spaceId)
  if (!space || space.teamId !== teamId) {
    throw new Error(`Documents space not found in this team: ${input.saveToDocs.spaceId}`)
  }

  const principal = buildSpaceViewerPrincipal(context)
  if (principal.actorType === 'agent' && space.sensitivityTier === 'restricted') {
    throw new Error('Agents cannot save files into a restricted Documents space.')
  }
  const { viewer } = await resolveKnowledgeAccessViewers(context)
  if (!canWriteSpace(space, viewer)) {
    throw new Error('You do not have write access to this Documents space.')
  }

  const personalSpace = isPersonalOnlyDocsSpace(space, userId)
  if (input.isPersonalMail && !personalSpace && input.saveToDocs.confirmSharedSpace !== true) {
    throw new Error(
      `${CONFIRM_SHARED_SPACE_ERROR}: "${space.name}" is a shared Documents space. Ask the person to confirm `
      + 'before copying an attachment from a personal mailbox into it, then retry with confirmSharedSpace: true.',
    )
  }

  if (input.saveToDocs.parentPageId) {
    const parent = await provider.getPage(organizationId, input.saveToDocs.parentPageId)
    if (!parent || parent.spaceId !== space.id || parent.deletedAt) {
      throw new Error(`Parent page not found in space "${space.name}": ${input.saveToDocs.parentPageId}`)
    }
  }

  const pageTitle = input.saveToDocs.title?.trim() || input.filename
  const { attachment } = await fileService.store({
    attribution,
    body: Readable.from([input.bytes]),
    filename: input.filename,
    mime,
    organizationId,
    scope: { projectId: space.projectId, spaceId: space.id, teamId: space.teamId },
    uploaderId: userId,
  })

  try {
    const disclosure = input.isPersonalMail && !personalSpace && input.saveToDocs.confirmSharedSpace
      ? {}
      : versionDisclosureFromConsumedSources(context)
    const page = await provider.createPage({
      attachmentId: attachment.id,
      authorId: context.agentId,
      authorType: 'agent',
      createdBy: context.agentId,
      kind: 'file',
      ...disclosure,
      organizationId,
      parentPageId: input.saveToDocs.parentPageId ?? undefined,
      projectId: space.projectId,
      spaceId: space.id,
      title: pageTitle,
    })

    if (space.visibility === 'private') {
      await provider.publishPage({
        actorUserId: userId,
        organizationId,
        pageId: page.id,
      })
    }

    return {
      connectorUsage: {
        calls: 1,
        connectorType: 'storage',
        metadata: {
          attachmentId: attachment.id,
          pageId: page.id,
          spaceId: space.id,
          source: input.sourceTag,
        },
        operation: 'upload',
        target: 'attachment',
        unitType: 'bytes',
        units: Number(attachment.sizeBytes),
      },
      inputSummary: input.inputSummary,
      knowledgeDiscovery: { kind: 'write' },
      outputPreview: JSON.stringify({
        attachmentId: attachment.id,
        filename: attachment.filename,
        pageId: page.id,
        spaceId: space.id,
        title: pageTitle,
        sizeBytes: Number(attachment.sizeBytes),
        link: formatNessieResourceLink({ kind: 'document', id: page.id, name: pageTitle, spaceId: space.id }),
      }),
      toolName: input.toolName,
    }
  } catch (error) {
    await fileService
      .delete(attachment.id, organizationId, attribution, undefined, { onlyUnreferenced: true })
      .catch(() => undefined)
    throw error
  }
}
