import assert from 'node:assert/strict'
import test from 'node:test'

import type { McpToolResult } from '@nessie/mcp-client'
import type { DeepCrmMcpIdentityService, DeepCrmSubjectToolCall } from '@nessie/runtime'
import type { McpTransportConfig } from '@nessie/schemas'

import { createDeepCrmSubjectToolCall, DeepCrmSubjectCallUnavailableError } from '../src/deepcrm-subject-call.js'

/**
 * The worker's DeepCRM call on a data subject's own act: the app key, a
 * subject context for the one tool, and never a UOA delegation.
 */

const MCP_URL = 'https://api.deepcrm.live/mcp'

const subjectIdentity = () => {
  const signed: DeepCrmSubjectToolCall[] = []
  const refuse = async (): Promise<Record<string, string>> => { throw new Error('a subject call signs as nobody else') }
  const identity: DeepCrmMcpIdentityService = {
    agentToolCallHeaders: refuse,
    appCredentialHeaders: () => ({ Authorization: 'Bearer dck_test' }),
    humanToolCallHeaders: refuse,
    listCallHeaders: refuse,
    subjectToolCallHeaders: (call) => {
      signed.push(call)
      return { 'X-Nessie-Context': `subject:${call.tool}` }
    },
  }
  return { identity, signed }
}

test('a subject call carries the app key and a subject context, with no delegation', async () => {
  const { identity, signed } = subjectIdentity()
  const sent: Array<{ args: unknown; toolName: string; transport: McpTransportConfig }> = []
  const answer: McpToolResult = { content: [], structuredContent: { record_id: 'r1' } } as McpToolResult
  const call = createDeepCrmSubjectToolCall({
    callTool: async (input) => {
      sent.push({ args: input.args, toolName: input.toolName, transport: input.transport })
      return answer
    },
    connection: { identity, mcpUrl: MCP_URL },
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
  })
  const result = await call('crm_consent_set', { email: 'jana@example.test', reason: undefined, state: 'declined' })
  assert.equal(result, answer)
  assert.equal(signed.length, 1)
  assert.equal(signed[0]?.org, 'uoa-org')
  assert.equal(signed[0]?.team, 'uoa-team')
  assert.equal(signed[0]?.tool, 'crm_consent_set')
  assert.equal(signed[0]?.audience, MCP_URL)
  // The hash and the request both take the arguments as DeepCRM will parse them.
  assert.deepEqual(signed[0]?.args, { email: 'jana@example.test', state: 'declined' })
  assert.deepEqual(sent[0]?.args, signed[0]?.args)
  const headers = (sent[0]?.transport as { headers?: Record<string, string> }).headers ?? {}
  assert.equal(headers.Authorization, 'Bearer dck_test')
  assert.equal(headers['X-Nessie-Context'], 'subject:crm_consent_set')
  assert.equal(Object.keys(headers).some((name) => name.toLowerCase() === 'x-uoa-delegation'), false)
})

test('every call is signed afresh: DeepCRM spends a consent context’s request id', async () => {
  const { identity, signed } = subjectIdentity()
  const call = createDeepCrmSubjectToolCall({
    callTool: async () => ({ content: [] }) as McpToolResult,
    connection: { identity, mcpUrl: MCP_URL },
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
  })
  await call('crm_consent_set', { email: 'jana@example.test', state: 'declined' })
  await call('crm_consent_set', { email: 'jana@example.test', state: 'declined' })
  assert.equal(signed.length, 2)
  assert.ok(signed[0]?.requestId && signed[1]?.requestId)
  assert.notEqual(signed[0]?.requestId, signed[1]?.requestId)
})

test('a team without a linked UOA team, or an instance without DeepCRM, cannot make one', () => {
  const { identity } = subjectIdentity()
  assert.throws(() => createDeepCrmSubjectToolCall({
    connection: { identity, mcpUrl: MCP_URL }, team: { externalOrgId: 'uoa-org', externalTeamId: null },
  }), DeepCrmSubjectCallUnavailableError)
  assert.throws(() => createDeepCrmSubjectToolCall({
    connection: { identity: null, mcpUrl: MCP_URL }, team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
  }), DeepCrmSubjectCallUnavailableError)
})
