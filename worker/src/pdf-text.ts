import { createRequire } from 'node:module'

/**
 * Text out of a PDF, through the one parser the worker has: Knowledge's upload
 * extraction (`control/knowledge-extract.ts`) reads a whole document here, and
 * `attachment_read` reads one page at a time.
 */

// pdf-parse@1.1.1's package root (index.js) runs a debug self-test whenever
// `!module.parent` — which is always true when a CJS module is pulled in via
// an ESM `import` (there is no CJS parent module object in that case), so a
// plain `import pdfParse from 'pdf-parse'` throws ENOENT reading its own test
// fixture on every load. `createRequire` gives it a real CJS parent, which is
// the standard Node-documented way to load a CJS package from ESM and the
// only thing that avoids the bug.
const require = createRequire(import.meta.url)

/** The slice of pdf.js's page proxy that pdf-parse hands a page renderer. */
type PdfPage = {
  pageNumber: number
  getViewport: (scale: number) => { width: number; height: number }
  getOperatorList: () => Promise<{ fnArray: number[]; argsArray: number[][] }>
  getTextContent: (options: { normalizeWhitespace: boolean; disableCombineTextItems: boolean }) =>
    Promise<{ items: Array<{ str: string; transform: number[] }> }>
}

type PdfParse = (
  bytes: Uint8Array,
  options?: { max?: number; pagerender?: (page: PdfPage) => Promise<string> },
) => Promise<{ numpages: number; text: string }>

const pdfParse = require('pdf-parse') as PdfParse
const { OPS } = require('pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js') as {
  OPS: Record<string, number>
}

/** Image placement is a structural coverage signal, independent of the text's language. */
export const substantialPdfImage = (
  operations: { fnArray: number[]; argsArray: number[][] },
  pageArea: number,
): boolean => {
  let matrix = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []
  let imageArea = 0
  for (const [index, op] of operations.fnArray.entries()) {
    const args = operations.argsArray[index] ?? []
    if (op === OPS.save) stack.push([...matrix])
    if (op === OPS.restore) matrix = stack.pop() ?? [1, 0, 0, 1, 0, 0]
    if (op === OPS.transform && args.length === 6) {
      const [a, b, c, d] = matrix as [number, number, number, number, number, number]
      matrix = [a * args[0]! + c * args[1]!, b * args[0]! + d * args[1]!,
        a * args[2]! + c * args[3]!, b * args[2]! + d * args[3]!, 0, 0]
    }
    if ([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject,
      OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintInlineImageXObjectGroup,
      OPS.paintImageMaskXObjectGroup].includes(op)) {
      // Repeated/grouped images have multiple placements; conservatively inspect them with OCR.
      if ([OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat,
        OPS.paintInlineImageXObjectGroup, OPS.paintImageMaskXObjectGroup].includes(op)) return true
      imageArea += Math.abs(matrix[0]! * matrix[3]! - matrix[1]! * matrix[2]!)
    }
  }
  return imageArea >= pageArea * 0.2
}

/**
 * The bytes pdf.js is handed: a plain `Uint8Array` copy, never a `Buffer`.
 * pdf-parse runs pdf.js on its in-process worker, which clones the document
 * with `new bytes.constructor(bytes)` — for a Buffer that is `Buffer.from`,
 * which puts anything under 4 KiB into Node's shared pool — and then reads
 * each object through `makeSubStream`, which indexes the clone's whole
 * backing `ArrayBuffer` from its first byte. A small PDF was read out of the
 * pool's other contents: an earlier document's objects, or "bad XRef entry".
 * A plain `Uint8Array` clones into a buffer of its own.
 */
const pdfBytes = (bytes: Buffer): Uint8Array => new Uint8Array(bytes)

/** The whole document's text, pages joined — what Knowledge indexes. */
export const parsePdfText = (buffer: Buffer): Promise<{ text: string }> => pdfParse(pdfBytes(buffer))

/**
 * One page's text, assembled exactly as pdf-parse's own renderer assembles it
 * — a new line wherever the baseline moves — so a page read here reads like
 * the same page in the text Knowledge indexes.
 */
const renderPageText = async (page: PdfPage): Promise<string> => {
  const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false })
  let lastY: number | undefined
  let text = ''
  for (const item of content.items) {
    const y = item.transform[5]
    text += lastY === y || !lastY ? item.str : `\n${item.str}`
    lastY = y
  }
  return text
}

export type PdfPages = {
  /** How many pages the document has. */
  pageCount: number
  /** The text of pages 1…n, in order; an empty string for a page with no text layer. */
  pages: string[]
  /** Zero-based pages whose content needs optical recognition. Present only when inspected. */
  ocrPageIndexes?: number[]
}

/**
 * The first `maxPages` pages' text, one entry per page. pdf-parse renders
 * only those pages (`max`), so a long document costs what its first pages do.
 * A page pdf.js cannot render reads as having no text, as it does for
 * Knowledge. Rejects when the bytes are not a PDF it can open — damaged, or
 * password-protected (`isPdfPasswordError`).
 */
export const readPdfPages = async (
  buffer: Buffer, maxPages: number, inspectForOcr = false,
): Promise<PdfPages> => {
  const rendered = new Map<number, string>()
  const needsOcr = new Set<number>()
  const parsed = await pdfParse(pdfBytes(buffer), {
    max: maxPages,
    pagerender: async (page) => {
      const text = await renderPageText(page)
      if (inspectForOcr) {
        const viewport = page.getViewport(1)
        const corrupt = (text.match(/\uFFFD/g)?.length ?? 0) > text.length * 0.05
        const image = await page.getOperatorList().then(
          ops => substantialPdfImage(ops, viewport.width * viewport.height),
          () => true,
        )
        if (!text.trim() || corrupt || image) needsOcr.add(page.pageNumber - 1)
      }
      rendered.set(page.pageNumber, text)
      return text
    },
  })
  const read = Math.min(maxPages, parsed.numpages)
  return {
    pageCount: parsed.numpages,
    pages: Array.from({ length: read }, (_, index) => rendered.get(index + 1) ?? ''),
    ...(inspectForOcr ? {
      // pdf-parse swallows page-render errors; a missing page must still be recovered.
      ocrPageIndexes: Array.from({ length: read }, (_, index) => index)
        .filter(index => !rendered.has(index + 1) || needsOcr.has(index)),
    } : {}),
  }
}

/** pdf.js refuses an encrypted document it holds no password for with a `PasswordException`. */
export const isPdfPasswordError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'PasswordException'
