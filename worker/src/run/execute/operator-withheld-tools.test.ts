import assert from 'node:assert/strict'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'

import { resolveAgentTools } from '../tool-policy.js'
import { operatorWithheldToolIds } from './operator-withheld-tools.js'

/**
 * Posting to Slack enters a run only once the operator has enabled it: an
 * agent granted every Slack tool is offered the reads either way, and the post
 * only with `slackPostingEnabled` on.
 */

const SLACK = ['slack_conversations_list', 'slack_messages_search', 'slack_thread_read', 'slack_message_post']
const admitted = (slackPostingEnabled: boolean) => resolveAgentTools(
  new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id)),
  BUILTIN_TOOL_DEFINITIONS,
  Object.fromEntries(SLACK.map((id) => [id, true])),
  null,
  'shared',
  { withheldToolIds: new Set(operatorWithheldToolIds({ slackPostingEnabled })) },
).allowedIds

test('with posting off, the Slack reads are admitted and the post is not', () => {
  const off = admitted(false)
  assert.deepEqual(SLACK.filter((id) => off.has(id)),
    ['slack_conversations_list', 'slack_messages_search', 'slack_thread_read'])
})

test('with posting on, the post is admitted beside the reads', () => {
  const on = admitted(true)
  assert.deepEqual(SLACK.filter((id) => on.has(id)), SLACK)
})
