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
 * Teams message, an Outlook event, a Slack post. The approval binds the frozen arguments, so the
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

/** A time the tools take either as a string or as `{ dateTime, timeZone }`. */
const when = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const { dateTime, timeZone } = value as { dateTime?: unknown; timeZone?: unknown }
    return [text(dateTime), text(timeZone)].filter(Boolean).join(' ')
  }
  return ''
}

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
    [`Channel: ${text(args.channelId)}`, ...(args.subject ? [`Subject: ${text(args.subject)}`] : []), '',
      text(args.text)]),
  [SLACK_MESSAGE_POST_TOOL_ID]: (args) => card(args.threadId ? 'Reply in a Slack thread as you'
    : 'Post a Slack message as you', 'Everyone in the conversation will see it',
  [`Conversation: ${text(args.conversationId)}`, ...(args.threadId ? [`Thread: ${text(args.threadId)}`] : []), '',
    text(args.text)]),
  outlook_calendar_event_create: (args) => {
    const attendees = Array.isArray(args.attendees) ? args.attendees.map(String) : []
    return card(args.title ? `Create “${text(args.title)}” in Outlook` : 'Create an Outlook event',
      attendees.length > 0
        ? `${attendees.length} ${attendees.length === 1 ? 'guest' : 'guests'} will be emailed`
        : 'Nobody outside is contacted',
      [`Title: ${text(args.title)}`, `Start: ${when(args.start)}`, `End: ${when(args.end)}`,
        ...(args.location ? [`Location: ${text(args.location)}`] : []),
        ...(attendees.length > 0 ? [`Guests: ${attendees.join(', ')}`] : []),
        ...(args.addTeamsMeeting === true ? ['With a Teams meeting link'] : []),
        ...(args.description ? ['', text(args.description)] : [])])
  },
}

/** The card for a write to a person's provider account, or null for any other tool. */
export const describeProviderWrite = (toolName: string, args: Record<string, unknown>): ProviderWriteCard | null =>
  DESCRIBERS[toolName]?.(args) ?? null
