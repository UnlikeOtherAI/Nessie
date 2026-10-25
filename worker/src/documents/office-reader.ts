import { createRequire } from 'node:module'
import { documentMime } from '@nessie/knowledge'
import mammoth from 'mammoth'
import { extractXmlDocument } from './xml-document-text.js'

const require = createRequire(import.meta.url)

/** Local readers never execute macros, follow links, or call an OCR/LLM provider. */
const extractOfficeText = async (buffer: Buffer, filename: string, mime: string): Promise<string> => {
  const resolved = documentMime(filename, mime)
  if (resolved === 'application/vnd.oasis.opendocument.presentation') return extractXmlDocument(buffer, 'odp')
  if (resolved === 'application/vnd.hancom.hwpx') return extractXmlDocument(buffer, 'hwpx')
  if (['application/x-iwork-numbers-sffnumbers', 'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel.sheet.macroEnabled.12', 'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
    'application/vnd.oasis.opendocument.spreadsheet'].includes(resolved)) {
    const xlsx = require('xlsx') as typeof import('xlsx')
    const workbook = xlsx.read(buffer, { type: 'buffer', dense: true, sheetRows: 10_001,
      cellFormula: false, cellHTML: false, bookVBA: false })
    return workbook.SheetNames.map(name => {
      const sheet = workbook.Sheets[name]!
      return `# ${name}\n${xlsx.utils.sheet_to_csv(sheet)}`
        + (sheet['!fullref'] ? '\n[Sheet extraction stopped at 10001 rows.]' : '')
    }).join('\n\n')
  }
  if (resolved === 'application/msword') {
    const WordExtractor = require('word-extractor') as new () => {
      extract: (bytes: Buffer) => Promise<{
        getBody: () => string
        getFootnotes: () => string
        getEndnotes: () => string
        getHeaders: () => string
        getFooters: () => string
        getTextboxes: () => string
      }>
    }
    const document = await new WordExtractor().extract(buffer)
    return [document.getHeaders(), document.getBody(), document.getFootnotes(),
      document.getEndnotes(), document.getTextboxes(), document.getFooters()].filter(Boolean).join('\n\n')
  }
  if (resolved === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    || filename.toLowerCase().endsWith('.docx')) {
    return (await mammoth.extractRawText({ buffer })).value
  }
  const { extractBytes } = await import('@kreuzberg/node')
  const result = await extractBytes(buffer, resolved, {
    useCache: false,
    forceOcr: false,
    enableQualityProcessing: false,
    outputFormat: 'markdown',
    maxConcurrentExtractions: 1,
  })
  return result.content
}

// Native parsing stays outside the long-lived worker. A malformed document
// cannot crash the queue consumer or outlive the parent's hard deadline.
process.once('message', (message: { bytes: Buffer; filename: string; mime: string }) => {
  void extractOfficeText(message.bytes, message.filename, message.mime).then(
    text => process.send?.({ text: text.slice(0, 500_000) + (text.length > 500_000
      ? '\n[Extraction stopped at 500000 characters; split this document to read the remainder.]' : '') },
    () => process.exit(0)),
    () => process.send?.({ error: 'This document could not be extracted; check its format or password.' },
      () => process.exit(1)),
  )
})
