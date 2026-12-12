export const CSV_BOM = '﻿'

export interface ParseCsvOptions {
  /** Defaults to sniffing `,`, `;` and `\t` from the first line. */
  delimiter?: string
  /** Reject malformed quoted fields when the rows will become authoritative records. */
  strict?: boolean
}

function sniffDelimiter(text: string): string {
  const firstLine = text.slice(0, text.search(/\r?\n/) === -1 ? text.length : text.search(/\r?\n/))
  let inQuotes = false
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  for (let i = 0; i < firstLine.length; i++) {
    const char = firstLine[i]!
    if (char === '"') {
      if (inQuotes && firstLine[i + 1] === '"') i++
      else inQuotes = !inQuotes
      continue
    }
    if (!inQuotes && char in counts) counts[char] = (counts[char] ?? 0) + 1
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  return best && best[1] > 0 ? best[0] : ','
}

/** RFC 4180: quoted fields, embedded delimiters, newlines and doubled quotes. */
export function parseCsv(text: string, options: ParseCsvOptions = {}): string[][] {
  let source = text
  if (source.startsWith(CSV_BOM)) source = source.slice(CSV_BOM.length)
  const delimiter = options.delimiter ?? sniffDelimiter(source)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let sawAnything = false
  let closedQuote = false
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
          closedQuote = true
        }
      } else field += char
      continue
    }
    if (options.strict && closedQuote && char !== delimiter && char !== '\r' && char !== '\n')
      throw new SyntaxError('Unexpected character after a quoted CSV field')
    if (options.strict && char === '"' && field !== '') throw new SyntaxError('Unexpected quote in a CSV field')
    if (char === '"' && field === '') {
      inQuotes = true
      sawAnything = true
      continue
    }
    if (char === delimiter) {
      row.push(field)
      field = ''
      closedQuote = false
      sawAnything = true
      continue
    }
    if (char === '\r') {
      if (source[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      closedQuote = false
      sawAnything = false
      continue
    }
    if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      closedQuote = false
      sawAnything = false
      continue
    }
    field += char
    sawAnything = true
  }
  if (options.strict && inQuotes) throw new SyntaxError('Unclosed CSV field')
  if (field !== '' || row.length > 0 || sawAnything) {
    row.push(field)
    rows.push(row)
  }
  return rows
}
