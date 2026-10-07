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
  getTextContent: (options: { normalizeWhitespace: boolean; disableCombineTextItems: boolean }) =>
    Promise<{ items: Array<{ str: string; transform: number[] }> }>
}

type PdfParse = (
  bytes: Uint8Array,
  options?: { max?: number; pagerender?: (page: PdfPage) => Promise<string> },
) => Promise<{ numpages: number; text: string }>

const pdfParse = require('pdf-parse') as PdfParse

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
}

/**
 * The first `maxPages` pages' text, one entry per page. pdf-parse renders
 * only those pages (`max`), so a long document costs what its first pages do.
 * A page pdf.js cannot render reads as having no text, as it does for
 * Knowledge. Rejects when the bytes are not a PDF it can open — damaged, or
 * password-protected (`isPdfPasswordError`).
 */
export const readPdfPages = async (buffer: Buffer, maxPages: number): Promise<PdfPages> => {
  const rendered = new Map<number, string>()
  const parsed = await pdfParse(pdfBytes(buffer), {
    max: maxPages,
    pagerender: async (page) => {
      const text = await renderPageText(page)
      rendered.set(page.pageNumber, text)
      return text
    },
  })
  const read = Math.min(maxPages, parsed.numpages)
  return {
    pageCount: parsed.numpages,
    pages: Array.from({ length: read }, (_, index) => rendered.get(index + 1) ?? ''),
  }
}

/** pdf.js refuses an encrypted document it holds no password for with a `PasswordException`. */
export const isPdfPasswordError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'PasswordException'
