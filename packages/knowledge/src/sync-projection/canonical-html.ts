import {
  markKey,
  type DocumentBlock,
  type DocumentInline,
  type DocumentMark,
  type DocumentTableCell,
} from './document-model.js'

/**
 * Writes the document model back as HTML in the knowledge editor's own shape.
 *
 * The output is what TipTap's `getHTML()` would produce for the same content,
 * minus presentation the editor regenerates on its next render (link `target`
 * and `rel`, the table wrapper, `style` widths and `<colgroup>`, wikilink
 * classes) and minus empty paragraphs. Marks nest the way ProseMirror's
 * serializer nests them: a mark shared by neighbouring runs stays open across
 * them, in the editor's rank order.
 *
 * It is two things at once, deliberately: the comparison key for fidelity
 * (`normalizeHtml`) and the body folder sync stores when a person's Markdown is
 * written back (`markdownToDocumentHtml`). One function means the stored body
 * is by construction already in normal form.
 */

const escapeText = (value: string): string => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/\xa0/g, '&nbsp;')

const escapeAttribute = (value: string): string => value
  .replace(/&/g, '&amp;')
  .replace(/"/g, '&quot;')
  .replace(/\xa0/g, '&nbsp;')

const openMark = (mark: DocumentMark): string => {
  switch (mark.type) {
    case 'link':
      return `<a href="${escapeAttribute(mark.href)}"${mark.title === null ? '' : ` title="${escapeAttribute(mark.title)}"`}>`
    case 'strong': return '<strong>'
    case 'code': return '<code>'
    case 'em': return '<em>'
    case 's': return '<s>'
    case 'u': return '<u>'
  }
}

const closeMark = (mark: DocumentMark): string => (mark.type === 'link' ? '</a>' : `</${mark.type}>`)

const renderAtom = (item: DocumentInline): string => {
  switch (item.type) {
    case 'text': return escapeText(item.text)
    case 'break': return '<br>'
    case 'image':
      return `<img src="${escapeAttribute(item.src)}" alt="${escapeAttribute(item.alt)}"`
        + `${item.title === null ? '' : ` title="${escapeAttribute(item.title)}"`}>`
    case 'wikilink':
      return item.pageId === null
        ? `<a data-kb-unresolved-title="${escapeAttribute(item.title)}">${escapeText(item.title)}</a>`
        : `<a data-kb-page-id="${escapeAttribute(item.pageId)}">${escapeText(item.title)}</a>`
  }
}

const renderInline = (content: readonly DocumentInline[]): string => {
  let out = ''
  let active: readonly DocumentMark[] = []
  for (const item of content) {
    let keep = 0
    while (keep < active.length && keep < item.marks.length && markKey(active[keep]!) === markKey(item.marks[keep]!)) {
      keep += 1
    }
    for (let index = active.length - 1; index >= keep; index -= 1) out += closeMark(active[index]!)
    for (let index = keep; index < item.marks.length; index += 1) out += openMark(item.marks[index]!)
    active = item.marks
    out += renderAtom(item)
  }
  for (let index = active.length - 1; index >= 0; index -= 1) out += closeMark(active[index]!)
  return out
}

const renderCell = (cell: DocumentTableCell): string => {
  const tag = cell.header ? 'th' : 'td'
  const attributes = [
    cell.colspan === 1 ? '' : ` colspan="${cell.colspan}"`,
    cell.rowspan === 1 ? '' : ` rowspan="${cell.rowspan}"`,
    cell.colwidth === null ? '' : ` colwidth="${escapeAttribute(cell.colwidth)}"`,
    cell.align === null ? '' : ` style="text-align: ${cell.align};"`,
  ].join('')
  return `<${tag}${attributes}>${renderBlocks(cell.content)}</${tag}>`
}

const renderBlock = (block: DocumentBlock): string => {
  switch (block.type) {
    case 'paragraph': return `<p>${renderInline(block.content)}</p>`
    case 'heading': return `<h${block.level}>${renderInline(block.content)}</h${block.level}>`
    case 'blockquote': return `<blockquote>${renderBlocks(block.content)}</blockquote>`
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul'
      const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : ''
      const type = block.listType === null ? '' : ` type="${escapeAttribute(block.listType)}"`
      return `<${tag}${start}${type}>${block.items.map((item) => `<li>${renderBlocks(item)}</li>`).join('')}</${tag}>`
    }
    case 'code': {
      const language = block.language === null ? '' : ` class="language-${escapeAttribute(block.language)}"`
      return `<pre><code${language}>${escapeText(block.text)}</code></pre>`
    }
    case 'rule': return '<hr>'
    case 'table':
      return `<table><tbody>${block.rows.map((row) => `<tr>${row.map(renderCell).join('')}</tr>`).join('')}</tbody></table>`
    case 'widget': return `<div data-dashboard-embed-id="${escapeAttribute(block.embedId)}"></div>`
    case 'foreign': return `<nessie-foreign data-tag="${escapeAttribute(block.tag)}"></nessie-foreign>`
  }
}

export const renderBlocks = (blocks: readonly DocumentBlock[]): string => blocks.map(renderBlock).join('')
