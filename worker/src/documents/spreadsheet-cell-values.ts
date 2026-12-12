import { createRequire } from 'node:module'
import type { File } from 'unzipper'
import { attribute, parseSpreadsheetXml, isSpreadsheetNamespace, spreadsheetXmlRoot } from './spreadsheet-xml.js'

const require = createRequire(import.meta.url)
export const decodeSpreadsheetText = (text: string): string => text.replace(/_x([0-9a-f]{4})_/gi,
  (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)))

/** Reuse the existing formatter without constructing SheetJS workbook/cell objects. */
export const spreadsheetNumberFormats = async (file: File | undefined, date1904: boolean) => {
  let formatter: typeof import('xlsx').SSF | undefined
  const formats = new Map<number, string>()
  const styles: number[] = []
  let inStyles = false
  const root = spreadsheetXmlRoot('styleSheet')
  if (file) await parseSpreadsheetXml(file, parser => {
    parser.on('opentag', tag => {
      root(tag)
      if (!isSpreadsheetNamespace(tag.uri)) return
      if (tag.local === 'numFmt') {
        const id = Number(attribute(tag, 'numFmtId'))
        const code = attribute(tag, 'formatCode')
        if (!Number.isInteger(id) || !code || code.length > 512 || formats.size >= 10_000) {
          throw new Error('Invalid spreadsheet number format.')
        }
        formats.set(id, code)
      }
      if (tag.local === 'cellXfs') inStyles = true
      if (tag.local === 'xf' && inStyles) {
        const id = Number(attribute(tag, 'numFmtId') ?? 0)
        if (!Number.isInteger(id) || id < 0 || styles.length >= 65_536) throw new Error('Invalid spreadsheet cell style.')
        styles.push(id)
      }
    })
    parser.on('closetag', tag => { if (isSpreadsheetNamespace(tag.uri) && tag.local === 'cellXfs') inStyles = false })
  })
  return (value: string, style: number | null): string => {
    if (style === null || style === 0 && !styles.length) return value
    if (!Number.isInteger(style) || style < 0 || style >= styles.length) throw new Error('Invalid spreadsheet style index.')
    const id = styles[style]!
    if (id === 0 || value === '') return value
    const number = Number(value)
    if (!Number.isFinite(number)) throw new Error('Invalid spreadsheet numeric value.')
    formatter ??= (require('xlsx') as typeof import('xlsx')).SSF
    return formatter.format(formats.get(id) ?? id, number, { date1904 })
  }
}
