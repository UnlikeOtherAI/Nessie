import type { EmailInlineImage } from '@nessie/schemas'
import { loadSignatureInlineImages, SignatureInlineImageError } from '@nessie/team-admin/email-media'
import type { RouteDeps } from '../routes/types.js'

/** In a browser there is no MIME envelope to resolve the frozen Content-IDs. */
export const emailDraftPreviewHtml = async (deps: RouteDeps, organizationId: string,
  draft: { html?: string; inlineImages?: EmailInlineImage[] },
): Promise<{ html?: string; mediaRefusal?: string }> => {
  if (!draft.html) return {}
  try {
    const images = await loadSignatureInlineImages(deps.fileService, {
      db: deps.prisma, organizationId, html: draft.html, images: draft.inlineImages,
    })
    let html = draft.html
    for (const image of images) {
      html = html.replaceAll(`src="cid:${image.contentId}"`,
        `src="data:${image.contentType};base64,${image.content.toString('base64')}"`)
    }
    return { html }
  } catch (error) {
    if (!(error instanceof SignatureInlineImageError)) throw error
    return { mediaRefusal: 'Not sent. A picture in this email is no longer available. Ask the agent to prepare it again.' }
  }
}
