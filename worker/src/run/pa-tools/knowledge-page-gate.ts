import type { Prisma } from '@prisma/client'
import {
  canReadKnowledgePageVersion,
  canReadSpace,
  viewerHoldsPageShare,
  createNativeKnowledgeProvider,
  releasedPublishedPage,
  htmlToPlainText,
  isMarkdownAttachment,
  type KnowledgePageRecord,
  type KnowledgeSpaceRecord,
} from '@nessie/knowledge'
import type { KnowledgePageVersionRecord } from '@nessie/knowledge'
import type { DisclosureViewer } from '@nessie/runtime'

import { currentDirectPageShare } from './knowledge-direct-page-share.js'
import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { buildSpaceViewerPrincipal } from './access.js'
import { resolveKnowledgeAccessViewers, type KnowledgeAccessViewers,
  type KnowledgeReadContext } from './knowledge-access-viewers.js'
export { resolveKnowledgeAccessViewers, type KnowledgeAccessViewers } from './knowledge-access-viewers.js'
import { readMarkdownAttachmentContent } from './knowledge-document-io.js'
import { readKnowledgeDocumentContent } from './knowledge-document-content.js'
import { emailReplyKnowledgePageAllowed, emailReplyKnowledgeSpaceAllowed, emailReplyKnowledgeVersionAllowed } from './knowledge-email-reply-scope.js'
import { websiteChatSpaceRefusal } from './knowledge-website-chat-scope.js'

/**
 * The gates every tool that hands a page's text to a model passes, in one
 * place: `kb_page_read` and `kb_page_diff` alike. The page and its space must
 * exist in this organisation; the caller must hold space access or the enabled page grant; an agent never
 * reads a page that is restricted or private to another agent, even inside a
 * space it may read; and each version read must pass its own disclosure basis
 * for this viewer. Only after all of that is anything recorded in the run's
 * consumed-source sink or read from storage.
 */

export const ACCESS_DENIED_MESSAGE = 'You do not have access to this knowledge page.'

export type ReadablePage = {
  page: KnowledgePageRecord
  directShare?: { id: string; teamId: string }
  space: KnowledgeSpaceRecord
  disclosureViewer: DisclosureViewer
  reviewedInstructionAgentIds: ReadonlySet<string>
}

export type PageGateRefusal = { refused: string }

export const openReadablePage = async (
  context: KnowledgeReadContext,
  pageId: string,
  access?: KnowledgeAccessViewers,
  options: { allowPersonPageShare?: boolean; directDocumentShare?: boolean } = {},
): Promise<ReadablePage | PageGateRefusal> => {
  const organizationId = String(context.channel.organizationId)
  const provider = createNativeKnowledgeProvider(context.prisma)
  const page = await provider.getPage(organizationId, pageId)
  if (!page) return { refused: `Knowledge page not found: ${pageId}` }
  const outsideFolders = websiteChatSpaceRefusal(context, page.spaceId)
  if (outsideFolders) return { refused: outsideFolders }
  if (!emailReplyKnowledgePageAllowed(context, page)) return { refused: ACCESS_DENIED_MESSAGE }
  const space = await provider.getSpace(organizationId, page.spaceId)
  if (!space) return { refused: `Knowledge space not found for page: ${pageId}` }

  const principal = buildSpaceViewerPrincipal(context)
  const { disclosureViewer, viewer, reviewedInstructionAgentIds } =
    access ?? await resolveKnowledgeAccessViewers(context)
  const spaceReadable = canReadSpace(space, viewer)
  const directShare = !spaceReadable && options.directDocumentShare
    ? await currentDirectPageShare(context.prisma, context.actorContext, viewer, space, page) : null
  const sharedPage = options.allowPersonPageShare === true && await viewerHoldsPageShare(context.prisma, {
    organizationId, actorType: principal.actorType, page, viewer, minimum: 'view',
  })
  if (!emailReplyKnowledgeSpaceAllowed(context, space) || (!spaceReadable && !sharedPage && !directShare)) {
    return { refused: ACCESS_DENIED_MESSAGE }
  }
  // Page-level privacy beyond the space: an agent viewer never sees a page
  // that is itself restricted or privately scoped to a different agent, even
  // when the containing space is otherwise readable.
  if (principal.actorType === 'agent') {
    const deniedByTier = page.sensitivityTier === 'restricted'
    const deniedByPrivacy = page.privateToAgentId !== null && page.privateToAgentId !== principal.actorId
    if (deniedByTier || deniedByPrivacy) return { refused: ACCESS_DENIED_MESSAGE }
  }
  return { page, space, disclosureViewer, reviewedInstructionAgentIds, ...(directShare ? { directShare } : {}) }
}

const VERSION_SELECT = {
  attachmentId: true,
  basisScopes: { select: { scopeId: true, scopeType: true } },
  body: true,
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
  draftRevision: true,
  id: true,
  sourceContentHash: true,
  versionNumber: true,
  authorType: true,
  createdAt: true,
} satisfies Prisma.KnowledgePageVersionSelect

export type ReadableVersion = Prisma.KnowledgePageVersionGetPayload<{ select: typeof VERSION_SELECT }>
  & Pick<KnowledgePageVersionRecord, 'projectBodyDisclosureId'>

/** One version of an opened page, if it is this page's and its own disclosure basis admits the viewer. */
export const loadReadableVersion = async (
  context: KnowledgeReadContext,
  readable: ReadablePage,
  versionId: string,
): Promise<ReadableVersion | PageGateRefusal> => {
  if (context.runContext?.emailTriggerReply && versionId !== readable.page.publishedVersionId) {
    return { refused: ACCESS_DENIED_MESSAGE }
  }
  const version = await context.prisma.knowledgePageVersion.findFirst({
    where: {
      id: versionId,
      pageId: readable.page.id,
      page: { deletedAt: null, organizationId: String(context.channel.organizationId) },
    },
    select: VERSION_SELECT,
  })
  if (!version) return { refused: `Knowledge page version not found: ${versionId}` }
  if (versionId === readable.page.publishedVersionId) {
    const released = await releasedPublishedPage(context.prisma, readable.page, readable.disclosureViewer)
    if (released?.publishedVersion) return { ...released.publishedVersion,
      createdAt: new Date(released.publishedVersion.createdAt),
      draftRevision: released.publishedVersion.draftRevision ?? 0 }
  }
  if (!emailReplyKnowledgeVersionAllowed(context, version, readable.reviewedInstructionAgentIds)) {
    return { refused: ACCESS_DENIED_MESSAGE }
  }
  if (!canReadKnowledgePageVersion(version, readable.disclosureViewer)) return { refused: ACCESS_DENIED_MESSAGE }
  return version
}

export type PageReadDependencies = { files?: Parameters<typeof readMarkdownAttachmentContent>[0] }

/**
 * A version as the plain text a model reads: a Markdown file's own bytes
 * through FileService, a rich-text body as plain text, or the shared file
 * reader's extracted contents. Call only after the version passed
 * `loadReadableVersion` and was recorded in the sink.
 */
export const versionPlainText = async (
  context: BuiltinToolRuntimeContext,
  version: Pick<ReadableVersion, 'attachmentId' | 'body' | 'id'>,
  dependencies: PageReadDependencies = {},
): Promise<string> => {
  const organizationId = String(context.channel.organizationId)
  const attachment = version.attachmentId
    ? await context.prisma.attachment.findUnique({
        where: { id: version.attachmentId, organizationId },
        select: { filename: true, mime: true, organizationId: true },
      })
    : null
  const isCanonicalMarkdown = attachment
    && attachment.organizationId === organizationId
    && isMarkdownAttachment(attachment)
  if (isCanonicalMarkdown) {
    const markdown = await readMarkdownAttachmentContent(
      dependencies.files ?? fileServiceFor(context.prisma),
      version.attachmentId ?? '',
      organizationId,
    )
    return markdown ?? '(Markdown attachment bytes are unavailable.)'
  }
  if (version.body === null && attachment) {
    if (attachment.organizationId !== organizationId) return '(Document attachment is unavailable.)'
    return readKnowledgeDocumentContent(context, {
      attachmentId: version.attachmentId!, versionId: version.id,
      filename: attachment.filename, mime: attachment.mime,
    }, dependencies.files ?? fileServiceFor(context.prisma))
  }
  return htmlToPlainText(version.body ?? '')
}
