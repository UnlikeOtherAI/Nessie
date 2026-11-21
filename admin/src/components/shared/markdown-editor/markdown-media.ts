import { parseEmailDocumentAddress } from '@nessie/schemas'
import type { JSONContent } from '@tiptap/core'

export const pictureLink = (href: string): string | undefined => {
  if (parseEmailDocumentAddress(href)) return href
  if (/\s|[<>\\]/u.test(href)) return undefined
  try {
    const protocol = new URL(href).protocol
    if (['https:', 'http:', 'mailto:', 'tel:'].includes(protocol)) return href
  } catch {
    return undefined
  }
}

export const markdownLabel = (label: string): string =>
  label.replace(/[\\\x60*_[\]<>]/gu, '\\$&').replace(/\s*\r?\n\s*/gu, ' ')

export const markdownDestination = (href: string): string =>
  /[()]/u.test(href) ? `<${href}>` : href

export const documentCardContent = (title: string, href: string): JSONContent => ({
  type: 'emailDocument',
  attrs: { href, title },
})
