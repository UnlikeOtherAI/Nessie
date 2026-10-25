import { createRequire } from 'node:module'
import { documentMime } from '@nessie/knowledge'
import mammoth from 'mammoth'
import { extractXmlDocument } from './xml-document-text.js'
import type { OfficeReadOptions } from './office-text.js'

const require = createRequire(import.meta.url)

/** Local readers never execute macros, follow links, or call an OCR/LLM provider. */
export const readOfficeFormat = async (
  buffer: Buffer, filename: string, mime: string, options: OfficeReadOptions,
): Promise<string> => {
  const resolved = documentMime(filename, mime)
  if (resolved === 'application/vnd.oasis.opendocument.presentation') {
    return extractXmlDocument(buffer, 'odp', options.maxCharacters)
  }
  if (resolved === 'application/vnd.hancom.hwpx') return extractXmlDocument(buffer, 'hwpx', options.maxCharacters)
  if (['application/x-iwork-numbers-sffnumbers', 'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel.sheet.macroEnabled.12', 'application/vnd.ms-excel.sheet.binary.macroEnabled.12',
    'application/vnd.oasis.opendocument.spreadsheet'].includes(resolved)) {
    const xlsx = require('xlsx') as typeof import('xlsx')
    const workbook = xlsx.read(buffer, { type: 'buffer', dense: true, sheetRows: options.allRows ? 0 : 10_001,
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

