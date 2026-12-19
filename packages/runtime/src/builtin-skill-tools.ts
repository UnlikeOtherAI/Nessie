import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const SKILL_LOAD_TOOL_ID = 'skill_load'
export const SKILL_PICKER_SET_TOOL_ID = 'skill_picker_set'
export const CORRECTION_RECORD_TOOL_ID = 'correction_record'
export const CORRECTION_LIST_TOOL_ID = 'correction_list'
export const CORRECTION_VERIFY_TOOL_ID = 'correction_verify'

export const SKILL_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    category: 'skills',
    description:
      'Load the instructions of a skill switched on for this agent, or read one of its optional reference files '
      + '(such as capabilities.md or tdd.md). Open the skills capability guide first to see enabled skill slugs.',
    id: SKILL_LOAD_TOOL_ID,
    label: 'Load Skill',
    parameters: {
      properties: {
        reference: {
          description: 'Optional reference filename to read from the skill (e.g. "capabilities.md").',
          type: 'string',
        },
        skillId: {
          description: 'Skill slug (e.g. "cto-onboarding") or UUID of an enabled skill.',
          type: 'string',
        },
      },
      required: ['skillId'],
      type: 'object',
    },
    safe: true,
    summary: 'Load an enabled skill or one of its optional reference files.',
  },
  {
    category: 'skills',
    description:
      'Turn automatic per-turn skill picking on or off for this agent. Requires at least two enabled skills '
      + 'when toggled by the agent itself and may be called at most once per run.',
    id: SKILL_PICKER_SET_TOOL_ID,
    label: 'Set Skill Picker',
    parameters: {
      properties: {
        enabled: {
          description: 'Whether automatic skill picking should be enabled for this agent.',
          type: 'boolean',
        },
        reason: {
          description: 'Brief reason for changing the setting (at most 200 characters).',
          type: 'string',
        },
      },
      required: ['enabled'],
      type: 'object',
    },
    safe: false,
    summary: 'Enable or disable automatic per-turn skill picking for this agent.',
  },
  {
    category: 'skills',
    description:
      'Record a durable correction or agreed retro lesson into team memory so future runs and coding sessions '
      + 'automatically retrieve and follow it. Use when a developer corrects a habit or agrees to a lesson.',
    id: CORRECTION_RECORD_TOOL_ID,
    label: 'Record Correction',
    parameters: {
      properties: {
        reason: {
          description: 'Brief context on what went wrong or why this rule matters.',
          type: 'string',
        },
        rule: {
          description: 'One clear, positive sentence describing what to do from now on.',
          type: 'string',
        },
        scope: {
          description: 'Whether this correction applies to the current project (default) or the whole organisation.',
          enum: ['project', 'organization'],
          type: 'string',
        },
      },
      required: ['rule'],
      type: 'object',
    },
    safe: false,
    summary: 'Save a developer correction or agreed lesson to persistent memory.',
  },
  {
    category: 'skills',
    description:
      'List active, verified, and regressed corrections remembered for this project and organisation so you can '
      + 'follow them or check them during code review and retrospectives.',
    id: CORRECTION_LIST_TOOL_ID,
    label: 'List Corrections',
    parameters: {
      properties: {
        limit: {
          description: 'Maximum number of corrections to return (1-20, default 10).',
          type: 'number',
        },
        query: {
          description: 'Optional topic or task summary to prioritize the most relevant corrections.',
          type: 'string',
        },
      },
      type: 'object',
    },
    safe: true,
    summary: 'Read remembered team corrections and their verification status.',
  },
  {
    category: 'skills',
    description:
      'Record whether a previously remembered correction was kept or recurred in a reviewed run or pull request. '
      + 'Use during independent code review or retrospectives to prove mistakes stop repeating.',
    id: CORRECTION_VERIFY_TOOL_ID,
    label: 'Verify Correction',
    parameters: {
      properties: {
        notes: {
          description: 'Concise evidence citing the ticket, PR, or check observed.',
          type: 'string',
        },
        thoughtId: {
          description: 'ID of the correction returned by correction_list.',
          type: 'string',
        },
        verdict: {
          description: 'Whether the correction was followed ("kept") or repeated/violated ("recurred").',
          enum: ['kept', 'recurred'],
          type: 'string',
        },
      },
      required: ['thoughtId', 'verdict'],
      type: 'object',
    },
    safe: false,
    summary: 'Mark a remembered correction as kept or recurred with evidence.',
  },
]
