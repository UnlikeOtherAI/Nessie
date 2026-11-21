import {
  GOOGLE_DOCS_APPEND_TOOL_ID,
  GOOGLE_DOCS_CREATE_TOOL_ID,
  GOOGLE_SHEETS_APPEND_TOOL_ID,
  GOOGLE_SHEETS_UPDATE_TOOL_ID,
  SLACK_MESSAGE_POST_TOOL_ID,
} from '@nessie/runtime'

/**
 * What the approval card says about a write to a person's own Google,
 * Microsoft 365 or Slack account: a Google Doc or Sheet, an Excel workbook, a
 * Teams message, a Slack post. Calendar events keep the calendar tools' own
 * card, Google's and Outlook's alike. The approval binds the frozen arguments, so the
 * card's details are those arguments in full — the exact text, every cell, the
 * whole message — shown open, never a truncated summary: a person approves
 * content they could read. Each tool bounds its own input, and the row is
 * pinned to the account's owner, the only person who may read it.
 */

export type ProviderWriteCard = { headline: string; audience: string; inputSummary: string; contentPreview: true }

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const rowLines = (rows: unknown): { lines: string; count: number } => {
  const list = Array.isArray(rows) ? rows : []
  return {
    count: list.length,
    lines: list.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell)) : []).join('\t')).join('\n'),
  }
}

const rowsNoun = (count: number): string => `${count} ${count === 1 ? 'row' : 'rows'}`

const card = (headline: string, audience: string, lines: readonly string[]): ProviderWriteCard => ({
  audience, contentPreview: true, headline, inputSummary: lines.join('\n'),
})

const DESCRIBERS: Readonly<Record<string, (args: Record<string, unknown>) => ProviderWriteCard>> = {
  [GOOGLE_DOCS_CREATE_TOOL_ID]: (args) => card(`Create the Google Doc “${text(args.title)}”`,
    'A new document in your Google Drive', [`Title: ${text(args.title)}`, '', text(args.text) || '(no text)']),
  [GOOGLE_DOCS_APPEND_TOOL_ID]: (args) => card('Add text to the end of a Google Doc',
    'Everyone who can open the document will see it', [`Document: ${text(args.document)}`, '', text(args.text)]),
  [GOOGLE_SHEETS_APPEND_TOOL_ID]: (args) => {
    const { count, lines } = rowLines(args.rows)
    return card(`Add ${rowsNoun(count)} to a Google Sheet`, 'Everyone who can open the spreadsheet will see them',
      [`Spreadsheet: ${text(args.spreadsheet)}`, `Range: ${text(args.range)}`, '', lines])
  },
  [GOOGLE_SHEETS_UPDATE_TOOL_ID]: (args) => card(`Replace the cells in ${text(args.range)}`,
    'What those cells hold now is replaced',
    [`Spreadsheet: ${text(args.spreadsheet)}`, `Range: ${text(args.range)}`, '', rowLines(args.rows).lines]),
  excel_rows_append: (args) => {
    const { count, lines } = rowLines(args.rows)
    return card(`Add ${rowsNoun(count)} to an Excel workbook`, 'Anyone with the workbook will see them',
      [`Workbook: ${text(args.itemId)}`, args.table ? `Table: ${text(args.table)}` : `Worksheet: ${text(args.worksheet)}`,
        '', lines])
  },
  excel_range_update: (args) => card('Change cells in an Excel workbook', 'Anyone with the workbook will see them',
    [`Workbook: ${text(args.itemId)}`, `Range: ${text(args.worksheet)}!${text(args.range)}`, '',
      rowLines(args.values).lines]),
  teams_chat_message_send: (args) => card('Send a Teams chat message as you', 'The people in the chat will see it',
    [`Chat: ${text(args.chatId)}`, '', text(args.text)]),
  teams_channel_message_send: (args) => card('Post in a Teams channel as you', 'Members of the channel will see it',
    [`Team: ${text(args.teamId)}`, `Channel: ${text(args.channelId)}`, ...(args.subject ? [`Subject: ${text(args.subject)}`] : []), '',
      text(args.text)]),
  [SLACK_MESSAGE_POST_TOOL_ID]: (args) => card(args.threadId ? 'Reply in a Slack thread as you'
    : 'Post a Slack message as you', 'Everyone in the conversation will see it',
  [`Conversation: ${text(args.conversationId)}`, ...(args.threadId ? [`Thread: ${text(args.threadId)}`] : []), '',
    text(args.text)]),
}

/** The card for a write to a person's provider account, or null for any other tool. */
export const describeProviderWrite = (toolName: string, args: Record<string, unknown>): ProviderWriteCard | null =>
  DESCRIBERS[toolName]?.(args) ?? null
