import { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'
import { attributionFromActorContext, type DisclosureViewer, type FileService } from '@nessie/runtime'
import {
  canReadKnowledgePageVersion,
  isMarkdownAttachment,
  type KnowledgeSpaceRecord,
  readCanonicalMarkdownAttachment,
} from '@nessie/knowledge'
import { COLLAB_PRESENCE_LIMITS, type CollabSectionAnchor } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionRead } from './knowledge-basis.js'

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const ATX_HEADING = /^\s{0,3}#{1,6}(?:\s+(.*?))?\s*$/
const SETEXT_UNDERLINE = /^\s{0,3}(=+|-+)\s*$/

/** A heading's words as a reader sees them: inline markup and a closing `#` run removed. */
const headingWords = (raw: string): string =>
  raw
    .replace(/\s+#+\s*$/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, COLLAB_PRESENCE_LIMITS.maxHeadingChars)

/**
 * The section an offset in a markdown document falls in: the nearest heading
 * at or above it, as `{ headingText, ordinal }` — the ordinal disambiguating
 * headings with the same words — or null when the offset is above every
 * heading. Structure only: ATX and setext headings outside fenced code.
 *
 * The worker uses it to say which section an edit lands in, from the position
 * of the edit's exact `find` match; the browser derives the same pair from the
 * rendered headings, so neither needs a shared slug.
 */
export const sectionAtOffset = (markdown: string, offset: number): CollabSectionAnchor | null => {
  const seen = new Map<string, number>()
  let current: CollabSectionAnchor | null = null
  let fence: string | null = null
  let previous: { text: string; blank: boolean } = { text: '', blank: true }
  let position = 0
  for (const line of markdown.split('\n')) {
    if (position > offset) break
    const fenceOpen = FENCE.exec(line)
    let heading: string | null = null
    if (fence) {
      if (fenceOpen && fenceOpen[1]?.[0] === fence[0] && (fenceOpen[1]?.length ?? 0) >= fence.length) fence = null
    } else if (fenceOpen?.[1]) {
      fence = fenceOpen[1]
    } else {
      const atx = ATX_HEADING.exec(line)
      if (atx) heading = atx[1] ?? ''
      else if (SETEXT_UNDERLINE.test(line) && !previous.blank) heading = previous.text
    }
    const words = heading === null ? '' : headingWords(heading)
    if (words) {
      const ordinal = seen.get(words) ?? 0
      seen.set(words, ordinal + 1)
      current = { kind: 'section', headingText: words, ordinal }
    }
    previous = { text: line, blank: line.trim() === '' || heading !== null || fence !== null }
    position += line.length + 1
  }
  return current
}

export const readMarkdownAttachmentContent = async (
  fileService: FileService,
  attachmentId: string,
  organizationId: string,
): Promise<string | null> => {
  const opened = await fileService.openStream(attachmentId, organizationId)
  if (!opened) return null
  const source = await readCanonicalMarkdownAttachment(
    async () => opened.stream,
    attachmentId,
    organizationId,
  )
  return source.content
}

/**
 * Read a `.md` document node's current text.
 *
 * Shared by the live editor's base-document load and the edit tool's save, so
 * the text a person watches being changed and the text the edits are applied
 * to are read the same way — a second reader here would be a second chance to
 * disagree about what the document currently says.
 */
export const readMarkdownDocument = async (
  prisma: PrismaClient,
  fileService: FileService,
  organizationId: string,
  pageId: string,
  disclosureContext: Pick<BuiltinToolRuntimeContext, 'consumedSources'> & {
    disclosureViewer?: DisclosureViewer
  },
): Promise<{
  versionId: string
  draftRevision?: number
  attachmentId: string
  content: string
  parentPageId: string | null
  spaceId: string
  title: string
} | null> => {
  const page = await prisma.knowledgePage.findFirst({
    select: {
      id: true,
      kind: true,
      parentPageId: true,
      spaceId: true,
      space: {
        select: {
          channelId: true,
          id: true,
          organizationId: true,
          ownerAgentId: true,
          projectId: true,
          teamId: true,
          userId: true,
          visibility: true,
        },
      },
      title: true,
      versions: {
        orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }],
        select: {
          id: true,
          draftRevision: true,
          attachmentId: true,
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
        },
      },
    },
    where: { deletedAt: null, id: pageId, organizationId },
  })
  if (!page || page.kind !== 'file') return null
  // The live composer receives both a page title and source bytes. Preserve
  // the all-retained-version rule used by ordinary page envelopes before
  // either reaches the run context.
  if (!disclosureContext.disclosureViewer || !page.versions.every((version) =>
    canReadKnowledgePageVersion(version, disclosureContext.disclosureViewer!),
  )) return null

  const version = page.versions[0]
  if (!version?.attachmentId) return null
  const { attachmentId } = version

  // The body is about to enter the run. Record its source before opening the
  // attachment so no byte can be streamed or persisted with an empty basis.
  // An envelope shows title/history together, so every retained version's
  // provenance accompanies the admitted read as well.
  recordKnowledgeSpaceRead(disclosureContext, [page.space])
  for (const retainedVersion of page.versions) {
    recordKnowledgeVersionRead(disclosureContext, retainedVersion, page.space.id)
  }
  const opened = await fileService.openStream(attachmentId, organizationId)
  if (!opened || !isMarkdownAttachment(opened.attachment)) return null
  const source = await readCanonicalMarkdownAttachment(
    async () => opened.stream,
    attachmentId,
    organizationId,
  )
  return {
    versionId: version.id,
    draftRevision: version.draftRevision,
    attachmentId,
    content: source.content,
    parentPageId: page.parentPageId,
    spaceId: page.spaceId,
    title: page.title,
  }
}

// Both document tools claim their live session before uploading. A failed
// upload has no attachment to clean up, but still needs its own terminal event.
export const storeMarkdownDocument = async (
  context: BuiltinToolRuntimeContext,
  files: FileService,
  input: { content: string; filename: string; organizationId: string; space: KnowledgeSpaceRecord },
) => {
  const { content, filename, organizationId, space } = input
  try {
    const attribution = attributionFromActorContext(context.actorContext)
    const { attachment } = await files.store({
      attribution,
      body: Readable.from([Buffer.from(content, 'utf8')]),
      filename,
      mime: 'text/markdown',
      organizationId,
      scope: { projectId: space.projectId, spaceId: space.id, teamId: space.teamId },
      uploaderId: context.actorContext.actor.actorId,
    })
    return { attachment, attribution }
  } catch (error) {
    if (context.toolCallId) await context.documentStream?.finalize(context.toolCallId, 'save_failed')
    throw error
  }
}
