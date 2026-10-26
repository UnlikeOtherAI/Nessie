import type { PDFDocument as PdfSplitter } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { classifyUpload, DOCUMENT_MAX_CHARACTERS, DOCUMENT_MAX_PAGES, DOCUMENT_STREAM_MAX_CHARACTERS } from '@nessie/schemas'
import { readSpreadsheetSections } from './spreadsheet-sections.js'
import { isStreamingSpreadsheet } from './spreadsheet-xml.js'
import { createSectionTextWriter } from './section-text-writer.js'

type Input = { path: string; filename: string; mime: string; startPage: number; skipSections: number }

const emit = (message: Record<string, unknown>): Promise<void> => new Promise((resolve, reject) => {
  process.once('message', ack => ack === 'continue' ? resolve() : reject(new Error('Reader stopped.')))
  process.send?.(message, error => { if (error) reject(error) })
})

const read = async (input: Input): Promise<void> => {
  const kind = classifyUpload(input.filename, input.mime)
  if (isStreamingSpreadsheet(input.filename, input.mime)) {
    const writer = createSectionTextWriter(input.skipSections,
      sections => emit({ kind: 'sections', sections }), DOCUMENT_STREAM_MAX_CHARACTERS)
    await readSpreadsheetSections(input.path, writer.write)
    await writer.finish()
    await emit({ kind: 'done' })
    return
  }
  if (kind === 'text') {
    const writer = createSectionTextWriter(input.skipSections,
      sections => emit({ kind: 'sections', sections }), DOCUMENT_STREAM_MAX_CHARACTERS)
    const decoder = new TextDecoder()
    for await (const chunk of createReadStream(input.path)) {
      await writer.write(decoder.decode(chunk as Buffer, { stream: true }))
    }
    await writer.write(decoder.decode())
    await writer.finish()
    await emit({ kind: 'done' })
    return
  }
  const bytes = await readFile(input.path)
  if (kind !== 'pdf') {
    const { readOfficeFormat } = await import('./office-format-reader.js')
    const { documentTextSections } = await import('@nessie/knowledge')
    const text = await readOfficeFormat(bytes, input.filename, input.mime,
        { maxCharacters: DOCUMENT_MAX_CHARACTERS, allRows: true })
    if (text.length > DOCUMENT_MAX_CHARACTERS) throw new Error('Document text exceeds the processing limit.')
    if (!text.trim()) { await emit({ kind: 'done' }); return }
    let sections: Array<{ text: string; index: number; start: number; end: number }> = []
    for (const section of documentTextSections(text)) {
      if (section.sectionIndex < input.skipSections) continue
      sections.push({ text: section.content, index: section.sectionIndex,
        start: section.startOffset, end: section.endOffset })
      if (sections.length === 20) { await emit({ kind: 'sections', sections }); sections = [] }
    }
    if (sections.length) await emit({ kind: 'sections', sections })
    await emit({ kind: 'done' })
    return
  }
  const { PDFDocument } = await import('pdf-lib')
  const { openPdfDocument, renderPageText, substantialPdfImage } = await import('../pdf-text.js')
  const pdf = await openPdfDocument(bytes)
  let splitter: PdfSplitter | undefined
  try {
    if (pdf.numPages > DOCUMENT_MAX_PAGES) throw new Error('PDF exceeds the 25000-page processing limit.')
    await emit({ kind: 'info', pages: pdf.numPages })
    for (let number = input.startPage + 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number)
      const text = await renderPageText(page).catch(() => '')
      const viewport = page.getViewport(1)
      const image = await page.getOperatorList().then(ops => substantialPdfImage(ops, viewport.width * viewport.height),
        () => true)
      const ocr = !text.trim() || image || (text.match(/\uFFFD/g)?.length ?? 0) > text.length * 0.05
      let ocrBytes: Buffer | undefined
      if (ocr) {
        splitter ??= await PDFDocument.load(bytes)
        const target = await PDFDocument.create()
        target.setCreationDate(new Date(0))
        target.setModificationDate(new Date(0))
        target.setProducer('Nessie document reader')
        target.setCreator('Nessie document reader')
        const [copy] = await target.copyPages(splitter, [number - 1])
        target.addPage(copy!)
        ocrBytes = Buffer.from(await target.save())
        if (ocrBytes.length > 20 * 1024 * 1024) throw new Error(`PDF page ${number} exceeds the OCR size limit.`)
      }
      await emit({ kind: 'page', page: number, text, ...(ocrBytes ? { ocrBytes } : {}) })
    }
    await emit({ kind: 'done' })
  } finally { await pdf.destroy() }
}

process.once('message', (input: Input) => {
  void read(input).then(() => process.exit(0), error => {
    process.send?.({ kind: 'error', error: error instanceof Error ? error.message : 'Document extraction failed.' },
      () => process.exit(1))
  })
})
