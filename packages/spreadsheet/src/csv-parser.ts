export const CSV_BOM = '﻿'

export interface ParseCsvOptions {
  /** Defaults to sniffing `,`, `;` and `\t` from the first line. */
  delimiter?: string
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
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"'
          i++
        } else inQuotes = false
      } else field += char
      continue
    }
    if (char === '"' && field === '') {
      inQuotes = true
      sawAnything = true
      continue
    }
    if (char === delimiter) {
      row.push(field)
      field = ''
      sawAnything = true
      continue
    }
    if (char === '\r') {
      if (source[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      sawAnything = false
      continue
    }
    if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      sawAnything = false
      continue
    }
    field += char
    sawAnything = true
  }
  if (field !== '' || row.length > 0 || sawAnything) {
    row.push(field)
    rows.push(row)
  }
  return rows
}
