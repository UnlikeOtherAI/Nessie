import type { Prisma, PrismaClient } from '@prisma/client'
import { formatEmailDocumentAddress, type AuthorizedActionContext, type EmailMediaRefusal } from '@nessie/schemas'

import { inspectEmailBodyMedia } from './email-body-media.js'
import type { EmailDocumentLinks, EmailDocumentTarget } from './email-document-links.js'
import { publishEmailPicture, type EmailPicturePublishDeps } from './email-picture-publish.js'

export { publishEmailPicture, type EmailPicturePublishDeps } from './email-picture-publish.js'
export { resolveEmailBodyMedia, withBodyInlineBudget, type EmailMediaAuthority } from './email-media-resolve.js'

export class EmailMediaError extends Error {
  readonly code = 'EMAIL_MEDIA_REFUSED'
  readonly status = 409

  constructor(readonly refusals: EmailMediaRefusal[]) {
    super('A picture or linked document is unavailable to send.')
    this.name = 'EmailMediaError'
  }
}

export type EmailMediaPrepareDeps = EmailPicturePublishDeps & {
  documentLinks?: Pick<EmailDocumentLinks, 'describe'> & Partial<Pick<EmailDocumentLinks, 'ensureForPerson'>>
  authorizePicture: (attachmentId: string) => Promise<boolean>
}

export type EmailBodyMediaActor =
  | { kind: 'person'; actorContext: AuthorizedActionContext }
  | { kind: 'existing-links'; userId: string }

export type EmailBodyMediaScope = { organizationId: string; body: string; teamId?: string | null }

export const prepareEmailBodyMedia = async (deps: EmailMediaPrepareDeps, input: EmailBodyMediaScope & {
  teamId: string | null
  actor: EmailBodyMediaActor
}): Promise<{ ok: true } | { ok: false; refusals: EmailMediaRefusal[] }> => {
  if (!input.body.includes('[')) return { ok: true }
  const { pictures, documents, refusals } = inspectEmailBodyMedia(input.body)
  if (refusals.length) return { ok: false, refusals }
  const { organizationId, teamId, actor } = input
  const userId = actor.kind === 'person' ? actor.actorContext.actor.actorId : actor.userId
  const scope = { organizationId, teamId, userId }
  for (const { source, label } of pictures.values()) {
    const code = await deps.authorizePicture(source.attachmentId)
      ? await publishEmailPicture(deps, { ...scope, ...source })
      : 'EMAIL_PICTURE_UNAVAILABLE'
    if (code) refusals.push({ code, attachmentId: source.attachmentId, title: label })
  }

  const pageIds = [...new Set([...documents.values()].map(({ address }) => address.pageId))]
  if (pageIds.length) {
    const pages = await readEmailDocumentSpaces(deps.db, input, pageIds)
    const descriptions = await deps.documentLinks?.describe(deps.db, { ...scope, pageIds: [...pages.keys()] })
    const toShare = new Map<string, string>()
    for (const { address, label } of documents.values()) {
      const { pageId, spaceId } = address
      const description = descriptions?.get(pageId)
      if (pages.get(pageId) !== spaceId || !description || description.state === 'unavailable') {
        refusals.push({ code: 'EMAIL_DOCUMENT_UNAVAILABLE', pageId, title: label })
      } else if (description.state !== 'shared') {
        if (actor.kind !== 'person' || !deps.documentLinks?.ensureForPerson) {
          refusals.push({ code: 'EMAIL_DOCUMENT_NOT_SHARED', pageId, title: description.title })
        } else if (description.state === 'cannotShare') {
          refusals.push({ code: 'EMAIL_DOCUMENT_NOT_SHAREABLE', pageId, title: description.title })
        } else {
          toShare.set(pageId, description.title)
        }
      }
    }
    if (!refusals.length && deps.documentLinks?.ensureForPerson && actor.kind === 'person') {
      for (const [pageId, title] of toShare) {
        const result = await deps.documentLinks.ensureForPerson({ ...scope, pageId, actorContext: actor.actorContext })
        if (!result.ok) refusals.push({ code: result.code, pageId, title: result.title ?? title })
      }
    }
  }
  return refusals.length ? { ok: false, refusals } : { ok: true }
}

type Db = PrismaClient | Prisma.TransactionClient

export const readEmailDocumentSpaces = async (db: Db,
  scope: Pick<EmailBodyMediaScope, 'organizationId' | 'teamId'>, pageIds: readonly string[]) => {
  const rows = await db.knowledgePage.findMany({ where: { id: { in: [...pageIds] },
    organizationId: scope.organizationId, ...(scope.teamId === undefined ? {} : { teamId: scope.teamId }) },
  select: { id: true, spaceId: true } })
  return new Map(rows.map((row) => [row.id, row.spaceId]))
}

export const readEmailDocumentTargets = async (db: Db, input: EmailBodyMediaScope,
  documents: ReturnType<typeof inspectEmailBodyMedia>['documents'], links?: Pick<EmailDocumentLinks, 'findActive'>,
): Promise<Map<string, EmailDocumentTarget>> => {
  if (!documents.size || !links) return new Map()
  const spaces = await readEmailDocumentSpaces(db, input, [...documents.values()].map(({ address }) => address.pageId))
  const targets = await links.findActive(db, { organizationId: input.organizationId, pageIds: [...spaces.keys()] })
  const byAddress = new Map<string, EmailDocumentTarget>()
  for (const { address } of documents.values()) {
    const target = targets.get(address.pageId)
    if (target && spaces.get(address.pageId) === address.spaceId) {
      byAddress.set(formatEmailDocumentAddress(address), target)
    }
  }
  return byAddress
}

export { readEmailLinkPreview } from './email-link-preview.js'
export { readEmailPictureBytes } from './email-picture-bytes.js'
