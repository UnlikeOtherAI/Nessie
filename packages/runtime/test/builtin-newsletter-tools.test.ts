import assert from 'node:assert/strict'
import test from 'node:test'

import { NEWSLETTER_DESIGNER_TOOLS, findToolCategory } from '@nessie/schemas'

import {
  BUILTIN_TOOL_DEFINITIONS,
  EFFECTFUL_BUILTIN_TOOL_IDS,
  NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID,
  NEWSLETTER_CONTENT_EDIT_CALLS,
  NEWSLETTER_CONTENT_EDIT_REFERENCE,
  NEWSLETTER_CONTENT_EDIT_TOOL_ID,
  NEWSLETTER_CONTENT_SET_TOOL_ID,
  NEWSLETTER_DESIGN_TOOL_IDS,
  NEWSLETTER_DRAFT_TOOL_IDS,
  NEWSLETTER_FOLLOW_UP_TOOL_IDS,
  NEWSLETTER_RECIPIENTS_READ_TOOL_ID,
  NEWSLETTER_TOOL_IDS,
  PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS,
  STRUCTURALLY_APPROVAL_GATED_TOOL_IDS,
} from '../src/index.js'

// The newsletter tools as the catalogue declares them
// (docs/standards/newsletter.md → "Agents"): an agent prepares a campaign and
// a person sends it, so the family is exactly the buttons short of Send.

const newsletter = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.category === 'newsletter')
const READS = new Set(['newsletter_campaign_list', 'newsletter_campaign_read', 'newsletter_report_read',
  'newsletter_recipients_read', 'newsletter_template_list', 'newsletter_design_list', 'newsletter_design_read',
  'newsletter_stock_list', 'newsletter_brand_read'])

test('the family is the nineteen buttons short of Send, designs, brand and drafts included, in its own category', () => {
  assert.deepEqual(newsletter.map((tool) => tool.id).sort(), [...NEWSLETTER_TOOL_IDS].sort())
  assert.equal(new Set(NEWSLETTER_TOOL_IDS).size, 19)
  for (const id of [...NEWSLETTER_DESIGN_TOOL_IDS, ...NEWSLETTER_DRAFT_TOOL_IDS]) {
    assert.ok((NEWSLETTER_TOOL_IDS as readonly string[]).includes(id), id)
  }
  assert.ok(findToolCategory('newsletter'), 'a category the vocabulary names')
})

test('no tool sends, schedules, unschedules, tests or deletes; a resend is prepared as a draft', () => {
  const verbs = /send|schedule|test|delete|audience/
  // Resend's Continue makes a draft (`createNewsletterResend`); a person still sends it.
  assert.deepEqual(newsletter.filter((tool) => verbs.test(tool.id)).map((tool) => tool.id),
    [NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID])
  // Nor does any other builtin reach a campaign's send.
  assert.deepEqual(BUILTIN_TOOL_DEFINITIONS.filter((tool) => /newsletter/.test(tool.id)
    && tool.category !== 'newsletter').map((tool) => tool.id), [])
})

test('reads are safe and unledgered; every write is claimed before it runs', () => {
  for (const tool of newsletter) {
    assert.equal(tool.safe, READS.has(tool.id), `${tool.id} safe`)
    assert.equal(EFFECTFUL_BUILTIN_TOOL_IDS.has(tool.id), !READS.has(tool.id), `${tool.id} in the effect ledger`)
    assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(tool.id), false, `${tool.id} sends nothing to approve`)
  }
})

test('ordinary builtins: the Personal Assistant holds them, no grant or agent kind gates them', () => {
  for (const tool of newsletter) {
    assert.equal(PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS.has(tool.id), true, tool.id)
    assert.equal(Boolean(tool.requiresExplicitGrant || tool.personalAssistantOnly || tool.sharedAgentOnly
      || tool.identityDelegatedOnly || tool.requiresApproval), false, tool.id)
  }
})

test('a follow-up wake holds only its campaign\'s reads, recipients among them', () => {
  assert.ok(NEWSLETTER_FOLLOW_UP_TOOL_IDS.every((id) => READS.has(id)))
  assert.ok((NEWSLETTER_FOLLOW_UP_TOOL_IDS as readonly string[]).includes(NEWSLETTER_RECIPIENTS_READ_TOOL_ID))
})

test('the email is written in the newsletter designer\'s own form', () => {
  const contentSet = newsletter.find((tool) => tool.id === NEWSLETTER_CONTENT_SET_TOOL_ID)
  const emailSet = NEWSLETTER_DESIGNER_TOOLS.find((tool) => tool.function.name === 'email_set')
  const designer = emailSet?.function.parameters.properties as Record<string, unknown> | undefined
  assert.ok(contentSet && designer)
  assert.equal(contentSet.parameters.properties['blocks'], designer['blocks'])
  assert.equal(contentSet.parameters.properties['style'], designer['style'])
  assert.deepEqual(contentSet.parameters.required, ['campaignId', 'baseRevision', 'blocks'])
})

test('the design and brand tools are lean: their declarations stay small beside the email form', () => {
  const declared = JSON.stringify(newsletter.filter((tool) => (NEWSLETTER_DESIGN_TOOL_IDS as readonly string[])
    .includes(tool.id)).map((tool) => tool.parameters))
  assert.ok(declared.length < 6_000, `${declared.length} characters`)
  const use = newsletter.find((tool) => tool.id === 'newsletter_design_use')
  assert.deepEqual(use?.parameters.required, ['campaignId', 'baseRevision', 'designId'])
})

test('a block at a time: the designer\'s calls but email_set, each described once from the designer\'s own', () => {
  const edit = newsletter.find((tool) => tool.id === NEWSLETTER_CONTENT_EDIT_TOOL_ID)
  assert.ok(edit)
  assert.ok(!(NEWSLETTER_CONTENT_EDIT_CALLS as readonly string[]).includes('email_set'))
  for (const name of NEWSLETTER_CONTENT_EDIT_CALLS) {
    const designer = NEWSLETTER_DESIGNER_TOOLS.find((tool) => tool.function.name === name)
    assert.ok(designer && NEWSLETTER_CONTENT_EDIT_REFERENCE.includes(`- ${name} {`), name)
    assert.ok(NEWSLETTER_CONTENT_EDIT_REFERENCE.includes(designer.function.description), name)
  }
  assert.ok(edit.description.includes(NEWSLETTER_CONTENT_EDIT_REFERENCE))
  assert.ok(JSON.stringify(edit.parameters).length < 2_000, 'blocks are not restated')
})
