import assert from 'node:assert/strict'
import test from 'node:test'

import { agentToolsHref } from '../src/sections/identity/services/accounts/access-check/check-context.js'

// A Check access remedy that says "turn on its tools" opens the agent's page on
// the tab that holds them. The agent page reads `?tab=`; the retired
// `?agentTab=tools` would land on About with nothing to turn on.
test('a tools remedy opens the agent page on its Access tab', () => {
  assert.equal(agentToolsHref('agent-1'), '/admin/agents/agent-1?tab=access')
  assert.doesNotMatch(agentToolsHref('agent-1'), /agentTab/u)
})
