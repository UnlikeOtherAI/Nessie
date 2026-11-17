import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Google Drive, Docs, Sheets and Slides tools.
 *
 * Like the Gmail and Calendar tools beside them, every one carries
 * `requiresExplicitGrant` and acts with the requesting person's own Google
 * credential, resolved at the shared chokepoint against the one capability it
 * names; each read feeds the run's disclosure sink with that person's scope.
 *
 * Every write to Google carries `requiresApproval`. The approval binds the
 * frozen arguments — the exact text or cells — so the person approves the
 * content that is written, not a document handle. No standing grant waives it:
 * those cover Calendar notifications only.
 */

export const GOOGLE_DRIVE_SEARCH_TOOL_ID = 'google_drive_search'
export const GOOGLE_DRIVE_FILE_INFO_TOOL_ID = 'google_drive_file_info'
export const GOOGLE_DRIVE_FILE_READ_TOOL_ID = 'google_drive_file_read'
export const GOOGLE_DRIVE_FILE_SAVE_TOOL_ID = 'google_drive_file_save'
export const GOOGLE_DOCS_READ_TOOL_ID = 'google_docs_read'
export const GOOGLE_DOCS_CREATE_TOOL_ID = 'google_docs_create'
export const GOOGLE_DOCS_APPEND_TOOL_ID = 'google_docs_append'
export const GOOGLE_SHEETS_READ_TOOL_ID = 'google_sheets_read'
export const GOOGLE_SHEETS_APPEND_TOOL_ID = 'google_sheets_append'
export const GOOGLE_SHEETS_UPDATE_TOOL_ID = 'google_sheets_update'
export const GOOGLE_SLIDES_READ_TOOL_ID = 'google_slides_read'

const fileReference = (what: string) => ({
  type: 'string' as const,
  description: `The ${what}'s link as the person gave it, or its file ID from google_drive_search.`,
})

const textRange = {
  offset: { type: 'number', description: 'Character to start from (default 0); use the offset the last read gave.' },
  limit: { type: 'number', description: 'How many characters to return (default 8000, at most 12000).' },
}

const rows = {
  type: 'array',
  description: 'Rows, each an array of cell values (text, number or true/false). A value starting with = is a formula.',
  items: { type: 'array', items: { type: ['string', 'number', 'boolean'] } },
}

export const GOOGLE_FILE_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: GOOGLE_DRIVE_SEARCH_TOOL_ID,
    googleCapability: 'drive.read',
    category: 'google-drive',
    summary: "Search the requesting person's Google Drive.",
    label: 'Search Google Drive',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Search the requesting person’s Google Drive, including shared drives, and return matching files with '
      + 'name, type, owner, last change and link, newest first. Combine the filters you need; with none it lists '
      + 'the most recently changed files. Bin contents are never listed.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Words that appear in a file’s name or content.' },
        name: { type: 'string', description: 'Words in the file’s name only.' },
        kind: {
          type: 'string',
          enum: ['document', 'spreadsheet', 'presentation', 'folder', 'pdf'],
          description: 'Only files of this kind.',
        },
        folderId: { type: 'string', description: 'Only files directly in this folder (a folder ID from a search).' },
        modifiedAfter: { type: 'string', description: 'ISO 8601 time; only files changed after it.' },
        pageSize: { type: 'number', description: 'How many files to return (1–25, default 10).' },
        pageToken: { type: 'string', description: 'The nextPageToken of the previous search, for its next page.' },
      },
    },
  },
  {
    id: GOOGLE_DRIVE_FILE_INFO_TOOL_ID,
    googleCapability: 'drive.read',
    category: 'google-drive',
    summary: 'Read the details of one Google Drive file.',
    label: 'Read File Details',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Return one Drive file’s details: name, type, size, owner, who changed it last and when, its folder, whether '
      + 'it is shared and whether it can be downloaded. Reads no content.',
    parameters: {
      type: 'object',
      properties: { file: fileReference('file') },
      required: ['file'],
    },
  },
  {
    id: GOOGLE_DRIVE_FILE_READ_TOOL_ID,
    googleCapability: 'drive.read',
    category: 'google-drive',
    summary: 'Read the text of a Google Drive file.',
    label: 'Read Drive File',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Read a Drive file as text, a range of characters at a time. A Google Doc or Slides file reads as plain '
      + 'text and a Google Sheet as CSV of its first tab (use google_sheets_read for other tabs). A text file reads '
      + 'as it is. A PDF, Word or other uploaded document answers with its size: save it with '
      + 'google_drive_file_save and read it with attachment_read.',
    parameters: {
      type: 'object',
      properties: { file: fileReference('file'), ...textRange },
      required: ['file'],
    },
  },
  {
    id: GOOGLE_DRIVE_FILE_SAVE_TOOL_ID,
    googleCapability: 'drive.read',
    category: 'google-drive',
    summary: 'Save a Google Drive file as a Nessie file.',
    label: 'Save Drive File',
    requiresExplicitGrant: true,
    // A read of Drive, so no approval; not `safe`, because it stores a file,
    // as gmail_attachment_save does.
    safe: false,
    description:
      'Save an uploaded Drive file — a PDF, a Word or Excel file, an image — as a file the requesting person owns, '
      + 'named and typed as Drive has it, and return its attachment id. Read it with attachment_read (a PDF and '
      + 'Office documents read as text), or send it with send_message attachmentIds. A file over 25 MiB is not '
      + 'saved, and a Google Doc, Sheet or Slides file is read with google_drive_file_read instead.',
    parameters: {
      type: 'object',
      properties: { file: fileReference('file') },
      required: ['file'],
    },
  },
  {
    id: GOOGLE_DOCS_READ_TOOL_ID,
    googleCapability: 'docs.read',
    category: 'google-drive',
    summary: 'Read a Google Doc as text.',
    label: 'Read Google Doc',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Read a Google Doc’s title and text, a range of characters at a time; table cells are separated by tabs. '
      + 'Needs only the Docs permission, so it works with a link the person gives even without Drive access.',
    parameters: {
      type: 'object',
      properties: { document: fileReference('document'), ...textRange },
      required: ['document'],
    },
  },
  {
    id: GOOGLE_DOCS_CREATE_TOOL_ID,
    googleCapability: 'docs.write',
    category: 'google-drive',
    summary: 'Create a Google Doc in the requesting person’s Drive.',
    label: 'Create Google Doc',
    requiresExplicitGrant: true,
    requiresApproval: true,
    safe: false,
    description:
      'Create a new Google Doc in the requesting person’s Drive with a title and, optionally, its text, and return '
      + 'its link. The person sees the exact title and text and approves them first.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'The document’s title.' },
        text: { type: 'string', description: 'Plain text to start the document with; new lines start paragraphs.' },
      },
      required: ['title'],
    },
  },
  {
    id: GOOGLE_DOCS_APPEND_TOOL_ID,
    googleCapability: 'docs.write',
    category: 'google-drive',
    summary: 'Add text to the end of a Google Doc.',
    label: 'Add to Google Doc',
    requiresExplicitGrant: true,
    requiresApproval: true,
    safe: false,
    description:
      'Add plain text after everything already in a Google Doc, starting on a new line. Nothing already in the '
      + 'document is changed. The person sees the exact text and approves it first.',
    parameters: {
      type: 'object',
      properties: {
        document: fileReference('document'),
        text: { type: 'string', description: 'The text to add; new lines start paragraphs.' },
      },
      required: ['document', 'text'],
    },
  },
  {
    id: GOOGLE_SHEETS_READ_TOOL_ID,
    googleCapability: 'sheets.read',
    category: 'google-drive',
    summary: 'Read a Google Sheet’s tabs or a range of its cells.',
    label: 'Read Google Sheet',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Without a range, list the spreadsheet’s tabs and their sizes. With a range in A1 notation (for example '
      + '"Leads!A1:F50", or a tab name alone), return its cells as the sheet shows them, row by row.',
    parameters: {
      type: 'object',
      properties: {
        spreadsheet: fileReference('spreadsheet'),
        range: { type: 'string', description: 'A1 range such as "Leads!A1:F50"; omit to list the tabs.' },
      },
      required: ['spreadsheet'],
    },
  },
  {
    id: GOOGLE_SHEETS_APPEND_TOOL_ID,
    googleCapability: 'sheets.write',
    category: 'google-drive',
    summary: 'Add rows to a Google Sheet.',
    label: 'Add Sheet Rows',
    requiresExplicitGrant: true,
    requiresApproval: true,
    safe: false,
    description:
      'Add rows below the last row of the table at a range (for example "Leads!A:F"). Existing rows are never '
      + 'overwritten. Values are entered as if typed, so numbers and dates are recognised. The person sees every '
      + 'cell and approves them first.',
    parameters: {
      type: 'object',
      properties: {
        spreadsheet: fileReference('spreadsheet'),
        range: { type: 'string', description: 'The table to add to, such as "Leads!A:F".' },
        rows,
      },
      required: ['spreadsheet', 'range', 'rows'],
    },
  },
  {
    id: GOOGLE_SHEETS_UPDATE_TOOL_ID,
    googleCapability: 'sheets.write',
    category: 'google-drive',
    summary: 'Replace the values in a range of a Google Sheet.',
    label: 'Update Sheet Range',
    requiresExplicitGrant: true,
    requiresApproval: true,
    safe: false,
    description:
      'Write rows into a range (for example "Leads!B2:C4"), replacing what those cells hold. Read the range first. '
      + 'Values are entered as if typed. The person sees the range and every new value and approves them first.',
    parameters: {
      type: 'object',
      properties: {
        spreadsheet: fileReference('spreadsheet'),
        range: { type: 'string', description: 'The cells to replace, such as "Leads!B2:C4".' },
        rows,
      },
      required: ['spreadsheet', 'range', 'rows'],
    },
  },
  {
    id: GOOGLE_SLIDES_READ_TOOL_ID,
    googleCapability: 'slides.read',
    category: 'google-drive',
    summary: 'Read the text of a Google Slides presentation.',
    label: 'Read Google Slides',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Read a presentation’s title and each slide’s text and speaker notes, slide by slide, a range of characters '
      + 'at a time. Layout and images are not read.',
    parameters: {
      type: 'object',
      properties: { presentation: fileReference('presentation'), ...textRange },
      required: ['presentation'],
    },
  },
]
