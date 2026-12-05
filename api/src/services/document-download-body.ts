import { Readable } from 'node:stream'
import { documentImageArchive } from '@nessie/knowledge'
import {
  isPublicDocumentImage, projectSharedMarkdown, type resolveDocumentPublicLink,
} from '@nessie/team-admin/document-public-links'
import type { RouteDeps } from '../routes/types.js'

type SharedLink = NonNullable<Awaited<ReturnType<typeof resolveDocumentPublicLink>>>
type DownloadBody = { stream: Readable; filename: string; length?: string }

export const openDocumentDownload = async (
  { prisma, fileService }: Pick<RouteDeps, 'prisma' | 'fileService'>, link: SharedLink, token: string,
): Promise<DownloadBody | null> => {
  const organizationId = link.organization.id
  if (link.attachment) {
    const opened = await fileService.openStream(link.attachment.id, organizationId)
    return opened ? {
      stream: opened.stream, filename: link.attachment.filename, length: link.attachment.sizeBytes.toString(),
    } : null
  }
  if (link.markdown === null) return null
  const projection = projectSharedMarkdown(link.markdown, token)
  const attachments = projection.attachmentIds.size ? await prisma.attachment.findMany({
    where: { organizationId, knowledgePageId: link.pageId, id: { in: [...projection.attachmentIds] } },
    select: { id: true, mime: true },
  }) : []
  const images = attachments.filter(image => isPublicDocumentImage(image.mime)).map(image => ({
    id: image.id, path: `images/${image.id}.${image.mime.slice('image/'.length)}`,
    open: async () => {
      const file = await fileService.openStream(image.id, organizationId)
      if (!file) throw new Error('Document image is unavailable')
      return file.stream
    },
  }))
  // Drop unadmitted references and never put a bearer URL inside the exported document.
  const paths = new Map(images.map(image => [image.id, image.path]))
  const markdown = projection.attachmentIds.size
    ? projectSharedMarkdown(link.markdown, token, id => paths.get(id) ?? null).markdown : projection.markdown
  if (images.length) return { stream: documentImageArchive(markdown, images), filename: link.view.title + '.zip' }
  const bytes = Buffer.from(markdown)
  const filename = link.view.title.endsWith('.md') ? link.view.title : link.view.title + '.md'
  return { stream: Readable.from([bytes]), filename, length: String(bytes.length) }
}
