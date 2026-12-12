import { renderBlocks } from './canonical-html.js'
import {
  parseDocumentHtml,
  type DocumentBlock,
  type DocumentInline,
  type DocumentMark,
  type DocumentTableCell,
} from './document-model.js'
import { syncMarkdown } from './sync-markdown.js'

/**
 * Document body ⇄ Markdown, for the folder-sync mirror.
 *
 * `htmlToMarkdown` writes the editor's content model (`document-model.ts`) as
 * CommonMark + GFM in one fixed style — ATX headings, `-` bullets, `**bold**`,
 * `*italic*`, `~~strike~~`, fenced code, pipe tables, `[ ]`/`[x]` for the
 * editor's `☐`/`☑` task glyphs — escaping only what markdown-it would
 * otherwise read as syntax (including the text it would auto-link), so the
 * file reads like hand-written Markdown. Output is LF line endings, no BOM,
 * one trailing newline, and zero bytes for an empty page.
 *
 * `markdownToDocumentHtml` is the reverse: the Documents markdown-it dialect,
 * normalised into the editor's HTML shape (`canonical-html.ts`). It accepts
 * CRLF and a leading BOM. It is total — anything Markdown means that the
 * editor cannot hold simply becomes text.
 */

type InlineOptions = { readonly lineStart: boolean; readonly table: boolean; readonly singleLine: boolean }

const isWordChar = (value: string | undefined): boolean => value !== undefined && /[\p{L}\p{N}]/u.test(value)
const NBSP = String.fromCharCode(0xa0)
const BOM = String.fromCharCode(0xfeff)
const ENTITY_AT =/^&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|[A-Za-z][A-Za-z\d]{1,31});/

/** Character offsets markdown-it's linkify would turn into a link. */
const linkifiedOffsets = (text: string): Set<number> => {
  const offsets = new Set<number>()
  if (!syncMarkdown.linkify.pretest(text)) return offsets
  for (const match of syncMarkdown.linkify.match(text) ?? []) {
    for (let index = match.index; index < match.lastIndex; index += 1) offsets.add(index)
  }
  return offsets
}

const escapeLineStart = (value: string): string => value
  .replace(/^(#{1,6})(?=[ \t]|$)/, '\\$1')
  .replace(/^>/, '\\>')
  .replace(/^([-+=])(?=[ \t]|$|\1)/, '\\$1')
  .replace(/^(\d{1,9})([.)])(?=[ \t]|$)/, '$1\\$2')

/** Escapes text so markdown-it reads it back as exactly this text. */
const escapeText = (text: string, options: InlineOptions): string => {
  const linked = linkifiedOffsets(text)
  let out = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!
    if ('\\`*[]'.includes(char)) out += `\\${char}`
    else if (char === '_') out += isWordChar(text[index - 1]) && isWordChar(text[index + 1]) ? '_' : '\\_'
    else if (char === '~') out += text[index - 1] === '~' || text[index + 1] === '~' ? '\\~' : '~'
    else if (char === '<') out += /[A-Za-z]/.test(text[index + 1] ?? '') ? '\\<' : '<'
    else if (char === '&') out += ENTITY_AT.test(text.slice(index)) ? '\\&' : '&'
    else if (char === '|' && options.table) out += '\\|'
    else if (char === NBSP) out += '&nbsp;'
    else if (linked.has(index) && '.:/@'.includes(char)) out += `\\${char}`
    else out += char
  }
  return options.lineStart ? escapeLineStart(out) : out
}

const codeSpan = (text: string): string => {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  const pad = /^[ `]|[ `]$/.test(text) && !/^ +$/.test(text) ? ' ' : ''
  return `${fence}${pad}${text}${pad}${fence}`
}

const destination = (target: string): string => (/^[^\s<>()\\\u0000-\u001f]+$/.test(target)
  ? target
  : `<${target.replace(/[<>\\]/g, '\\$&')}>`)

const titlePart = (title: string | null): string =>
  (title === null ? '' : ` "${title.replace(/[\\"]/g, '\\$&')}"`)

const openDelimiter = (mark: DocumentMark): string => {
  switch (mark.type) {
    case 'link': return '['
    case 'strong': return '**'
    case 'em': return '*'
    case 's': return '~~'
    case 'u':
    case 'code': return ''
  }
}

const closeDelimiter = (mark: DocumentMark): string => {
  switch (mark.type) {
    case 'link': return `](${destination(mark.href)}${titlePart(mark.title)})`
    case 'strong': return '**'
    case 'em': return '*'
    case 's': return '~~'
    case 'u':
    case 'code': return ''
  }
}

const sameMark = (left: DocumentMark, right: DocumentMark): boolean =>
  left.type === right.type && (left.type !== 'link' || (right.type === 'link'
    && left.href === right.href && left.title === right.title))

const renderInline = (content: readonly DocumentInline[], options: InlineOptions): string => {
  let out = ''
  let active: readonly DocumentMark[] = []
  let lineStart = options.lineStart
  const closeTo = (keep: number) => {
    for (let index = active.length - 1; index >= keep; index -= 1) out += closeDelimiter(active[index]!)
    active = active.slice(0, keep)
  }
  for (const item of content) {
    const marks = item.marks.filter((mark) => mark.type !== 'code')
    let keep = 0
    while (keep < active.length && keep < marks.length && sameMark(active[keep]!, marks[keep]!)) keep += 1
    closeTo(keep)
    for (let index = keep; index < marks.length; index += 1) {
      out += openDelimiter(marks[index]!)
      if (marks[index]!.type !== 'u') lineStart = false
    }
    active = marks
    switch (item.type) {
      case 'text':
        out += item.marks.some((mark) => mark.type === 'code')
          ? codeSpan(item.text)
          : escapeText(item.text, { ...options, lineStart })
        break
      case 'break':
        out += options.singleLine ? ' ' : '\\\n'
        lineStart = !options.singleLine
        continue
      case 'image':
        // Raw: markdown-it renders alt text without its escapes, so an escaped
        // alt could never read back; alt text Markdown would parse is lossy.
        out += `![${item.alt}](${destination(item.src)}${titlePart(item.title)})`
        break
      case 'wikilink':
        out += `[[${item.title}]]`
        break
    }
    lineStart = false
  }
  closeTo(0)
  return out
}

const TASK_GLYPH = /^([☐☑]) /

/** A list item's first paragraph, with the editor's task glyph written as `[ ]` / `[x]`. */
const renderItemParagraph = (content: readonly DocumentInline[]): string => {
  const first = content[0]
  const glyph = first?.type === 'text' && first.marks.length === 0 ? TASK_GLYPH.exec(first.text) : null
  if (!first || first.type !== 'text' || !glyph) {
    return renderInline(content, { lineStart: true, table: false, singleLine: false })
  }
  const rest = [{ ...first, text: first.text.slice(glyph[0].length) }, ...content.slice(1)]
  return `${glyph[1] === '☐' ? '[ ]' : '[x]'} ${renderInline(rest, { lineStart: false, table: false, singleLine: false })}`
}

const blockText = (block: DocumentBlock): string => {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
      return block.content.map((item) => (item.type === 'text' ? item.text : ' ')).join('')
    case 'blockquote': return block.content.map(blockText).join(' ')
    case 'list': return block.items.map((item) => item.map(blockText).join(' ')).join(' ')
    case 'code': return block.text
    case 'table': return block.rows.map((row) => row.map((cell) => cell.content.map(blockText).join(' ')).join(' ')).join(' ')
    case 'rule':
    case 'widget':
    case 'foreign':
      return ''
  }
}

const cellMarkdown = (cell: DocumentTableCell | undefined): string => (cell?.content ?? []).map((block) => (
  block.type === 'paragraph'
    ? renderInline(block.content, { lineStart: false, table: true, singleLine: true })
    : escapeText(blockText(block).replace(/\s+/g, ' '), { lineStart: false, table: true, singleLine: true })
)).join(' ')

const renderTable = (rows: readonly (readonly DocumentTableCell[])[]): string | null => {
  const width = Math.max(0, ...rows.map((row) => row.length))
  if (width === 0) return null
  const columns = Array.from({ length: width }, (_, index) => index)
  const line = (row: readonly DocumentTableCell[]) => `| ${columns.map((index) => cellMarkdown(row[index])).join(' | ')} |`
  const delimiter = columns.map((index) => {
    const align = rows[0]?.[index]?.align ?? null
    return align === 'left' ? ':---' : align === 'right' ? '---:' : align === 'center' ? ':---:' : '---'
  })
  return [line(rows[0] ?? []), `| ${delimiter.join(' | ')} |`, ...rows.slice(1).map(line)].join('\n')
}

const fenceFor = (text: string, language: string | null): string => {
  const marker = language?.includes('`') ? '~' : '`'
  const longest = Math.max(0, ...(text.match(marker === '`' ? /`+/g : /~+/g) ?? []).map((run) => run.length))
  return marker.repeat(Math.max(3, longest + 1))
}

const indentLines = (marker: string, body: string): string => {
  const indent = ' '.repeat(marker.length + 1)
  const [first = '', ...rest] = body.split('\n')
  return [first ? `${marker} ${first}` : marker, ...rest.map((line) => (line ? `${indent}${line}` : ''))].join('\n')
}

const renderList = (block: Extract<DocumentBlock, { type: 'list' }>, alternate: boolean): string => {
  const items = block.items.map((item, index) => {
    const marker = block.ordered ? `${block.start + index}${alternate ? ')' : '.'}` : (alternate ? '*' : '-')
    return indentLines(marker, renderBlockSequence(item, true))
  })
  return items.join(items.some((item) => item.includes('\n\n')) ? '\n\n' : '\n')
}

function renderBlock(block: DocumentBlock, alternate: boolean): string | null {
  switch (block.type) {
    case 'paragraph':
      return renderInline(block.content, { lineStart: true, table: false, singleLine: false })
    case 'heading': {
      const text = renderInline(block.content, { lineStart: false, table: false, singleLine: true })
        .replace(/(^|[ \t])(#+)$/, '$1\\$2')
      return `${'#'.repeat(block.level)}${text ? ` ${text}` : ''}`
    }
    case 'blockquote': {
      const inner = renderBlockSequence(block.content)
      return inner ? inner.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n') : '>'
    }
    case 'list': return renderList(block, alternate)
    case 'code': {
      const fence = fenceFor(block.text, block.language)
      return `${fence}${block.language ?? ''}\n${block.text ? `${block.text}\n` : ''}${fence}`
    }
    case 'rule': return '---'
    case 'table': return renderTable(block.rows)
    case 'widget': return `<!-- nessie:widget-embed ${block.embedId.replace(/-{2,}/g, '-')} -->`
    case 'foreign': return null
  }
}

/**
 * Blocks separated by blank lines. Neighbouring lists of one kind alternate
 * markers so they stay two lists. Inside a list item the first paragraph may
 * carry a task marker, and a nested list follows its paragraph directly so a
 * tight list stays tight.
 */
function renderBlockSequence(blocks: readonly DocumentBlock[], inItem = false): string {
  let out = ''
  let previous: DocumentBlock | null = null
  let alternate = false
  blocks.forEach((block, index) => {
    alternate = block.type === 'list' && previous?.type === 'list' && previous.ordered === block.ordered
      ? !alternate
      : false
    const rendered = inItem && index === 0 && block.type === 'paragraph'
      ? renderItemParagraph(block.content)
      : renderBlock(block, alternate)
    if (rendered === null) return
    const tight = inItem && previous?.type === 'paragraph' && block.type === 'list'
      && (block.items[0]?.length ?? 0) > 0
    out = previous === null ? rendered : `${out}${tight ? '\n' : '\n\n'}${rendered}`
    previous = block
  })
  return out
}

/** The Markdown file for a model; LF only, no BOM, one trailing newline, empty for an empty page. */
export const blocksToMarkdown = (blocks: readonly DocumentBlock[]): string => {
  const body = renderBlockSequence(blocks)
  return body ? `${body}\n` : ''
}

export const htmlToMarkdown = (html: string | null | undefined): string =>
  blocksToMarkdown(parseDocumentHtml(html ?? '').blocks)

/** A person's Markdown as the document body the editor stores. */
export const markdownToDocumentHtml = (markdown: string): string => {
  const source = (markdown.startsWith(BOM) ? markdown.slice(1) : markdown).replace(/\r\n?/g, '\n')
  return renderBlocks(parseDocumentHtml(syncMarkdown.render(source)).blocks)
}
