const BLOCK_TAGS = '!doctype|html|head|body|style|table|tbody|thead|tfoot|tr|td|th|div'
const CONTENT_TAGS = 'p|br|span|a|img|ul|ol|li|h[1-6]|blockquote|hr|center|font|section|article|header|footer'
const HTML_MARKUP_TAG = new RegExp(String.raw`<(?:${BLOCK_TAGS}|${CONTENT_TAGS})\b[^>]*>`, 'i')
const UNCLOSED_HTML_ELEMENT = new RegExp(String.raw`(?:^|\s)<(?:${BLOCK_TAGS})\b\s+[a-z-]+\s*=`, 'i')

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  hellip: '…',
  ldquo: '“',
  lsquo: '‘',
  lt: '<',
  mdash: '—',
  nbsp: ' ',
  ndash: '–',
  quot: '"',
  rdquo: '”',
  rsquo: '’',
}

const decodeEntities = (value: string): string =>
  value.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi,
    (match, dec?: string, hex?: string, named?: string) => {
      if (dec) {
        const code = Number.parseInt(dec, 10)
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
      }
      if (hex) {
        const code = Number.parseInt(hex, 16)
        return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
      }
      const mapped = named ? NAMED_ENTITIES[named.toLowerCase()] : undefined
      return mapped ?? match
    },
  )

/** True when an email message body carries HTML markup rather than plain text. */
export const isCommsEmailHtml = (body: string | null | undefined): boolean => {
  if (!body) return false
  return body.includes('text/x-nessie-email')
    || HTML_MARKUP_TAG.test(body)
    || UNCLOSED_HTML_ELEMENT.test(body)
}

/**
 * Convert stored email HTML into readable plain text for list previews,
 * clipboard copies, and fallback renderers. Leaves plain-text bodies intact.
 */
export const commsEmailPlainText = (body: string | null | undefined): string => {
  if (!body) return ''
  if (!isCommsEmailHtml(body)) return body
  if (typeof DOMParser !== 'undefined') {
    const document = new DOMParser().parseFromString(body, 'text/html')
    document.querySelectorAll('style, script, head').forEach((element) => element.remove())
    document.querySelectorAll('br, p, div, li, tr, h1, h2, h3, h4, h5, h6, blockquote').forEach((element) => element.append('\n'))
    document.querySelectorAll('td, th').forEach((element) => element.append(' '))
    const raw = document.body?.textContent ?? ''
    return raw.replace(/\r\n?/g, '\n').replace(/[ \t]{2,}/g, ' ').replace(/\n(?:[^\S\n]*\n)+/g, '\n\n').trim()
  }
  const stripped = body
    .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style>|$)/gi, ' ')
    .replace(/<head\b[^>]*>[\s\S]*?(?:<\/head>|$)/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script>|$)/gi, ' ')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(?:p|div|tr|li|h[1-6]|blockquote)\s*>/gi, '\n')
    .replace(/<\s*\/\s*(?:td|th)\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/<(?:!doctype|html|head|body|style|table|tbody|thead|tfoot|tr|td|th|div|p|span|a|img)\b[^>]*$/i, '')
  return decodeEntities(stripped)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
