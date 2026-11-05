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
    description: 'Read the current authorized package. Omit path for its file list, shared render mode and '
      + 'authoring guide; provide path to read one YAML file. Read before making edits.',
    safe: true,
    parameters: { type: 'object', properties: {
      pageId: { type: 'string', description: 'Knowledge document ID of the package.' }, path,
      offset: { type: 'integer', minimum: 0, description: 'Continue a file read from nextOffset; default 0.' },
      maxChars: { type: 'integer', minimum: 1, maximum: 16000, description: 'Characters to read; default 12000.' },
    }, required: ['pageId'] },
  },
  {
    id: 'wireframe_package_edit', category: 'knowledge', label: 'Edit wireframe',
    summary: 'Apply atomic file deltas to a wireframe package at a read revision.',
    description: 'Change only the requested files. Each edit_file find must match exactly once. '
      + 'All operations save together or none do. A revision conflict requires a fresh read and adapted edits. '
      + 'set_mode changes Cards/Lines for every viewer.',
    safe: false,
    parameters: { type: 'object', properties: {
      pageId: { type: 'string', description: 'Knowledge document ID of the package.' },
      revision: { type: 'integer', minimum: 0, description: 'Revision from the last read.' },
      operations: { type: 'array', minItems: 1, maxItems: 64, items: { anyOf: [
        operation('create_file', { path, content: { type: 'string' } }, ['path', 'content']),
        operation('edit_file', { path, find: { type: 'string', minLength: 1 }, replace: { type: 'string' } },
          ['path', 'find', 'replace']),
        operation('delete_file', { path }, ['path']),
        operation('set_mode', { mode: { type: 'string', enum: ['card', 'line'] } }, ['mode']),
      ] } },
    }, required: ['pageId', 'revision', 'operations'] },
  },
]
