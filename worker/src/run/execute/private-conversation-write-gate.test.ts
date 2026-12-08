import assert from 'node:assert/strict'
import test from 'node:test'
import { EMAIL_SEND_TOOL_ID } from '@nessie/runtime'
import { TABLE_WRITE_TOOL_IDS } from '@nessie/schemas'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { blocksPrivateConversationWrite, requesterOwnsPrivateSources } from './private-conversation-write-gate.js'

/**
 * The pre-dispatch gate after a shared agent read private conversation
 * (docs/standards/disclosure-boundaries/private-conversation-lineage.md →
 * "Where a private conversation's material may go"). Tickets, document
 * comments and outsider sends open when the person asking reads every source
 * (docs/standards/disclosure-boundaries/requester-authority.md); the team
 * surfaces are left to their handlers; workflows stay closed; DeepWater is
 * still the live requester's own only while they wrote every private source.
 */

const PERSON = '33333333-3333-4333-8333-333333333333'
const MESSAGE = '66666666-6666-4666-8666-666666666666'
const DM = '77777777-7777-4777-8777-777777777777'
const SOMEONE_ELSE = '99999999-9999-4999-8999-999999999999'

const sink = (authors: Array<string | null>, asker: string | null = PERSON, messageId = MESSAGE) => {
  const sources = createConsumedSourceSink()
  sources.add({ scopeType: 'channel', scopeId: DM })
  for (const author of authors) {
    sources.addPrivateConversationSource({ sourceAuthorUserId: author, sourceChannelId: DM })
  }
  if (asker) sources.openRequestedReads({ userId: asker, messageId, scopeKeys: new Set([`user:${asker}`]) })
  return sources
}
const gate = (toolName: string, input: { authors?: Array<string | null>; asker?: string | null;
  requester?: string | null; agentKind?: 'shared' | 'personal_assistant'; args?: Record<string, unknown>
  isExternal?: boolean; managedResearch?: boolean; requesterReads?: boolean } = {}) => blocksPrivateConversationWrite({
  context: { agent: { agentKind: input.agentKind ?? 'shared' },
    consumedSources: sink(input.authors ?? [PERSON], input.asker === undefined ? PERSON : input.asker) } as never,
  isExternal: input.isExternal ?? false, toolName, ...(input.args ? { args: input.args } : {}),
  requesterUserId: input.requester === undefined ? PERSON : input.requester,
  ...(input.managedResearch ? { managedResearch: true } : {}),
  ...(input.requesterReads === undefined ? {} : { requesterReadsEverySource: input.requesterReads }),
})

const PROJECT_SURFACE = ['ticket_create', 'ticket_update', 'kb_comment_add', 'kb_comment_reply', 'kb_note_add']

test('a ticket or a document comment opens when the person asking reads every source, whoever wrote them', () => {
  for (const tool of PROJECT_SURFACE) {
    assert.equal(gate(tool, { authors: [PERSON, SOMEONE_ELSE], requesterReads: true }), false,
      `${tool}: the person asking reads both authors' words`)
    assert.equal(gate(tool, { authors: [null], requesterReads: true }), false, `${tool}: and an unknown author's`)
    // The authorizer answers no for a run with nobody asking and for anything the person may not read.
    assert.equal(gate(tool, { requesterReads: false }), true, `${tool}: even their own words, unvouched`)
    assert.equal(gate(tool), true, `${tool}: an unanswered question is no`)
    assert.equal(gate(tool, { agentKind: 'personal_assistant', authors: [SOMEONE_ELSE] }), false,
      `${tool}: the Personal Assistant keeps its own rule`)
  }
})

test('the team surfaces are left to their handlers\' requester authority, whoever wrote the private sources', () => {
  const calls: Array<[string, Record<string, unknown>?]> = [['clients_message_prepare'], ['clients_message_revise'],
    ['clients_batch_propose'], ['clients_workspace_change'], ['table_import', { start: true }],
    ...TABLE_WRITE_TOOL_IDS.map((tool): [string] => [tool]),
    ...['create', 'reschedule', 'complete', 'cancel'].map((action): [string, Record<string, unknown>] =>
      ['clients_tasks', { action }]),
    ...['newsletter_campaign_create', 'newsletter_campaign_update', 'newsletter_content_set',
      'newsletter_template_save', 'newsletter_design_use', 'newsletter_brand_update', 'newsletter_content_start',
      'newsletter_content_edit', 'newsletter_campaign_duplicate', 'newsletter_campaign_resend']
      .map((tool): [string] => [tool])]
  for (const [tool, args] of calls) {
    const name = `${tool} ${JSON.stringify(args ?? {})}`
    assert.equal(gate(tool, { authors: [PERSON, SOMEONE_ELSE], ...(args ? { args } : {}) }), false, name)
    assert.equal(gate(tool, { authors: [null], asker: null, requester: null, ...(args ? { args } : {}) }), false, name)
  }
})

test('an outsider send opens to a requester who reads every source, then meets its own approval', () => {
  for (const tool of [EMAIL_SEND_TOOL_ID, 'mailbox_send', 'clients_reply', 'social_comment_reply']) {
    assert.equal(gate(tool, { requesterReads: true }), false, `${tool}: the live requester reads it all`)
    assert.equal(gate(tool, { authors: [PERSON, SOMEONE_ELSE], requesterReads: true }), false,
      `${tool}: whoever wrote the private sources`)
    assert.equal(gate(tool), true, `${tool}: their own words, with no confirmed reach`)
    assert.equal(gate(tool, { asker: null, requester: null }), true, `${tool}: nobody is asking`)
  }
})

test('a workflow stays closed to a private source whoever asks: the organisation reads it across teams', () => {
  for (const tool of ['workflow_create', 'workflow_update']) {
    assert.equal(gate(tool), true, tool)
    assert.equal(gate(tool, { requesterReads: true }), true, tool)
  }
  // Its handler declines a private run itself: a review link, no approval record, nothing copied.
  assert.equal(gate('kb_publish_request', { authors: [PERSON, SOMEONE_ELSE] }), false)
  assert.equal(gate('ticket_create', { agentKind: 'personal_assistant', authors: [SOMEONE_ELSE] }), false,
    'the Personal Assistant keeps its own rule')
})

test('DeepWater is the live requester\'s own while they wrote every private source', () => {
  const research = { isExternal: true, managedResearch: true }
  assert.equal(gate('mcp_research_scope_start', research), false)
  assert.equal(gate('mcp_research_scope_start', { ...research, authors: [PERSON, SOMEONE_ELSE] }), true)
  assert.equal(gate('mcp_research_scope_start', { ...research, authors: [null] }), true)
  assert.equal(gate('mcp_research_scope_start', { ...research, asker: null }), true)
  assert.equal(gate('mcp_research_scope_start', { ...research, requester: null }), true)
  assert.equal(gate('mcp_publish', { isExternal: true }), true, 'any other shared credential stays closed')
})

test('the predicate needs a source, a live turn and one known author', () => {
  const context = (sources: ReturnType<typeof sink>) => ({ consumedSources: sources })
  assert.equal(requesterOwnsPrivateSources(context(sink([PERSON])), PERSON), true)
  assert.equal(requesterOwnsPrivateSources(context(sink([])), PERSON), false)
  assert.equal(requesterOwnsPrivateSources(context(sink([PERSON], null)), PERSON), false)
  assert.equal(requesterOwnsPrivateSources(context(sink([PERSON])), null), false)
  assert.equal(requesterOwnsPrivateSources(context(sink([PERSON, null])), PERSON), false)
})
