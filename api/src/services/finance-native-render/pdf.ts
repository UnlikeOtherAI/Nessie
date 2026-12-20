import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { PDFDocument, rgb, type PDFFont, type RGB } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { FINANCE_NATIVE_RENDER_LIMITS, FINANCE_NATIVE_RENDER_VERSION, FinanceNativeRenderError,
  type FinanceNativeRenderAssets, type FinanceNativeRenderLayout } from './contract.js'
import type { FinanceRenderBlock } from './content.js'
import { financeRenderSha256 } from './printable.js'

const require = createRequire(import.meta.url)

type FontAsset = { file: string; sha256: string }
const CORE_REGULAR_FONTS: readonly FontAsset[] = [
  { file: '@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff',
    sha256: '18e2e5b23a9bc5e8e636d6c7984b8ac6635aefc1c497ed1c5012f3c637761b91' },
  { file: '@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff',
    sha256: '7d1342e0aff3b553fd479b7375d5d16b1c029b0ccb1f0d6077fd012ee895506a' },
]
const CORE_BOLD_FONTS: readonly FontAsset[] = [
  { file: '@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff',
    sha256: 'cac2e44ebc446d5c71a9a16fd5592bf80abf6f56dd564a7b90eb01c5f9d29793' },
  { file: '@fontsource/noto-sans/files/noto-sans-latin-ext-700-normal.woff',
    sha256: 'ca402e45382c7e22d530dc0777be5a3743735e4452cd537774520075f28baf0f' },
]
const GREEK_REGULAR_FONTS: readonly FontAsset[] = [
  { file: '@fontsource/noto-sans/files/noto-sans-greek-400-normal.woff',
    sha256: '4c5ed8867362c35cb02a6b29d7c62aeeb4067c60883e708a9f618ece360460aa' },
  { file: '@fontsource/noto-sans/files/noto-sans-greek-ext-400-normal.woff',
    sha256: '93fb912eade729d3f20872af093f20d8da8ddd11e66865c53f942ab8d0a21f42' },
]
const GREEK_BOLD_FONTS: readonly FontAsset[] = [
  { file: '@fontsource/noto-sans/files/noto-sans-greek-700-normal.woff',
    sha256: '792788acda28a78f752d56d4b00d5c0ed9a810afc24ac8a90487089567d295fb' },
  { file: '@fontsource/noto-sans/files/noto-sans-greek-ext-700-normal.woff',
    sha256: '14f198cae2d66318633f55393f09c16fc4bf57bdf2884487d9775ad462ba39c6' },
]
const CYRILLIC_REGULAR_FONTS: readonly FontAsset[] = [
  { file: '@fontsource/noto-sans/files/noto-sans-cyrillic-400-normal.woff',
    sha256: 'e199c2ac3c8bd6c99ec9e44cc3363128d86c94eed54d2f22d5b6ef9ca16bc484' },
  { file: '@fontsource/noto-sans/files/noto-sans-cyrillic-ext-400-normal.woff',
    sha256: 'f5a9e0d2870a1bb2d959229c9115970489e0637e074fec95f8f516495c37f6e2' },
]
const CYRILLIC_BOLD_FONTS: readonly FontAsset[] = [
  { file: '@fontsource/noto-sans/files/noto-sans-cyrillic-700-normal.woff',
    sha256: 'd625de137caf50d84f0b2fd1b44efcbc0642a4e8fa53d7124fc35de28f177882' },
  { file: '@fontsource/noto-sans/files/noto-sans-cyrillic-ext-700-normal.woff',
    sha256: '0bf6b023db915fea8ea9def9d69e7cacf21d305d63d4df7790fa1b8a8feb738b' },
]

const MARGIN = 40
const BOTTOM = 54
const INK = rgb(0.08, 0.13, 0.19)
const MUTED = rgb(0.32, 0.37, 0.44)
const WHITE = rgb(1, 1, 1)

function parseHexRgb(hex: string): { r: number; g: number; b: number } {
  const clean = /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex.slice(1) : '152235'
  return {
    r: parseInt(clean.slice(0, 2), 16) / 255,
    g: parseInt(clean.slice(2, 4), 16) / 255,
    b: parseInt(clean.slice(4, 6), 16) / 255,
  }
}

function rgbFromHex(hex: string): RGB {
  const { r, g, b } = parseHexRgb(hex)
  return rgb(r, g, b)
}

function tintFromHex(hex: string, strength = 0.09): RGB {
  const { r, g, b } = parseHexRgb(hex)
  return rgb(1 - (1 - r) * strength, 1 - (1 - g) * strength, 1 - (1 - b) * strength)
}

function collectText(blocks: FinanceRenderBlock[]): string {
  return blocks.map(b => (b.kind === 'table'
    ? b.headers.join(' ') + ' ' + b.rows.flat().join(' ')
    : b.text)).join(' ')
}

/** Trusted fixed package resources only. Input can supply neither a URL nor a font path. */
async function embedFontSet(pdf: PDFDocument, assets: readonly FontAsset[]): Promise<PDFFont[]> {
  try {
    const fonts: PDFFont[] = []
    for (const asset of assets) {
      const bytes = await readFile(require.resolve(asset.file))
      if (financeRenderSha256(bytes) !== asset.sha256) throw new FinanceNativeRenderError('font_unavailable')
      fonts.push(await pdf.embedFont(bytes, { subset: true, features: { liga: false, kern: false } }))
    }
    return fonts
  } catch {
    throw new FinanceNativeRenderError('font_unavailable')
  }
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

/** Draw text & verified raster logo only: no HTML engine, URL annotations, attachments, scripts or resource fetches. */
export async function financeNativePdf(
  input: FinanceNativeRenderLayout,
  blocks: FinanceRenderBlock[],
  assets?: FinanceNativeRenderAssets,
) {
  const pdf = await PDFDocument.create()
  const date = new Date(input.document.issueDate + 'T00:00:00.000Z')
  pdf.setTitle('Nessie Finance document')
  pdf.setAuthor('')
  pdf.setSubject('')
  pdf.setKeywords([])
  pdf.setCreator(FINANCE_NATIVE_RENDER_VERSION)
  pdf.setProducer('Nessie Finance / pdf-lib 1.17.1')
  pdf.setCreationDate(date)
  pdf.setModificationDate(date)
  pdf.registerFontkit(fontkit)

  const allText = collectText(blocks)
  const needsGreek = /[\u0370-\u03FF\u1F00-\u1FFF]/u.test(allText)
  const needsCyrillic = /[\u0400-\u052F]/u.test(allText)
  const regularAssets: FontAsset[] = [
    ...CORE_REGULAR_FONTS,
    ...(needsGreek ? GREEK_REGULAR_FONTS : []),
    ...(needsCyrillic ? CYRILLIC_REGULAR_FONTS : []),
  ]
  const regularFonts = await embedFontSet(pdf, regularAssets)
  const layout = fontLayout(regularFonts)
  const appearance = input.appearance ?? null
  const boldLayout = appearance
    ? fontLayout(await embedFontSet(pdf, [
      ...CORE_BOLD_FONTS,
      ...(needsGreek ? GREEK_BOLD_FONTS : []),
      ...(needsCyrillic ? CYRILLIC_BOLD_FONTS : []),
    ]))
    : layout

  const paperLetter = appearance?.paperSize === 'Letter'
  const WIDTH = paperLetter ? 612 : 595
  const HEIGHT = paperLetter ? 792 : 842
  const CONTENT_WIDTH = WIDTH - MARGIN * 2
  const accentHex = appearance?.accentColor ?? '#152235'
  const accentColor = appearance ? rgbFromHex(accentHex) : INK
  const headerFill = appearance
    ? (appearance.template === 'executive' ? accentColor
      : appearance.template === 'minimal' ? WHITE : tintFromHex(accentHex, 0.09))
    : rgb(0.93, 0.95, 0.97)
  const headerTextColor = appearance?.template === 'executive' ? WHITE : (appearance?.template === 'minimal' ? accentColor : INK)

  let page = pdf.addPage([WIDTH, HEIGHT])
  let y = HEIGHT - MARGIN

  const newPage = () => {
    if (pdf.getPageCount() >= FINANCE_NATIVE_RENDER_LIMITS.pages) {
      throw new FinanceNativeRenderError('render_limit_exceeded')
    }
    page = pdf.addPage([WIDTH, HEIGHT])
    y = HEIGHT - MARGIN
  }

  const draw = (text: string, x: number, baseline: number, size: number, color: RGB = INK, bold = false) => {
    const activeLayout = bold ? boldLayout : layout
    for (const run of activeLayout.runs(text)) {
      page.drawText(run.text, { x, y: baseline, size, font: run.font, color })
      x += activeLayout.measure(run.text, size)
    }
  }

  // Top accent bar for classic/executive styled templates
  if (appearance && (appearance.template === 'classic' || appearance.template === 'executive')) {
    const barHeight = appearance.template === 'executive' ? 6 : 3
    page.drawRectangle({
      x: MARGIN, y: HEIGHT - MARGIN + 4, width: CONTENT_WIDTH, height: barHeight, color: accentColor,
    })
    y -= barHeight + 6
  }

  // Verified company logo embedding (PNG or JPEG only, pinned by SHA-256)
  const logoAsset = assets?.logo ?? null
  if (logoAsset) {
    if (appearance?.logo && logoAsset.sha256 !== appearance.logo.sha256) {
      throw new FinanceNativeRenderError('logo_unavailable')
    }
    try {
      const embedded = logoAsset.mimeType === 'image/png'
        ? await pdf.embedPng(logoAsset.bytes)
        : await pdf.embedJpg(logoAsset.bytes)
      const maxH = appearance?.logoSize === 'small' ? 36 : appearance?.logoSize === 'large' ? 72 : 54
      const maxW = 210
      const scale = Math.min(maxW / embedded.width, maxH / embedded.height, 1)
      const drawW = embedded.width * scale
      const drawH = embedded.height * scale
      const placement = appearance?.logoPlacement ?? 'left'
      const drawX = placement === 'center'
        ? MARGIN + (CONTENT_WIDTH - drawW) / 2
        : placement === 'right'
          ? WIDTH - MARGIN - drawW
          : MARGIN
      page.drawImage(embedded, { x: drawX, y: y - drawH, width: drawW, height: drawH })
      y -= drawH + 12
    } catch {
      throw new FinanceNativeRenderError('logo_unavailable')
    }
  }

  const paragraph = (text: string, size: number, gap: number, color: RGB = INK, bold = false) => {
    const activeLayout = bold ? boldLayout : layout
    const height = size * 1.5
    for (const line of activeLayout.wrap(text, size, CONTENT_WIDTH)) {
      if (y - height < BOTTOM) newPage()
      draw(line, MARGIN, y - size, size, color, bold)
      y -= height
    }
    y -= gap
  }

  const table = (block: Extract<FinanceRenderBlock, { kind: 'table' }>) => {
    const size = 9
    const lineHeight = 14
    const padding = 6
    const scaleFactor = CONTENT_WIDTH / block.widths.reduce((sum, w) => sum + w, 0)
    const scaledWidths = block.widths.map(w => w * scaleFactor)
    const wrapped = (cells: string[], bold = false) => {
      const activeLayout = bold ? boldLayout : layout
      return cells.map((cell, index) => activeLayout.wrap(cell, size, scaledWidths[index]! - padding * 2))
    }
    const headers = wrapped(block.headers, Boolean(appearance))
    const headerHeight = Math.max(...headers.map(cell => cell.length)) * lineHeight + padding * 2
    const row = (cells: string[][], offset: number, count: number, isHeader = false) => {
      const height = count * lineHeight + padding * 2
      if (isHeader) {
        page.drawRectangle({ x: MARGIN, y: y - height, width: CONTENT_WIDTH, height, color: headerFill })
      }
      let x = MARGIN
      for (const [index, cell] of cells.entries()) {
        for (let line = 0; line < count; line++) {
          const text = cell[offset + line]
          if (text) {
            draw(
              text, x + padding, y - padding - size - line * lineHeight, size,
              isHeader ? headerTextColor : INK, isHeader && Boolean(appearance),
            )
          }
        }
        x += scaledWidths[index]!
      }
      y -= height
      page.drawLine({
        start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y },
        thickness: isHeader && appearance?.template === 'minimal' ? 1.2 : 0.5,
        color: isHeader && appearance?.template === 'minimal' ? accentColor : rgb(0.8, 0.83, 0.86),
      })
    }
    const drawHeader = () => row(headers, 0, Math.max(...headers.map(cell => cell.length)), true)
    if (y - headerHeight - lineHeight - padding * 2 < BOTTOM) newPage()
    drawHeader()
    for (const values of block.rows) {
      const cells = wrapped(values)
      const length = Math.max(...cells.map(cell => cell.length))
      const wholeHeight = length * lineHeight + padding * 2
      if (y - wholeHeight < BOTTOM && wholeHeight <= HEIGHT - MARGIN - BOTTOM - headerHeight) {
        newPage()
        drawHeader()
      }
      let offset = 0
      while (offset < length) {
        const capacity = Math.floor((y - BOTTOM - padding * 2) / lineHeight)
        if (capacity < 1) { newPage(); drawHeader(); continue }
        const count = Math.min(capacity, length - offset)
        row(cells, offset, count)
        offset += count
        if (offset < length) { newPage(); drawHeader() }
      }
    }
    y -= 10
  }

  for (const [index, block] of blocks.entries()) {
    if (block.kind === 'watermark') {
      const boxH = 22
      if (y - boxH < BOTTOM) newPage()
      // Fixed high-contrast red sample watermark so light/white accent colors cannot obscure it.
      page.drawRectangle({ x: MARGIN, y: y - boxH, width: CONTENT_WIDTH, height: boxH, color: rgb(0.99, 0.93, 0.93) })
      const watermarkRed = rgb(0.74, 0.16, 0.16)
      page.drawLine({ start: { x: MARGIN, y }, end: { x: WIDTH - MARGIN, y }, thickness: 0.75, color: watermarkRed })
      page.drawLine({
        start: { x: MARGIN, y: y - boxH }, end: { x: WIDTH - MARGIN, y: y - boxH },
        thickness: 0.75, color: watermarkRed,
      })
      const textWidth = boldLayout.measure(block.text, 9)
      draw(block.text, MARGIN + Math.max(0, (CONTENT_WIDTH - textWidth) / 2), y - 14.5, 9, rgb(0.74, 0.16, 0.16), true)
      y -= boxH + 10
    } else if (block.kind === 'table') {
      table(block)
    } else if (block.kind === 'title') {
      if (appearance?.template === 'modern') {
        const bandH = 42
        if (y - bandH < BOTTOM) newPage()
        page.drawRectangle({ x: MARGIN, y: y - bandH, width: CONTENT_WIDTH, height: bandH, color: accentColor })
        draw(block.text, MARGIN + 12, y - 28, 20, WHITE, true)
        y -= bandH + 10
      } else {
        paragraph(block.text, 22, 8, appearance ? accentColor : INK, Boolean(appearance))
      }
    } else if (block.kind === 'heading') {
      const next = blocks[index + 1]
      let needed = 55
      if (next?.kind === 'table') {
        const scaleFactor = CONTENT_WIDTH / next.widths.reduce((sum, w) => sum + w, 0)
        const scaled = next.widths.map(w => w * scaleFactor)
        const rowHeight = (cells: string[]) => Math.max(...cells.map((cell, column) =>
          layout.wrap(cell, 9, scaled[column]! - 12).length)) * 14 + 12
        needed = layout.wrap(block.text, 13, CONTENT_WIDTH).length * 19.5 + 5
          + rowHeight(next.headers) + Math.min(rowHeight(next.rows[0] ?? next.headers), 250)
      }
      if (y - needed < BOTTOM) newPage()
      paragraph(block.text, 13, 5, appearance ? accentColor : INK, Boolean(appearance))
      if (appearance?.template === 'modern') {
        page.drawLine({
          start: { x: MARGIN, y: y + 2 }, end: { x: WIDTH - MARGIN, y: y + 2 }, thickness: 1, color: accentColor,
        })
        y -= 4
      }
    } else if (block.kind === 'note') {
      paragraph(block.text, 8, 6, appearance ? MUTED : INK, false)
    } else {
      paragraph(block.text, 10, 9, INK, false)
    }
  }

  const pageCount = pdf.getPageCount()
  for (const [index, target] of pdf.getPages().entries()) {
    page = target
    const count = (index + 1) + ' / ' + pageCount
    draw(count, WIDTH - MARGIN - layout.measure(count, 8), 25, 8, appearance ? MUTED : INK, false)
  }
  const bytes = Buffer.from(await pdf.save({ useObjectStreams: false, addDefaultPage: false }))
  if (bytes.length > FINANCE_NATIVE_RENDER_LIMITS.outputBytes) {
    throw new FinanceNativeRenderError('render_limit_exceeded')
  }
  return { bytes, contentType: 'application/pdf' as const, pageCount, sha256: financeRenderSha256(bytes) }
}
