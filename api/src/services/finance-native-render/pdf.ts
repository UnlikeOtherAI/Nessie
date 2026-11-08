import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { PDFDocument, rgb, type PDFFont } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { FINANCE_NATIVE_RENDER_LIMITS, FINANCE_NATIVE_RENDER_VERSION, FinanceNativeRenderError,
  type FinanceNativeRenderInput } from './contract.js'
import type { FinanceRenderBlock } from './content.js'
import { financeRenderSha256 } from './printable.js'

const require = createRequire(import.meta.url)
const FONTS = [
  { file: '@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff',
    sha256: '18e2e5b23a9bc5e8e636d6c7984b8ac6635aefc1c497ed1c5012f3c637761b91' },
  { file: '@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff',
    sha256: '7d1342e0aff3b553fd479b7375d5d16b1c029b0ccb1f0d6077fd012ee895506a' },
] as const
const WIDTH = 595
const HEIGHT = 842
const MARGIN = 40
const CONTENT_WIDTH = 515
const BOTTOM = 54
const INK = rgb(0.08, 0.13, 0.19)

/** Trusted fixed package resources only. Input can supply neither a URL nor a font path. */
async function embedFonts(pdf: PDFDocument): Promise<PDFFont[]> {
  try {
    pdf.registerFontkit(fontkit)
    const fonts: PDFFont[] = []
    for (const asset of FONTS) {
      const bytes = await readFile(require.resolve(asset.file))
      if (financeRenderSha256(bytes) !== asset.sha256) throw new FinanceNativeRenderError('font_unavailable')
      fonts.push(await pdf.embedFont(bytes, { subset: true, features: { liga: false, kern: false } }))
    }
    return fonts
  } catch { throw new FinanceNativeRenderError('font_unavailable') }
}

function fontLayout(fonts: PDFFont[]) {
  const sets = fonts.map(font => new Set(font.getCharacterSet()))
  const fontFor = (character: string): PDFFont => {
    const index = sets.findIndex(set => set.has(character.codePointAt(0)!))
    if (index < 0) throw new FinanceNativeRenderError('unsupported_glyph')
    return fonts[index]!
  }
  const widths = new Map<string, number>()
  const width = (character: string) => {
    const prior = widths.get(character)
    if (prior !== undefined) return prior
    const value = fontFor(character).widthOfTextAtSize(character, 1)
    widths.set(character, value)
    return value
  }
  const measure = (text: string, size: number) => Array.from(text).reduce((sum, char) => sum + width(char), 0) * size
  // Word wrap, splitting a single long token when necessary. Every code point is measured before drawing.
  const wrap = (text: string, size: number, max: number): string[] => text.split('\n').flatMap(paragraph => {
    const lines: string[] = []
    let line = ''
    for (const word of paragraph.split(/( +)/)) {
      if (!word) continue
      if (measure(line + word, size) <= max) { line += word; continue }
      if (line) { lines.push(line.trimEnd()); line = '' }
      for (const character of word.trimStart()) {
        if (measure(line + character, size) > max) { lines.push(line); line = '' }
        line += character
      }
    }
    lines.push(line.trimEnd())
    return lines
  })
  const runs = (text: string): Array<{ text: string; font: PDFFont }> => {
    const result: Array<{ text: string; font: PDFFont }> = []
    for (const character of text) {
      const font = fontFor(character)
      const last = result.at(-1)
      if (last?.font === font) last.text += character
      else result.push({ text: character, font })
    }
    return result
  }
  return { measure, wrap, runs }
}

/** Draw text only: no HTML engine, URL annotations, attachments, scripts or resource fetches. */
export async function financeNativePdf(input: FinanceNativeRenderInput, blocks: FinanceRenderBlock[]) {
  const pdf = await PDFDocument.create()
  // PDF metadata is fixed and deliberately contains no commercial names, source refs or actor profiles.
  const date = new Date(input.document.issueDate + 'T00:00:00.000Z')
  pdf.setTitle('Nessie Finance document')
  pdf.setAuthor('')
  pdf.setSubject('')
  pdf.setKeywords([])
  pdf.setCreator(FINANCE_NATIVE_RENDER_VERSION)
  pdf.setProducer('Nessie Finance / pdf-lib 1.17.1')
  pdf.setCreationDate(date)
  pdf.setModificationDate(date)
  const layout = fontLayout(await embedFonts(pdf))
  let page = pdf.addPage([WIDTH, HEIGHT])
  let y = HEIGHT - MARGIN
  const newPage = () => {
    if (pdf.getPageCount() >= FINANCE_NATIVE_RENDER_LIMITS.pages) {
      throw new FinanceNativeRenderError('render_limit_exceeded')
    }
    page = pdf.addPage([WIDTH, HEIGHT])
    y = HEIGHT - MARGIN
  }
  const draw = (text: string, x: number, baseline: number, size: number) => {
    for (const run of layout.runs(text)) {
      page.drawText(run.text, { x, y: baseline, size, font: run.font, color: INK })
      x += layout.measure(run.text, size)
    }
  }
  const paragraph = (text: string, size: number, gap: number) => {
    const height = size * 1.5
    for (const line of layout.wrap(text, size, CONTENT_WIDTH)) {
      if (y - height < BOTTOM) newPage()
      draw(line, MARGIN, y - size, size)
      y -= height
    }
    y -= gap
  }
  const table = (block: Extract<FinanceRenderBlock, { kind: 'table' }>) => {
    const size = 9
    const lineHeight = 14
    const padding = 6
    const wrapped = (cells: string[]) => cells.map((cell, index) =>
      layout.wrap(cell, size, block.widths[index]! - padding * 2))
    const headers = wrapped(block.headers)
    const headerHeight = Math.max(...headers.map(cell => cell.length)) * lineHeight + padding * 2
    const row = (cells: string[][], offset: number, count: number, header = false) => {
      const height = count * lineHeight + padding * 2
      if (header) page.drawRectangle({ x: MARGIN, y: y - height, width: CONTENT_WIDTH,
        height, color: rgb(0.93, 0.95, 0.97) })
      let x = MARGIN
      for (const [index, cell] of cells.entries()) {
        for (let line = 0; line < count; line++) {
          const text = cell[offset + line]
          if (text) draw(text, x + padding, y - padding - size - line * lineHeight, size)
        }
        x += block.widths[index]!
      }
      y -= height
      page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y },
        thickness: 0.5, color: rgb(0.8, 0.83, 0.86) })
    }
    const header = () => row(headers, 0, Math.max(...headers.map(cell => cell.length)), true)
    if (y - headerHeight - lineHeight - padding * 2 < BOTTOM) newPage()
    header()
    for (const values of block.rows) {
      const cells = wrapped(values)
      const length = Math.max(...cells.map(cell => cell.length))
      const wholeHeight = length * lineHeight + padding * 2
      if (y - wholeHeight < BOTTOM && wholeHeight <= HEIGHT - MARGIN - BOTTOM - headerHeight) {
        newPage()
        header()
      }
      let offset = 0
      while (offset < length) {
        const capacity = Math.floor((y - BOTTOM - padding * 2) / lineHeight)
        if (capacity < 1) { newPage(); header(); continue }
        const count = Math.min(capacity, length - offset)
        row(cells, offset, count)
        offset += count
        if (offset < length) { newPage(); header() }
      }
    }
    y -= 10
  }
  for (const [index, block] of blocks.entries()) {
    if (block.kind === 'table') table(block)
    else if (block.kind === 'title') paragraph(block.text, 22, 8)
    else if (block.kind === 'heading') {
      const next = blocks[index + 1]
      let needed = 55
      if (next?.kind === 'table') {
        const rowHeight = (cells: string[]) => Math.max(...cells.map((cell, column) =>
          layout.wrap(cell, 9, next.widths[column]! - 12).length)) * 14 + 12
        needed = layout.wrap(block.text, 13, CONTENT_WIDTH).length * 19.5 + 5
          + rowHeight(next.headers) + Math.min(rowHeight(next.rows[0] ?? next.headers), 250)
      }
      if (y - needed < BOTTOM) newPage()
      paragraph(block.text, 13, 5)
    } else if (block.kind === 'note') paragraph(block.text, 8, 6)
    else paragraph(block.text, 10, 9)
  }
  const pageCount = pdf.getPageCount()
  for (const [index, target] of pdf.getPages().entries()) {
    page = target
    draw(FINANCE_NATIVE_RENDER_VERSION, MARGIN, 25, 7)
    const count = (index + 1) + ' / ' + pageCount
    draw(count, WIDTH - MARGIN - layout.measure(count, 8), 25, 8)
  }
  const bytes = Buffer.from(await pdf.save({ useObjectStreams: false, addDefaultPage: false }))
  if (bytes.length > FINANCE_NATIVE_RENDER_LIMITS.outputBytes) {
    throw new FinanceNativeRenderError('render_limit_exceeded')
  }
  return { bytes, contentType: 'application/pdf' as const, pageCount, sha256: financeRenderSha256(bytes) }
}
