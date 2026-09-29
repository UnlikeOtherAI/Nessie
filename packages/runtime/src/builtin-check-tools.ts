import { RULE_CHECK_MAX_RESOURCES, RULE_CHECK_TOOL_ID } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * `rule_check` (docs/standards/rule-checks.md): resources and rules in, a
 * verdict per rule out — breaks, keeps, unsure or unavailable — with how sure
 * Jev is and where. Advisory everywhere: it fixes nothing, decides nothing
 * and grants nothing. Every resource is read through the gate its read tool
 * uses and enters the run's disclosure basis before a byte reaches Jev.
 */
export const RULE_CHECK_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: RULE_CHECK_TOOL_ID,
  category: 'checks',
  summary: 'Check what you produced against written rules: a verdict per rule, with evidence. Advisory only.',
  label: 'Rule check',
  description:
    'Check resources you produced — text, a Documents page or a version of it, a page diff, a ticket, a text '
    + 'attachment, a spreadsheet range — against written rules. Rules come from text you give (one per line), '
    + 'a Documents page, a ticket’s Detail and checklist, the room’s rules, your own instructions, a skill, or an '
    + 'outcome job’s deliverables. Answers per rule: breaks (fix it, or say why it does not apply), keeps, unsure '
    + '(read the evidence and judge), unavailable. Each verdict carries a probability and evidence excerpts. '
    + 'It approves nothing; check what you produced, not what you read; the same check runs at most four times '
    + 'in one run.',
  parameters: {
    type: 'object',
    properties: {
      resources: {
        type: 'array',
        description: `What to check, 1 to ${RULE_CHECK_MAX_RESOURCES} items; each names its kind.`,
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['text', 'page', 'page_diff', 'ticket', 'attachment', 'spreadsheet'] },
            text: { type: 'string', description: 'kind=text: the text itself' },
            label: { type: 'string', description: 'kind=text: what to call it in the verdicts' },
            pageId: { type: 'string', description: 'kind=page, page_diff or spreadsheet: the page id' },
            versionId: { type: 'string', description: 'kind=page: an exact version; omit for the current one' },
            fromVersionId: { type: 'string', description: 'kind=page_diff: the older version' },
            toVersionId: { type: 'string', description: 'kind=page_diff: the newer version' },
            taskId: { type: 'string', description: 'kind=ticket: the ticket id' },
            attachmentId: { type: 'string', description: 'kind=attachment: a text attachment' },
            range: { type: 'string', description: 'kind=spreadsheet: the range, e.g. Sheet1!A1:D40' },
          },
          required: ['kind'],
        },
      },
      rules: {
        type: 'object',
        description: 'Where the rules come from; give at least one.',
        properties: {
          text: { type: 'string', description: 'Rules as text, one per line or list item, each a sentence that can be kept or broken' },
          pageId: { type: 'string', description: 'A Documents page of rules' },
          ticketId: { type: 'string', description: 'A ticket: its Detail list items and each checklist step' },
          room: { type: 'boolean', description: 'This room’s rules: its policy instructions, topic and description' },
          agent: { type: 'boolean', description: 'Your own instructions' },
          skillId: { type: 'string', description: 'A skill’s rules' },
          outcomeJobId: { type: 'string', description: 'An outcome job’s deliverables and allowed actions' },
        },
      },
      minimum: {
        type: 'number',
        description: 'How sure a verdict must be, 0.6 to 0.99; default 0.8',
        minimum: 0.6,
        maximum: 0.99,
      },
    },
    required: ['resources', 'rules'],
  },
  safe: true,
}

export const CHECK_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [RULE_CHECK_TOOL_DEFINITION]
