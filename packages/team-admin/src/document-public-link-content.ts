import type { Attachment, Prisma } from '@prisma/client'
import {
  htmlToMarkdown, isMarkdownAttachment, mapPage, pageInclude, projectReadableKnowledgePage,
} from '@nessie/knowledge'
import { DOCUMENT_PUBLIC_LINK_PATHS, type SharedDocumentView } from '@nessie/schemas'
import MarkdownIt from 'markdown-it'

export const publicLinkPageInclude = {
  ...pageInclude,
  coreDocumentFor: { select: { pageId: true } },
  space: { include: { members: { select: { userId: true, agentId: true } } } },
  _count: { select: { versions: { where: { OR: [
    { basisScopes: { some: {} } }, { disclosureSources: { some: {} } },
  ] } } } },
} as const satisfies Prisma.KnowledgePageInclude

export type PublicLinkPage = Prisma.KnowledgePageGetPayload<{ include: typeof publicLinkPageInclude }>

export const publicDocumentProjection = (page: PublicLinkPage) =>
  projectReadableKnowledgePage(mapPage(page), page._count.versions === 0, { kind: 'autonomous' })

const imageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])
const videoMimes = new Set(['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'])
const audioMimes = new Set(['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav',
  'audio/x-wav', 'audio/webm', 'audio/flac'])

/** A larger page is offered as a file: a browser would have to hold all of it to show it. */
const MAX_WEB_PAGE_BYTES = 8n * 1024n * 1024n

export const isPublicDocumentImage = (mime: string): boolean => imageMimes.has(mime)

type SharedContent = {
  view: Pick<SharedDocumentView, 'viewer' | 'mime' | 'sizeBytes' | 'title' | 'updatedAt'>
  markdown: string | null
  attachment: Attachment | null
}

/** Follow the same current-version projection as the document reader, with no source scopes. */
export const readPublicDocumentContent = async (
  db: Prisma.TransactionClient, row: PublicLinkPage, download = false,
): Promise<SharedContent | null> => {
  const page = publicDocumentProjection(row)
  const version = page?.latestVersion
  if (!page || !version || version.pageId !== page.id) return null

  const attachment = page.kind === 'file' && version.attachmentId ? await db.attachment.findFirst({
    where: { id: version.attachmentId, organizationId: page.organizationId },
  }) : null
  if (page.kind === 'file' && !attachment) return null
  const { title, updatedAt } = page
  const sizeBytes = attachment?.sizeBytes.toString() ?? null
  if (!attachment || (!download && isMarkdownAttachment(attachment))) {
    if (version.body === null && (version.bodyRef || attachment)) return null
    return { view: { title, updatedAt, viewer: 'markdown', mime: null, sizeBytes },
      markdown: version.body ?? '', attachment: null }
  }
  const webPage = /\.html?$/i.test(title) && !version.sourceContentHash && attachment.sizeBytes <= MAX_WEB_PAGE_BYTES
  const mime = webPage ? 'text/html' : attachment.mime.toLowerCase()
  const viewer = webPage ? 'html'
    : mime === 'application/pdf' ? 'pdf'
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
const attachmentSource =
  /^\/api\/(?:attachments\/([^/]+)|(?:knowledge-base|v1\/knowledge)\/attachments\/([^/]+)\/download)$/i
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Use the same parsed images for the public Markdown and for byte admission. */
export const projectSharedMarkdown = (
  body: string, token: string,
  imagePath = (id: string): string | null => DOCUMENT_PUBLIC_LINK_PATHS.attachment(token, id),
): {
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
          const path = imagePath(id)
          if (path) inline.attrSet('src', path)
          else inline.type = 'text'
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
