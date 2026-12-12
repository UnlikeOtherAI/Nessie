import type { OutboundEmail } from '@nessie/agent-mail'
import {
  NEWSLETTER_PUBLIC_PATHS,
  renderNewsletterHtml,
  renderNewsletterText,
  type NewsletterEmailDocument,
  type NewsletterRenderContext,
  type NewsletterSendContext,
} from '@nessie/schemas'

import { issueNewsletterRecipientToken } from './newsletter-tokens.js'

/**
 * One recipient's copy of a campaign, ready for the mail server: the one place
 * a document, a campaign's fixed send context and a recipient's token become a
 * message (docs/standards/newsletter.md → "Sending"). The worker's sender and
 * the API's test send both come through here, so a test is the email.
 */

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const MESSAGE_ID = new RegExp(`\\bnl-(${UUID})@`, 'i')

const domainOf = (address: string): string => address.split('@')[1]?.toLowerCase() || 'localhost'

/** Stable dispatch reference: new sends use an attempt ID; historical sends retain their recipient ID. */
export const newsletterMessageId = (recipientId: string, senderAddress: string): string =>
  `nl-${recipientId.toLowerCase()}@${domainOf(senderAddress)}`

/** The dispatch reference quoted by a returned message; resolve it against the exact stored Message-ID. */
export const newsletterRecipientIdInText = (text: string): string | null =>
  text.match(MESSAGE_ID)?.[1]?.toLowerCase() ?? null

export type NewsletterMessageInput = {
  campaign: { content: NewsletterEmailDocument; fromName: string; previewText: string; subject: string }
  /** The public origins the email's own addresses are built on. */
  origins: { admin: string; api: string }
  /** Null for a test: nothing is counted and the footer's links lead nowhere. */
  recipient: { id: string } | null
  secret: string
  sendContext: NewsletterSendContext
  sender: { address: string }
  to: string
}

const renderContextFor = (input: NewsletterMessageInput): NewsletterRenderContext => {
  const { campaign, origins, recipient, sendContext } = input
  const shared = {
    // Nessie's own stock pictures and social icons are files of the admin's public folder.
    assetOrigin: origins.admin,
    language: sendContext.language,
    logoUrl: sendContext.logoUrl,
    pictureUrl: (pictureId: string) => sendContext.pictures[pictureId] ?? null,
    postalAddress: sendContext.postalAddress,
    previewText: campaign.previewText,
    subject: campaign.subject,
    teamName: sendContext.teamName,
  }
  if (!recipient) {
    return { ...shared, openPixelUrl: null, trackLink: (url) => url, unsubscribeAllUrl: null, unsubscribeUrl: null }
  }
  const token = issueNewsletterRecipientToken(recipient.id, input.secret)
  return {
    ...shared,
    openPixelUrl: `${origins.api}${NEWSLETTER_PUBLIC_PATHS.open(token)}`,
    // A link the table does not hold is sent as written: it is still a link, only not a counted one.
    trackLink: (url) => {
      const index = sendContext.links.findIndex((link) => link.url === url)
      return index < 0 ? url : `${origins.api}${NEWSLETTER_PUBLIC_PATHS.click(token, index)}`
    },
    unsubscribeAllUrl: `${origins.admin}${NEWSLETTER_PUBLIC_PATHS.unsubscribePage(token, 'all')}`,
    unsubscribeUrl: `${origins.admin}${NEWSLETTER_PUBLIC_PATHS.unsubscribePage(token)}`,
  }
}

export const buildNewsletterMessage = (
  input: NewsletterMessageInput,
  messageId: string,
): Omit<OutboundEmail, 'fromAddress'> => {
  const context = renderContextFor(input)
  const token = input.recipient ? issueNewsletterRecipientToken(input.recipient.id, input.secret) : null
  return {
    fromName: input.campaign.fromName,
    html: renderNewsletterHtml(input.campaign.content, context),
    messageId,
    subject: input.campaign.subject,
    text: renderNewsletterText(input.campaign.content, context),
    to: [input.to],
    ...(token ? {
      listUnsubscribe: {
        mailto: input.sender.address,
        url: `${input.origins.api}${NEWSLETTER_PUBLIC_PATHS.unsubscribeApi(token)}`,
      },
    } : {}),
  }
}
