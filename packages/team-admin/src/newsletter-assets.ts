import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'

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
 * The pictures in the folder the team keeps newsletter pictures in: files
 * directly in it, each at its current version, whose bytes are a picture a
 * mail app shows. That folder is the team's statement of what may be shown to
 * the world, so a page anywhere else — another folder, another team, a
 * document — is never one.
 */
const picturesInFolder = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
  pageIds: readonly string[],
): Promise<NewsletterPictureSource[]> => {
  const folder = await readNewsletterPicturesFolder(db, scope)
  if (!folder) return []
  const rows = await db.knowledgePage.findMany({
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
  const current = rows.flatMap((page) => {
    const version = page.versions[0]
    return version?.attachmentId
      ? [{ attachmentId: version.attachmentId, pageId: page.id, versionId: version.id }]
      : []
  })
  const attachments = new Map((await db.attachment.findMany({
    where: { id: { in: current.map((entry) => entry.attachmentId) }, organizationId: scope.organizationId },
    select: { id: true, mime: true },
  })).map((row) => [row.id, row.mime]))
  return current.flatMap((entry) => {
    const mime = attachments.get(entry.attachmentId)
    if (!mime || !isNewsletterAssetMime(mime)) return []
    return [{
      attachmentId: entry.attachmentId,
      mime,
      pageId: entry.pageId,
      sourceKey: `page:${entry.pageId}:${entry.versionId}`,
    }]
  })
}

/**
 * The pictures an email names that the team may send, by page id: a page
 * outside the folder is not found here, and its bytes are never copied to a
 * public address.
 */
export const findNewsletterPictures = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
  pageIds: readonly string[],
): Promise<Map<string, NewsletterPictureSource>> => {
  const found = pageIds.length > 0 ? await picturesInFolder(db, scope, pageIds) : []
  return new Map(found.map((picture) => [picture.pageId, picture]))
}

/** A Documents page as one person's own listing of a space shows it (`listPageSummaries` with their viewer). */
export type NewsletterListedPage = {
  createdAt: string
  id: string
  kind: string
  latestVersion: unknown
  parentPageId: string | null
  title: string
}

/**
 * The pictures a person may place, as the builder's picker lists them for
 * that person: the files directly in the team's pictures folder that their
 * own listing of its space shows — read with their disclosure viewer, so a
 * page they may not read is not here and a restricted version's name never
 * is — whose current version is a picture a mail app shows. Every one of
 * them, newest first, as the picker shows them.
 */
export const listNewsletterPictures = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
  folder: { pageId: string },
  listed: readonly NewsletterListedPage[],
): Promise<Array<{ addedAt: string; id: string; name: string }>> => {
  const candidates = listed.filter((page) => page.parentPageId === folder.pageId && page.kind === 'file'
    && page.latestVersion)
  const showable = await findNewsletterPictures(db, scope, candidates.map((page) => page.id))
  return candidates.filter((page) => showable.has(page.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    .map((page) => ({ addedAt: page.createdAt, id: page.id, name: page.title }))
}

export type NewsletterAssetRecord = {
  id: string
  organizationId: string
  teamId: string
  attachmentId: string
  mime: string
  sourceKey: string
  createdAt: Date
}

const parseNewsletterAsset = (row: {
  id: string | null
  organizationId: string | null
  scopeId: string
  operationKey: string
  payload: unknown
  createdAt: Date
}): NewsletterAssetRecord => {
  const p = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
    ? row.payload as Record<string, unknown>
    : {}
  return {
    id: row.id ?? '',
    organizationId: row.organizationId ?? '',
    teamId: row.scopeId,
    attachmentId: typeof p.attachmentId === 'string' ? p.attachmentId : '',
    mime: typeof p.mime === 'string' ? p.mime : '',
    sourceKey: row.operationKey,
    createdAt: row.createdAt,
  }
}

export const findNewsletterAsset = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'teamId'>,
  sourceKey: string,
): Promise<NewsletterAssetRecord | null> => {
  const row = await db.operationReceipt.findUnique({
    where: {
      scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_ASSET,
        scopeId: scope.teamId,
        operationKey: sourceKey,
      },
    },
  })
  return row ? parseNewsletterAsset(row) : null
}

/**
 * Records a copy as the one that stands for its source. Two sends admitted at
 * once may both have copied the same picture; the second is told so (`kept:
 * false`) and gets the first one's row, so its caller can free its own bytes.
 */
export const keepNewsletterAsset = async (
  prisma: PrismaClient,
  input: { attachmentId: string; mime: string; organizationId: string; sourceKey: string; teamId: string },
): Promise<{ asset: NewsletterAssetRecord; kept: boolean }> => {
  try {
    const row = await prisma.operationReceipt.create({
      data: {
        scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_ASSET,
        scopeId: input.teamId,
        operationKey: input.sourceKey,
        id: randomUUID(),
        organizationId: input.organizationId,
        payload: { attachmentId: input.attachmentId, mime: input.mime },
      },
    })
    return { asset: parseNewsletterAsset(row), kept: true }
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
    const asset = await findNewsletterAsset(prisma, input, input.sourceKey)
    if (!asset) throw error
    return { asset, kept: false }
  }
}

/** The copy a public address names, whatever team it is: the signed token is the authority. */
export const readNewsletterAsset = async (db: NewsletterDb, id: string): Promise<NewsletterAssetRecord | null> => {
  const row = await db.operationReceipt.findUnique({ where: { id } })
  return row && row.scopeKind === OPERATION_RECEIPT_SCOPE.NEWSLETTER_ASSET ? parseNewsletterAsset(row) : null
}
