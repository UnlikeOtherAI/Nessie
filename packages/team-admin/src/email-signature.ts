import type { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { htmlToText, sanitizeEmailHtml } from '@nessie/agent-mail'
import { SignatureDesignSchema, type SignatureDesign,
  type MailboxSignatureSettings, type SignatureInlineImage } from '@nessie/schemas'
import { renderSignatureDesign, renderSignatureDetails, renderSignatureDetailPictures,
  signatureDesignAttachmentIds } from '@nessie/schemas/email-signature-render'
import { readMailboxSignatureSettings, type SignatureMailboxKind } from './mailbox-signature-settings.js'
import { renderEmailBody, type EmailBodyFormat } from './email-body.js'
import { EmailMediaError } from './email-media.js'
import { inspectEmailBodyMedia } from './email-body-media.js'
import type { EmailDocumentLinks } from './email-document-links.js'
import { resolveEmailBodyMedia, resolvedBodyMediaMatches, withBodyInlineBudget,
  type EmailMediaAuthority, type ResolvedEmailBodyMedia } from './email-media-resolve.js'

/**
 * The company email signature, rendered for one send
 * (docs/standards/email-signatures.md). The stored template is Markdown with
 * `{KEY}` merge fields; this turns it into sanitized HTML plus a plain-text
 * fallback for one sender. Callers snapshot the result once, where the body of
 * the message is fixed, so a preview, a fingerprint and a retry all carry the
 * same bytes.
 */

type Db = PrismaClient | Prisma.TransactionClient

/** The line under an agent's name when its mailbox names none. Recipient-agnostic English. */
export const DEFAULT_AGENT_SIGNATURE_SUBTITLE = 'Your AI colleague — yes, really'

export type EmailSignatureSender =
  | { kind: 'user'; userId: string; address: string }
  | { kind: 'agent'; agentId: string; displayName: string; address: string; settings: MailboxSignatureSettings }

/**
 * The signature's HTML and text, plus the pictures the HTML shows by `cid:`.
 * Those ride inside the email; every other picture stays a link to its public
 * address.
 */
export type RenderedEmailSignature = { text: string; html: string; inlineImages: SignatureInlineImage[] }

/** A picture at or under this size rides inside the email; a larger one stays a link. */
export const SIGNATURE_INLINE_IMAGE_MAX_BYTES = 512 * 1024
/** At most this many bytes of pictures ride inside one email; the rest stay links, in template order. */
export const SIGNATURE_INLINE_TOTAL_MAX_BYTES = 1024 * 1024

/**
 * A published picture: its public id, what the inline decision needs, and the
 * store key of its public copy when the template was saved with one.
 */
export type PublishedSignatureImage = { imageId: string; mime: string; sizeBytes: number; publicKey?: string | null;
  width?: number | null; height?: number | null }

/** The Content-ID of one picture, the same for every send: `sig-<attachmentId>@nessie`. */
export const signatureInlineContentId = (attachmentId: string): string => `sig-${attachmentId.toLowerCase()}@nessie`

/** Every uploaded picture a template shows, by attachment id. */
export const signatureTemplateAttachmentIds = signatureDesignAttachmentIds

/** The picture types a signature may publish: what every mail app shows, nothing scriptable. */
export const SIGNATURE_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export const isSignatureImageMime = (mime: string): boolean =>
  (SIGNATURE_IMAGE_MIMES as readonly string[]).includes(mime.split(';')[0]?.trim().toLowerCase() ?? '')

/** Where a published signature picture is served without a session. */
export const signaturePublicImagePath = (imageId: string): string => `/api/email-signature/images/${imageId}`

/**
 * The base URL the store serves its `public/` prefix at
 * (`NESSIE_STORAGE_PUBLIC_ASSET_URL`, the API's `storage.publicAssetUrl`), or
 * null when this deployment does not publish pictures there.
 */
export const signaturePublicAssetUrl = (env: NodeJS.ProcessEnv = process.env): string | null =>
  env.NESSIE_STORAGE_PUBLIC_ASSET_URL?.trim().replace(/\/+$/, '') || null

/** The API's public origin, the only address a recipient's mail app can reach. */
export const signaturePublicApiOrigin = (env: NodeJS.ProcessEnv = process.env): string => {
  const configured = env.NESSIE_API_PUBLIC_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  const port = Number(env.NESSIE_API_PORT)
  return `http://localhost:${Number.isInteger(port) && port > 0 ? port : 5454}`
}

export { substituteSignatureFields } from '@nessie/schemas/email-signature-render'

// Markup newlines are insignificant; every visible break is a <br> or a block end.
const textFromSignatureHtml = (html: string): string => htmlToText(html
  .replace(/\r?\n/g, '')
  // A paragraph break stays a blank line in the text part.
  .replace(/<\/p>/gi, '</p><br>')
  .replace(/<img\b[^>]*\balt="([^"]*)"[^>]*>/gi, '$1')
  .replace(/<img\b[^>]*>/gi, '')
  .replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_match, href: string, label: string) => {
    const text = label.replace(/<[^>]+>/g, '').trim()
    const target = href.replace(/^mailto:|^tel:/i, '')
    return text && text !== target ? `${text} &lt;${target}&gt;` : text || target
  }))

/**
 * Render a template for one set of values. A published picture that fits the
 * inline budget (`SIGNATURE_INLINE_IMAGE_MAX_BYTES` each,
 * `SIGNATURE_INLINE_TOTAL_MAX_BYTES` together, spent in template order) is
 * shown by `cid:` and listed in `inlineImages`; any other published picture
 * links its public copy in the store when `publicAssetUrl` is set and the
 * picture has one, and its API mirror otherwise. A picture the saved template
 * did not publish is left out rather than sent as a link nobody outside can
 * open.
 */
export const renderEmailSignature = (input: {
  bodyMarkdown: string
  design?: SignatureDesign | null
  values: Readonly<Record<string, string>>
  publishedImages: ReadonlyMap<string, PublishedSignatureImage>
  publicApiOrigin: string
  publicAssetUrl?: string | null
  inlinePictures?: boolean
}): RenderedEmailSignature | null => {
  const origin = input.publicApiOrigin.replace(/\/+$/, '')
  const assetBase = input.publicAssetUrl?.trim().replace(/\/+$/, '') || null
  const linkSource = (image: PublishedSignatureImage): string => assetBase && image.publicKey
    ? `${assetBase}/${image.publicKey}`
    : `${origin}${signaturePublicImagePath(image.imageId)}`
  const inlineImages: SignatureInlineImage[] = []
  let inlineBytes = 0
  const inlineSource = (attachmentId: string, image: PublishedSignatureImage): string | null => {
    if (input.inlinePictures === false) return null
    const cid = signatureInlineContentId(attachmentId)
    if (inlineImages.some((entry) => entry.cid === cid)) return `cid:${cid}`
    if (!isSignatureImageMime(image.mime) || image.sizeBytes <= 0
      || image.sizeBytes > SIGNATURE_INLINE_IMAGE_MAX_BYTES
      || inlineBytes + image.sizeBytes > SIGNATURE_INLINE_TOTAL_MAX_BYTES) return null
    inlineBytes += image.sizeBytes
    inlineImages.push({ cid, attachmentId, mime: image.mime, sizeBytes: image.sizeBytes })
    return `cid:${cid}`
  }
  const picture = (id: string) => {
    const image = input.publishedImages.get(id)
    return image && { ...image, src: inlineSource(id, image) ?? linkSource(image) }
  }
  const details = renderSignatureDetailPictures(renderSignatureDetails(input.bodyMarkdown, input.values), picture,
    Boolean(input.design))
  const design = input.design && renderSignatureDesign(input.design, details, picture)
  const sanitize = (html: string) => sanitizeEmailHtml(html, { keepRemoteImages: true }).html.trim()
  const html = sanitize(design ? design.html : details)
  const text = design
    ? [textFromSignatureHtml(sanitize(details)), ...design.textBelowDetails].filter(Boolean).join('\n\n')
    : textFromSignatureHtml(html)
  if (!html && !text) return null
  // Sanitizing may drop a tag; only pictures the HTML still shows ride along.
  return { html, text, inlineImages: inlineImages.filter((image) => html.includes(`cid:${image.cid}`)) }
}

const escapeHtml = (value: string): string => value
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/**
 * The message as it leaves: the body (docs/standards/email-signatures.md →
 * "The body"), then the signature — a `-- ` delimiter line in the text part,
 * and the body's HTML beside it. A plain body with no signature stays plain
 * text; a formatted one, or any signed one, also carries HTML.
 */
export type SignedOutgoingMail = { text: string; html?: string; inlineImages?: SignatureInlineImage[] }

export const withOpenPixel = (mail: SignedOutgoingMail, url: string): string => {
  const html = mail.html ?? '<div>' + escapeHtml(mail.text).replace(/\r?\n/g, '<br>') + '</div>'
  return html + '<img src="' + escapeHtml(url) + '" width="1" height="1" alt="">'
}

export const appendEmailSignature = (
  body: string,
  signature: RenderedEmailSignature | null,
  format: EmailBodyFormat = 'markdown',
  media: ResolvedEmailBodyMedia | 'refuse' | false = 'refuse',
): SignedOutgoingMail => {
  if (format === 'markdown' && media !== false && body.includes('[')) {
    const { pictures, documents, refusals } = inspectEmailBodyMedia(body)
    if (refusals.length) throw new EmailMediaError(refusals)
    if ((media === 'refuse' || !resolvedBodyMediaMatches(media, body)) && (pictures.size || documents.size)) {
      throw new EmailMediaError([
        ...[...pictures.values()].map(({ source, label }) =>
          ({ code: 'EMAIL_PICTURE_UNAVAILABLE' as const, attachmentId: source.attachmentId, title: label })),
        ...[...documents.values()].map(({ address, label }) =>
          ({ code: 'EMAIL_DOCUMENT_UNAVAILABLE' as const, pageId: address.pageId, title: label })),
      ])
    }
  }
  const bodyMedia = media && media !== 'refuse' && format === 'markdown'
    ? withBodyInlineBudget(media, signature?.inlineImages ?? []) : undefined
  const rendered = renderEmailBody(body, format, media === false ? false : bodyMedia)
  const inlineImages = [...signature?.inlineImages ?? [], ...bodyMedia?.inlineImages ?? []]
  if (!signature) return rendered.html ? { text: rendered.text, html: `<div>${rendered.html}</div>`,
    ...(inlineImages.length ? { inlineImages } : {}) } : { text: body }
  const bodyHtml = rendered.html ?? escapeHtml(body).replace(/\r?\n/g, '<br>\n')
  return {
    html: `<div>${bodyHtml}</div>\n<br>\n<div class="nessie-email-signature">${signature.html}</div>`,
    text: `${rendered.text.replace(/\s+$/, '')}\n\n-- \n${signature.text}`,
    // Absent rather than empty, so a send without inline pictures keeps its exact frozen shape.
    ...(inlineImages.length ? { inlineImages } : {}),
  }
}

/**
 * Whether a stored outgoing text part is this request's body — as it left, or
 * with the signature that was appended when it was first fixed. A retry of the
 * same send therefore matches even after the template has since changed.
 */
export const isStoredBodyOf = (stored: string, body: string, media?: false): boolean => {
  const text = renderEmailBody(body, 'markdown', media).text
  return stored === text || stored.startsWith(`${text.replace(/\s+$/, '')}\n\n-- \n`)
}

const userSignatureValues = async (
  db: Db, organizationId: string, userId: string,
): Promise<{ fullName: string; values: Record<string, string> } | null> => {
  const member = await db.organizationMember.findFirst({
    where: { organizationId, userId, deactivatedAt: null },
    select: { organization: { select: { externalOrgId: true } },
      user: { select: { displayName: true } } },
  })
  if (!member) return null
  const [tplRow, receipt] = await Promise.all([
    db.operationReceipt.findUnique({
      where: { scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_TEMPLATE,
        scopeId: 'org',
        operationKey: organizationId,
      } },
      select: { payload: true },
    }),
    db.operationReceipt.findUnique({
      where: { scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_VALUES,
        scopeId: organizationId,
        operationKey: userId,
      } },
      select: { payload: true },
    }),
  ])
  const tplPayload = tplRow?.payload && typeof tplRow.payload === 'object' && !Array.isArray(tplRow.payload)
    ? tplRow.payload as { fields?: unknown }
    : null
  const fields = Array.isArray(tplPayload?.fields)
    ? (tplPayload.fields as Array<{ id?: string; key?: string }>)
    : []
  const byId = new Map(fields.flatMap((f) => typeof f?.id === 'string' && typeof f?.key === 'string' ? [[f.id, f.key] as const] : []))
  const raw = (receipt?.payload && typeof receipt.payload === 'object' && !Array.isArray(receipt.payload))
    ? receipt.payload as Record<string, unknown>
    : {}
  const values: Record<string, string> = {}
  for (const [fieldId, val] of Object.entries(raw)) {
    const key = byId.get(fieldId)
    if (key && typeof val === 'string') values[key] = val
  }
  return {
    // Hosted profile fields belong to UOA. Never read a legacy local mirror for a signature.
    fullName: member.organization.externalOrgId ? '' : member.user.displayName ?? '',
    values,
  }
}

/** The values a sender signs with: their own, a chosen contact's, or the agent's. */
const senderValues = async (
  db: Db, organizationId: string, sender: EmailSignatureSender,
): Promise<Record<string, string> | null> => {
  if (sender.kind === 'user') {
    const own = await userSignatureValues(db, organizationId, sender.userId)
    return own && { ...own.values, EMAIL: sender.address, FULL_NAME: own.fullName }
  }
  if (!sender.settings.enabled) return null
  if (sender.settings.agentIdentity === 'person' && sender.settings.contactUserId) {
    const contact = await userSignatureValues(db, organizationId, sender.settings.contactUserId)
    if (contact) return { ...contact.values, EMAIL: sender.address, FULL_NAME: contact.fullName }
  }
  return {
    EMAIL: sender.address,
    FULL_NAME: sender.displayName,
    POSITION: sender.settings.agentSubtitle?.trim() || DEFAULT_AGENT_SIGNATURE_SUBTITLE,
  }
}

export type NamedEmailSignatureRow = {
  id: string
  organizationId: string
  teamId: string | null
  name: string
  bodyMarkdown: string
  design: unknown
  attachmentIds: string[]
  updatedAt: Date
}

export const parseNamedEmailSignatureRow = (row: {
  operationKey: string
  scopeId: string
  status: string | null
  payload: unknown
  updatedAt: Date
}): NamedEmailSignatureRow => {
  const payload = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
    ? row.payload as Record<string, unknown>
    : {}
  return {
    id: row.operationKey,
    organizationId: row.scopeId,
    teamId: row.status ?? (typeof payload.teamId === 'string' ? payload.teamId : null),
    name: typeof payload.name === 'string' ? payload.name : '',
    bodyMarkdown: typeof payload.bodyMarkdown === 'string' ? payload.bodyMarkdown : '',
    design: payload.design ?? null,
    attachmentIds: Array.isArray(payload.attachmentIds)
      ? payload.attachmentIds.filter((value): value is string => typeof value === 'string')
      : [],
    updatedAt: row.updatedAt,
  }
}

export const availableNamedSignatures = (organizationId: string,
  teamId?: string | null): Prisma.OperationReceiptWhereInput => ({
  scopeKind: OPERATION_RECEIPT_SCOPE.NAMED_EMAIL_SIGNATURE,
  scopeId: organizationId,
  OR: [{ status: null }, ...(teamId ? [{ status: teamId }] : [])],
})

/**
 * The company signature for one send, or null when the organisation has none
 * (or the agent's mailbox turned it off). Whether a human send carries it is
 * the caller's decision: the mailbox switch, or the compose override.
 */
export const resolveEmailSignature = async (
  db: Db,
  input: {
    organizationId: string
    teamId?: string | null
    sender: EmailSignatureSender | (() => Promise<EmailSignatureSender | null>)
    publicApiOrigin?: string
    publicAssetUrl?: string | null
    inlinePictures?: boolean
  },
): Promise<RenderedEmailSignature | null> => {
  const person = typeof input.sender === 'function' || input.sender.kind !== 'user' ? null : input.sender
  const choiceRow = input.teamId && person ? await db.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: {
      scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_CHOICE,
      scopeId: input.teamId,
      operationKey: person.userId,
    } },
    select: { status: true },
  }) : null
  const chosenSignatureRow = choiceRow?.status ? await db.operationReceipt.findFirst({
    where: { operationKey: choiceRow.status, ...availableNamedSignatures(input.organizationId, input.teamId) },
    select: { operationKey: true, scopeId: true, status: true, payload: true, updatedAt: true },
  }) : null
  const chosenSignature = chosenSignatureRow ? parseNamedEmailSignatureRow(chosenSignatureRow) : null
  const defaultTemplateRow = chosenSignature ? null : await db.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: {
      scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SIGNATURE_TEMPLATE,
      scopeId: 'org',
      operationKey: input.organizationId,
    } },
    select: { payload: true },
  })
  const defaultTemplatePayload = defaultTemplateRow?.payload && typeof defaultTemplateRow.payload === 'object' && !Array.isArray(defaultTemplateRow.payload)
    ? defaultTemplateRow.payload as { bodyMarkdown?: unknown; design?: unknown }
    : null
  const template = chosenSignature ?? (defaultTemplateRow ? {
    bodyMarkdown: typeof defaultTemplatePayload?.bodyMarkdown === 'string' ? defaultTemplatePayload.bodyMarkdown : '',
    design: defaultTemplatePayload?.design ?? null,
  } : null)
  if (!template) return null
  const design = template.design == null ? null : SignatureDesignSchema.parse(template.design)
  if (!template.bodyMarkdown.trim() && !design) return null
  const sender = typeof input.sender === 'function' ? await input.sender() : input.sender
  const values = sender && await senderValues(db, input.organizationId, sender)
  if (!values) return null
  const attachmentIds = signatureTemplateAttachmentIds(template.bodyMarkdown, design)
  const images = attachmentIds.length ? await db.emailSignatureImage.findMany({
    where: { organizationId: input.organizationId, attachmentId: { in: attachmentIds } },
    select: { id: true, attachmentId: true, publicKey: true, width: true, height: true,
      attachment: { select: { mime: true, sizeBytes: true } } },
  }) : []
  return renderEmailSignature({
    bodyMarkdown: template.bodyMarkdown,
    design,
    inlinePictures: input.inlinePictures,
    publicApiOrigin: input.publicApiOrigin ?? signaturePublicApiOrigin(),
    publicAssetUrl: input.publicAssetUrl === undefined ? signaturePublicAssetUrl() : input.publicAssetUrl,
    publishedImages: new Map(images.map((image) => [image.attachmentId.toLowerCase(), {
      imageId: image.id, mime: image.attachment.mime, sizeBytes: Number(image.attachment.sizeBytes),
      publicKey: image.publicKey, width: image.width, height: image.height }])),
    values,
  })
}

/**
 * The signature one send through one mailbox carries, decided once where the
 * caller fixes the body. A person's send follows the mailbox switch unless the
 * compose form overrode it; an agent's follows the mailbox's agent identity.
 */
export const resolveMailboxSendSignature = async (
  db: Db,
  input: { organizationId: string; teamId?: string | null; kind: SignatureMailboxKind;
    mailboxId: string; address: string;
    author: { kind: 'person'; userId: string; include?: boolean }
      | { kind: 'agent'; agentId: string; displayName?: string } },
): Promise<RenderedEmailSignature | null> => {
  const settings = await readMailboxSignatureSettings(db, input)
  if (input.author.kind === 'person') {
    if (!(input.author.include ?? settings.enabled)) return null
    return resolveEmailSignature(db, { organizationId: input.organizationId, teamId: input.teamId,
      sender: { kind: 'user', userId: input.author.userId, address: input.address } })
  }
  if (!settings.enabled) return null
  const author = input.author
  return resolveEmailSignature(db, { organizationId: input.organizationId, sender: async () => {
    const displayName = author.displayName ?? (await db.agent.findFirst({
      where: { id: author.agentId, organizationId: input.organizationId }, select: { name: true } }))?.name
    if (!displayName) return null
    return { kind: 'agent', agentId: author.agentId, displayName, address: input.address, settings }
  } })
}

/**
 * The body as it will leave through one mailbox: signed when that send carries
 * the signature, and read as Markdown unless the field it came from offers no
 * formatting (`plain`).
 */
export const signOutgoingMail = async (
  db: Db,
  input: Parameters<typeof resolveMailboxSendSignature>[1] & {
    body: string; format?: EmailBodyFormat
    documentLinks?: Pick<EmailDocumentLinks, 'findActive'>
    mediaAuthority: EmailMediaAuthority; bodyMedia?: false; resolvedBodyMedia?: ResolvedEmailBodyMedia
  },
): Promise<SignedOutgoingMail> => {
  const cached = input.resolvedBodyMedia
  const media = input.format === 'plain' || input.bodyMedia === false ? undefined
    : cached && resolvedBodyMediaMatches(cached, input.body, input) ? cached
      : await resolveEmailBodyMedia(db, { ...input, authority: input.mediaAuthority })
  return appendEmailSignature(input.body, await resolveMailboxSendSignature(db, input), input.format,
    input.bodyMedia === false ? false : media)
}
