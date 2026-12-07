import { htmlToText } from './graph/values.js'

const MAIL_TAGS = new Set(('a abbr b blockquote br caption code col colgroup dd div dl dt em h1 h2 h3 h4 h5 h6'
  + ' hr i img li ol p pre s small span strong sub sup table tbody td tfoot th thead tr u ul').split(' '))
const DISCARD_CONTENT = new Set(['head', 'script', 'style', 'iframe', 'object', 'svg', 'math',
  'textarea', 'xmp', 'template', 'noscript', 'title'])
const VOID_TAGS = new Set(['br', 'col', 'hr', 'img'])
const BREAK_TAGS = new Set(['br', 'p', 'div', 'li', 'tr', 'td', 'th', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

// Attribute predicates reject every value except a small explicitly understood
// grammar. Decode first so an entity can never change the scheme at render time.
const decode = (value: string): string => htmlToText(escapeAngles(value)).trim()
const escapeAngles = (value: string): string => value.replaceAll('<', '&#60;').replaceAll('>', '&#62;')
const remote = /^(?:https?:\/\/|\/\/)/i
const remoteCss = /url\s*\(\s*['"]?\s*(?:https?:\/\/|\/\/)/i
const remoteSrcSet = /(?:^|[,\s])(?:https?:\/\/|\/\/)/i
const cid = /^cid:[^\s'"<>]+$/i

const safeAttributes = (tag: string, raw: string): { html: string; blocked: boolean } => {
  const values = new Map<string, string>()
  for (const match of raw.matchAll(/([^\s/="'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g)) {
    const name = match[1]!.toLowerCase()
    if (!values.has(name)) values.set(name, decode(match[2] ?? match[3] ?? match[4] ?? ''))
  }
  const attrs: string[] = []
  const attr = (name: string, value: string) => attrs.push(' ' + name + '="' + escapeHtml(value) + '"')
  const title = values.get('title')
  if (title) attr('title', title)
  const href = values.get('href') ?? ''
  if (tag === 'a' && /^(?:https?:\/\/|mailto:|tel:)/i.test(href)) {
    attr('href', href)
    attr('target', '_blank')
    attr('rel', 'noopener noreferrer nofollow')
  }

  let blocked = remoteCss.test(values.get('style') ?? '') || remote.test(values.get('background') ?? '')
  if (tag === 'img' || tag === 'source') {
    const src = values.get('src') ?? ''
    const alt = values.get('alt')
    blocked ||= remote.test(src) || remoteSrcSet.test(values.get('srcset') ?? '')
    if (tag === 'img') {
      if (alt) attr('alt', alt)
      if (cid.test(src)) attr('src', src)
      if (remote.test(src)) attr('data-blocked-src', src.startsWith('//') ? 'https:' + src : src)
    }
  }
  const dimensions = tag === 'img' || tag === 'table' ? ['width', 'height']
    : tag === 'td' || tag === 'th' ? ['rowspan', 'colspan'] : []
  for (const name of dimensions) {
    const value = values.get(name) ?? ''
    if (/^\d{1,4}%?$/.test(value)) attr(name, value)
  }
  return { html: attrs.join(''), blocked }
}

/**
 * Project mail onto a small presentation vocabulary. Input tags and attributes
 * are never forwarded verbatim. The only emitted markup comes from static
 * tag names and explicitly escaped attributes, even if a sender's malformed
 * input would be parsed differently by a browser.
 */
export const projectMicrosoftMailHtml = (input: string): {
  html: string; text: string; blockedRemoteContent: boolean
} => {
  const html: string[] = []
  const text: string[] = []
  let blockedRemoteContent = false
  let discard: string | undefined
  const tokens = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z][a-z0-9:-]*(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>|<![^>]*>|[^<]+|</gi
  for (const match of input.matchAll(tokens)) {
    const token = match[0]
    const tag = /^<(\/?)([a-z][a-z0-9:-]*)(?=[\s/>])/i.exec(token)
    const name = tag?.[2]?.toLowerCase()
    const closing = tag?.[1] === '/'
    if (discard) {
      if (discard === 'style' || discard === 'head') blockedRemoteContent ||= remoteCss.test(token)
      if (closing && name === discard) discard = undefined
      continue
    }
    if (name && !closing && DISCARD_CONTENT.has(name)) {
      discard = name
      continue
    }
    if (name && BREAK_TAGS.has(name)) text.push('\n')
    if (name && !closing) {
      const result = safeAttributes(name, token.slice(tag![0].length, -1))
      blockedRemoteContent ||= result.blocked
      if (MAIL_TAGS.has(name)) html.push('<' + name + result.html + '>')
    } else if (name && MAIL_TAGS.has(name) && !VOID_TAGS.has(name)) {
      html.push('</' + name + '>')
    } else if (!name && !token.startsWith('<!')) {
      const plain = htmlToText(escapeAngles(token))
      // Preserve whitespace around inline markup without keeping raw entities.
      const leading = token.slice(0, token.length - token.trimStart().length)
      const trailing = plain ? token.slice(token.trimEnd().length) : ''
      const content = leading + plain + trailing
      text.push(content)
      html.push(escapeHtml(content))
    }
  }
  return { html: html.join(''), text: text.join('').trim(), blockedRemoteContent }
}

export const microsoftMailSnippet = (value: string): string =>
  projectMicrosoftMailHtml(value).text.replace(/\s+/g, ' ').slice(0, 1000)
