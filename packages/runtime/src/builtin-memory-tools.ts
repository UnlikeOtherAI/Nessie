import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const MEMORY_SEARCH_TOOL_ID = 'memory_search'
export const MEMORY_SAVE_TOOL_ID = 'memory_save'
export const MEMORY_READ_TOOL_ID = 'memory_read'

export const MEMORY_READ_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: MEMORY_READ_TOOL_ID, category: 'knowledge', label: 'Memory Read',
  summary: 'Read a memory by its id and check its preconditions before applying it.',
  description: 'Read a memory identified by an index line or memory_search. The current person, team and source '
    + 'permissions are checked on every read and page. A candidate is unverified evidence. Check its applicability '
    + 'and preconditions before using it. Reading does not prove successful use.',
  parameters: { type: 'object', properties: {
    id: { type: 'string', description: 'The exact memory id.' },
    offset: { type: 'integer', minimum: 0, description: 'Character offset for the next page, default 0.' },
  }, required: ['id'] }, safe: true,
}

/** The kinds `memory_save` files, and who each is for. */
export const MEMORY_SAVE_KINDS = ['knowledge', 'procedure', 'preference'] as const
export type MemorySaveKind = (typeof MEMORY_SAVE_KINDS)[number]

/**
 * Search what this agent has learned, on request.
 *
 * Automatic recall brings to mind only what the whole room may see; this is
 * the deliberate read for anything beyond it, run as the person asking and
 * limited to what they may open (docs/standards/disclosure-boundaries.md,
 * rules 2 and 3). It goes through the same recall entry point as automatic
 * recall, and what it returns stamps the run like any other read.
 */
export const MEMORY_SEARCH_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: MEMORY_SEARCH_TOOL_ID,
  category: 'knowledge',
  summary: 'Search what you have learned before, as the person asking.',
  label: 'Memory Search',
  description:
    'Search your long-term memories: facts, decisions, procedures and preferences learned in earlier '
    + 'conversations. Each result names its memory id, where it was learned and when. It finds only what '
    + 'the person asking may open; with nobody asking, only what this room may read.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'What to look for, in your own words.' },
      limit: { type: 'integer', description: 'Results to return. Default 5, at most 20.' },
    },
    required: ['query'],
  },
  safe: true,
}

/**
 * Remember something durable, filed where it was learned.
 *
 * Knowledge and procedures are filed under the current room, so their audience
 * is the room's; a preference is the asking person's own. A memory may never
 * carry what the room cannot read, so a run holding such material is refused.
 */
export const MEMORY_SAVE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: MEMORY_SAVE_TOOL_ID,
  category: 'knowledge',
  summary: 'Save a durable fact, procedure or preference to long-term memory.',
  label: 'Memory Save',
  description:
    'Save one durable thing to your long-term memory so you need not rediscover it: a fact or decision '
    + '(knowledge), the steps for doing something (procedure), or how the person asking wants to be treated '
    + '(preference). Knowledge and procedures are filed under this conversation and are recalled for the '
    + 'people who can read it; a preference is the asking person\'s own. Write it so it stands on its own.',
  parameters: {
    type: 'object',
    properties: {
      content: { type: 'string', description: 'The memory, complete and self-contained.' },
      kind: {
        type: 'string',
        enum: [...MEMORY_SAVE_KINDS],
        description: 'knowledge (default), procedure or preference.',
      },
    },
    required: ['content'],
  },
  safe: false,
}

export const MEMORY_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  MEMORY_READ_TOOL_DEFINITION,
  MEMORY_SEARCH_TOOL_DEFINITION,
  MEMORY_SAVE_TOOL_DEFINITION,
]
