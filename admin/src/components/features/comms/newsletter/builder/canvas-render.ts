import {
  escapeNewsletterHtml,
  newsletterPreviewContext,
  type NewsletterRenderContext,
  type UiLanguage,
} from '@nessie/schemas'

/** A grey frame with the canvas's own words, where a block's picture has not been chosen yet. */
const standIn = (words: string): string => `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300" viewBox="0 0 600 300">'
  + '<rect width="600" height="300" fill="#f3f4f6"/>'
  + '<rect x="1" y="1" width="598" height="298" fill="none" stroke="#c4c8cf" stroke-width="2" stroke-dasharray="6 4"/>'
  + '<text x="300" y="158" text-anchor="middle" font-family="system-ui,sans-serif" font-size="22" fill="#6b7280">'
  + `${escapeNewsletterHtml(words)}</text></svg>`,
)}`

/**
 * What the email's own renderer is given to draw a block on the canvas: a
 * preview's context (nothing counted, links as written, a Social icon shown
 * before its address is) with the admin's own origin, where Nessie's stock
 * pictures and social icons are, and the canvas's stand-in for a missing
 * picture.
 */
export const canvasRenderContext = (input: {
  assetOrigin: string
  language: UiLanguage
  logoUrl: string | null
  noPicture: string
  pictureUrl: (pictureId: string) => string | null
  postalAddress: string
  teamName: string
}): NewsletterRenderContext => newsletterPreviewContext({
  assetOrigin: input.assetOrigin,
  language: input.language,
  logoUrl: input.logoUrl,
  missingPictureUrl: standIn(input.noPicture),
  pictureUrl: input.pictureUrl,
  postalAddress: input.postalAddress,
  previewText: '',
  subject: '',
  teamName: input.teamName,
})
