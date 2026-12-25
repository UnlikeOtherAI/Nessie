import type { BuiltinToolDefinition } from './builtin-tools-types.js'

const path = { type: 'string', description: 'Exact package-relative path, beginning content/.' }
const operation = (type: string, properties: Record<string, unknown>, required: string[]) => ({
  type: 'object', properties: { type: { type: 'string', enum: [type] }, ...properties },
  required: ['type', ...required], additionalProperties: false,
})

export const WIREFRAME_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'wireframe_package_read', category: 'knowledge', label: 'Read wireframe',
    summary: 'Read a wireframe package file, revision or authoring guide.',
    description: 'Read the current authorized package. Omit path for its revision, authoring guide, file list and the '
      + 'text of its files as far as they fit; provide path to read one YAML file. Read before making edits.',
    safe: true,
    parameters: { type: 'object', properties: {
      pageId: { type: 'string', description: 'Knowledge document ID of the package.' }, path,
      offset: { type: 'integer', minimum: 0, description: 'Continue a file read from nextOffset; default 0.' },
      maxChars: { type: 'integer', minimum: 1, maximum: 24000, description: 'Characters to read; default 24000.' },
    }, required: ['pageId'] },
  },
  {
    id: 'wireframe_package_edit', category: 'knowledge', label: 'Edit wireframe',
    summary: 'Apply atomic file deltas to a wireframe package at a read revision.',
    description: 'Change only the requested files. files writes whole files, new or in place of the old ones; '
      + 'operations then change a part of a file, delete one or set the style. An edit_file’s find must match exactly '
      + 'once. Everything in one call saves together or nothing does. A revision conflict requires a fresh read and '
      + 'adapted edits. set_mode changes Cards/Lines for every viewer.',
    safe: false,
    parameters: { type: 'object', properties: {
      pageId: { type: 'string', description: 'Knowledge document ID of the package.' },
      revision: { type: 'integer', minimum: 0, description: 'Revision from the last read.' },
      files: { type: 'string', description: 'Whole files, one after another. The line before each file is === and its '
        + 'path, for example === content/pages/home.yaml' },
      operations: { type: 'array', maxItems: 64, items: { anyOf: [
        operation('edit_file', { path, find: { type: 'string', minLength: 1 }, replace: { type: 'string' } },
          ['path', 'find', 'replace']),
        operation('delete_file', { path }, ['path']),
        operation('set_mode', { mode: { type: 'string', enum: ['card', 'line'] } }, ['mode']),
      ] } },
    }, required: ['pageId', 'revision'] },
  },
  {
    id: 'html_file_read', category: 'knowledge', label: 'Read HTML file',
    summary: 'Read an HTML file in Documents, or find text in it.',
    description: 'Read the saved source of an HTML file you may open. Returns versionId, draftRevision and a slice of the text; '
      + 'continue at nextOffset. Supply find for every place a literal text occurs, each with the text around it. '
      + 'Read before making edits.',
    safe: true,
    parameters: { type: 'object', properties: {
      pageId: { type: 'string', description: 'Knowledge document ID of the HTML file.' },
      find: { type: 'string', minLength: 1, description: 'Literal text to locate instead of reading a slice.' },
      versionId: { type: 'string', description: 'Version ID from the first slice when continuing a read.' },
      draftRevision: { type: 'integer', minimum: 0, description: 'Draft revision from the first slice.' },
      offset: { type: 'integer', minimum: 0, description: 'Continue a read from nextOffset; default 0.' },
      maxChars: { type: 'integer', minimum: 1, maximum: 24000, description: 'Characters to read; default 24000.' },
    }, required: ['pageId'] },
  },
  {
    id: 'html_file_edit', category: 'knowledge', label: 'Edit HTML file',
    summary: 'Save exact text edits to an HTML file as its next version.',
    description: 'Change only what was asked. Each edit’s find must match the file exactly once, as the edits '
      + 'before it left it; all edits save together as one new version or none do. Supply the versionId and draftRevision you read. '
      + 'A version conflict requires a fresh read and adapted edits. Everything outside the matches is kept byte '
      + 'for byte. Send content instead of edits only to replace the whole file.',
    safe: false,
    parameters: { type: 'object', properties: {
      pageId: { type: 'string', description: 'Knowledge document ID of the HTML file.' },
      versionId: { type: 'string', description: 'versionId from the last read or save.' },
      draftRevision: { type: 'integer', minimum: 0, description: 'draftRevision from the same read or save. It changes '
        + 'with every save, even while versionId stays the same.' },
      edits: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object', properties: {
        find: { type: 'string', minLength: 1, description: 'Literal text that occurs exactly once.' },
        replace: { type: 'string', description: 'Its replacement; empty deletes the match.' },
      }, required: ['find', 'replace'], additionalProperties: false } },
      content: { type: 'string', minLength: 1, description: 'The complete new file, for a full rewrite only.' },
      changeComment: { type: 'string', maxLength: 200, description: 'A few words on what changed.' },
    }, required: ['pageId', 'versionId', 'draftRevision'] },
  },
]
