import type { Prisma } from '@prisma/client'
import {
  NEWSLETTER_EMAIL_LIMITS,
  NEWSLETTER_EMPTY_BRAND,
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOT_IDS,
  NewsletterSocialLinkSchema,
  type NewsletterBrand,
  type NewsletterSettingsUpdate,
  type NewsletterSocialLink,
  type NewsletterStockSlot,
} from '@nessie/schemas'
import { z } from 'zod'

import { findNewsletterPictures } from './newsletter-assets.js'
import type { NewsletterDb } from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterScope } from './newsletter-errors.js'

/**
 * What a team's newsletters carry of the team itself (docs/standards/newsletter.md
 * → "Designs"): the industry whose stock pictures a design is shown with, the
 * team's own pictures for the same places, and its pages elsewhere. Stored as
 * one JSON value on the settings row; `{}` is a team that has chosen nothing.
 */

const UUID = z.string().uuid()

/** A link with nowhere to go says nothing of the team: only those with an address are kept. */
const addressed = (links: readonly NewsletterSocialLink[]): NewsletterSocialLink[] =>
  links.filter((link) => link.url.trim()).map((link) => ({ network: link.network, url: link.url.trim() }))

/**
 * The brand as it was stored, every part checked on its own: a part missing,
 * or one written before the contract knew it, reads as nothing chosen.
 */
export const storedNewsletterBrand = (value: Prisma.JsonValue | undefined): NewsletterBrand => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...NEWSLETTER_EMPTY_BRAND }
  const stored = value as Record<string, unknown>
  const industry = (NEWSLETTER_STOCK_INDUSTRIES as readonly unknown[]).includes(stored['industry'])
    ? stored['industry'] as NewsletterBrand['industry'] : null
  const pictures = stored['ownPictures'] && typeof stored['ownPictures'] === 'object' ? stored['ownPictures'] : {}
  const ownPictures = Object.fromEntries(Object.entries(pictures).filter(([slot, id]) =>
    (NEWSLETTER_STOCK_SLOT_IDS as readonly string[]).includes(slot) && UUID.safeParse(id).success,
  )) as Partial<Record<NewsletterStockSlot, string>>
  const links = Array.isArray(stored['socialLinks']) ? stored['socialLinks'] : []
  const socialLinks = addressed(links.flatMap((link) => {
    const parsed = NewsletterSocialLinkSchema.safeParse(link)
    return parsed.success ? [parsed.data] : []
  })).slice(0, NEWSLETTER_EMAIL_LIMITS.socialLinks)
  return { industry, ownPictures, socialLinks }
}

/** The team's own pictures by place, each still a picture of its pictures folder; one that has left it is left out. */
const inFolder = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
  ownPictures: NewsletterBrand['ownPictures'],
): Promise<{ kept: NewsletterBrand['ownPictures']; missing: string[] }> => {
  const ids = [...new Set(Object.values(ownPictures))]
  const found = await findNewsletterPictures(db, scope, ids)
  return {
    kept: Object.fromEntries(Object.entries(ownPictures).filter(([, id]) => found.has(id))),
    missing: ids.filter((id) => !found.has(id)),
  }
}

/** The brand as a person reads it. */
export const readNewsletterBrand = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
  stored: Prisma.JsonValue | undefined,
): Promise<NewsletterBrand> => {
  const brand = storedNewsletterBrand(stored)
  return { ...brand, ownPictures: (await inFolder(db, scope, brand.ownPictures)).kept }
}

/**
 * The brand a write leaves: each part it names replaced whole, the rest as
 * stored. Its pictures are checked against the folder as the same write
 * leaves it, so it is asked after the folder is written.
 */
export const nextNewsletterBrand = async (
  db: NewsletterDb,
  scope: Pick<NewsletterScope, 'organizationId' | 'teamId'>,
  stored: Prisma.JsonValue | undefined,
  patch: NonNullable<NewsletterSettingsUpdate['brand']>,
): Promise<NewsletterBrand> => {
  const next = { ...storedNewsletterBrand(stored), ...patch }
  if (patch.ownPictures) {
    const { missing } = await inFolder(db, scope, patch.ownPictures)
    if (missing.length > 0) {
      throw new NewsletterError('NEWSLETTER_PICTURE_UNAVAILABLE',
        'A picture is not in the team\'s pictures folder', { pictureIds: missing })
    }
  }
  return { ...next, socialLinks: addressed(next.socialLinks) }
}
