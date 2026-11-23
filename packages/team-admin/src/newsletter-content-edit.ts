import type { PrismaClient } from '@prisma/client'
import { NEWSLETTER_CONTENT_EDIT_CALLS } from '@nessie/runtime'
import { runNewsletterDesignerCall, type NewsletterCampaign, type NewsletterDesignerState } from '@nessie/schemas'

import { readNewsletterCampaign, writeNewsletterContent } from './newsletter-campaigns.js'
import { findNewsletterPictures } from './newsletter-assets.js'
import { NewsletterError, type NewsletterScope } from './newsletter-errors.js'

/*
 * A draft's email changed one thing at a time, as the designer beside the
 * canvas changes it (docs/standards/newsletter.md → "Agents"): each call is
 * resolved and made by the designer's own function on the email as it is
 * stored, in order, and the result is written by the content route's write
 * over the revision read. One refused call writes nothing.
 */

const PICTURE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Every picture id a value names at any depth: a Picture's, a Hero's, a Gallery's or a Products grid's items. */
export const newsletterPictureIdsIn = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(newsletterPictureIdsIn)
  if (!value || typeof value !== 'object') return []
  const block = value as Record<string, unknown>
  const id = block['pictureId']
  const own = typeof id === 'string' && PICTURE_ID.test(id) ? [id] : []
  return [...own, ...Object.values(block).flatMap(newsletterPictureIdsIn)]
}

export type NewsletterContentEditCall = { arguments: Record<string, unknown>; name: string }

export type NewsletterContentEdited = {
  campaign: NewsletterCampaign
  contentRevision: number
  /** What each call said it did, in order. */
  notes: string[]
  /** The subject and preview text the calls changed, for the campaign's own update. */
  meta: { previewText?: string; subject?: string }
}

const sameDocument = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export const editNewsletterContent = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
  input: { baseRevision: number; calls: readonly NewsletterContentEditCall[] },
): Promise<NewsletterContentEdited> => {
  const campaign = await readNewsletterCampaign(prisma, scope, id)
  if (campaign.status !== 'draft') throw new NewsletterError('NEWSLETTER_NOT_DRAFT', 'Only a draft can be changed this way')
  // The calls name blocks of the email read at that revision; on a newer one they would mean something else.
  if (campaign.contentRevision !== input.baseRevision) {
    throw new NewsletterError('NEWSLETTER_CONTENT_CONFLICT', 'The email changed since it was opened; reload it', {
      contentRevision: campaign.contentRevision,
    })
  }
  const pictures = await findNewsletterPictures(prisma, scope, [...new Set(newsletterPictureIdsIn(input.calls))])
  const before: NewsletterDesignerState = {
    document: campaign.content, previewText: campaign.previewText, subject: campaign.subject,
  }
  let state = before
  const notes: string[] = []
  for (const [index, call] of input.calls.entries()) {
    const which = `call ${index + 1} (${call.name})`
    if (!(NEWSLETTER_CONTENT_EDIT_CALLS as readonly string[]).includes(call.name)) {
      throw new NewsletterError('VALIDATION_ERROR', `${which} is not one of ${NEWSLETTER_CONTENT_EDIT_CALLS.join(', ')}; `
        + 'nothing was written')
    }
    const made = runNewsletterDesignerCall(call.name, call.arguments, state, { pictureIds: new Set(pictures.keys()) })
    if (!made.ok) throw new NewsletterError('VALIDATION_ERROR', `${which} was refused, so nothing was written: ${made.reason}`)
    state = made.state
    notes.push(made.note)
  }
  const written = sameDocument(state.document, before.document) ? { contentRevision: campaign.contentRevision }
    : await writeNewsletterContent(prisma, scope, id, { baseRevision: input.baseRevision, content: state.document })
  return {
    campaign,
    contentRevision: written.contentRevision,
    meta: {
      ...(state.subject !== before.subject ? { subject: state.subject } : {}),
      ...(state.previewText !== before.previewText ? { previewText: state.previewText } : {}),
    },
    notes,
  }
}
