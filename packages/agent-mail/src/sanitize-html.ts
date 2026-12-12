/**
 * Inbound HTML is sanitized once, at ingest, and only the sanitized form is
 * stored. Sanitizing at render instead would mean every future reader — the
 * mailbox pane, a notification preview, an export — had to remember to do it.
 *
 * Two separate problems are solved here:
 *
 *  1. **Script and navigation.** Anything that can execute or exfiltrate is
 *     removed outright: script/iframe/object/form and every `on*`
 *     handler, plus `javascript:`/`data:`/`vbscript:` URLs on the attributes
 *     that survive.
 *  2. **Remote content.** A remote image in an email is a tracking pixel by
 *     default — loading it tells the sender the mail was opened, by whom, and
 *     when. Remote `src` values are moved to `data-blocked-src` so the viewer
 *     can choose to load them per message; nothing external is fetched until a
 *     person asks.
 *
 * This is an allowlist: an element not named below loses its tags (its text is
 * kept), and an attribute not named below is dropped.
 *
 * The allowlist is enforced by a real HTML parser (`sanitize-html`, backed by
 * htmlparser2), not by regular expressions. A regex sanitizer decides what a
 * tag is by pattern-matching the raw text; the browser decides by parsing —
 * and every gap between the two readings (mutation XSS, entity-encoded
 * schemes, quotes that do not balance, foreign-content `<svg>`/`<math>`
 * parsing modes) is a gap the sender controls. The parser reads the markup
 * the way the browser will, so there is no second reading to exploit, and the
 * rendered output is its re-serialization rather than fragments of the
 * attacker's original bytes. It runs server-side in Node at ingest, which is
 * why this is `sanitize-html` and not a DOM-dependent sanitizer like
 * DOMPurify.
 */
import sanitizeHtml from 'sanitize-html'
import { EMAIL_PRESENTATION_STYLES, sanitizeEmailStylesheet } from './email-presentation.js'

const ALLOWED_TAGS = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'code', 'col', 'colgroup',
  'dd', 'div', 'dl', 'dt', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i',
  'img', 'li', 'ol', 'p', 'pre', 's', 'small', 'span', 'strong', 'sub', 'sup',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'style',
]

/**
 * Elements whose *content* is removed with them, not just their tags.
 * Scripts, input text and foreign-content elements lose their content.
 * Embedded CSS is handled separately by the presentation grammar.
 */
const NON_TEXT_TAGS = [
  'script', 'textarea', 'option', 'xmp',
  'title', 'noscript', 'template', 'svg', 'math',
]

/**
 * URL schemes allowed on `href`/`src`. Everything else — `javascript:`,
 * `data:`, `vbscript:` — is dropped by the scheme check, and protocol-relative
 * URLs are refused too (`allowProtocolRelative: false` below) so the list is
 * the whole policy rather than the policy plus the page's own scheme.
 */
const ALLOWED_SCHEMES = ['http', 'https', 'mailto', 'tel', 'cid']

const SAFE_URL = new RegExp(`^(?:${ALLOWED_SCHEMES.join('|')}):`, 'i')

const stripDangerousElements = (html: string): string => {
  let out = html
  for (const tag of [...NON_TEXT_TAGS, 'style', 'head']) {
    // Strip unclosed trailing style/head/dangerous blocks too, not just complete pairs.
    out = out.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?(?:<\\/${tag}\\s*>|$)`, 'gi'), ' ')
    out = out.replace(new RegExp(`<\\/?${tag}\\b[^>]*>`, 'gi'), '')
  }
  // Comments (including truncated conditional comments) must never leak CSS or text.
  return out.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
}

export type SanitizeResult = {
  html: string
  /** True when at least one remote image was withheld, so the UI can offer "load images". */
  blockedRemoteContent: boolean
}

export type SanitizeEmailHtmlOptions = {
  /**
   * Outbound HTML Nessie authored itself (the company signature) keeps its
   * http(s) pictures: withholding them protects a reader from a sender's
   * tracking pixels, and here Nessie is the sender.
   */
  keepRemoteImages?: boolean
}

export const sanitizeEmailHtml = (
  input: string | null | undefined,
  options: SanitizeEmailHtmlOptions = {},
): SanitizeResult => {
  if (!input) return { blockedRemoteContent: false, html: '' }

  let blockedRemoteContent = false
  const stylesheets: string[] = []

  const html = sanitizeHtml(input, {
    allowedTags: ALLOWED_TAGS,
    // Embedded styles are parsed against the same presentation-only grammar.
    allowVulnerableTags: true,
    exclusiveFilter: (frame) => {
      if (frame.tag !== 'style') return false
      const css = sanitizeEmailStylesheet(frame.text)
      if (css) stylesheets.push(css)
      return true
    },
    nonTextTags: NON_TEXT_TAGS,
    allowedAttributes: {
      a: ['href', 'title', 'rel', 'target'],
      // `data-blocked-src` is listed so the value WE park there (in the img
      // transform below) survives the attribute filter; a sender-supplied
      // one never reaches the filter because the transform deletes it first.
      img: ['alt', 'title', 'width', 'height', 'src', 'data-blocked-src'],
      table: ['width', 'height', 'cellpadding', 'cellspacing', 'border', 'align', 'bgcolor', 'role'],
      td: ['colspan', 'rowspan', 'width', 'height', 'align', 'valign', 'bgcolor'],
      th: ['colspan', 'rowspan', 'scope', 'width', 'height', 'align', 'valign', 'bgcolor'],
      ol: ['start', 'reversed', 'type'], li: ['value'],
      '*': ['dir', 'lang', 'style', 'class'],
    },
    allowedStyles: { '*': EMAIL_PRESENTATION_STYLES },
    allowedSchemes: ALLOWED_SCHEMES,
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => {
        const next = { ...attribs }
        // rel/target are ours to set, never the sender's.
        delete next.rel
        delete next.target
        // Mail links must retain the reader's visible link styling.
        delete next.style
        const href = attribs.href?.trim()
        // The scheme allowlist is decided here, not delegated to the generic
        // scheme filter, because that filter waves through schemeless
        // (relative) URLs and the policy is scheme-prefixed or nothing.
        if (href && !SAFE_URL.test(href)) {
          delete next.href
        } else if (href) {
          next.href = href
          // An external link opened from mail must not reach back into the
          // opener, and must not leak the mailbox URL as a referrer.
          next.rel = 'noopener noreferrer nofollow'
          next.target = '_blank'
        }
        return { tagName, attribs: next }
      },
      img: (tagName, attribs) => {
        const next = { ...attribs }
        // A sender-supplied data-blocked-src would load the moment the reader
        // pressed "load images" without ever passing the scheme check.
        delete next['data-blocked-src']
        const src = attribs.src?.trim()
        if (src && !SAFE_URL.test(src)) {
          delete next.src
        } else if (src && /^https?:/i.test(src) && !options.keepRemoteImages) {
          // Remote images are withheld until the reader asks for them; `cid:`
          // parts are attachments we already stored and are safe to render.
          delete next.src
          next['data-blocked-src'] = src
          blockedRemoteContent = true
        }
        return { tagName, attribs: next }
      },
    },
  })

  // Inert outside EmailHtmlFrame: older readers must never apply sender CSS
  // to their own application. Only the isolated document activates this type.
  const styles = stylesheets.length ? `<style type="text/x-nessie-email">${stylesheets.join('\n')}</style>` : ''
  return { blockedRemoteContent, html: styles + html }
}

/**
 * HTML a person (or an agent for them) composed, cleaned before it is sent:
 * scripts, handlers and unsafe URLs go, their own pictures and styles stay.
 */
export const sanitizeComposedEmailHtml = (input: string): string =>
  sanitizeEmailHtml(input, { keepRemoteImages: true }).html
    // The reader's inert stylesheet type would disable the styles in other mail apps.
    .replace(/^<style type="text\/x-nessie-email">/, '<style>')

const BLOCK_ELEMENTS = '!doctype|html|head|body|style|table|tbody|thead|tfoot|tr|td|th|div'
const INLINE_ELEMENTS = 'p|br|span|a|img|ul|ol|li|h[1-6]|blockquote|hr|center|font|section|article|header|footer'
const HTML_MARKUP_TAG = new RegExp(`<(?:${BLOCK_ELEMENTS}|${INLINE_ELEMENTS})\\b[^>]*>`, 'i')
const UNCLOSED_HTML_ELEMENT = new RegExp(`(?:^|\\s)<(?:${BLOCK_ELEMENTS})\\b\\s+[a-z-]+\\s*=`, 'i')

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

/** Decode named and numeric HTML entities in one pass without double-unescaping. */
export const decodeHtmlEntities = (value: string): string =>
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

/** True when a stored body or snippet contains HTML markup rather than plain text. */
export const looksLikeEmailHtml = (value: string | null | undefined): boolean => {
  if (!value) return false
  return value.includes('text/x-nessie-email')
    || HTML_MARKUP_TAG.test(value)
    || UNCLOSED_HTML_ELEMENT.test(value)
}

/** Plain-text fallback used for the snippet when a message carries HTML. */
export const htmlToText = (html: string | null | undefined): string => {
  if (!html) return ''
  const stripped = stripDangerousElements(html)
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(?:p|div|tr|li|h[1-6]|blockquote)\s*>/gi, '\n')
    .replace(/<\s*\/\s*(?:td|th)\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    // Strip an incomplete trailing HTML opening tag created when an upstream preview slice cuts mid-attribute.
    .replace(/<(?:!doctype|html|head|body|style|table|tbody|thead|tfoot|tr|td|th|div|p|span|a|img)\b[^>]*$/i, '')
  return decodeHtmlEntities(stripped)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export const emailPlainText = (body: string | null | undefined): string => {
  if (!body) return ''
  return looksLikeEmailHtml(body) ? htmlToText(body) : decodeHtmlEntities(body)
}

export const buildSnippet = (text: string, limit = 240): string => {
  const collapsed = emailPlainText(text).replace(/\s+/g, ' ').trim()
  return collapsed.length <= limit ? collapsed : `${collapsed.slice(0, limit - 1)}…`
}
