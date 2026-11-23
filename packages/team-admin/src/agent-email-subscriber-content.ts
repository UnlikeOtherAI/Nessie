import type { PrismaClient } from '@prisma/client'
import {
  emptyNewsletterDocument,
  formatEmailPictureSource,
  newsletterSubscriberFooterWordsFor,
  renderNewsletterHtml,
  renderNewsletterText,
  runNewsletterDesignerCall,
  type NewsletterEmailDocument,
  type UiLanguage,
} from '@nessie/schemas'
import { z } from 'zod'

import { NewsletterError } from './newsletter-errors.js'
import { prepareNewsletterContent } from './newsletter-sanitize.js'
import { readTeamInterface } from './team-interface.js'

/*
 * The email an agent sends its subscribers (docs/standards/agent-email-subscribers.md
 * → "The email"): the newsletter builder's blocks, made into the builder's own
 * document by the designer's `email_set`, reduced as a stored campaign is, and
 * drawn by the newsletter's renderer with nothing counted and a footer that
 * says why the reader gets it and how to stop it. The send and the reviewer's
 * preview both draw it from here, so the person approving sees the email that
 * goes.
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

/** The email's pictures as the media pipeline reads a body, one picture each, to admit and to publish them. */
export const subscriberEmailPictureBody = (pictureIds: readonly string[]): string =>
  pictureIds.map((attachmentId) => `![picture](${formatEmailPictureSource({ attachmentId, variant: 'plain' })})`)
    .join('\n\n')

/** Where a reader switches the emails off: the family's Helpers page, or the agent's page at work. */
export const subscriberEmailStopUrl = async (
  db: Pick<PrismaClient, 'scopedSetting'>,
  input: { admin: string; agentId: string; familyOrigin: string | undefined; teamId: string },
): Promise<string> => {
  if (await readTeamInterface(db, input.teamId) !== 'family') return `${input.admin}/admin/agents/${input.agentId}`
  const family = input.familyOrigin?.trim().replace(/\/+$/, '')
  const app = family && URL.canParse(family) && new URL(family).origin === family ? `${family}/app` : input.admin
  return `${app}/family/helpers`
}

export type RenderedSubscriberEmail = { html: string; text: string }

/** One copy's HTML and text, its footer in the reader's language; a picture with no address is left out. */
export const renderSubscriberEmail = (input: {
  agentName: string
  assetOrigin: string
  document: NewsletterEmailDocument
  language: UiLanguage
  pictureUrl: (pictureId: string) => string | null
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
    pictureUrl: (pictureId: string) => input.pictureUrl(pictureId.toLowerCase()),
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
