import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const ATTACHMENT_UPLOAD_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'attachment_upload',
  category: 'files',
  summary: 'Upload a team attachment from base64 content.',
  label: 'Upload Attachment',
  description:
    'Store a file as a team attachment. Provide the raw bytes as base64 ' +
    'in contentBase64 along with a filename and MIME type. Returns the new ' +
    'attachment id, which can be linked to a message via send_message ' +
    'attachmentIds.',
  parameters: {
    type: 'object',
    properties: {
      filename: { type: 'string', description: 'File name including extension' },
      mime: { type: 'string', description: 'MIME type, e.g. "text/plain" or "image/png"' },
      contentBase64: { type: 'string', description: 'Base64-encoded file bytes' },
      channelId: {
        type: 'string',
        description: 'Optional channel context the attachment belongs to',
      },
    },
    required: ['filename', 'mime', 'contentBase64'],
  },
  safe: false,
}

export const ATTACHMENT_LIST_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'attachment_list',
  category: 'files',
  summary: 'List accessible message attachments in a thread or channel.',
  label: 'List Attachments',
  description:
    'List attachments linked to messages in a thread or channel you can access. ' +
    'Returns id, filename, mime, and sizeBytes for each.',
  parameters: {
    type: 'object',
    properties: {
      threadId: { type: 'string', description: 'Thread to list attachments from' },
      channelId: { type: 'string', description: 'Channel to list attachments from' },
      limit: { type: 'integer', description: 'Maximum results (default 20)', minimum: 1 },
    },
  },
  safe: true,
}

export const ATTACHMENT_READ_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'attachment_read',
  category: 'files',
  summary: 'Read a stored file: its details, a text file\'s text, a PDF\'s text by page.',
  label: 'Read Attachment',
  description:
    'Read a stored file the person you act for may open: one sent in a ' +
    'conversation, a ticket\'s file, a download from browser_download or a ' +
    'mail attachment saved with gmail_attachment_save. Returns its details; ' +
    'a bounded text-file range (8,000 characters by default, at most 12,000; ' +
    'continue with the returned offset); and a PDF\'s text page by page, up to 40 ' +
    'pages, saying where it stopped — or that the PDF has no text layer (a ' +
    'scan), which a person must read. Images and other files return details only.',
  parameters: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'The attachment id to read' },
      offset: { type: 'integer', minimum: 0,
        description: 'Text files only: zero-based Unicode character offset (default 0)' },
      limit: { type: 'integer', minimum: 1, maximum: 12000,
        description: 'Text files only: maximum characters returned (default 8000)' },
    },
    required: ['id'],
  },
  safe: true,
}
