import { hostedFontSlug, isNewsletterStockId, NEWSLETTER_HOSTED_FONT_FAMILIES } from '@nessie/schemas'

/** Where the pictures and fonts Nessie hosts are served, each ending in a slash. */
export type WebPageAddresses = { fonts: string; pictures: string }

const FONT_FILES = new Set(NEWSLETTER_HOSTED_FONT_FAMILIES.map(hostedFontSlug))
const UNFINISHED = /\{(?:f(?:o(?:n(?:t(?:s)?)?)?)?|p(?:i(?:c(?:t(?:u(?:r(?:e(?:s)?)?)?)?)?)?)?)?$/

/**
 * The Web Designer writes `{pictures}food/hero-2.jpg` and `{fonts}fraunces.css`;
 * this puts the addresses in, so that none can be copied wrong. In a text that
 * is still being written (`more`) a beginning that is not whole yet waits, so
 * what was given out once never changes.
 */
export const fillWebPageAddresses = (text: string, { fonts, pictures }: WebPageAddresses, more = false): string =>
  (more ? text.replace(UNFINISHED, '') : text).replaceAll('{pictures}', pictures).replaceAll('{fonts}', fonts)

/** The same for a page, where a hosted name written without its beginning can only mean that file. */
export const withWebPageAddresses = (html: string, addresses: WebPageAddresses, more = false): string =>
  fillWebPageAddresses(html, addresses, more)
    .replace(/(?<=\bsrc=["'])(?:\.\/)?([a-z]+\/[a-z]+-\d)\.jpg(?=["'])/g, (as, id: string) =>
      isNewsletterStockId(id) ? `${addresses.pictures}${id}.jpg` : as)
    .replace(/(?<=\bhref=["'])(?:\.\/)?([a-z0-9-]+)\.css(?=["'])/g, (as, file: string) =>
      FONT_FILES.has(file) ? `${addresses.fonts}${file}.css` : as)
