import type { Attachment, Prisma } from '@prisma/client'
import { htmlToMarkdown, isMarkdownAttachment, knowledgeVersionCaption, versionInclude } from '@nessie/knowledge'
import { DOCUMENT_PUBLIC_LINK_PATHS, type SharedDocumentView } from '@nessie/schemas'
import MarkdownIt from 'markdown-it'

export const publicLinkPageInclude = {
  space: { include: { members: { select: { userId: true, agentId: true } } } },
  versions: { orderBy: { versionNumber: 'desc' }, take: 1, include: versionInclude },
  publishedVersion: { include: versionInclude },
  _count: { select: { versions: { where: { OR: [
    { basisScopes: { some: {} } }, { disclosureSources: { some: {} } },
  ] } } } },
} as const satisfies Prisma.KnowledgePageInclude

export type PublicLinkPage = Prisma.KnowledgePageGetPayload<{ include: typeof publicLinkPageInclude }>

const imageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])
const videoMimes = new Set(['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'])
const audioMimes = new Set(['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav',
  'audio/x-wav', 'audio/webm', 'audio/flac'])

export const isPublicDocumentImage = (mime: string): boolean => imageMimes.has(mime)

type SharedContent = {
  view: Pick<SharedDocumentView, 'viewer' | 'mime' | 'sizeBytes' | 'title' | 'updatedAt'>
  markdown: string | null
  attachment: Attachment | null
}

/** Follow the same current-version projection as the document reader, with no source scopes. */
export const readPublicDocumentContent = async (
  db: Prisma.TransactionClient, page: PublicLinkPage,
): Promise<SharedContent | null> => {
  const projected = page._count.versions > 0
  const version = projected ? page.publishedVersion : page.versions[0]
  if (!version || version.pageId !== page.id || version.basisScopes.length || version.disclosureSources.length) {
    return null
  }
  // A reader without the retained drafts' source access gets only the published text.
  if (projected && (page.kind !== 'document' || version.body === null)) return null

  const attachment = page.kind === 'file' && version.attachmentId ? await db.attachment.findFirst({
    where: { id: version.attachmentId, organizationId: page.organizationId },
  }) : null
  if (page.kind === 'file' && !attachment) return null
  const title = projected ? knowledgeVersionCaption(version.body) : page.title
  const updatedAt = (projected ? version.createdAt : page.updatedAt).toISOString()
  const sizeBytes = attachment?.sizeBytes.toString() ?? null
  if (!attachment || isMarkdownAttachment(attachment)) {
    if (version.body === null && (version.bodyRef || attachment)) return null
    return { view: { title, updatedAt, viewer: 'markdown', mime: null, sizeBytes },
      markdown: version.body ?? '', attachment: null }
  }
  const mime = attachment.mime.toLowerCase()
  const viewer = mime === 'application/pdf' ? 'pdf'
    : isPublicDocumentImage(mime) ? 'image'
    : videoMimes.has(mime) ? 'video'
    : audioMimes.has(mime) ? 'audio'
    : 'download'
  return {
    view: { title, updatedAt, viewer, mime: viewer === 'download' ? 'application/octet-stream' : mime, sizeBytes },
    markdown: null, attachment,
  }
}

const markdown = new MarkdownIt({ linkify: true })
const htmlBlock = /^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|table|section)(?:\s|>)/i
const attachmentSource = /^\/api\/(?:attachments\/([^/]+)|knowledge-base\/attachments\/([^/]+)\/download)$/i
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Use the same parsed images for the public Markdown and for byte admission. */
export const projectSharedMarkdown = (body: string, token: string): {
  markdown: string; attachmentIds: Set<string>
} => {
  const normalized = htmlBlock.test(body) ? htmlToMarkdown(body) : body
  const attachmentIds = new Set<string>()
  const tokens = markdown.parse(normalized, {})
  for (const tokenBlock of tokens) {
    if (!tokenBlock.children) continue
    let suppressLink = false
    tokenBlock.children = tokenBlock.children.filter((inline) => {
      if (inline.type === 'image') {
        const match = attachmentSource.exec(inline.attrGet('src') ?? '')
        const id = (match?.[1] ?? match?.[2])?.toLowerCase()
        if (id && uuid.test(id)) {
          attachmentIds.add(id)
          inline.attrSet('src', DOCUMENT_PUBLIC_LINK_PATHS.attachment(token, id))
        } else {
          inline.type = 'text'
        }
      }
      if (inline.type === 'link_open') {
        const href = inline.attrGet('href') ?? ''
        suppressLink = /(?:^|\/)documents(?:\/|$)|^\/api\/|^\/\//i.test(href)
        return !suppressLink
      }
      if (inline.type === 'link_close' && suppressLink) {
        suppressLink = false
        return false
      }
      return true
    })
  }
  return { markdown: htmlToMarkdown(markdown.renderer.render(tokens, markdown.options, {})), attachmentIds }
}
