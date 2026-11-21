import type { Prisma, PrismaClient } from '@prisma/client'
import MarkdownIt from 'markdown-it'
import { htmlToText, sanitizeEmailHtml } from '@nessie/agent-mail'
import { signatureTemplateKeys, signatureTokenKey, signatureTokenPattern,
  type MailboxSignatureSettings, type SignatureInlineImage } from '@nessie/schemas'
import { readMailboxSignatureSettings, type SignatureMailboxKind } from './mailbox-signature-settings.js'
import { renderEmailBody, type EmailBodyFormat } from './email-body.js'
import { EmailMediaError } from './email-media.js'
import { inspectEmailBodyMedia } from './email-body-media.js'
import type { EmailDocumentLinks } from './email-document-links.js'
import { resolveEmailBodyMedia, withBodyInlineBudget, type ResolvedEmailBodyMedia } from './email-media-resolve.js'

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
export type PublishedSignatureImage = { imageId: string; mime: string; sizeBytes: number; publicKey?: string | null }

/** The Content-ID of one picture, the same for every send: `sig-<attachmentId>@nessie`. */
export const signatureInlineContentId = (attachmentId: string): string => `sig-${attachmentId.toLowerCase()}@nessie`

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true })

const ATTACHMENT_PATH = /\/api\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi

/** Every uploaded picture a template shows, by attachment id. */
export const signatureTemplateAttachmentIds = (bodyMarkdown: string): string[] =>
  [...new Set([...bodyMarkdown.matchAll(ATTACHMENT_PATH)].map((match) => match[1]!.toLowerCase()))]

/** The picture types a signature may publish: what every mail app shows, nothing scriptable. */
export const SIGNATURE_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export const isSignatureImageMime = (mime: string): boolean =>
  (SIGNATURE_IMAGE_MIMES as readonly string[]).includes(mime.split(';')[0]?.trim().toLowerCase() ?? '')

/** Where a published signature picture is served without a session. */
export const signaturePublicImagePath = (imageId: string): string => `/api/email-signature/images/${imageId}`

const PUBLIC_OBJECT_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/gif': 'gif', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
}

/**
 * Where a picture's public copy lives in the store:
 * `public/email-signature/<organizationId>/<attachmentId>.<ext>`, or null for
 * a type a signature cannot publish.
 */
export const signaturePublicObjectKey = (organizationId: string, attachmentId: string, mime: string): string | null => {
  const ext = PUBLIC_OBJECT_EXTENSIONS[mime.split(';')[0]?.trim().toLowerCase() ?? '']
  return ext ? `public/email-signature/${organizationId}/${attachmentId.toLowerCase()}.${ext}` : null
}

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

// Values are plain text: every ASCII punctuation mark is escaped so a value can
// never become Markdown — a phone number cannot turn into a list or a link.
const escapeMarkdown = (value: string): string =>
  value.replace(/\r?\n/g, ' ').replace(/[!-/:-@[-`{-~]/g, '\\$&')

/**
 * Substitute merge fields line by line. A line naming at least one field whose
 * every field came back empty is dropped whole, so nobody signs off with a
 * dangling "Tel:".
 */
export const substituteSignatureFields = (
  bodyMarkdown: string,
  values: Readonly<Record<string, string>>,
): string => bodyMarkdown
  .split(/\r?\n/)
  .flatMap((line) => {
    const keys = signatureTemplateKeys(line)
    if (keys.length > 0 && keys.every((key) => !values[key]?.trim())) return []
    return [line.replace(signatureTokenPattern(), (match, raw: string) => {
      const key = signatureTokenKey(raw)
      return key ? escapeMarkdown(values[key]?.trim() ?? '') : match
    })]
  })
  .join('\n')
  .trim()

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
  values: Readonly<Record<string, string>>
  publishedImages: ReadonlyMap<string, PublishedSignatureImage>
  publicApiOrigin: string
  publicAssetUrl?: string | null
}): RenderedEmailSignature | null => {
  const substituted = substituteSignatureFields(input.bodyMarkdown, input.values)
  if (!substituted) return null
  const origin = input.publicApiOrigin.replace(/\/+$/, '')
  const assetBase = input.publicAssetUrl?.trim().replace(/\/+$/, '') || null
  const linkSource = (image: PublishedSignatureImage): string => assetBase && image.publicKey
    ? `${assetBase}/${image.publicKey}`
    : `${origin}${signaturePublicImagePath(image.imageId)}`
  const inlineImages: SignatureInlineImage[] = []
  let inlineBytes = 0
  const inlineSource = (attachmentId: string, image: PublishedSignatureImage): string | null => {
    const cid = signatureInlineContentId(attachmentId)
    if (inlineImages.some((entry) => entry.cid === cid)) return `cid:${cid}`
    if (!isSignatureImageMime(image.mime) || image.sizeBytes <= 0
      || image.sizeBytes > SIGNATURE_INLINE_IMAGE_MAX_BYTES
      || inlineBytes + image.sizeBytes > SIGNATURE_INLINE_TOTAL_MAX_BYTES) return null
    inlineBytes += image.sizeBytes
    inlineImages.push({ cid, attachmentId, mime: image.mime, sizeBytes: image.sizeBytes })
    return `cid:${cid}`
  }
  const rendered = markdown.render(substituted)
    .replace(/<img\b[^>]*>/gi, (tag) => {
      const id = /src="(?:https?:\/\/[^"/]+)?\/api\/attachments\/([0-9a-f-]{36})"/i.exec(tag)?.[1]?.toLowerCase()
      if (!id) return tag
      const image = input.publishedImages.get(id)
      if (!image) return ''
      const src = inlineSource(id, image) ?? linkSource(image)
      return tag.replace(/src="[^"]*"/i, `src="${src}"`)
    })
  const html = sanitizeEmailHtml(rendered, { keepRemoteImages: true }).html.trim()
  const text = textFromSignatureHtml(html)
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
  media?: ResolvedEmailBodyMedia | false,
): SignedOutgoingMail => {
  if (format === 'markdown' && media !== false && body.includes('[')) {
    const { pictures, documents, refusals } = inspectEmailBodyMedia(body)
    if (refusals.length) throw new EmailMediaError(refusals)
    if (!media && (pictures.size || documents.size)) throw new EmailMediaError([
      ...[...pictures.values()].map(({ source, label }) =>
        ({ code: 'EMAIL_PICTURE_UNAVAILABLE' as const, attachmentId: source.attachmentId, title: label })),
      ...[...documents.values()].map(({ address, label }) =>
        ({ code: 'EMAIL_DOCUMENT_UNAVAILABLE' as const, pageId: address.pageId, title: label })),
    ])
  }
  const bodyMedia = media && format === 'markdown'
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
  const rows = await db.emailSignatureValue.findMany({
    where: { organizationId, userId }, select: { value: true, field: { select: { key: true } } },
  })
  return {
    // Hosted profile fields belong to UOA. Never read a legacy local mirror for a signature.
    fullName: member.organization.externalOrgId ? '' : member.user.displayName ?? '',
    values: Object.fromEntries(rows.map((row) => [row.field.key, row.value])),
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

/**
 * The company signature for one send, or null when the organisation has none
 * (or the agent's mailbox turned it off). Whether a human send carries it is
 * the caller's decision: the mailbox switch, or the compose override.
 */
export const resolveEmailSignature = async (
  db: Db,
  input: { organizationId: string; sender: EmailSignatureSender; publicApiOrigin?: string
    publicAssetUrl?: string | null },
): Promise<RenderedEmailSignature | null> => {
  const template = await db.emailSignatureTemplate.findUnique({
    where: { organizationId: input.organizationId }, select: { bodyMarkdown: true },
  })
  if (!template?.bodyMarkdown.trim()) return null
  const values = await senderValues(db, input.organizationId, input.sender)
  if (!values) return null
  const attachmentIds = signatureTemplateAttachmentIds(template.bodyMarkdown)
  const images = attachmentIds.length ? await db.emailSignatureImage.findMany({
    where: { organizationId: input.organizationId, attachmentId: { in: attachmentIds } },
    select: { id: true, attachmentId: true, publicKey: true,
      attachment: { select: { mime: true, sizeBytes: true } } },
  }) : []
  return renderEmailSignature({
    bodyMarkdown: template.bodyMarkdown,
    publicApiOrigin: input.publicApiOrigin ?? signaturePublicApiOrigin(),
    publicAssetUrl: input.publicAssetUrl === undefined ? signaturePublicAssetUrl() : input.publicAssetUrl,
    publishedImages: new Map(images.map((image) => [image.attachmentId.toLowerCase(), {
      imageId: image.id, mime: image.attachment.mime, sizeBytes: Number(image.attachment.sizeBytes),
      publicKey: image.publicKey }])),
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
  input: { organizationId: string; kind: SignatureMailboxKind; mailboxId: string; address: string;
    author: { kind: 'person'; userId: string; include?: boolean }
      | { kind: 'agent'; agentId: string; displayName?: string } },
): Promise<RenderedEmailSignature | null> => {
  const settings = await readMailboxSignatureSettings(db, { kind: input.kind, mailboxId: input.mailboxId })
  if (input.author.kind === 'person') {
    if (!(input.author.include ?? settings.enabled)) return null
    return resolveEmailSignature(db, { organizationId: input.organizationId,
      sender: { kind: 'user', userId: input.author.userId, address: input.address } })
  }
  if (!settings.enabled) return null
  const displayName = input.author.displayName ?? (await db.agent.findFirst({
    where: { id: input.author.agentId, organizationId: input.organizationId }, select: { name: true } }))?.name
  if (!displayName) return null
  return resolveEmailSignature(db, { organizationId: input.organizationId, sender: { kind: 'agent',
    agentId: input.author.agentId, displayName, address: input.address, settings } })
}

/**
 * The body as it will leave through one mailbox: signed when that send carries
 * the signature, and read as Markdown unless the field it came from offers no
 * formatting (`plain`).
 */
export const signOutgoingMail = async (
  db: Db,
  input: Parameters<typeof resolveMailboxSendSignature>[1] & {
    body: string; format?: EmailBodyFormat; teamId?: string | null; documentLinks?: EmailDocumentLinks
    bodyMedia?: false; resolvedBodyMedia?: ResolvedEmailBodyMedia
  },
): Promise<SignedOutgoingMail> => {
  const media = input.format === 'plain' || input.bodyMedia === false ? undefined
    : input.resolvedBodyMedia ?? await resolveEmailBodyMedia(db, input)
  return appendEmailSignature(input.body, await resolveMailboxSendSignature(db, input), input.format,
    input.bodyMedia === false ? false : media)
}
