import { parseFragment, type DefaultTreeAdapterMap } from 'parse5'

import { syncMarkdown } from './sync-markdown.js'

/**
 * A document body as the knowledge editor holds it.
 *
 * Rich-text pages are stored as HTML, but what a person sees is that HTML
 * parsed through the editor's TipTap schema — `RichTextContent` (reader) and
 * `RichTextEditor` (editor) both load StarterKit, the knowledge table kit, the
 * wikilink node and the widget-embed node, and ProseMirror drops everything
 * else. This module is that parse, done on the server: it reads any stored
 * HTML into the closed set of nodes and marks the editor keeps, and it is the
 * contract both directions of folder sync are measured against.
 *
 * The rules, each matching what ProseMirror does when it parses the HTML:
 *
 * - Whitespace in text collapses to one space; leading space at a block start,
 *   after a hard break or after a space is dropped, and trailing space at a
 *   block end is dropped. Spaces either side of a hard break and trailing hard
 *   breaks are dropped too (Markdown cannot write them).
 * - Inline content outside a paragraph (in a list item, a cell, a quote, the
 *   document root) is a paragraph. Empty paragraphs are dropped: they are the
 *   editor's blank lines and its trailing node, and carry nothing.
 * - Marks are a set in the editor's rank order — link, bold, code, italic,
 *   strike, underline — so nesting order does not matter. Code excludes every
 *   other mark, as TipTap's `excludes: '_'` does. `b`/`i`/`del`/`strike` and
 *   the `font-weight` / `font-style` / `text-decoration` styles map to the same
 *   marks the editor's parse rules give them.
 * - Whitespace at the edge of bold, italic, strike or underline belongs
 *   outside it (`a<b> b </b>c` reads as `a <b>b</b> c`).
 * - Presentation the editor regenerates is not content: link `target`, `rel`
 *   and `class`; table `style`, `<colgroup>` and the `tableWrapper` div;
 *   `colspan`/`rowspan` of 1; `thead`/`tbody`; one trailing newline of a code
 *   block. Hrefs and image sources compare in markdown-it's normalised form.
 * - Containers the schema does not know (`div`, `section`, `span`, `sup`, …)
 *   are transparent: their text is kept, as the editor keeps it.
 *
 * What Markdown cannot carry is recorded as a finding rather than guessed at:
 * wikilinks (`a[data-kb-page-id]`, `a[data-kb-unresolved-title]`), widget
 * embeds (`div[data-dashboard-embed-id]`), note-highlight anchors
 * (`[data-note-id]`, `.kb-note-highlight` — normally editor decorations, never
 * stored, so one in a body is foreign), and elements whose content is not text
 * (`iframe`, `video`, `script`, custom elements, …).
 */

export type DocumentMark =
  | { readonly type: 'link'; readonly href: string; readonly title: string | null }
  | { readonly type: 'strong' | 'code' | 'em' | 's' | 'u' }

export type DocumentInline =
  | { readonly type: 'text'; readonly text: string; readonly marks: readonly DocumentMark[] }
  | { readonly type: 'break'; readonly marks: readonly DocumentMark[] }
  | {
    readonly type: 'image'; readonly src: string; readonly alt: string
    readonly title: string | null; readonly marks: readonly DocumentMark[]
  }
  | {
    readonly type: 'wikilink'; readonly pageId: string | null; readonly title: string
    readonly marks: readonly DocumentMark[]
  }

export type TableAlign = 'left' | 'right' | 'center'

export type DocumentTableCell = {
  readonly header: boolean
  readonly align: TableAlign | null
  readonly colspan: number
  readonly rowspan: number
  readonly colwidth: string | null
  readonly content: readonly DocumentBlock[]
}

export type DocumentBlock =
  | { readonly type: 'paragraph'; readonly content: readonly DocumentInline[] }
  | { readonly type: 'heading'; readonly level: number; readonly content: readonly DocumentInline[] }
  | { readonly type: 'blockquote'; readonly content: readonly DocumentBlock[] }
  | {
    readonly type: 'list'; readonly ordered: boolean; readonly start: number
    readonly listType: string | null; readonly items: readonly (readonly DocumentBlock[])[]
  }
  | { readonly type: 'code'; readonly language: string | null; readonly text: string }
  | { readonly type: 'rule' }
  | { readonly type: 'table'; readonly rows: readonly (readonly DocumentTableCell[])[] }
  | { readonly type: 'widget'; readonly embedId: string }
  | { readonly type: 'foreign'; readonly tag: string }

/** Why a page's Markdown is not an exact copy of it. */
export type FidelityLossReason =
  | 'wikilink'
  | 'widget_embed'
  | 'note_anchor'
  | 'unknown_element'
  | 'round_trip_mismatch'

export type ParsedDocument = {
  readonly blocks: readonly DocumentBlock[]
  readonly findings: ReadonlySet<FidelityLossReason>
}

type Element = DefaultTreeAdapterMap['element']
type ChildNode = DefaultTreeAdapterMap['childNode']

const MARK_RANK = { link: 0, strong: 1, code: 2, em: 3, s: 4, u: 5 } as const

const TRANSPARENT_BLOCKS = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure',
  'figcaption', 'address', 'dl', 'dt', 'dd', 'details', 'summary', 'center', 'fieldset',
  'form', 'legend', 'hgroup', 'li', 'menu', 'dir', 'search', 'tbody', 'thead', 'tfoot',
  'tr', 'td', 'th', 'html', 'body',
])
const TRANSPARENT_INLINE = new Set([
  'span', 'mark', 'sup', 'sub', 'small', 'big', 'abbr', 'cite', 'q', 'kbd', 'samp', 'var',
  'font', 'ins', 'time', 'label', 'dfn', 'bdi', 'bdo', 'data', 'tt', 'nobr', 'wbr',
  'acronym', 'ruby', 'rb', 'rt', 'rp', 'colgroup', 'col',
])
/** Elements whose content is not text: dropped by the editor, and by Markdown. */
const FOREIGN = new Set([
  'script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'video', 'audio',
  'canvas', 'svg', 'math', 'head', 'title', 'meta', 'link', 'base', 'input', 'select',
  'textarea', 'button', 'source', 'track', 'picture', 'map', 'area', 'frame', 'frameset',
  'applet', 'param', 'dialog', 'slot', 'option', 'optgroup', 'datalist', 'output',
  'progress', 'meter', 'caption',
])
const TAG_MARKS: Record<string, DocumentMark> = {
  strong: { type: 'strong' }, b: { type: 'strong' }, em: { type: 'em' }, i: { type: 'em' },
  s: { type: 's' }, del: { type: 's' }, strike: { type: 's' }, u: { type: 'u' },
  code: { type: 'code' },
}
const HEADINGS: Record<string, number> = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 }

const attr = (element: Element, name: string): string | null =>
  element.attrs.find((entry) => entry.name === name)?.value ?? null

const isElement = (node: ChildNode): node is Element => 'tagName' in node

const textContent = (node: ChildNode): string => {
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterMap['textNode']).value
  if (!isElement(node)) return ''
  if (node.tagName === 'br') return '\n'
  return node.childNodes.map(textContent).join('')
}

const styleOf = (element: Element): Map<string, string> => {
  const styles = new Map<string, string>()
  for (const declaration of (attr(element, 'style') ?? '').split(';')) {
    const colon = declaration.indexOf(':')
    if (colon < 0) continue
    styles.set(declaration.slice(0, colon).trim().toLowerCase(), declaration.slice(colon + 1).trim().toLowerCase())
  }
  return styles
}

export const markKey = (mark: DocumentMark): string =>
  mark.type === 'link' ? `link\u0000${mark.href}\u0000${mark.title ?? ''}` : mark.type

const sameMarks = (left: readonly DocumentMark[], right: readonly DocumentMark[]): boolean =>
  left.length === right.length && left.every((mark, index) => markKey(mark) === markKey(right[index]!))

/** Adds a mark the way ProseMirror's `Mark.addToSet` does under TipTap's schema. */
const addMark = (marks: readonly DocumentMark[], mark: DocumentMark): readonly DocumentMark[] => {
  if (marks.some((existing) => existing.type === 'code')) return marks
  if (mark.type === 'code') return [mark]
  const kept = marks.filter((existing) => existing.type !== mark.type)
  return [...kept, mark].sort((left, right) => MARK_RANK[left.type] - MARK_RANK[right.type])
}

const removeMark = (marks: readonly DocumentMark[], type: DocumentMark['type']): readonly DocumentMark[] =>
  marks.filter((mark) => mark.type !== type)

// TipTap's `isAllowedUri`: its protocol list, or anything without a scheme.
const ALLOWED_URI = /^(?:(?:https?|ftps?|mailto|tel|callto|sms|cid|xmpp):|[^a-z]|[a-z0-9+.-]+(?:[^a-z+.\-:]|$))/i
const URI_WHITESPACE = /[\x00-\x20\s]/g

/** A link or image target as markdown-it would write it, or null when neither side keeps it. */
const normalizedTarget = (value: string | null): string | null => {
  if (!value || !ALLOWED_URI.test(value.replace(URI_WHITESPACE, ''))) return null
  if (!syncMarkdown.validateLink(value)) return null
  return syncMarkdown.normalizeLink(value)
}

const elementMarks = (element: Element, marks: readonly DocumentMark[]): readonly DocumentMark[] => {
  let next = marks
  const tagMark = TAG_MARKS[element.tagName]
  if (tagMark) next = addMark(next, tagMark)
  if (element.tagName === 'a') {
    const href = normalizedTarget(attr(element, 'href'))
    if (href) next = addMark(next, { type: 'link', href, title: attr(element, 'title') })
  }
  const styles = styleOf(element)
  const weight = styles.get('font-weight')
  if (weight === 'normal' || weight === '400') next = removeMark(next, 'strong')
  else if (weight && /^(bold(er)?|[5-9]\d{2,})$/.test(weight)) next = addMark(next, { type: 'strong' })
  const fontStyle = styles.get('font-style')
  if (fontStyle === 'normal') next = removeMark(next, 'em')
  else if (fontStyle === 'italic') next = addMark(next, { type: 'em' })
  const decoration = `${styles.get('text-decoration') ?? ''} ${styles.get('text-decoration-line') ?? ''}`
  if (decoration.includes('line-through')) next = addMark(next, { type: 's' })
  if (decoration.includes('underline')) next = addMark(next, { type: 'u' })
  return next
}

type Sink = {
  inline: (item: DocumentInline) => void
  block: (block: DocumentBlock) => void
  boundary: () => void
}

type Context = { findings: Set<FidelityLossReason> }

const walk = (node: ChildNode, marks: readonly DocumentMark[], sink: Sink, context: Context): void => {
  if (node.nodeName === '#text') {
    sink.inline({ type: 'text', text: (node as DefaultTreeAdapterMap['textNode']).value, marks })
    return
  }
  if (!isElement(node)) return
  const tag = node.tagName
  if (attr(node, 'data-note-id') !== null || (attr(node, 'class') ?? '').split(/\s+/).includes('kb-note-highlight')) {
    context.findings.add('note_anchor')
  }
  if (tag === 'a' && (attr(node, 'data-kb-page-id') !== null || attr(node, 'data-kb-unresolved-title') !== null)) {
    context.findings.add('wikilink')
    const pageId = attr(node, 'data-kb-page-id')
    const title = (pageId === null ? attr(node, 'data-kb-unresolved-title') : null) ?? textContent(node)
    sink.inline({ type: 'wikilink', pageId, title: title.replace(/\s+/g, ' ').trim(), marks: removeMark(marks, 'link') })
    return
  }
  if (tag === 'div' && attr(node, 'data-dashboard-embed-id') !== null) {
    context.findings.add('widget_embed')
    sink.block({ type: 'widget', embedId: attr(node, 'data-dashboard-embed-id') ?? '' })
    return
  }
  const block = structuralBlock(node, marks, context)
  if (block) {
    sink.block(block)
    return
  }
  if (tag === 'br') {
    sink.inline({ type: 'break', marks })
    return
  }
  if (tag === 'img') {
    const src = normalizedTarget(attr(node, 'src'))
    if (src) sink.inline({ type: 'image', src, alt: attr(node, 'alt') ?? '', title: attr(node, 'title'), marks })
    return
  }
  if (FOREIGN.has(tag)) {
    context.findings.add('unknown_element')
    sink.block({ type: 'foreign', tag })
    return
  }
  const isBlock = TRANSPARENT_BLOCKS.has(tag)
  if (!isBlock && !TRANSPARENT_INLINE.has(tag) && !TAG_MARKS[tag] && tag !== 'a') {
    context.findings.add('unknown_element')
  }
  const childMarks = elementMarks(node, marks)
  if (isBlock) sink.boundary()
  for (const child of node.childNodes) walk(child, childMarks, sink, context)
  if (isBlock) sink.boundary()
}

/** Blocks inside a container; inline runs between them become paragraphs. */
const parseContainer = (
  nodes: readonly ChildNode[],
  marks: readonly DocumentMark[],
  context: Context,
): DocumentBlock[] => {
  const blocks: DocumentBlock[] = []
  let pending: DocumentInline[] = []
  const flush = () => {
    const content = finishInline(pending)
    pending = []
    if (content.length > 0) blocks.push({ type: 'paragraph', content })
  }
  const sink: Sink = {
    inline: (item) => { pending.push(item) },
    block: (block) => { flush(); blocks.push(block) },
    boundary: flush,
  }
  for (const node of nodes) walk(node, marks, sink, context)
  flush()
  return blocks
}

/** Inline content only, as a heading holds it; a nested block contributes its text. */
const parseInlineOnly = (nodes: readonly ChildNode[], marks: readonly DocumentMark[], context: Context) => {
  const items: DocumentInline[] = []
  const sink: Sink = {
    inline: (item) => { items.push(item) },
    block: () => { context.findings.add('unknown_element') },
    boundary: () => { items.push({ type: 'text', text: ' ', marks: [] }) },
  }
  for (const node of nodes) walk(node, marks, sink, context)
  return finishInline(items)
}

const parseAlign = (element: Element): TableAlign | null => {
  const value = styleOf(element).get('text-align') || (attr(element, 'align') ?? '').trim().toLowerCase()
  return value === 'left' || value === 'right' || value === 'center' ? value : null
}

const positiveInt = (value: string | null): number => {
  const parsed = value === null ? Number.NaN : Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
}

const tableRows = (element: Element): Element[] => element.childNodes.filter(isElement).flatMap((child) => {
  if (child.tagName === 'tr') return [child]
  if (child.tagName === 'thead' || child.tagName === 'tbody' || child.tagName === 'tfoot') return tableRows(child)
  return []
})

const parseTable = (element: Element, marks: readonly DocumentMark[], context: Context): DocumentBlock => ({
  type: 'table',
  rows: tableRows(element).map((row) => row.childNodes.filter(isElement)
    .filter((cell) => cell.tagName === 'td' || cell.tagName === 'th')
    .map((cell) => ({
      header: cell.tagName === 'th',
      align: parseAlign(cell),
      colspan: positiveInt(attr(cell, 'colspan')),
      rowspan: positiveInt(attr(cell, 'rowspan')),
      colwidth: attr(cell, 'colwidth'),
      content: parseContainer(cell.childNodes, marks, context),
    })))
    .filter((cells) => cells.length > 0),
})

const parseList = (element: Element, marks: readonly DocumentMark[], context: Context): DocumentBlock => {
  const ordered = element.tagName === 'ol'
  const items: DocumentBlock[][] = []
  for (const child of element.childNodes) {
    if (isElement(child) && child.tagName === 'li') items.push(parseContainer(child.childNodes, marks, context))
    else if (textContent(child).trim() || (isElement(child) && FOREIGN.has(child.tagName))) {
      items.push(parseContainer([child], marks, context))
    }
  }
  const start = ordered && attr(element, 'start') !== null ? Number.parseInt(attr(element, 'start') ?? '', 10) : 1
  return {
    type: 'list',
    ordered,
    start: Number.isFinite(start) ? start : 1,
    listType: ordered ? attr(element, 'type') : null,
    items,
  }
}

const codeLanguage = (pre: Element): string | null => {
  const first = pre.childNodes.find(isElement)
  const language = (first ? attr(first, 'class') ?? '' : '').split(/\s+/)
    .find((name) => name.startsWith('language-'))
  return language ? language.slice('language-'.length) || null : null
}

/** A schema block (heading, list, quote, code, rule, table), or null for anything else. */
const structuralBlock = (element: Element, marks: readonly DocumentMark[], context: Context): DocumentBlock | null => {
  const tag = element.tagName
  const level = HEADINGS[tag]
  if (level) return { type: 'heading', level, content: parseInlineOnly(element.childNodes, marks, context) }
  if (tag === 'ul' || tag === 'ol') return parseList(element, marks, context)
  if (tag === 'blockquote') return { type: 'blockquote', content: parseContainer(element.childNodes, marks, context) }
  if (tag === 'pre') {
    return { type: 'code', language: codeLanguage(element), text: textContent(element).replace(/\n$/, '') }
  }
  if (tag === 'hr') return { type: 'rule' }
  if (tag === 'table') return parseTable(element, marks, context)
  return null
}

const EMPHASIS = new Set<DocumentMark['type']>(['strong', 'em', 's', 'u'])

const withoutEmphasisMissingFrom = (
  marks: readonly DocumentMark[],
  ...neighbours: (readonly DocumentMark[] | null)[]
): readonly DocumentMark[] => marks.filter((mark) => !EMPHASIS.has(mark.type)
  || neighbours.every((other) => other?.some((candidate) => candidate.type === mark.type)))

const mergeRuns = (items: readonly DocumentInline[]): DocumentInline[] => {
  const merged: DocumentInline[] = []
  for (const item of items) {
    const last = merged[merged.length - 1]
    if (item.type === 'text' && item.text === '') continue
    if (item.type === 'text' && last?.type === 'text' && sameMarks(last.marks, item.marks)) {
      merged[merged.length - 1] = { ...last, text: last.text + item.text }
    } else {
      merged.push(item)
    }
  }
  return merged
}

/** Moves whitespace at the edge of an emphasis mark outside it. */
const moveEdgeWhitespace = (items: readonly DocumentInline[]): DocumentInline[] => {
  const out: DocumentInline[] = []
  items.forEach((item, index) => {
    if (item.type !== 'text' || !item.marks.some((mark) => EMPHASIS.has(mark.type))) {
      out.push(item)
      return
    }
    const previous = index > 0 ? items[index - 1]!.marks : null
    const next = index < items.length - 1 ? items[index + 1]!.marks : null
    const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(item.text)!
    const [, lead = '', core = '', trail = ''] = match
    if (!core) {
      out.push({ ...item, marks: withoutEmphasisMissingFrom(item.marks, previous, next) })
      return
    }
    if (lead) out.push({ type: 'text', text: lead, marks: withoutEmphasisMissingFrom(item.marks, previous) })
    out.push({ ...item, text: core })
    if (trail) out.push({ type: 'text', text: trail, marks: withoutEmphasisMissingFrom(item.marks, next) })
  })
  return out
}

const isSpaceText = (item: DocumentInline | undefined): boolean => item?.type === 'text' && item.text === ' '

/** Collapses whitespace and trims a block's inline content as ProseMirror's parser does. */
export const finishInline = (items: readonly DocumentInline[]): DocumentInline[] => {
  const collapsed: DocumentInline[] = []
  let afterSpace = true
  for (const item of items) {
    if (item.type !== 'text') {
      const marks = item.type === 'wikilink' || !item.marks.some((mark) => mark.type === 'code')
        ? item.marks
        : item.marks.filter((mark) => mark.type === 'code')
      collapsed.push({ ...item, marks })
      afterSpace = item.type === 'break'
      continue
    }
    let text = item.text.replace(/[ \t\n\r\f]+/g, ' ')
    if (afterSpace && text.startsWith(' ')) text = text.slice(1)
    if (!text) continue
    collapsed.push({ ...item, text })
    afterSpace = text.endsWith(' ')
  }
  // Spaces before a break and trailing spaces or breaks at the end go.
  const trimmed: DocumentInline[] = []
  for (const item of collapsed) {
    if (item.type === 'break') {
      const last = trimmed[trimmed.length - 1]
      if (last?.type === 'text') trimmed[trimmed.length - 1] = { ...last, text: last.text.replace(/ $/, '') }
    }
    trimmed.push(item)
  }
  for (;;) {
    const last = trimmed[trimmed.length - 1]
    if (last?.type === 'break' || isSpaceText(last) || (last?.type === 'text' && last.text === '')) {
      trimmed.pop()
    } else if (last?.type === 'text' && last.text.endsWith(' ')) {
      trimmed[trimmed.length - 1] = { ...last, text: last.text.slice(0, -1) }
    } else {
      break
    }
  }
  return mergeRuns(moveEdgeWhitespace(mergeRuns(trimmed)))
}

/** Reads stored document HTML into the editor's content model. */
export const parseDocumentHtml = (html: string): ParsedDocument => {
  const context: Context = { findings: new Set() }
  const fragment = parseFragment(html)
  const blocks = parseContainer(fragment.childNodes, [], context)
  return { blocks, findings: context.findings }
}
