import { NEWSLETTER_CAMPAIGN_STATUSES, NEWSLETTER_DESIGNER_TOOLS, NEWSLETTER_RECIPIENT_FILTERS } from '@nessie/schemas'

import { NEWSLETTER_DESIGN_TOOL_DEFINITIONS, NEWSLETTER_DESIGN_TOOL_IDS } from './builtin-newsletter-design-tools.js'
import { NEWSLETTER_DRAFT_TOOL_DEFINITIONS, NEWSLETTER_DRAFT_TOOL_IDS } from './builtin-newsletter-draft-tools.js'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export * from './builtin-newsletter-design-tools.js'
export * from './builtin-newsletter-draft-tools.js'

export const NEWSLETTER_CAMPAIGN_LIST_TOOL_ID = 'newsletter_campaign_list'
export const NEWSLETTER_CAMPAIGN_READ_TOOL_ID = 'newsletter_campaign_read'
export const NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID = 'newsletter_campaign_create'
export const NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID = 'newsletter_campaign_update'
export const NEWSLETTER_CONTENT_SET_TOOL_ID = 'newsletter_content_set'
export const NEWSLETTER_REPORT_READ_TOOL_ID = 'newsletter_report_read'
export const NEWSLETTER_RECIPIENTS_READ_TOOL_ID = 'newsletter_recipients_read'
export const NEWSLETTER_TEMPLATE_LIST_TOOL_ID = 'newsletter_template_list'
export const NEWSLETTER_TEMPLATE_SAVE_TOOL_ID = 'newsletter_template_save'

/**
 * Clients › Newsletter for agents (docs/standards/newsletter.md → "Agents"):
 * an agent prepares a campaign and a person sends it. Every tool is the
 * button short of Send that a person presses, calling the same
 * `@nessie/team-admin` function as its route, as the person the run acts for,
 * inside the run's team. There is deliberately no tool that sends, schedules,
 * unschedules, sends a test or deletes: working out who a campaign goes to
 * reads the CRM as a signed-in person, and an email to a whole list cannot be
 * taken back. A duplicate or a resend is a new draft a person still sends.
 *
 * A follow-up wake (`newsletter.activity`) has no person behind it; it holds
 * the three reads of its own campaign (`NEWSLETTER_FOLLOW_UP_TOOL_IDS`).
 */
export const NEWSLETTER_TOOL_IDS = [
  NEWSLETTER_CAMPAIGN_LIST_TOOL_ID,
  NEWSLETTER_CAMPAIGN_READ_TOOL_ID,
  NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID,
  NEWSLETTER_CONTENT_SET_TOOL_ID,
  NEWSLETTER_REPORT_READ_TOOL_ID,
  NEWSLETTER_RECIPIENTS_READ_TOOL_ID,
  NEWSLETTER_TEMPLATE_LIST_TOOL_ID,
  NEWSLETTER_TEMPLATE_SAVE_TOOL_ID,
  ...NEWSLETTER_DESIGN_TOOL_IDS,
  ...NEWSLETTER_DRAFT_TOOL_IDS,
] as const

/** What a follow-up wake reads, of its own campaign only. */
export const NEWSLETTER_FOLLOW_UP_TOOL_IDS = [
  NEWSLETTER_CAMPAIGN_READ_TOOL_ID,
  NEWSLETTER_REPORT_READ_TOOL_ID,
  NEWSLETTER_RECIPIENTS_READ_TOOL_ID,
] as const

/** The designer's own form of a whole email (`email_set`): blocks without ids, a Text block's words as markup. */
const EMAIL_FORM = NEWSLETTER_DESIGNER_TOOLS.find((tool) => tool.function.name === 'email_set')
  ?.function.parameters.properties as { blocks: Record<string, unknown>; style: Record<string, unknown> } | undefined
if (!EMAIL_FORM) throw new Error('The newsletter designer no longer declares email_set.')

const CAMPAIGN_ID = { description: 'The campaign, from newsletter_campaign_list.', type: 'string' }
const WAKE_CAMPAIGN_ID = {
  description: 'The campaign, from newsletter_campaign_list. A follow-up wake defaults to its own campaign.',
  type: 'string',
}

export const NEWSLETTER_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    category: 'newsletter',
    description:
      'List the team’s newsletter campaigns in the Newsletter home\'s order: by when each was sent, is due or was '
      + 'last changed, newest first. Each line: id, name, status, subject, list, sender, whether it is a resend, what a '
      + 'draft still needs, and a sent one\'s counts. Also lists the team\'s contact lists, the mailboxes you may '
      + 'send from and the agents that may follow up, by id. `q` finds words in a name or subject; past `limit`, '
      + 'pass the `cursor` it gives. Carry the requested campaign state into status: a request for drafts requires '
      + 'status="draft". Include the requested count in limit; a limit never selects a state. Omit status only when '
      + 'the request leaves the campaign state open. The Performance tab\'s averages are the mean, over sent campaigns sent in its range '
      + '(the last 12 months unless the person chose 3 months or all), of each campaign\'s opened, clicked and '
      + 'unsubscribed counts divided by its delivered count. For a list-only request, return the campaign list; do '
      + 'not then read campaign emails or recipients, create or update a campaign, or save a template.',
    id: NEWSLETTER_CAMPAIGN_LIST_TOOL_ID,
    label: 'List Newsletter Campaigns',
    parameters: {
      properties: {
        status: { description: 'Requested campaign state, for example draft for drafts. Include it for a '
          + 'state-specific request; omit for all states.', enum: [...NEWSLETTER_CAMPAIGN_STATUSES], type: 'string' },
        q: { description: 'Only campaigns whose name or subject contains this.', type: 'string' },
        cursor: { description: 'Where the next ones start, as the previous answer gives it.', type: 'string' },
        limit: { description: 'Requested maximum campaigns (1–100, default 25); does not select a state.',
          type: 'integer', minimum: 1, maximum: 100 },
      },
      type: 'object',
    },
    safe: true,
    summary: 'List newsletter campaigns and the lists, senders and agents to use.',
  },
  {
    category: 'newsletter',
    description:
      'Read one campaign: its fields, whether it is a resend, what a draft still needs, its `contentRevision`, the '
      + 'email as blocks (each with its id, a Text block\'s words as markup) and the pictures the email may show, '
      + 'newest first, by id. A picture gets into the pictures folder when a person uploads it in the builder or '
      + 'Documents. Returns a link to the campaign for the person.',
    id: NEWSLETTER_CAMPAIGN_READ_TOOL_ID,
    label: 'Read Newsletter Campaign',
    parameters: {
      properties: { campaignId: WAKE_CAMPAIGN_ID },
      type: 'object',
    },
    safe: true,
    summary: 'Read a newsletter campaign and its email.',
  },
  {
    category: 'newsletter',
    description:
      'Start a draft campaign. Its email starts blank, from a saved template (`templateId`) or as a copy of '
      + 'another campaign\'s email (`fromCampaignId`); to start it from a ready-made design, create it blank and '
      + 'use newsletter_design_use. Returns its id, `contentRevision` and a link.',
    id: NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID,
    label: 'Create Newsletter Campaign',
    parameters: {
      properties: {
        name: { description: 'The team\'s name for it; recipients see the subject, never this.', type: 'string' },
        listId: { description: 'The contact list it goes to; newsletter_campaign_list lists the team\'s.', type: 'string' },
        templateId: { description: 'Start from this template, from newsletter_template_list.', type: 'string' },
        fromCampaignId: { description: 'Start from a copy of this campaign\'s email.', type: 'string' },
      },
      required: ['name'],
      type: 'object',
    },
    safe: false,
    summary: 'Start a draft newsletter campaign.',
  },
  {
    category: 'newsletter',
    description:
      'Change a campaign\'s fields; name only what changes, null clears. The list, sender, from name, subject and '
      + 'preview text change only on a draft; the name and the follow-up agent at any time. Returns what the '
      + 'draft still needs.',
    id: NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID,
    label: 'Update Newsletter Campaign',
    parameters: {
      properties: {
        campaignId: CAMPAIGN_ID,
        name: { type: 'string' },
        subject: { type: 'string' },
        previewText: { description: 'The line a mail app shows after the subject.', type: 'string' },
        fromName: { description: 'The sender\'s name recipients see.', type: 'string' },
        listId: { description: 'A contact list id, or null.', type: ['string', 'null'] },
        senderConnectionId: { description: 'A mailbox id you may send from, or null.', type: ['string', 'null'] },
        agentId: { description: 'The agent that follows up on this campaign, or null to inherit.', type: ['string', 'null'] },
      },
      required: ['campaignId'],
      type: 'object',
    },
    safe: false,
    summary: 'Change a newsletter campaign\'s list, sender, subject or name.',
  },
  {
    category: 'newsletter',
    description:
      'Replace a draft\'s whole email: every block, in order, and optionally the style. `baseRevision` is the '
      + '`contentRevision` you last read; when the email changed since, nothing is written and you are told to '
      + 'read it again. A block\'s `pictureId` is one newsletter_campaign_read lists; leave it out for a '
      + 'placeholder or name a stock picture by `stockId` (newsletter_stock_list). To start from a ready-made design, '
      + 'use newsletter_design_use. Returns the new revision and the blocks\' ids.',
    id: NEWSLETTER_CONTENT_SET_TOOL_ID,
    label: 'Write Newsletter Email',
    parameters: {
      properties: {
        campaignId: CAMPAIGN_ID,
        baseRevision: { description: 'The contentRevision newsletter_campaign_read returned.', type: 'number' },
        blocks: EMAIL_FORM.blocks,
        style: EMAIL_FORM.style,
      },
      required: ['campaignId', 'baseRevision', 'blocks'],
      type: 'object',
    },
    safe: false,
    summary: 'Write a draft newsletter\'s email.',
  },
  {
    category: 'newsletter',
    description:
      'Read what came of a sent or sending campaign: delivered, opened, clicked, bounced and unsubscribed with '
      + 'rates of delivered, the links by clicks, why people left, who the list skipped and how many a resend '
      + 'would reach.',
    id: NEWSLETTER_REPORT_READ_TOOL_ID,
    label: 'Read Newsletter Report',
    parameters: {
      properties: { campaignId: WAKE_CAMPAIGN_ID },
      type: 'object',
    },
    safe: true,
    summary: 'Read a newsletter campaign\'s report.',
  },
  {
    category: 'newsletter',
    description:
      'List a campaign\'s recipients by address, a page at a time: name, address, what became of the email, '
      + 'opens, clicks, an unsubscribe with its reason, and the CRM record. `filter` is a fact, so somebody who '
      + 'opened and then left is under both. For the next page, pass the cursor the answer gives as `cursor`.',
    id: NEWSLETTER_RECIPIENTS_READ_TOOL_ID,
    label: 'Read Newsletter Recipients',
    parameters: {
      properties: {
        campaignId: WAKE_CAMPAIGN_ID,
        filter: { enum: [...NEWSLETTER_RECIPIENT_FILTERS], type: 'string' },
        q: { description: 'Only addresses or names containing this.', type: 'string' },
        cursor: { description: 'The cursor the previous page gave.', type: 'string' },
        limit: { description: 'How many (1–100, default 50).', type: 'number' },
      },
      type: 'object',
    },
    safe: true,
    summary: 'List a newsletter campaign\'s recipients and what they did.',
  },
  {
    category: 'newsletter',
    description: 'List the designs the team saved to start campaigns from: id, name and when it was saved. A '
      + 'template starts a new campaign (newsletter_campaign_create) or a draft\'s email (newsletter_content_start).',
    id: NEWSLETTER_TEMPLATE_LIST_TOOL_ID,
    label: 'List Newsletter Templates',
    parameters: { properties: {}, type: 'object' },
    safe: true,
    summary: 'List the team\'s saved newsletter templates.',
  },
  {
    category: 'newsletter',
    description: 'Save a campaign\'s email as a template the team can start campaigns from. A name the team '
      + 'already uses, in any case, is refused. Returns its id.',
    id: NEWSLETTER_TEMPLATE_SAVE_TOOL_ID,
    label: 'Save Newsletter Template',
    parameters: {
      properties: {
        campaignId: { description: 'The campaign whose email to save.', type: 'string' },
        name: { type: 'string' },
      },
      required: ['campaignId', 'name'],
      type: 'object',
    },
    safe: false,
    summary: 'Save a newsletter campaign\'s email as a template.',
  },
  ...NEWSLETTER_DESIGN_TOOL_DEFINITIONS,
  ...NEWSLETTER_DRAFT_TOOL_DEFINITIONS,
]
