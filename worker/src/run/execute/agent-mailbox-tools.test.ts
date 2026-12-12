import assert from 'node:assert/strict'
import test from 'node:test'
import { EMAIL_TOOL_DEFINITIONS } from '@nessie/runtime'
import { authorizeToolCall, resolveAgentTools } from '../tool-policy.js'
import { projectMailboxToolPolicy } from './agent-mailbox-tools.js'

const enabledIds = new Set(EMAIL_TOOL_DEFINITIONS.map((tool) => tool.id))
const mailbox = { channelId: 'home', enabled: true, canSend: true, personal: false }

test('CanSend grants the ordinary and built-in agent the schema and per-call send capability', () => {
  for (const savedPolicy of [null, {}, { kb_search: true }] as (Record<string, boolean> | null)[]) {
    const projection = projectMailboxToolPolicy(savedPolicy, mailbox, 'team-room')
    assert.equal(projection.toolPolicy?.email_send, true)
    const tools = resolveAgentTools(enabledIds, EMAIL_TOOL_DEFINITIONS, projection.toolPolicy, null, 'shared',
      { withheldToolIds: projection.withheldToolIds })
    assert.equal(tools.allowedIds.has('email_send'), true)
    assert.equal(authorizeToolCall('email_send', tools.allowedIds, EMAIL_TOOL_DEFINITIONS,
      projection.toolPolicy, null, 'shared').allowed, true)
    assert.equal(savedPolicy?.email_send, undefined, 'the saved policy was never mutated')
  }
})

test('a private or PA mailbox grants mail tools only on its exact personal home', () => {
  for (const agentKind of ['shared', 'personal_assistant'] as const) {
    const home = projectMailboxToolPolicy(null, { ...mailbox, personal: true }, 'home')
    const homeTools = resolveAgentTools(enabledIds, EMAIL_TOOL_DEFINITIONS, home.toolPolicy, null, agentKind,
      { withheldToolIds: home.withheldToolIds })
    assert.equal(homeTools.allowedIds.has('email_send'), true)
    const shared = projectMailboxToolPolicy({ email_send: true }, { ...mailbox, personal: true }, 'shared-room')
    const sharedTools = resolveAgentTools(enabledIds, EMAIL_TOOL_DEFINITIONS, shared.toolPolicy, null, agentKind,
      { withheldToolIds: shared.withheldToolIds, isPersonalAssistantPresence: true })
    assert.equal(sharedTools.allowedIds.size, 0, 'a saved grant cannot expose personal mail to a shared presence')
    assert.equal(authorizeToolCall('email_send', sharedTools.allowedIds, EMAIL_TOOL_DEFINITIONS,
      shared.toolPolicy, null, agentKind).allowed, false)
  }
})

test('missing, revoked and paused mailbox capabilities omit all mail tools', () => {
  for (const capability of [null, { ...mailbox, enabled: false }]) {
    const projection = projectMailboxToolPolicy({ email_send: true }, capability, 'home')
    const tools = resolveAgentTools(enabledIds, EMAIL_TOOL_DEFINITIONS, projection.toolPolicy,
      null, 'personal_assistant', { withheldToolIds: projection.withheldToolIds })
    assert.equal(tools.allowedIds.size, 0)
  }
})

test('receipt alone and explicit send denies do not grant sending, including to the PA', () => {
  for (const agentKind of ['shared', 'personal_assistant'] as const) {
    for (const [policy, capability] of [[null, { ...mailbox, canSend: false }],
      [{ email_send: false }, mailbox]] as const) {
      const projection = projectMailboxToolPolicy(policy, capability, 'home')
      const tools = resolveAgentTools(enabledIds, EMAIL_TOOL_DEFINITIONS, projection.toolPolicy,
        null, agentKind, { withheldToolIds: projection.withheldToolIds })
      assert.equal(tools.allowedIds.has('email_send'), false)
      assert.equal(tools.allowedIds.has('email_read'), true)
    }
  }
})
