import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, STRUCTURALLY_APPROVAL_GATED_TOOL_IDS } from '../src/index.js'

/**
 * The Slack tools act as the requesting person, so each is granted per agent;
 * the post is the one write and asks the person every time, by declaration.
 */

const slack = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.id.startsWith('slack_'))

test('the Slack tools are explicit grants on the person\'s communications', () => {
  assert.deepEqual(slack.map((tool) => tool.id),
    ['slack_conversations_list', 'slack_messages_search', 'slack_thread_read', 'slack_message_post'])
  for (const tool of slack) {
    assert.equal(tool.requiresExplicitGrant, true, tool.id)
    assert.equal(tool.category, 'email-calendar', tool.id)
  }
})

test('only the post is a write, and it is approval-gated by its declaration', () => {
  const post = slack.find((tool) => tool.id === 'slack_message_post')
  assert.ok(post)
  assert.deepEqual([post.safe, post.requiresApproval], [false, true])
  assert.deepEqual(post.parameters.required, ['conversationId', 'text'])
  assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has('slack_message_post'), true)
  for (const read of slack.filter((tool) => tool.id !== 'slack_message_post')) {
    assert.deepEqual([read.safe, read.requiresApproval ?? false], [true, false], read.id)
    assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(read.id), false, read.id)
  }
})
