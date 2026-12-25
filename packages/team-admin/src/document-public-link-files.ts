import type { Attachment, Prisma } from '@prisma/client'
import { publicLinkPageBlock } from './document-public-link-access.js'
import { publicLinkPageInclude, readPublicDocumentContent, type PublicLinkPage } from './document-public-link-content.js'

/** What a web page is made of besides its own text, by how the file's name ends. */
const FILE_MIMES: Record<string, string> = {
  avif: 'image/avif', css: 'text/css; charset=utf-8', gif: 'image/gif', jpeg: 'image/jpeg', jpg: 'image/jpeg',
  js: 'text/javascript; charset=utf-8', png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp',
  woff: 'font/woff', woff2: 'font/woff2',
}
const MAX_FOLDERS = 8

/** Folder names and then the file's own, or null when the address leads anywhere but down from the page. */
const pathBesidePage = (address: string): string[] | null => {
  if (/^(?:[a-z][a-z\d+.-]*:|[/\\])/i.test(address)) return null
  const path = address.replace(/[?#].*$/s, '')
  try {
    const names = path.split('/').map(decodeURIComponent).filter((name) => name !== '.')
    return names.length > MAX_FOLDERS + 1 || names.some((name) => !name || name === '..') ? null : names
  } catch {
    return null
  }
}

/** Whether the page's own text names this address, as a whole: `b.png` is not named by `ab.png`. */
export const pageNamesFile = (html: string, address: string): boolean =>
  [address, address.replaceAll('&', '&amp;')].some((written) => {
    for (let at = html.indexOf(written); at !== -1; at = html.indexOf(written, at + 1)) {
      const before = html[at - 1] ?? ' '
      const after = html[at + written.length] ?? ' '
      if (/["'(=,\s]/.test(before) && /["'),>\s]/.test(after)) return true
    }
    return false
  })

/**
 * A file that a web page shared by link shows: a picture, stylesheet, script
 * or font in the page's folder or below it. The caller has checked that the
 * shared text names it. It passes the same rules as a page shared by itself.
 */
export const findSharedPageFile = async (
  db: Prisma.TransactionClient, page: Pick<PublicLinkPage, 'id' | 'organizationId' | 'parentPageId' | 'spaceId'>,
  address: string,
): Promise<{ attachment: Attachment; mime: string } | null> => {
  const path = pathBesidePage(address)
  const title = path?.at(-1)
  const mime = title && FILE_MIMES[/\.([a-z\d]+)$/i.exec(title)?.[1]?.toLowerCase() ?? '']
  if (!path || !mime) return null
  // Somebody given this one page to edit could name a file beside it that they cannot open.
  if (await db.knowledgePageShare.findFirst({ where: { pageId: page.id, access: 'edit' }, select: { id: true } })) {
    return null
  }
  const beside = { organizationId: page.organizationId, spaceId: page.spaceId, deletedAt: null,
    status: { not: 'archived' } } as const
  let { parentPageId } = page
  for (const name of path.slice(0, -1)) {
    const folder = await db.knowledgePage.findFirst({
      where: { ...beside, kind: 'folder', parentPageId, title: name }, select: { id: true },
    })
    if (!folder) return null
    parentPageId = folder.id
  }
  const file = await db.knowledgePage.findFirst({
    where: { ...beside, kind: 'file', parentPageId, title }, include: publicLinkPageInclude,
  })
  if (!file || publicLinkPageBlock(file)) return null
  const attachment = (await readPublicDocumentContent(db, file, true))?.attachment
  return attachment ? { attachment, mime } : null
}
