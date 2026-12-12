import assert from 'node:assert/strict'
import type { InvocationRecord } from '@nessie/runtime'

import type { LoopHarness } from './tool-authorization.fixture.js'

export const denyRule = (toolId: string): Record<string, unknown> => ({
  action: 'invoke',
  bindings: [{ actorId: '*', actorType: 'user' }],
  conditions: null,
  effect: 'deny',
  id: 'rule-deny',
  priority: 1,
  resourceType: 'tool',
  scope: 'tool',
  scopeId: toolId,
})

export const approvalRule = (toolId: string): Record<string, unknown> => ({
  action: 'invoke',
  bindings: [{ actorId: '*', actorType: 'user' }],
  conditions: { approvalActionType: 'tool.invoke', requiresApproval: true },
  effect: 'allow',
  id: 'rule-approval',
  priority: 1,
  resourceType: 'tool',
  scope: 'tool',
  scopeId: toolId,
})

export const autoReviewRule = (toolId: string): Record<string, unknown> => ({
  action: 'invoke',
  bindings: [{ actorId: '*', actorType: 'user' }],
  conditions: { reviewMode: 'auto' },
  effect: 'allow',
  id: 'rule-auto-review',
  priority: 1,
  resourceType: 'tool',
  scope: 'tool',
  scopeId: toolId,
})

export const reviewerInvocations = (invocations: InvocationRecord[]) => invocations.filter((invocation) => (
  invocation.metadata?.utilityPurpose === 'reviewer'
))

const parseDenied = (haystack: string, toolName: string): Record<string, unknown> => {
  const candidates = haystack.match(/\{[^{}]*"type":"tool_denied"[^{}]*\}/g) ?? []
  assert.ok(candidates.length > 0, `could not extract the tool_denied JSON payload from: ${haystack}`)
  const parsed = JSON.parse(candidates[0] as string) as Record<string, unknown>
  assert.equal(parsed['type'], 'tool_denied')
  assert.equal(parsed['toolId'], toolName)
  return parsed
}

// Main paths: the denial is the tool message in the main loop transcript.
export const deniedOutput = (result: LoopHarness['result'], toolName: string): Record<string, unknown> => {
  const contents = result.messages
    .map((message) => (typeof message.content === 'string' ? message.content : ''))
  const haystack = contents.find((content) => content.includes('"type":"tool_denied"'))
  assert.ok(haystack, `expected a tool_denied result for ${toolName}; got: ${JSON.stringify(contents)}`)
  return parseDenied(haystack, toolName)
}

export const suspendedApproval = (result: LoopHarness['result'], toolName: string): string => {
  assert.equal(result.pendingApproval?.toolName, toolName)
  assert.ok(result.pendingApproval?.approvalId)
  return result.pendingApproval.approvalId
}

// Delegated paths: the denial is the nested tool's result inside the
// sub-agent loop, captured via the DelegateRunner's out-param.
export const delegatedDeniedOutput = (harness: LoopHarness, toolName: string): Record<string, unknown> => {
  const nested = harness.subAgentToolResults.find((entry) => entry.toolName === toolName)
  assert.ok(nested, `expected a nested tool result for ${toolName}; got: ${JSON.stringify(harness.subAgentToolResults)}`)
  return parseDenied(nested.output, toolName)
}

export const toolMessage = (result: LoopHarness['result'], marker: string): string => {
  const contents = result.messages.map((message) => (typeof message.content === 'string' ? message.content : ''))
  const found = contents.find((content) => content.includes(marker))
  assert.ok(found, `expected a tool result containing ${marker}; got: ${JSON.stringify(contents)}`)
  return found
}
