import { newsletterColumnSides, type NewsletterBlock, type NewsletterEmailDocument } from './newsletter-email.js'
import { isWebLink, type NewsletterRenderContext } from './newsletter-email-draw.js'
import { isNewsletterElement } from './newsletter-email-elements.js'
import { newsletterElementLines } from './newsletter-email-elements-render.js'
import { newsletterHtmlToText } from './newsletter-email-text.js'
import { newsletterFooterWordsFor, newsletterSocialName } from './newsletter-email-words.js'

/**
 * The same email for a reader whose mail app shows no HTML: every block as
 * the lines it says, links written out, then the footer.
 */

/** What the footer says and links to; an outreach email's plain-text footer is made from the same. */
export type NewsletterFooterContext = Pick<NewsletterRenderContext,
  'language' | 'postalAddress' | 'teamName' | 'unsubscribeAllUrl' | 'unsubscribeUrl'>
  & Pick<Partial<NewsletterRenderContext>, 'subscriberFooter'>

const textOfBlock = (entry: NewsletterBlock, context: NewsletterRenderContext): string[] => {
  const tracked = (url: string) => (isWebLink(url) ? context.trackLink(url.trim()) : url.trim())
  if (isNewsletterElement(entry)) return newsletterElementLines(entry, tracked)
  switch (entry.type) {
    case 'Logo': return [context.teamName]
    case 'Heading': return entry.props.text.trim() ? [entry.props.text.trim()] : []
    case 'Text': {
      const withLinks = entry.props.html.replace(/<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
        (_whole, href: string, label: string) => `${label} (${tracked(newsletterHtmlToText(href))})`)
      const text = newsletterHtmlToText(withLinks)
      return text ? [text] : []
    }
    case 'Picture': {
      const link = entry.props.link.trim()
      return link ? [`${entry.props.alt.trim() || link}: ${tracked(link)}`] : []
    }
    case 'Button': return entry.props.url.trim() ? [`${entry.props.label.trim()}: ${tracked(entry.props.url)}`] : []
    case 'Social': return entry.props.links.filter((link) => link.url.trim())
      .map((link) => `${newsletterSocialName(link.network, context.language)}: ${tracked(link.url)}`)
    case 'Columns': return newsletterColumnSides(entry.props.layout)
      .flatMap((side) => entry.props[side]).flatMap((child) => textOfBlock(child, context))
    case 'Section': case 'Card': return entry.props.blocks.flatMap((child) => textOfBlock(child, context))
    case 'Divider': return ['----------']
    case 'Spacer': return []
  }
}

/** The footer as plain text, one paragraph a line: why the reader gets it, how to leave, the team's address. */
export const newsletterFooterLines = (context: NewsletterFooterContext): string[] => {
  const subscriber = context.subscriberFooter
  if (subscriber) {
    return [subscriber.because, `${subscriber.stop}: ${subscriber.stopUrl}`, context.postalAddress.trim()]
      .filter((line) => line.length > 0)
  }
  const words = newsletterFooterWordsFor(context.language, context.teamName)
  return [
    words.because,
    context.unsubscribeUrl ? `${words.unsubscribe}: ${context.unsubscribeUrl}` : '',
    context.unsubscribeAllUrl ? `${words.unsubscribeAll}: ${context.unsubscribeAllUrl}` : '',
    context.postalAddress.trim(),
  ].filter((line) => line.length > 0)
}

/** The same email for a reader whose mail app shows no HTML. */
export const renderNewsletterText = (document: NewsletterEmailDocument, context: NewsletterRenderContext): string => {
  const footer = newsletterFooterLines(context)
  return [
    ...document.content.flatMap((entry) => textOfBlock(entry, context)),
    '----------',
    ...footer,
  ].join('\n\n')
}
