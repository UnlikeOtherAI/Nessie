import { Prisma, type NewsletterAsset, type PrismaClient } from '@prisma/client'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import type { NewsletterScope } from './newsletter-errors.js'
import { readNewsletterPicturesFolder } from './newsletter-settings.js'

/**
 * The pictures a sent email shows (docs/standards/newsletter.md → "Pictures").
 * A picture is copied when a send is admitted and the email names the copy,
 * so what a recipient sees is what was sent, whatever happens to the file in
 * Documents afterwards. The rows here say which copy stands for which source;
 * the bytes are the file service's.
 */

/** What a mail app shows as a picture. Anything else is never served under a picture's address. */
export const NEWSLETTER_ASSET_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const

export const isNewsletterAssetMime = (mime: string): boolean =>
  (NEWSLETTER_ASSET_MIMES as readonly string[]).includes(mime.split(';')[0]?.trim().toLowerCase() ?? '')

export type NewsletterPictureSource = {
  attachmentId: string
  mime: string
  /** The Documents page a Picture block names. */
  pageId: string
  /** The page's version the bytes are: a new version of the file is a new copy. */
  sourceKey: string
}

/**
 * The pictures an email names that the team may send: files directly in the
 * folder it keeps newsletter pictures in, each at its current version. That
 * folder is the team's statement of what may be shown to the world, so a page
 * anywhere else — another folder, another team, a document — is not found
 * here, and its bytes are never copied to a public address.
 */
export const findNewsletterPictures = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
  pageIds: readonly string[],
): Promise<Map<string, NewsletterPictureSource>> => {
  const found = new Map<string, NewsletterPictureSource>()
  const folder = pageIds.length > 0 ? await readNewsletterPicturesFolder(db, scope) : null
  if (!folder) return found
  const pages = await db.knowledgePage.findMany({
    where: {
      deletedAt: null,
      id: { in: [...pageIds] },
      kind: 'file',
      organizationId: scope.organizationId,
      parentPageId: folder.pageId,
      spaceId: folder.spaceId,
    },
    select: {
      id: true,
      versions: { orderBy: { versionNumber: 'desc' }, select: { attachmentId: true, id: true }, take: 1 },
    },
  })
  const current = pages.flatMap((page) => {
    const version = page.versions[0]
    return version?.attachmentId ? [{ attachmentId: version.attachmentId, pageId: page.id, versionId: version.id }] : []
  })
  const attachments = new Map((await db.attachment.findMany({
    where: { id: { in: current.map((entry) => entry.attachmentId) }, organizationId: scope.organizationId },
    select: { id: true, mime: true },
  })).map((row) => [row.id, row.mime]))
  for (const entry of current) {
    const mime = attachments.get(entry.attachmentId)
    if (!mime || !isNewsletterAssetMime(mime)) continue
    found.set(entry.pageId, {
      attachmentId: entry.attachmentId,
      mime,
      pageId: entry.pageId,
      sourceKey: `page:${entry.pageId}:${entry.versionId}`,
    })
  }
  return found
}

export const findNewsletterAsset = (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'teamId'>,
  sourceKey: string,
): Promise<NewsletterAsset | null> =>
  db.newsletterAsset.findUnique({ where: { teamId_sourceKey: { sourceKey, teamId: scope.teamId } } })

/**
 * Records a copy as the one that stands for its source. Two sends admitted at
 * once may both have copied the same picture; the second is told so (`kept:
 * false`) and gets the first one's row, so its caller can free its own bytes.
 */
export const keepNewsletterAsset = async (
  prisma: PrismaClient,
  input: { attachmentId: string; mime: string; organizationId: string; sourceKey: string; teamId: string },
): Promise<{ asset: NewsletterAsset; kept: boolean }> => {
  try {
    return { asset: await prisma.newsletterAsset.create({ data: input }), kept: true }
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    const asset = await findNewsletterAsset(prisma, input, input.sourceKey)
    if (!asset) throw error
    return { asset, kept: false }
  }
}

/** The copy a public address names, whatever team it is: the signed token is the authority. */
export const readNewsletterAsset = (db: NewsletterDb, id: string): Promise<NewsletterAsset | null> =>
  db.newsletterAsset.findUnique({ where: { id } })
