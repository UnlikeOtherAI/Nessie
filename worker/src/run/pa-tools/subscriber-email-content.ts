import type { PrismaClient } from '@prisma/client'
import {
  emptyNewsletterDocument,
  formatEmailPictureSource,
  newsletterSubscriberFooterWordsFor,
  parseEmailPictureSource,
  renderNewsletterHtml,
  renderNewsletterText,
  runNewsletterDesignerCall,
  type EmailInlineImage,
  type NewsletterEmailDocument,
  type UiLanguage,
} from '@nessie/schemas'
import { NewsletterError, prepareNewsletterContent } from '@nessie/team-admin'
import { resolveEmailBodyMedia, withBodyInlineBudget } from '@nessie/team-admin/email-media'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { agentEmailMedia } from './email-body-media.js'
import { resolveRunTeamId } from './access.js'

/*
 * The email an agent sends its subscribers (docs/standards/agent-email-subscribers.md
 * → "The email"): the newsletter builder's blocks, made into the builder's own
 * document by the designer's `email_set`, reduced as a stored campaign is, and
 * drawn by the newsletter's renderer with nothing counted and a footer that
 * says why the reader gets it and how to stop it. Pictures are files the run
 * may read, published and embedded by the email-media pipeline every other
 * agent email uses.
 */

export const SubscriberEmailArgsSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  previewText: z.string().trim().max(300).optional(),
  blocks: z.unknown(),
  style: z.unknown().optional(),
}).strip()
export type SubscriberEmailArgs = z.infer<typeof SubscriberEmailArgsSchema>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The written email as the builder's document, checked; a refusal says why, for the model to fix. */
export const buildSubscriberEmailDocument = (args: SubscriberEmailArgs): NewsletterEmailDocument => {
  const made = runNewsletterDesignerCall('email_set', { blocks: args.blocks, ...(args.style ? { style: args.style } : {}) },
    { document: emptyNewsletterDocument(), previewText: args.previewText ?? '', subject: args.subject },
    { anyPicture: true, pictureIds: new Set() })
  if (!made.ok) throw new Error(`Not sent: ${made.reason}`)
  try {
    return prepareNewsletterContent(made.state.document)
  } catch (error) {
    if (error instanceof NewsletterError) throw new Error(`Not sent: ${error.message}`)
    throw error
  }
}

/** Every picture the email names by id, once each, in the order they appear. */
export const subscriberEmailPictureIds = (document: NewsletterEmailDocument): string[] => {
  const ids = new Set<string>()
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return }
    if (!value || typeof value !== 'object') return
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'pictureId' && typeof entry === 'string' && UUID.test(entry)) ids.add(entry.toLowerCase())
      else walk(entry)
    }
  }
  walk(document.content)
  return [...ids]
}

export type SubscriberEmailPictures = {
  /** Where each picture is drawn from: its `cid:` when it rides inside the email, else its public address. */
  sources: ReadonlyMap<string, string>
  inlineImages: EmailInlineImage[]
}

/**
 * Publish the pictures as the run may read them and fix how each is shown.
 * A picture the run cannot read stops the send with the media pipeline's own
 * refusal, before anything is queued.
 */
export const prepareSubscriberEmailPictures = async (
  context: BuiltinToolRuntimeContext, pictureIds: readonly string[],
): Promise<SubscriberEmailPictures> => {
  if (!pictureIds.length) return { inlineImages: [], sources: new Map() }
  const body = pictureIds.map((attachmentId) =>
    `![picture](${formatEmailPictureSource({ attachmentId, variant: 'plain' })})`).join('\n\n')
  const media = agentEmailMedia(context, 'send')
  await media.prepare(body)
  const resolved = await resolveEmailBodyMedia(context.prisma as PrismaClient, {
    authority: media.mediaAuthority, body, documentLinks: media.documentLinks,
    organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context),
  })
  if (!resolved) return { inlineImages: [], sources: new Map() }
  const shown = withBodyInlineBudget(resolved, [])
  const sources = new Map<string, string>()
  for (const [key, picture] of shown.pictures) {
    const source = parseEmailPictureSource(key)
    if (source) sources.set(source.attachmentId, picture.src)
  }
  return { inlineImages: [...(shown.inlineImages ?? [])], sources }
}

export type RenderedSubscriberEmail = { html: string; text: string }

/** One copy's HTML and text, its footer in the reader's language. */
export const renderSubscriberEmail = (input: {
  agentName: string
  assetOrigin: string
  document: NewsletterEmailDocument
  language: UiLanguage
  pictures: SubscriberEmailPictures
  previewText: string
  stopUrl: string
  subject: string
}): RenderedSubscriberEmail => {
  const words = newsletterSubscriberFooterWordsFor(input.language, input.agentName)
  const context = {
    assetOrigin: input.assetOrigin,
    language: input.language,
    logoUrl: null,
    openPixelUrl: null,
    pictureUrl: (pictureId: string) => input.pictures.sources.get(pictureId.toLowerCase()) ?? null,
    postalAddress: '',
    previewText: input.previewText,
    subject: input.subject,
    subscriberFooter: { because: words.because, stop: words.stop, stopUrl: input.stopUrl },
    teamName: input.agentName,
    trackLink: (url: string) => url,
    unsubscribeAllUrl: null,
    unsubscribeUrl: null,
  }
  return { html: renderNewsletterHtml(input.document, context), text: renderNewsletterText(input.document, context) }
}
