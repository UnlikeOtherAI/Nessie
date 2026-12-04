import assert from 'node:assert/strict'
import test from 'node:test'

import { runLoop } from './tool-authorization.fixture.js'
import { autoReviewRule, suspendedApproval } from './tool-authorization.assertions.js'

/**
 * An API app operation whose stored first-party effect is `write` commits a
 * change at its vendor, so every call asks the person, whatever the agent's
 * policy or review mode says; a `read` from the same app does not.
 */

const SENT = { inputSummary: 'message_send', output: '{"id":"1"}', success: true }
const allowRule = (toolId: string): Record<string, unknown> => ({
  action: 'invoke', bindings: [{ actorId: '*', actorType: 'user' }], conditions: null, effect: 'allow',
  id: 'rule-allow', priority: 1, resourceType: 'tool', scope: 'tool', scopeId: toolId,
})

for (const [label, rules] of [
  ['with no policy (allow by default)', undefined],
  ['under an explicit allow rule', [allowRule('mcp_message_send')]],
] as const) {
  test(`a write call asks for approval ${label} and sends nothing first`, async () => {
    const harness = await runLoop({
      mcpTools: { mcp_message_send: SENT },
      firstPartyWriteMcpNames: ['mcp_message_send'],
      ...(rules ? { rules: [...rules] } : {}),
      toolArgs: { channel_id: '123', content: 'Ahoj všichni, zítra je porada v 9.' },
      toolName: 'mcp_message_send',
    })
    assert.deepEqual(harness.dispatchedMcp, [])
    assert.equal(suspendedApproval(harness.result, 'mcp_message_send'), 'approval-1')
    assert.equal(harness.fake.approvalRequests.length, 1)
  })
}

test('a write call asks for approval under auto review, and the reviewer is not the one asked', async () => {
  const harness = await runLoop({
    mcpTools: { mcp_message_send: SENT },
    firstPartyWriteMcpNames: ['mcp_message_send'],
    reviewer: 'allow',
    rules: [autoReviewRule('mcp_message_send')],
    toolArgs: { channel_id: '123', content: 'pls send asap thx' },
    toolName: 'mcp_message_send',
  })
  assert.deepEqual(harness.dispatchedMcp, [])
  assert.equal(suspendedApproval(harness.result, 'mcp_message_send'), 'approval-1')
  assert.deepEqual(harness.result.pendingApproval?.notice,
    { version: 1, key: 'approval_tool', partial: false, toolName: 'mcp_message_send' })
})

test('a read call from the same app runs without an approval', async () => {
  const harness = await runLoop({
    mcpTools: { mcp_messages_list: { inputSummary: 'messages_list', output: '[]', success: true } },
    firstPartyWriteMcpNames: ['mcp_message_send'],
    toolArgs: { channel_id: '123' },
    toolName: 'mcp_messages_list',
  })
  assert.deepEqual(harness.dispatchedMcp, ['mcp_messages_list'])
  assert.equal(harness.fake.approvalRequests.length, 0)
})

// Every other API app's writes take the same structural rule.
for (const [toolName, toolArgs] of [
  ['mcp_ticket_reply', { ticket_id: 42, body: '<p>Díky, vyřešeno.</p>' }],
  ['mcp_ticket_note_add', { ticket_id: 42, body: 'customer says its urgent!!' }],
  ['mcp_ticket_comment_add', { ticket_id: 42, comment: 'Wir melden uns morgen.', public: true }],
  ['mcp_message_send', { chat_id: '-1001234567890', text: 'Ahoj 👋' }],
  ['mcp_post_publish', { site: 'example.wordpress.com', post_id: 7 }],
  ['mcp_order_note_add', { order_id: 723, note: 'Balík odešel dnes.', customer_note: true }],
  ['mcp_order_note_update', { id: 'gid://shopify/Order/1', note: 'pls gift wrap thx' }],
  ['mcp_admin_mutation', { document: 'mutation { productUpdate(product: {title: "Spring"}) { userErrors { message } } }' }],
  ['mcp_order_create', { idempotency_key: 'k', location_id: 'L1', line_items: [] }],
  ['mcp_invoice_create', { customer_id: '58', lines: [{ item_id: '1', amount: 150 }] }],
  ['mcp_member_add', { list_id: 'a1', email_address: 'jana@example.com', status: 'pending' }],
  ['mcp_deployment_redeploy', { name: 'web', deployment_id: 'dpl_abc', target: 'production' }],
  ['mcp_post_create', { author: 'urn:li:person:x', commentary: 'Nové místo!', visibility: 'PUBLIC' }],
] as const) {
  test(`${toolName} asks for approval before anything is sent`, async () => {
    const harness = await runLoop({
      mcpTools: { [toolName]: { inputSummary: toolName, output: '{}', success: true } },
      firstPartyWriteMcpNames: [toolName],
      rules: [allowRule(toolName)],
      toolArgs: { ...toolArgs },
      toolName,
    })
    assert.deepEqual(harness.dispatchedMcp, [])
    assert.equal(suspendedApproval(harness.result, toolName), 'approval-1')
  })
}
