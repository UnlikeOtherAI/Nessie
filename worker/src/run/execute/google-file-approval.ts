import {
  GOOGLE_DOCS_APPEND_TOOL_ID,
  GOOGLE_DOCS_CREATE_TOOL_ID,
  GOOGLE_SHEETS_APPEND_TOOL_ID,
  GOOGLE_SHEETS_UPDATE_TOOL_ID,
} from '@nessie/runtime'

/**
 * What the approval card says about a write to a person's Google Doc or
 * Sheet. The approval binds the frozen arguments, so the card's details are
 * those arguments in full — the exact title, text or every cell — never a
 * truncated summary: a person approves content they could read. The write
 * tools bound their content to fit (20,000 characters), and the row is pinned
 * to the account's owner, the only person who may read it.
 */

/** `contentPreview` tells the card to show the details open: they are what is being approved. */
type Described = { headline: string; audience: string; inputSummary: string; contentPreview: true }

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const rowsAsLines = (rows: unknown): { lines: string; count: number } => {
  const list = Array.isArray(rows) ? rows : []
  return {
    count: list.length,
    lines: list.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell)) : []).join('\t')).join('\n'),
  }
}

export const describeGoogleFileWrite = (toolName: string, args: Record<string, unknown>): Described | null => {
  if (toolName === GOOGLE_DOCS_CREATE_TOOL_ID) {
    return {
      contentPreview: true,
      audience: 'A new document in your Google Drive',
      headline: `Create the Google Doc “${text(args.title)}”`,
      inputSummary: `Title: ${text(args.title)}\n\n${text(args.text) || '(no text)'}`,
    }
  }
  if (toolName === GOOGLE_DOCS_APPEND_TOOL_ID) {
    return {
      contentPreview: true,
      audience: 'Everyone who can open the document will see it',
      headline: 'Add text to the end of a Google Doc',
      inputSummary: `Document: ${text(args.document)}\n\n${text(args.text)}`,
    }
  }
  if (toolName === GOOGLE_SHEETS_APPEND_TOOL_ID || toolName === GOOGLE_SHEETS_UPDATE_TOOL_ID) {
    const { count, lines } = rowsAsLines(args.rows)
    const append = toolName === GOOGLE_SHEETS_APPEND_TOOL_ID
    return {
      contentPreview: true,
      audience: append
        ? 'Everyone who can open the spreadsheet will see them'
        : 'What those cells hold now is replaced',
      headline: append
        ? `Add ${count} ${count === 1 ? 'row' : 'rows'} to a Google Sheet`
        : `Replace the cells in ${text(args.range)}`,
      inputSummary: `Spreadsheet: ${text(args.spreadsheet)}\nRange: ${text(args.range)}\n\n${lines}`,
    }
  }
  return null
}
