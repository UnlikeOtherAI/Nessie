import type { Attachment, Prisma, PrismaClient } from '@prisma/client'
import { EMAIL_MEDIA_LIMITS, formatEmailDocumentAddress, type AuthorizedActionContext,
  type EmailMediaCheck, type EmailMediaRefusal, type EmailPictureSource } from '@nessie/schemas'

import { inspectEmailBodyMedia } from './email-body-media.js'
import type { EmailDocumentLinks, EmailDocumentTarget } from './email-document-links.js'
import { emailPictureSourceRefusal } from './email-picture-bytes.js'
import { publishEmailPicture, type EmailPicturePublishDeps } from './email-picture-publish.js'

export { publishEmailPicture, type EmailPicturePublishDeps } from './email-picture-publish.js'
export { resolveEmailBodyMedia, withBodyInlineBudget, type EmailMediaAuthority } from './email-media-resolve.js'
export { hasEmailBodyMedia } from './email-body-media.js'
export { describeEmailMediaRefusals } from './email-media-refusal.js'
export { loadSignatureInlineImages, SignatureInlineImageError } from './email-signature-inline-images.js'

export class EmailMediaError extends Error {
  readonly code = 'EMAIL_MEDIA_REFUSED'
  readonly status = 409

  constructor(readonly refusals: EmailMediaRefusal[]) {
    super('A picture or linked document is unavailable to send.')
    this.name = 'EmailMediaError'
  }
}

type EmailMediaReadDeps = {
  db: PrismaClient
  documentLinks?: Pick<EmailDocumentLinks, 'findActive'> & Partial<Pick<EmailDocumentLinks, 'describe'>>
  readPicture: (attachmentId: string) => Promise<Pick<Attachment, 'mime' | 'sizeBytes'> | null>
  readDocument?: (address: { spaceId: string; pageId: string }) => Promise<{
    title: string; shareable: boolean
  } | null>
}

export type EmailMediaPrepareDeps = EmailPicturePublishDeps & EmailMediaReadDeps & {
  documentLinks?: EmailMediaReadDeps['documentLinks'] & Partial<Pick<EmailDocumentLinks, 'ensureForPerson'>>
}

export type EmailBodyMediaActor =
  | { kind: 'person'; actorContext: AuthorizedActionContext }
  | { kind: 'existing-links'; userId: string }
  | EmailBodyMediaRunActor

export type EmailBodyMediaRunActor = {
  kind: 'agent'; actorId: string; actorType: 'agent' | 'user'; intent: 'review' | 'send'
}

export type EmailBodyMediaScope = { organizationId: string; body: string; teamId?: string | null }

type MediaInput = EmailBodyMediaScope & { teamId: string | null; actor: EmailBodyMediaActor }

/** Read the draft as it stands using the same admission checks as Send. */
const validateEmailBodyMedia = async (deps: EmailMediaReadDeps, input: MediaInput) => {
  const status: EmailMediaCheck = { documents: [], refusals: [] }
  const pictures: { source: EmailPictureSource; label: string }[] = []
  if (!input.body.includes('[')) return { status, pictures }
  const parsed = inspectEmailBodyMedia(input.body)
  status.refusals = parsed.refusals
  const { organizationId, teamId, actor } = input
  for (const picture of [...parsed.pictures.values()].slice(0, EMAIL_MEDIA_LIMITS.pictures)) {
    const { source, label } = picture
    const metadata = await deps.readPicture(source.attachmentId)
    const code = metadata ? emailPictureSourceRefusal(metadata) : 'EMAIL_PICTURE_UNAVAILABLE'
    if (code) status.refusals.push({ code, attachmentId: source.attachmentId, title: label })
    else pictures.push(picture)
  }

  const documents = [...parsed.documents.values()].slice(0, EMAIL_MEDIA_LIMITS.documents)
  if (!documents.length) return { status, pictures }
  const pages = await readEmailDocumentSpaces(deps.db, input, documents.map(({ address }) => address.pageId))
  const lookup = { organizationId, teamId, pageIds: [...pages.keys()] }
  const person = actor.kind === 'person' ? { ...lookup, userId: actor.actorContext.actor.actorId,
    actorContext: actor.actorContext } : null
  const descriptions = person && lookup.pageIds.length
    ? await deps.documentLinks?.describe?.(deps.db, person) : undefined
  const active = actor.kind !== 'person' && deps.documentLinks && lookup.pageIds.length
    ? await deps.documentLinks.findActive(deps.db, lookup) : undefined
  for (const { address: { pageId, spaceId }, label } of documents) {
    const found = pages.get(pageId) === spaceId
    if (actor.kind === 'agent') {
      const readable = found ? await deps.readDocument?.({ pageId, spaceId }) : null
      const title = readable?.title || label
      const target = readable ? active?.get(pageId) : undefined
      const state = !readable ? 'unavailable' : target ? 'shared'
        : readable.shareable ? 'willShare' : 'cannotShare'
      status.documents.push({ pageId, title, state })
      const code = !readable ? 'EMAIL_DOCUMENT_UNAVAILABLE'
        : !target && actor.intent === 'send' ? 'EMAIL_DOCUMENT_NOT_SHARED'
          : !readable.shareable && !target ? 'EMAIL_DOCUMENT_NOT_SHAREABLE' : null
      if (code) status.refusals.push({ code, pageId, title })
      continue
    }
    const description = found ? descriptions?.get(pageId) : undefined
    const target = found ? active?.get(pageId) : undefined
    const state = target ? 'shared' : description?.state ?? 'unavailable'
    const title = (state !== 'unavailable' ? target?.title ?? description?.title : undefined) || label
    status.documents.push({ pageId, title, state })
    const code = found && actor.kind === 'existing-links' && !target ? 'EMAIL_DOCUMENT_NOT_SHARED'
      : state === 'unavailable' ? 'EMAIL_DOCUMENT_UNAVAILABLE'
        : state === 'cannotShare' ? 'EMAIL_DOCUMENT_NOT_SHAREABLE' : null
    if (code) status.refusals.push({ code, pageId, title })
  }
  return { status, pictures }
}

export const checkEmailBodyMedia = async (deps: EmailMediaReadDeps,
  input: MediaInput & { actor: Extract<EmailBodyMediaActor, { kind: 'person' }> }): Promise<EmailMediaCheck> =>
  (await validateEmailBodyMedia(deps, input)).status

type AgentMediaReadDeps = Omit<EmailMediaReadDeps, 'documentLinks'> & {
  documentLinks: Pick<EmailDocumentLinks, 'findActive'>
  readDocument: NonNullable<EmailMediaReadDeps['readDocument']>
}

type AgentMediaInput = MediaInput & { actor: EmailBodyMediaRunActor }

export const checkAgentEmailBodyMedia = async (deps: AgentMediaReadDeps, input: AgentMediaInput) =>
  (await validateEmailBodyMedia(deps, input)).status

export const prepareAgentEmailBodyMedia = (
  deps: AgentMediaReadDeps & EmailPicturePublishDeps, input: AgentMediaInput,
  beforePublish?: () => void | Promise<void>,
) => prepareEmailBodyMedia(deps, input, beforePublish)

export const prepareEmailBodyMedia = async (
  deps: EmailMediaPrepareDeps, input: MediaInput, beforePublish?: () => void | Promise<void>,
):
Promise<{ ok: true } | { ok: false; refusals: EmailMediaRefusal[] }> => {
  const { status: { documents, refusals }, pictures } = await validateEmailBodyMedia(deps, input)
  if (refusals.length) return { ok: false, refusals }
  if (beforePublish) await beforePublish()
  const { organizationId, teamId, actor } = input
  const userId = actor.kind === 'person' ? actor.actorContext.actor.actorId
    : actor.kind === 'agent' ? actor.actorId : actor.userId
  const scope = { organizationId, teamId, userId }
  for (const { source, label } of pictures) {
    const code = await publishEmailPicture(deps, { ...scope, ...source,
      ...(actor.kind === 'agent' ? { actorType: actor.actorType } : {}) })
    if (code) refusals.push({ code, attachmentId: source.attachmentId, title: label })
  }
  if (!refusals.length && actor.kind === 'person') {
    for (const { pageId, title, state } of documents) {
      if (state !== 'willShare') continue
      const result = await deps.documentLinks?.ensureForPerson?.({ ...scope, pageId, actorContext: actor.actorContext })
      if (!result || !result.ok) refusals.push({ code: result?.code ?? 'EMAIL_DOCUMENT_NOT_SHARED',
        pageId, title: result?.title ?? title })
    }
  }
  return refusals.length ? { ok: false, refusals } : { ok: true }
}

type Db = PrismaClient | Prisma.TransactionClient

const readEmailDocumentSpaces = async (db: Db,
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
  const lookup = { organizationId: input.organizationId, teamId: input.teamId, pageIds: [...spaces.keys()] }
  const targets = await links.findActive(db, lookup)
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
