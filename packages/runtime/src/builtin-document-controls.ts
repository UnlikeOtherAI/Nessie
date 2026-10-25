import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const DOCUMENT_READ_CONTROL_PROPERTIES: BuiltinToolDefinition['parameters']['properties'] = {
  action: { type: 'string', enum: ['read', 'search', 'research', 'notes'],
    description: 'For a full or large file: read sections, search a literal phrase, or research the whole file with a low-cost helper.' },
  section: { type: 'integer', minimum: 0, description: 'Section index; start at 0 and follow nextSection to reach the whole file.' },
  query: { type: 'string', description: 'Search: literal phrase or keyword anywhere in the prepared file (maximum 300 characters).' },
  question: { type: 'string', description: 'Research: the exact question, summary or data-extraction task to apply across every section.' },
  researchId: { type: 'string', description: 'Continue the returned researchId until complete=true; partial results never cover the whole file.' },
  retry: { type: 'boolean', description: 'Retry a failed preparation, retaining completed sections.' },
}

export const DOCUMENT_READ_CONTROL_DESCRIPTION =
  ' For the entire file, use action=read and section=0, then follow nextSection. '
  + 'action=search searches every prepared section. action=research reads all sections with the configured '
  + 'low-cost document helper, saves page/section evidence and combines notes in stages. '
  + 'Repeat with the returned researchId until complete=true; action=notes pages through all saved findings '
  + 'using researchId and section as its note cursor. For substantial whole-file work, use '
  + 'spawn_subtask with the exact file/version reference and question so it can continue durably. '
  + 'Preparation may run in the background; report partial coverage honestly. '
