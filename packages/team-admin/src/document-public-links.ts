import { randomBytes } from 'node:crypto'
import { getPrismaClient, writeAuditEntryInTransaction } from '@nessie/db'
import { canShareKnowledgePageWithPerson, isPersonalKnowledgeSpace } from '@nessie/knowledge'
import type { DocumentPublicLink as LinkRow, Prisma, PrismaClient } from '@prisma/client'
import {
  DOCUMENT_PUBLIC_LINK_PATHS,
  type DownloadPolicy, type DocumentPublicLink, type DocumentPublicLinkErrorCode, type DocumentPublicLinkListItem,
  type DocumentPublicLinkRead, type SharedDocumentView,
} from '@nessie/schemas'
import {
  documentPublicLinksAllowed, personCanCreatePublicLink, readPersonDocument, publicLinkPageBlock,
  publicLinkPageWhere, publicLinkPersonViewer, readPublicLinkPage, type PublicLinkPerson,
  type PublicLinkTeam,
} from './document-public-link-access.js'
import {
  isPublicDocumentImage, projectSharedMarkdown, publicDocumentProjection, publicLinkPageInclude,
  readPublicDocumentContent, type PublicLinkPage,
} from './document-public-link-content.js'
import { documentPublicAdminOrigin, resolveDocumentPublicOrigin, sharedDocumentBrand } from './document-public-link-address.js'
import type { EmailDocumentLinks, EmailDocumentTarget } from './email-document-links.js'

export { findSharedPageFile, pageNamesFile } from './document-public-link-files.js'
export { documentPublicAdminOrigin, isPublicDocumentImage, projectSharedMarkdown, sharedDocumentBrand }

const tokenPattern = /^(?:d_)?[A-Za-z0-9_-]{43}$/
const rowWhere = ({ organizationId, teamId }: PublicLinkTeam): Prisma.DocumentPublicLinkWhereInput => ({
  organizationId, teamId, revokedAt: null, page: publicLinkPageWhere({ organizationId, teamId }),
})

const readLink = (db: Prisma.TransactionClient, scope: PublicLinkTeam, pageId: string) =>
  db.documentPublicLink.findFirst({ where: { ...rowWhere(scope), pageId } })

const readOrigin = async (db: Prisma.TransactionClient, organizationId: string): Promise<string | null> => {
  const organization = await db.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  return organization ? resolveDocumentPublicOrigin(db, organization.externalOrgId) : null
}

const downloadExpiry = (row: LinkRow) => row.downloadMode === 'email' && row.firstDownloadAt
  ? new Date(row.firstDownloadAt.getTime() + 3600000) : row.expiresAt
const available = (row: LinkRow) =>
  row.remainingDownloads !== 0 && (downloadExpiry(row)?.getTime() ?? Infinity) > Date.now()
const mapLink = (row: LinkRow, origin: string, includeRecipient = false): DocumentPublicLink => ({
  ...(row.downloadMode ? { download: {
    mode: row.downloadMode as DownloadPolicy['mode'], remaining: row.remainingDownloads,
    expiresAt: downloadExpiry(row)?.toISOString() ?? null, available: available(row),
    ...(includeRecipient && row.recipientEmail ? { email: row.recipientEmail } : {}),
  } } : {}),
  pageId: row.pageId,
  url: new URL(DOCUMENT_PUBLIC_LINK_PATHS.page(row.token), origin).href,
  createdAt: row.createdAt.toISOString(),
  createdByUserId: row.createdById,
})

export type PublicLinkError = { code: DocumentPublicLinkErrorCode }
const missing = { code: 'DOCUMENT_PUBLIC_LINK_NOT_FOUND' } as const
const forbidden = { code: 'DOCUMENT_PUBLIC_LINK_FORBIDDEN' } as const
const blockedCodes = {
  policy: 'DOCUMENT_PUBLIC_LINK_POLICY',
  kind: 'DOCUMENT_PUBLIC_LINK_KIND',
  sensitivity: 'DOCUMENT_PUBLIC_LINK_SENSITIVITY',
} as const

export const readDocumentPublicLink = async (
  db: Prisma.TransactionClient, person: PublicLinkPerson, pageId: string,
): Promise<DocumentPublicLinkRead | PublicLinkError> => {
  const page = await readPublicLinkPage(db, person, pageId)
  if (!page) return missing
  const reader = await publicLinkPersonViewer(db, person, 'read-or-revoke')
  if (!reader || !await readPersonDocument(db, page, reader)) return forbidden
  const policy = await documentPublicLinksAllowed(db, person)
  const row = await readLink(db, person, pageId)
  const content = await readPublicDocumentContent(db, page, row ? Boolean(row.downloadMode) : true)
  const blockedBy = publicLinkPageBlock(page) ?? (!policy ? 'policy' : content ? null : 'sensitivity')
  const origin = row ? await readOrigin(db, person.organizationId) : null
  const canManage = await personCanCreatePublicLink(db, page, person, reader)
  return { link: row && origin ? mapLink(row, origin, canManage) : null, canManage, blockedBy,
    ...(page.space.ownerAgentId ? { downloadOnly: true as const }
      : content?.view.viewer === 'html' ? { webPage: true as const } : {}) }
}

type LinkAuditRequest = { ipAddress?: string | undefined; userAgent?: string | undefined }

const auditLink = (
  tx: Prisma.TransactionClient, person: PublicLinkPerson, page: { id: string; projectId: string; spaceId: string },
  action: 'kb.page.public_link_created' | 'kb.page.public_link_revoked', request?: LinkAuditRequest,
): Promise<void> => {
  const { agentCredentialId, requestId } = person.actorContext.actionContext
  return writeAuditEntryInTransaction(tx, {
    organizationId: person.organizationId, teamId: person.teamId, projectId: page.projectId,
    actorType: 'user', actorId: person.userId, action, resourceType: 'knowledge_page',
    resourceId: page.id, outcome: 'success', requestId,
    ipAddress: request?.ipAddress ?? null, userAgent: request?.userAgent ?? null,
    metadata: {
      spaceId: page.spaceId,
      ...(agentCredentialId ? { agentCredentialId, via: 'mcp_agent_credential' } : {}),
    },
  })
}

export const createDocumentPublicLink = async (
  db: PrismaClient, person: PublicLinkPerson, pageId: string, request?: LinkAuditRequest, download?: DownloadPolicy,
): Promise<DocumentPublicLink | PublicLinkError> => {
  const target = await readPublicLinkPage(db, person, pageId)
  if (!target) return missing
  if (target.space.ownerAgentId && !download) return forbidden
  const reader = await publicLinkPersonViewer(db, person)
  if (!reader || !await personCanCreatePublicLink(db, target, person, reader)) return forbidden
  const origin = await readOrigin(db, person.organizationId)
  return db.$transaction(async (tx): Promise<DocumentPublicLink | PublicLinkError> => {
    // Shared with other creators, exclusive against the page move's UPDATE.
    await tx.$queryRaw`SELECT id FROM knowledge_pages
      WHERE id = ${pageId}::uuid AND organization_id = ${person.organizationId}::uuid FOR SHARE`
    const page = await readPublicLinkPage(tx, person, pageId)
    if (!page) return missing
    if (!await personCanCreatePublicLink(tx, page, person, reader)) return forbidden
    const blockedBy = publicLinkPageBlock(page)
    if (blockedBy) return { code: blockedCodes[blockedBy] }
    if (!await documentPublicLinksAllowed(tx, person)) return { code: blockedCodes.policy }
    if (!origin || !await readPublicDocumentContent(tx, page, Boolean(download))) {
      return { code: blockedCodes.sensitivity }
    }

    // ON CONFLICT waits for a competing insert. Only the writer that inserted
    // a row appends an audit entry, and both facts commit together.
    if (page.space.ownerAgentId && !download) return forbidden
    const token = (download ? 'd_' : '') + randomBytes(32).toString('base64url')
    const inserted = await tx.documentPublicLink.createMany({ skipDuplicates: true, data: [{
      downloadMode: download?.mode ?? null, sourceAgentId: page.space.ownerAgentId,
      remainingDownloads: download && 'limit' in download ? download.limit : null,
      expiresAt: download?.mode === 'until' ? new Date(download.expiresAt) : null,
      recipientEmail: download?.mode === 'email' ? download.email : null,
      token, organizationId: person.organizationId, teamId: person.teamId, pageId, createdById: person.userId,
    }] })
    const link = await readLink(tx, person, pageId)
    if (!inserted.count && download) return { code: 'DOCUMENT_PUBLIC_LINK_EXISTS' }
    if (!download && link?.downloadMode) return { code: 'DOCUMENT_PUBLIC_LINK_EXISTS' }
    if (!link || !linkFollowsPage(page, link)) return missing
    if (inserted.count) await auditLink(tx, person, page, 'kb.page.public_link_created', request)
    return mapLink(link, origin, true)
  })
}

export const revokeDocumentPublicLink = async (
  db: PrismaClient, person: PublicLinkPerson, pageId: string, organizationAdmin: boolean, request?: LinkAuditRequest,
): Promise<PublicLinkError | null> => {
  if (!await readPublicLinkPage(db, person, pageId)) return missing
  const reader = organizationAdmin ? null : await publicLinkPersonViewer(db, person, 'read-or-revoke')
  return db.$transaction(async (tx) => {
    const page = await readPublicLinkPage(tx, person, pageId)
    if (!page) return missing
    if (!organizationAdmin && (!reader || !await personCanCreatePublicLink(tx, page, person, reader))) return forbidden
    const revoked = await tx.documentPublicLink.updateMany({
      where: { ...rowWhere(person), pageId }, data: { revokedAt: new Date(), revokedById: person.userId },
    })
    if (!revoked.count) return missing
    await auditLink(tx, person, page, 'kb.page.public_link_revoked', request)
    return null
  })
}

/** The caller has already proved organisation administration for the selected team. */
export const listDocumentPublicLinks = async (
  db: Prisma.TransactionClient, scope: PublicLinkTeam,
): Promise<DocumentPublicLinkListItem[]> => {
  const links = await db.documentPublicLink.findMany({
    where: rowWhere(scope), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: { page: { include: publicLinkPageInclude } },
  })
  const allowed = await documentPublicLinksAllowed(db, scope)
  return Promise.all(links.map(async row => {
    const { pageId, createdAt, createdById, page } = row
    const notOpening: DocumentPublicLinkListItem['notOpening'] = !allowed ? 'policy'
      : publicLinkPageBlock(page) ? 'sensitivity'
      : !linkFollowsPage(page, row) ? isPersonalKnowledgeSpace(page.space) ? 'owner' : 'sensitivity'
      : !available(row) ? 'expired'
      : await readPublicDocumentContent(db, page, Boolean(row.downloadMode)) ? null : 'sensitivity'
    return { pageId, spaceId: page.spaceId, createdAt: createdAt.toISOString(), createdByUserId: createdById,
      title: publicDocumentProjection(page)?.title ?? '', opens: notOpening === null, notOpening }
  }))
}

const publicLinkInclude = {
  page: { include: publicLinkPageInclude },
  organization: { select: { id: true, name: true, externalOrgId: true, logoAttachmentId: true } },
} as const satisfies Prisma.DocumentPublicLinkInclude
type ActiveLink = Prisma.DocumentPublicLinkGetPayload<{ include: typeof publicLinkInclude }>

const linkFollowsPage = (page: PublicLinkPage, row: LinkRow): boolean =>
  isPersonalKnowledgeSpace(page.space)
    ? canShareKnowledgePageWithPerson(page.space, { actorType: 'user', actorId: row.createdById })
    : (page.space.ownerAgentId ?? null) === (row.sourceAgentId ?? null)

const resolveActiveLink = async (db: Prisma.TransactionClient, row: ActiveLink) => {
  const { organizationId, teamId, page } = row
  if (!teamId || page.organizationId !== organizationId || publicLinkPageBlock(page)
    || !available(row) || !linkFollowsPage(page, row)
    || !await documentPublicLinksAllowed(db, { organizationId, teamId })) return null
  const content = await readPublicDocumentContent(db, page, Boolean(row.downloadMode))
  if (!content) return null
  const kind = page.kind === 'file' ? 'file' : 'document'
  return { ...content, view: { ...content.view, kind } satisfies Omit<SharedDocumentView, 'organizationName'> }
}

export const resolveDocumentPublicLink = async (db: Prisma.TransactionClient, token: string) => {
  if (!tokenPattern.test(token)) return null
  const row = await db.documentPublicLink.findFirst({ where: { token, revokedAt: null }, include: publicLinkInclude })
  if (!row?.teamId || !await db.knowledgePage.findFirst({
    where: { id: row.pageId, ...publicLinkPageWhere({ organizationId: row.organizationId, teamId: row.teamId }) },
    select: { id: true },
  })) return null
  const content = await resolveActiveLink(db, row)
  if (!content) return null
  const download = row.downloadMode ? { email: row.recipientEmail, id: row.id } : null
  const { id, organizationId, parentPageId, spaceId } = row.page
  return { ...content, download, organization: row.organization, teamId: row.teamId, pageId: row.pageId,
    page: { id, organizationId, parentPageId, spaceId } }
}

const emailTarget = (
  row: LinkRow, origin: string, view: Pick<SharedDocumentView, 'title' | 'viewer' | 'mime' | 'sizeBytes'>,
): EmailDocumentTarget => ({
  pageId: row.pageId, url: mapLink(row, origin).url, title: view.title,
  viewer: view.viewer, mime: view.mime, sizeBytes: view.sizeBytes,
})

export const emailDocumentLinks: EmailDocumentLinks = {
  async findActive(db, { organizationId, pageIds, teamId }) {
    const targets = new Map<string, EmailDocumentTarget>()
    if (!pageIds.length || teamId === null) return targets
    const rows = await db.documentPublicLink.findMany({
      where: { organizationId, revokedAt: null, pageId: { in: [...pageIds] }, ...(teamId ? { teamId } : {}) },
      include: publicLinkInclude,
    })
    if (!rows.length) return targets
    const origin = await readOrigin(db, organizationId)
    if (!origin) return targets
    for (const row of rows) {
      if (!row.teamId || !await db.knowledgePage.findFirst({
        where: { id: row.pageId, ...publicLinkPageWhere({ organizationId, teamId: row.teamId }) },
        select: { id: true },
      })) continue
      const content = await resolveActiveLink(db, row)
      if (content && !row.downloadMode) targets.set(row.pageId, emailTarget(row, origin, content.view))
    }
    return targets
  },

  async describe(db, { teamId, pageIds, ...person }) {
    const descriptions: Awaited<ReturnType<EmailDocumentLinks['describe']>> = new Map(
      pageIds.map(id => [id, { title: '', state: 'unavailable' }]),
    )
    if (!teamId || !pageIds.length) return descriptions
    const scope = { ...person, teamId }
    const reader = await publicLinkPersonViewer(db, scope, 'read-or-revoke')
    if (!reader) return descriptions
    const allowed = await documentPublicLinksAllowed(db, scope)
    const origin = allowed ? await readOrigin(db, person.organizationId) : null
    for (const id of descriptions.keys()) {
      const page = await readPublicLinkPage(db, scope, id)
      if (!page) continue
      const visible = await readPersonDocument(db, page, reader)
      if (!visible) continue
      const content = !publicLinkPageBlock(page) && await readPublicDocumentContent(db, page)
      const link = content && origin && await readLink(db, scope, id)
      const shared = link && !link.downloadMode && linkFollowsPage(page, link)
      const mayCreate = !page.space.ownerAgentId && !link && content && origin
        && await personCanCreatePublicLink(db, page, scope, reader)
      descriptions.set(id, { title: content ? content.view.title : visible.title,
        state: shared ? 'shared' : mayCreate ? 'willShare' : 'cannotShare' })
    }
    return descriptions
  },

  async ensureForPerson({ teamId, pageId, ...person }) {
    if (!teamId || !person.actorContext) return { ok: false, code: 'EMAIL_DOCUMENT_UNAVAILABLE' }
    const db = getPrismaClient()
    const scope = { ...person, teamId }
    const page = await readPublicLinkPage(db, scope, pageId)
    const reader = page && await publicLinkPersonViewer(db, scope)
    const visible = page && reader ? await readPersonDocument(db, page, reader) : null
    if (!page || !reader || !visible) {
      return { ok: false, code: 'EMAIL_DOCUMENT_UNAVAILABLE' }
    }
    const content = !publicLinkPageBlock(page) && await readPublicDocumentContent(db, page)
    if (!content || !await documentPublicLinksAllowed(db, scope)) {
      return { ok: false, code: 'EMAIL_DOCUMENT_NOT_SHAREABLE', title: visible.title }
    }
    const { title } = content.view
    const existing = (await emailDocumentLinks.findActive(db, { ...scope, pageIds: [pageId] })).get(pageId)
    if (existing) return { ok: true, target: existing }
    if (!await personCanCreatePublicLink(db, page, scope, reader)) {
      return { ok: false, code: 'EMAIL_DOCUMENT_NOT_SHARED', title }
    }
    const link = await createDocumentPublicLink(db, scope, pageId)
    if ('code' in link) return { ok: false, code: 'EMAIL_DOCUMENT_NOT_SHAREABLE', title }
    const { viewer, mime, sizeBytes } = content.view
    return { ok: true, target: { pageId, url: link.url, title, viewer, mime, sizeBytes } }
  },
}

/** Admission of an already-readable document to a reviewed email, without a person or link-creation authority. */
export const readShareableEmailDocument = async (
  db: Prisma.TransactionClient, scope: PublicLinkTeam, pageId: string,
) => {
  const page = await readPublicLinkPage(db, scope, pageId)
  if (!page || page.space.ownerAgentId !== null || publicLinkPageBlock(page)
    || !await documentPublicLinksAllowed(db, scope)) return null
  const content = await readPublicDocumentContent(db, page)
  const versionId = publicDocumentProjection(page)?.latestVersion?.id
  return content && versionId ? { title: content.view.title, versionId } : null
}

export const findActiveEmailDocumentLinks: EmailDocumentLinks['findActive'] = emailDocumentLinks.findActive
