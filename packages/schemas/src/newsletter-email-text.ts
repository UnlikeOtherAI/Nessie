/**
 * A Text block's rich text read as words and links: what the plain-text
 * email, a search, the link table and an agent see of it.
 */

export const escapeNewsletterHtml = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

const ENTITIES: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' }

/** The words of a piece of rich text, with a line per paragraph and list item. */
export const newsletterHtmlToText = (html: string): string =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/(p|li|blockquote|ul|ol)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
      if (name.startsWith('#x') || name.startsWith('#X')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16))
      if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)))
      return ENTITIES[name.toLowerCase()] ?? whole
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

const ANCHOR = /<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi

/** The links written into a piece of rich text, in order, each with the words it is on. */
export const newsletterHtmlLinks = (html: string): Array<{ label: string; url: string }> =>
  [...html.matchAll(ANCHOR)].map((match) => ({
    label: newsletterHtmlToText(match[2] ?? ''),
    url: newsletterHtmlToText(match[1] ?? ''),
  }))
