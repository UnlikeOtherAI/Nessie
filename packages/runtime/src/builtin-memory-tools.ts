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

/**
 * Ticket work has nobody asking, so a rule a person sets there is kept from
 * their own comment (`worker/src/run/pa-tools/ticket-rule.ts`). Said when the
 * work starts and by each refusal of a memory it may not write.
 */
export const TICKET_RULE_HINT = 'To keep what a person asked for from now on, call '
  + `${MEMORY_SAVE_TOOL_ID} with fromComment set to the id of their comment on this ticket (ticket_comment_list) and `
  + 'content set to the sentence that says it, copied word for word.'

/** A `memory_save` that names a comment keeps that comment's words, whatever else the call says. */
export const savesTicketComment = (args: { fromComment?: unknown }): boolean =>
  args.fromComment !== undefined && args.fromComment !== null && args.fromComment !== ''

/** The kinds `memory_save` files, and who each is for. */
export const MEMORY_SAVE_KINDS = ['knowledge', 'procedure', 'template', 'example', 'preference'] as const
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
    'Search long-term memories: facts, decisions, procedures and preferences from earlier conversations. '
    + 'Results name their memory id, source and date. Find only what '
    + 'the person asking may open; with nobody asking, only what this room may read.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'What to look for, in your own words.' },
      limit: { type: 'integer', description: 'Results to return. Default 5, at most 20.' },
      history: { type: 'boolean', description: 'Also list the earlier versions each memory replaced, for a question '
        + 'about how something used to be. Default false.' },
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
  // Later runs first meet a memory as the opening of its text, cut short. Six
  // real saves each opened with a title, a team id, an agent id and a date, so
  // the recalled index carried no lesson at all; each also mixed a reusable
  // rule with that day's status and one-off exceptions under one "high
  // confidence" label. The wording below answers both.
  description:
    'Save one durable lesson to your long-term memory so you need not rediscover it: a fact or decision '
    + '(knowledge), the steps for doing something (procedure), or how the person asking wants to be answered or '
    + 'worked with from now on (preference). Knowledge and procedures are filed under this conversation and are '
    + 'recalled for the people who can read it; a preference is the asking person\'s own and opens each of your '
    + 'later turns with them here. '
    + 'Save one lesson per memory, and open with the lesson itself in a sentence that makes sense alone: '
    + 'later runs first see only its opening words. Nessie already records who saved it, when and from which '
    + 'conversation, so leave out dates, team or agent ids and confidence labels. '
    + 'Save what will still be true and useful next time: the general rule, with one short example if it helps. '
    + 'Leave out the state of today\'s work, one-off exceptions, and case details that belong in the record '
    + 'or document. Say so when something is a guess or was seen only once. '
    + 'A memory cannot be edited: to correct one, save the corrected lesson in full with replaces set to its id, so it '
    + 'stands without the old one. An exception or an addition replaces nothing.',
  parameters: {
    type: 'object',
    properties: {
      content: { type: 'string',
        description: 'The lesson, opening with the rule or fact itself; complete and self-contained.' },
      kind: {
        type: 'string',
        enum: [...MEMORY_SAVE_KINDS],
        description: 'knowledge (default), procedure, template, example or preference.',
      },
      replaces: { type: 'string',
        description: 'The id of the one memory saved here that this corrects, changes or withdraws, so it no longer holds.' },
      fromComment: { type: 'string',
        description: 'On ticket work only: the id of a person\'s comment on this ticket that sets a rule for the whole '
          + 'project. Copy into content the sentence that says it, word for word.' },
      teamPractice: {
        type: 'object', additionalProperties: false,
        description: 'Nominate privately for team review after this run (four per run). Only a reusable procedure, template or example. '
          + 'Put the generic method and how to verify it in content. Use Markdown ## headings Applicability, Steps, '
          + 'Evidence and limitations. Procedures also require Inputs and Preconditions before Steps, then Completion checks '
          + 'and Recovery after Steps. Name any observed tools in Steps. Omit names, IDs and case details. '
          + 'This does not publish or announce anything.',
        properties: { title: { type: 'string' }, applicability: { type: 'string' },
          examples: { type: 'array', items: { type: 'string' } },
          replaces: { type: 'string', description: 'For a correction, the exact team practice ID recalled in this run.' } },
        required: ['title', 'applicability', 'examples'],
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
