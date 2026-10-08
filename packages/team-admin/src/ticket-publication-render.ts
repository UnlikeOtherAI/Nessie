import { inspectPublicationMarkdown } from '@nessie/runtime'
import { inlineAttachmentPath, type FrozenTicketCommentPublication } from '@nessie/schemas'

import { rewriteTicketPublicationBody, ticketPublicationRefused } from './ticket-publication-content.js'
import type { TicketPublicationAsset } from './ticket-publication-effects.js'

/** The immutable draft and its complete approved upload inventory own the provider body. */
export const ticketPublicationProviderBody = (
  draft: FrozenTicketCommentPublication, assets: TicketPublicationAsset[],
): string => {
  const urls = new Map(assets.map(asset => [asset.attachmentId, asset.assetUrl]))
  if (urls.size !== draft.files.length || assets.length !== draft.files.length
    || draft.files.some(file => !urls.has(file.attachmentId))) throw ticketPublicationRefused()
  const inline = new Set(inspectPublicationMarkdown(draft.body).images)
  return rewriteTicketPublicationBody(draft.body, draft.files, file => urls.get(file.attachmentId)!)
    + draft.files.filter(file => !inline.has(inlineAttachmentPath(file.originalId))).map(file =>
      `\n\n![${file.filename.replace(/[\r\n\[\]\\]/g, ' ')}](${urls.get(file.attachmentId)!})`).join('')
}
