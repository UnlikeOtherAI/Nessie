import { SHEETS_API_BASE, requestJson, type FetchLike } from '../http.js'

/**
 * Google Sheets values through the Sheets API, on the person's own token.
 * Writes use `USER_ENTERED`, the way a person typing into the cell is read:
 * numbers and dates parse and a leading `=` is a formula. The approval card
 * shows every cell exactly as it will be typed.
 */

export type SheetCell = string | number | boolean
export type SheetRows = SheetCell[][]

const auth = (accessToken: string): Record<string, string> => ({ authorization: `Bearer ${accessToken}` })
const authJson = (accessToken: string): Record<string, string> => ({
  ...auth(accessToken),
  'content-type': 'application/json',
})

/** The answer to a bounded range read; a range larger than this is read in parts. */
const VALUES_MAX_BYTES = 8 * 1024 * 1024
const SMALL_RESPONSE_BYTES = 1024 * 1024

const spreadsheetPath = (spreadsheetId: string): string =>
  `${SHEETS_API_BASE}/spreadsheets/${encodeURIComponent(spreadsheetId)}`

export const googleSheetUrl = (spreadsheetId: string): string =>
  `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`

export type SpreadsheetTab = { title: string; sheetId: number; rows: number; columns: number }

/** The spreadsheet's title and tabs, so a range can be named before it is read. */
export const describeSpreadsheet = async (
  fetchImpl: FetchLike,
  accessToken: string,
  spreadsheetId: string,
): Promise<{ spreadsheetId: string; title: string; tabs: SpreadsheetTab[] }> => {
  const { body } = await requestJson(
    fetchImpl,
    'sheets.spreadsheets.get',
    `${spreadsheetPath(spreadsheetId)}?` + new URLSearchParams({
      fields: 'spreadsheetId,properties(title),sheets(properties(sheetId,title,index,gridProperties(rowCount,columnCount)))',
    }),
    { headers: auth(accessToken), maxResponseBytes: SMALL_RESPONSE_BYTES },
  )
  const raw = body as {
    properties?: { title?: unknown }
    sheets?: {
      properties?: {
        sheetId?: unknown; title?: unknown; gridProperties?: { rowCount?: unknown; columnCount?: unknown }
      }
    }[]
  }
  return {
    spreadsheetId,
    title: typeof raw.properties?.title === 'string' ? raw.properties.title : '',
    tabs: (raw.sheets ?? []).flatMap(({ properties }) => typeof properties?.title === 'string'
      && typeof properties.sheetId === 'number' ? [{
        title: properties.title,
        sheetId: properties.sheetId,
        rows: typeof properties.gridProperties?.rowCount === 'number' ? properties.gridProperties.rowCount : 0,
        columns: typeof properties.gridProperties?.columnCount === 'number' ? properties.gridProperties.columnCount : 0,
      }] : []),
  }
}

const readRows = (value: unknown): SheetRows =>
  Array.isArray(value)
    ? value.map((row) => Array.isArray(row)
      ? row.map((cell): SheetCell => typeof cell === 'number' || typeof cell === 'boolean' ? cell : String(cell ?? ''))
      : [])
    : []

/** A range as the sheet shows it (formatted values), rows first. */
export const readSheetRange = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { spreadsheetId: string; range: string },
): Promise<{ range: string; rows: SheetRows }> => {
  const { body } = await requestJson(
    fetchImpl,
    'sheets.values.get',
    `${spreadsheetPath(input.spreadsheetId)}/values/${encodeURIComponent(input.range)}?`
      + new URLSearchParams({ majorDimension: 'ROWS', valueRenderOption: 'FORMATTED_VALUE' }),
    { headers: auth(accessToken), maxResponseBytes: VALUES_MAX_BYTES },
  )
  const raw = body as { range?: unknown; values?: unknown }
  return { range: typeof raw.range === 'string' ? raw.range : input.range, rows: readRows(raw.values) }
}

export type SheetWriteResult = { updatedRange: string; updatedRows: number; updatedCells: number }

const readWrite = (raw: { updatedRange?: unknown; updatedRows?: unknown; updatedCells?: unknown } | undefined,
  fallbackRange: string): SheetWriteResult => ({
  updatedRange: typeof raw?.updatedRange === 'string' ? raw.updatedRange : fallbackRange,
  updatedRows: typeof raw?.updatedRows === 'number' ? raw.updatedRows : 0,
  updatedCells: typeof raw?.updatedCells === 'number' ? raw.updatedCells : 0,
})

/** Add rows after the last row of the table Google finds at `range`; existing rows are never overwritten. */
export const appendSheetRows = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { spreadsheetId: string; range: string; rows: SheetRows },
): Promise<SheetWriteResult> => {
  const { body } = await requestJson(
    fetchImpl,
    'sheets.values.append',
    `${spreadsheetPath(input.spreadsheetId)}/values/${encodeURIComponent(input.range)}:append?`
      + new URLSearchParams({ valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS' }),
    {
      method: 'POST',
      headers: authJson(accessToken),
      body: JSON.stringify({ majorDimension: 'ROWS', values: input.rows }),
      maxResponseBytes: SMALL_RESPONSE_BYTES,
    },
  )
  return readWrite((body as { updates?: Parameters<typeof readWrite>[0] }).updates, input.range)
}

/** Replace the values in `range` with `rows`, cell for cell. */
export const updateSheetRange = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { spreadsheetId: string; range: string; rows: SheetRows },
): Promise<SheetWriteResult> => {
  const { body } = await requestJson(
    fetchImpl,
    'sheets.values.update',
    `${spreadsheetPath(input.spreadsheetId)}/values/${encodeURIComponent(input.range)}?`
      + new URLSearchParams({ valueInputOption: 'USER_ENTERED' }),
    {
      method: 'PUT',
      headers: authJson(accessToken),
      body: JSON.stringify({ range: input.range, majorDimension: 'ROWS', values: input.rows }),
      maxResponseBytes: SMALL_RESPONSE_BYTES,
    },
  )
  return readWrite(body as Parameters<typeof readWrite>[0], input.range)
}
