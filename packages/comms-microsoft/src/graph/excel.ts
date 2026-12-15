import { graphJson, type FetchLike } from '../http.js'
import { driveItemPath, type DriveItemRef } from './files.js'
import { isRecord, readArray, readNumber, readString } from './values.js'

/**
 * Excel workbooks through Graph's workbook API. Graph serves it only for
 * workbooks in OneDrive for work or school and SharePoint, never a personal
 * OneDrive. Cell values travel as JSON scalars; formulas are never executed
 * here, and a written value that starts with `=` is what Excel then makes of it.
 */

export type CellValue = string | number | boolean | null
export type WorkbookRange = { address: string; values: CellValue[][]; rowCount: number; columnCount: number }

/** One cell or a rectangle, A1 style, no sheet: `B2` or `A1:D20`. */
export const CELL_RANGE_PATTERN = /^[A-Za-z]{1,3}[1-9][0-9]{0,6}(?::[A-Za-z]{1,3}[1-9][0-9]{0,6})?$/

const rangeAddress = (address: string): string => {
  if (!CELL_RANGE_PATTERN.test(address)) throw new Error('[comms-microsoft] invalid cell range')
  return `range(address='${address}')`
}

const worksheetPath = (ref: DriveItemRef, worksheet: string): string =>
  `${driveItemPath(ref)}/workbook/worksheets/${encodeURIComponent(worksheet)}`

const toRange = (body: unknown): WorkbookRange => {
  const range = isRecord(body) ? body : {}
  const values = readArray(range.values).map((row) => readArray(row).map((cell): CellValue =>
    typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean' ? cell : null))
  return {
    address: readString(range.address) ?? '',
    values,
    rowCount: readNumber(range.rowCount) ?? values.length,
    columnCount: readNumber(range.columnCount) ?? (values[0]?.length ?? 0),
  }
}

export const readWorkbookRange = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: DriveItemRef & { worksheet: string; address: string },
): Promise<WorkbookRange> => {
  const { body } = await graphJson(fetchImpl, 'workbook.range.get', accessToken,
    `${worksheetPath(input, input.worksheet)}/${rangeAddress(input.address)}`
      + '?$select=address,values,rowCount,columnCount')
  return toRange(body)
}

export const updateWorkbookRange = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: DriveItemRef & { worksheet: string; address: string; values: CellValue[][] },
): Promise<WorkbookRange> => {
  const { body } = await graphJson(fetchImpl, 'workbook.range.update', accessToken,
    `${worksheetPath(input, input.worksheet)}/${rangeAddress(input.address)}`,
    { method: 'PATCH', body: { values: input.values } })
  return toRange(body)
}

const columnNumber = (letters: string): number =>
  [...letters.toUpperCase()].reduce((total, letter) => total * 26 + (letter.charCodeAt(0) - 64), 0)

export const columnLetters = (value: number): string => {
  let remaining = value
  let letters = ''
  while (remaining > 0) {
    const digit = (remaining - 1) % 26
    letters = String.fromCharCode(65 + digit) + letters
    remaining = Math.floor((remaining - 1) / 26)
  }
  return letters
}

/**
 * Where rows appended under a sheet's used range go. Graph reports the used
 * range as `Sheet1!A1:C10` (a quoted sheet name may hold `!`, so the cells are
 * after the last one); an empty sheet answers its single empty `A1`.
 */
export const appendTarget = (
  usedAddress: string,
  usedValues: CellValue[][],
  rows: number,
  columns: number,
): string => {
  const cells = usedAddress.slice(usedAddress.lastIndexOf('!') + 1)
  const [first, last = first] = cells.split(':')
  const firstMatch = /^([A-Za-z]+)(\d+)$/.exec(first ?? '')
  const lastMatch = /^([A-Za-z]+)(\d+)$/.exec(last ?? '')
  if (!firstMatch || !lastMatch) throw new Error('[comms-microsoft] Graph returned an unreadable used range')
  const empty = usedValues.every((row) => row.every((cell) => cell === null || cell === ''))
  const startColumn = empty ? 1 : columnNumber(firstMatch[1] as string)
  const startRow = empty ? 1 : Number(lastMatch[2]) + 1
  return `${columnLetters(startColumn)}${startRow}:${columnLetters(startColumn + columns - 1)}${startRow + rows - 1}`
}

/**
 * Add rows to the end of a table, or under the used range of a worksheet when
 * no table is named.
 */
export const appendWorkbookRows = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: DriveItemRef & { worksheet?: string; table?: string; values: CellValue[][] },
): Promise<{ address: string; rowCount: number }> => {
  if (input.table) {
    const { body } = await graphJson(fetchImpl, 'workbook.table.rows.add', accessToken,
      `${driveItemPath(input)}/workbook/tables/${encodeURIComponent(input.table)}/rows`,
      { body: { values: input.values } })
    const index = isRecord(body) ? readNumber(body.index) : undefined
    return { address: `${input.table} row ${index ?? 'end'}`, rowCount: input.values.length }
  }
  if (!input.worksheet) throw new Error('[comms-microsoft] a worksheet or a table is required')
  const { body } = await graphJson(fetchImpl, 'workbook.usedRange.get', accessToken,
    `${worksheetPath(input, input.worksheet)}/usedRange(valuesOnly=true)?$select=address,values`)
  const used = toRange(body)
  const address = appendTarget(used.address, used.values, input.values.length, input.values[0]?.length ?? 0)
  const written = await updateWorkbookRange(fetchImpl, accessToken, {
    ...input, worksheet: input.worksheet, address, values: input.values,
  })
  return { address: written.address || address, rowCount: input.values.length }
}
