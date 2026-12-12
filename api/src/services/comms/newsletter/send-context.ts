import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'

import type { NewsletterAsset, PrismaClient } from '@prisma/client'
import { parseNewsletterSettings } from '@nessie/db'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import {
  NEWSLETTER_PUBLIC_PATHS,
  newsletterLinks,
  newsletterPictureIds,
  newsletterUsesLogo,
  type AuthorizedActionContext,
  type NewsletterSendContext,
  type UiLanguage,
} from '@nessie/schemas'
import {
  findNewsletterAsset,
  findNewsletterPictures,
  isNewsletterAssetMime,
  issueNewsletterAssetToken,
  keepNewsletterAsset,
  newsletterCampaignContent,
  NewsletterError,
  type NewsletterCampaignRow,
  type NewsletterScope,
} from '@nessie/team-admin'

/**
 * What every recipient's copy of a campaign shares, fixed when the send is
 * admitted (docs/standards/newsletter.md → "Sending", "Pictures"): the
 * footer's language and words, the link table a click names its place in, and
 * a public address for each picture and for the team's logo.
 *
 * A picture is copied here, so the email keeps showing what was sent and a
 * mail app needs no session to load it. A copy is made once per version of
 * the file and shared by every campaign that shows it.
 */

export type NewsletterTeamLogo = { body: Buffer; contentType: string }

export type NewsletterSendContextDeps = {
  authSecret: string
  /** The team's picture as UOA holds it for this person, or nothing when it has none. */
  fetchTeamLogo: (actor: AuthorizedActionContext) => Promise<NewsletterTeamLogo | null>
  fileService: FileService
  prisma: PrismaClient
}

const EXTENSIONS: Record<string, string> = {
  'image/gif': 'gif', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
}

export const buildNewsletterSendContext = async (
  deps: NewsletterSendContextDeps,
  actor: AuthorizedActionContext,
  scope: NewsletterScope,
  input: { apiOrigin: string; campaign: NewsletterCampaignRow; language: UiLanguage },
): Promise<NewsletterSendContext> => {
  const { fileService, prisma } = deps
  const content = newsletterCampaignContent(input.campaign)
  const attribution = attributionFromActorContext(actor)
  const stored = { organizationId: scope.organizationId, scope: { teamId: scope.teamId }, uploaderId: scope.userId }
  const addressOf = (asset: NewsletterAsset): string =>
    `${input.apiOrigin}${NEWSLETTER_PUBLIC_PATHS.asset(issueNewsletterAssetToken(asset.id, deps.authSecret))}`

  /** The copy that stands for a source: the one already kept, or the one `make` stores now. */
  const assetFor = async (
    sourceKey: string,
    make: () => Promise<{ attachmentId: string; mime: string } | null>,
  ): Promise<NewsletterAsset | null> => {
    const existing = await findNewsletterAsset(prisma, scope, sourceKey)
    if (existing) return existing
    const made = await make()
    if (!made) return null
    const { asset, kept } = await keepNewsletterAsset(prisma, {
      ...made, organizationId: scope.organizationId, sourceKey, teamId: scope.teamId,
    })
    // Another send copied the same source a moment sooner; its copy is the one, and this one's bytes go.
    if (!kept) await fileService.delete(made.attachmentId, scope.organizationId, attribution, stored.scope)
    return asset
  }

  const pictureIds = newsletterPictureIds(content)
  const sources = await findNewsletterPictures(prisma, scope, pictureIds)
  const pictures: Record<string, string> = {}
  const unavailable: string[] = []
  for (const pictureId of pictureIds) {
    const source = sources.get(pictureId)
    const asset = source ? await assetFor(source.sourceKey, async () => {
      const copy = await fileService.copy(source.attachmentId, { ...stored, attribution })
      return copy ? { attachmentId: copy.attachment.id, mime: source.mime } : null
    }) : null
    if (asset) pictures[pictureId] = addressOf(asset)
    else unavailable.push(pictureId)
  }
  // An email with a hole where a picture was is not what the person pressed Send on.
  if (unavailable.length > 0) {
    throw new NewsletterError('NEWSLETTER_PICTURE_UNAVAILABLE',
      'A picture in this email is no longer in the team\'s pictures folder', { pictureIds: unavailable })
  }

  // A logo a mail app cannot show (UOA draws an SVG when none was uploaded) is
  // left out, and the renderer writes the campaign's configured sender name in its place.
  const logo = newsletterUsesLogo(content) ? await deps.fetchTeamLogo(actor) : null
  const logoAsset = logo && isNewsletterAssetMime(logo.contentType)
    ? await assetFor(`logo:${createHash('sha256').update(logo.body).digest('hex')}`, async () => {
      const kept = await fileService.store({
        ...stored,
        attribution,
        body: Readable.from([logo.body]),
        filename: `team-logo.${EXTENSIONS[logo.contentType] ?? 'img'}`,
        mime: logo.contentType,
      })
      return { attachmentId: kept.attachment.id, mime: logo.contentType }
    })
    : null

  const team = await prisma.team.findFirst({
    where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
    select: { newsletterSettings: true },
  })
  const settings = parseNewsletterSettings(team?.newsletterSettings)
  return {
    language: input.language,
    links: newsletterLinks(content),
    logoUrl: logoAsset ? addressOf(logoAsset) : null,
    pictures,
    postalAddress: settings?.postalAddress ?? '',
    teamName: input.campaign.fromName,
  }
}
