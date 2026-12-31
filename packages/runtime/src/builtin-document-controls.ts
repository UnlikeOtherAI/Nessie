import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const DOCUMENT_READ_CONTROL_PROPERTIES: BuiltinToolDefinition['parameters']['properties'] = {
  action: {
    type: 'string', enum: ['read', 'search', 'research', 'notes'],
    description:
      'Uploaded files only (not native knowledge pages): read prepared sections, search a literal phrase, '
      + 'or research the whole file with a low-cost helper. Omit for native pages and use offset/limit.',
  },
  section: {
    type: 'integer', minimum: 0,
    description: 'Uploaded files only: section index; start at 0 and follow nextSection to reach the whole file.',
  },
  query: {
    type: 'string',
    description: 'Uploaded files only (action=search): literal phrase or keyword in the prepared file (max 300 chars).',
  },
  question: {
    type: 'string',
    description: 'Uploaded files only (action=research): exact question, summary or extraction task across sections.',
  },
  researchId: {
    type: 'string',
    description: 'Uploaded files only: continue the returned researchId until complete=true.',
  },
  retry: { type: 'boolean', description: 'Uploaded files only: retry a failed preparation, retaining sections.' },
}

export const DOCUMENT_READ_CONTROL_DESCRIPTION =
  ' To read an entire uploaded file, use action=read and section=0, then follow nextSection. '
  + 'action=search searches every prepared section of an uploaded file. action=research reads all sections with '
  + 'an eligible low-cost document helper, saves page/section evidence and combines notes in stages. '
  + 'Repeat with the returned researchId until complete=true; action=notes pages through all saved findings '
  + 'using researchId and section as its note cursor. For substantial whole-file work, use '
  + 'spawn_subtask with the exact file/version reference and question so it can continue durably. '
  + 'Preparation may run in the background; report partial coverage honestly. '
