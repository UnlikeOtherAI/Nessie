import { NEWSLETTER_DESIGNER_TOOLS, type NewsletterDesignerToolName } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const NEWSLETTER_CONTENT_START_TOOL_ID = 'newsletter_content_start'
export const NEWSLETTER_CONTENT_EDIT_TOOL_ID = 'newsletter_content_edit'
export const NEWSLETTER_CAMPAIGN_DUPLICATE_TOOL_ID = 'newsletter_campaign_duplicate'
export const NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID = 'newsletter_campaign_resend'

/**
 * More of a draft for agents (docs/standards/newsletter.md → "Agents"): Write
 * the email on a draft that exists, from a saved template or another
 * campaign; one change at a time, as the designer beside the canvas makes
 * them; and the two row actions that make a new draft, Duplicate and Resend.
 * Each is a draft a person still sends.
 */
export const NEWSLETTER_DRAFT_TOOL_IDS = [
  NEWSLETTER_CONTENT_START_TOOL_ID,
  NEWSLETTER_CONTENT_EDIT_TOOL_ID,
  NEWSLETTER_CAMPAIGN_DUPLICATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID,
] as const

/** The designer's calls that change one thing of an email: everything but `email_set`, which replaces it. */
export const NEWSLETTER_CONTENT_EDIT_CALLS = [
  'email_insert_block',
  'email_update_block',
  'email_move_block',
  'email_remove_block',
  'email_set_style',
  'email_set_subject',
] as const satisfies readonly NewsletterDesignerToolName[]

/**
 * Each edit call in words, from the designer's own declarations, so the
 * arguments are described once. Blocks are described once more only where
 * the whole email is written (`email_set`'s reference).
 */
export const NEWSLETTER_CONTENT_EDIT_REFERENCE = NEWSLETTER_DESIGNER_TOOLS
  .filter((tool) => (NEWSLETTER_CONTENT_EDIT_CALLS as readonly string[]).includes(tool.function.name))
  .map((tool) => {
    const { properties, required } = tool.function.parameters as { properties: object; required: string[] }
    const names = Object.keys(properties).map((name) => (required.includes(name) ? name : `${name}?`))
    return `- ${tool.function.name} {${names.join(', ')}}: ${tool.function.description}`
  })
  .join('\n')

const CAMPAIGN_ID = { description: 'The campaign, from newsletter_campaign_list.', type: 'string' }
const BASE_REVISION = { description: 'The contentRevision newsletter_campaign_read returned.', type: 'number' }

export const NEWSLETTER_DRAFT_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    category: 'newsletter',
    description:
      'Start a draft\'s email again from a saved template (`templateId`, newsletter_template_list) or another '
      + 'campaign\'s email (`fromCampaignId`), as Write the email does. Replaces the whole email; `baseRevision` '
      + 'is the `contentRevision` you last read. The subject and preview text stay.',
    id: NEWSLETTER_CONTENT_START_TOOL_ID,
    label: 'Start Newsletter Email',
    parameters: {
      properties: {
        campaignId: CAMPAIGN_ID,
        baseRevision: BASE_REVISION,
        templateId: { description: 'A template id from newsletter_template_list.', type: 'string' },
        fromCampaignId: { description: 'A campaign whose email to copy, from newsletter_campaign_list.', type: 'string' },
      },
      required: ['campaignId', 'baseRevision'],
      type: 'object',
    },
    safe: false,
    summary: 'Start a draft newsletter\'s email from a template or another campaign.',
  },
  {
    category: 'newsletter',
    description:
      'Change a draft\'s email a block at a time: an ordered list of the designer\'s calls, applied in turn to the '
      + 'email at `baseRevision`. If any call is refused nothing is written, and you are told which and why. '
      + 'Block ids are the ones newsletter_campaign_read shows; a block\'s settings are as newsletter_content_set\'s '
      + `blocks describe them. The calls:\n${NEWSLETTER_CONTENT_EDIT_REFERENCE}`,
    id: NEWSLETTER_CONTENT_EDIT_TOOL_ID,
    label: 'Edit Newsletter Email',
    parameters: {
      properties: {
        campaignId: CAMPAIGN_ID,
        baseRevision: BASE_REVISION,
        calls: {
          description: 'The changes, in order.',
          items: {
            properties: {
              name: { enum: [...NEWSLETTER_CONTENT_EDIT_CALLS], type: 'string' },
              arguments: { description: 'The call\'s arguments, as listed above.', type: 'object' },
            },
            required: ['name', 'arguments'],
            type: 'object',
          },
          maxItems: 50,
          minItems: 1,
          type: 'array',
        },
      },
      required: ['campaignId', 'baseRevision', 'calls'],
      type: 'object',
    },
    safe: false,
    summary: 'Change blocks, the style or the subject of a draft newsletter.',
  },
  {
    category: 'newsletter',
    description:
      'Make a draft copy of a campaign, as its row\'s Duplicate does: the email, subject, preview text, from name, '
      + 'contact list and sender. Returns the copy\'s id and a link.',
    id: NEWSLETTER_CAMPAIGN_DUPLICATE_TOOL_ID,
    label: 'Duplicate Newsletter Campaign',
    parameters: {
      properties: {
        campaignId: CAMPAIGN_ID,
        name: { description: 'The copy\'s name.', type: 'string' },
      },
      required: ['campaignId', 'name'],
      type: 'object',
    },
    safe: false,
    summary: 'Copy a newsletter campaign into a new draft.',
  },
  {
    category: 'newsletter',
    description:
      'Prepare a resend of a sent campaign, as its Resend does: a new draft to the same list, for the people who did '
      + 'not open it (`unopened`), who joined since (`newPeople`), or both, with its own subject. '
      + 'newsletter_report_read says how many each would reach. A person sends it.',
    id: NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID,
    label: 'Prepare Newsletter Resend',
    parameters: {
      properties: {
        campaignId: { description: 'The sent campaign, from newsletter_campaign_list.', type: 'string' },
        unopened: { description: 'Include the people who did not open it.', type: 'boolean' },
        newPeople: { description: 'Include the people who joined the list since.', type: 'boolean' },
        subject: { description: 'The resend\'s subject.', type: 'string' },
      },
      required: ['campaignId', 'unopened', 'newPeople', 'subject'],
      type: 'object',
    },
    safe: false,
    summary: 'Prepare a newsletter resend draft for who missed it.',
  },
]
