import { SaxesParser, type SaxesTagNS } from 'saxes'
import { Open, type File } from 'unzipper'
import { posix } from 'node:path'

const MAX_EXPANDED = 2 * 1024 * 1024 * 1024
const MAX_PART = 1024 * 1024 * 1024
export const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const STRICT_SPREADSHEET_NS = 'http://purl.oclc.org/ooxml/spreadsheetml/main'
export const isSpreadsheetNamespace = (uri: string): boolean =>
  uri === SPREADSHEET_NS || uri === STRICT_SPREADSHEET_NS

/** Unknown vocabulary must not masquerade as a successfully prepared empty part. */
export const spreadsheetXmlRoot = (expected: string) => {
  let recognized = false
  return (tag: SaxesTagNS): void => {
    if (recognized) return
    if (tag.local !== expected) throw new Error('Invalid spreadsheet XML root.')
    if (!isSpreadsheetNamespace(tag.uri)) throw new Error('Unsupported spreadsheet XML namespace.')
    recognized = true
  }
}
export const attribute = (tag: SaxesTagNS, name: string): string | undefined =>
  Object.values(tag.attributes).find(value => value.local === name)?.value

/** No archive paths become filesystem paths. Only admitted internal relationships are read. */
export const openSpreadsheet = async (path: string) => {
  const archive = await Open.file(path)
  const names = new Set<string>()
  let expanded = 0
  for (const entry of archive.files) {
    expanded += entry.uncompressedSize
    if (names.has(entry.path) || entry.path.includes('\\') || entry.path.startsWith('/')
      || entry.path.split('/').includes('..') || entry.flags & 1
      || entry.uncompressedSize > MAX_PART || expanded > MAX_EXPANDED
      || archive.files.length > 10_000) throw new Error('Spreadsheet archive exceeds the processing limits or is unsafe.')
    names.add(entry.path)
  }
  const part = (name: string): File => {
    const file = archive.files.find(entry => entry.path === name)
    if (!file) throw new Error('Spreadsheet has a missing content part.')
    return file
  }
  const relationships = new Map<string, { path: string; type: string }>()
  await parseSpreadsheetXml(part('xl/_rels/workbook.xml.rels'), parser => {
    parser.on('opentag', tag => {
      if (tag.local !== 'Relationship') return
      const id = attribute(tag, 'Id')
      const target = attribute(tag, 'Target')
      const type = attribute(tag, 'Type') ?? ''
      if (!id || !target || attribute(tag, 'TargetMode') === 'External') return
      const resolved = posix.normalize(target.startsWith('/') ? target.slice(1) : posix.join('xl', target))
      if (!resolved.startsWith('xl/') || relationships.has(id)) throw new Error('Invalid spreadsheet relationship.')
      relationships.set(id, { path: resolved, type })
    })
  })
  const sheets: Array<{ name: string; file: File }> = []
  let date1904 = false
  const root = spreadsheetXmlRoot('workbook')
  await parseSpreadsheetXml(part('xl/workbook.xml'), parser => {
    parser.on('opentag', tag => {
      root(tag)
      if (tag.local === 'workbookPr' && isSpreadsheetNamespace(tag.uri)) {
        date1904 = ['1', 'true'].includes(attribute(tag, 'date1904') ?? '')
      }
      if (tag.local !== 'sheet' || !isSpreadsheetNamespace(tag.uri)) return
      const name = attribute(tag, 'name')
      const relation = relationships.get(attribute(tag, 'id') ?? '')
      if (!name || !relation) throw new Error('Invalid spreadsheet sheet reference.')
      if (relation.type.endsWith('/worksheet')) sheets.push({ name, file: part(relation.path) })
    })
  })
  const shared = [...relationships.values()].find(relation => relation.type.endsWith('/sharedStrings'))
  const styles = [...relationships.values()].find(relation => relation.type.endsWith('/styles'))
  return { sheets, date1904, sharedStrings: shared ? part(shared.path) : undefined,
    styles: styles ? part(styles.path) : undefined }
}

/** A parser chunk is the unit of backpressure; giant XML tokens and actual expansion are bounded. */
export const parseSpreadsheetXml = async (
  file: File, configure: (parser: SaxesParser<{ xmlns: true }>) => void, flush?: () => Promise<void>,
): Promise<void> => {
  const parser = new SaxesParser({ xmlns: true })
  parser.on('doctype', () => { throw new Error('Spreadsheet XML must not contain a DOCTYPE.') })
  configure(parser)
  const stream = file.stream()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let token = 0
  let markup = false
  let prefix = ''
  let tail = ''
  let quote = ''
  let depth = 0
  try {
    for await (const buffer of stream) {
      const chunk = buffer as Buffer
      bytes += chunk.length
      if (bytes > file.uncompressedSize || bytes > MAX_PART) throw new Error('Spreadsheet XML exceeds its declared size.')
      const text = decoder.decode(chunk, { stream: true })
      for (const character of text) {
        if (!markup && character === '<') { markup = true; token = 0; prefix = ''; tail = ''; quote = '' }
        token++
        if (token > 128 * 1024) throw new Error('Spreadsheet XML token exceeds the processing limit.')
        if (!markup) continue
        if (prefix.length < 9) prefix += character
        tail = (tail + character).slice(-3)
        if (prefix === '<!DOCTYPE') throw new Error('Spreadsheet XML must not contain a DOCTYPE.')
        if (prefix.startsWith('<!--') || prefix.startsWith('<![CDATA[')) {
          if (tail === (prefix.startsWith('<!--') ? '-->' : ']]>')) { markup = false; token = 0 }
        } else if (character === quote) quote = ''
        else if (!quote && (character === '"' || character === "'")) quote = character
        else if (!quote && character === '>') {
          if (prefix.startsWith('</')) depth--
          else if (!prefix.startsWith('<?') && !prefix.startsWith('<!')) {
            if (!tail.endsWith('/>')) depth++
          }
          if (depth > 256) throw new Error('Spreadsheet XML nesting exceeds the processing limit.')
          markup = false
          token = 0
        }
      }
      parser.write(text)
      await flush?.()
    }
    parser.write(decoder.decode()).close()
    await flush?.()
  } finally { stream.destroy() }
}
