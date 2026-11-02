import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import {
  createDeepCrmMcpIdentityServiceFromEnv,
  deepCrmArgumentsSha256,
  type DeepCrmSubjectToolCall,
} from '../src/deepcrm-mcp-identity.js'
import { claimsOf, env as signerEnv, verifyNessieSignature } from './deepsignal-mcp-identity-fixture.js'

/**
 * A data subject's own act reaching DeepCRM (docs/standards/newsletter.md →
 * "Consent"): the context attests `actor: "subject"` for one tool call in one
 * UOA team, and names no person, no delegation and no agent.
 */

const appKey = `dck_${'k'.repeat(43)}`
const NOW_MS = 2_000_000_000_000

const env = (): NodeJS.ProcessEnv => signerEnv({ DEEPSIGNAL_MCP_APP_KEY: undefined, DEEPCRM_MCP_APP_KEY: appKey })

const call = (overrides: Partial<DeepCrmSubjectToolCall> = {}): DeepCrmSubjectToolCall => ({
  args: { email: 'jana@example.test', source: 'signup_form', state: 'confirmed' },
  audience: 'https://api.deepcrm.live/mcp',
  org: 'uoa-org',
  requestId: 'request-1',
  team: 'uoa-crm-team',
  tool: 'crm_consent_set',
  ...overrides,
})

test('a subject call signs the tool, its arguments and the UOA team, and nobody', () => {
  // Nothing is exchanged with UOA: a subject has no session to delegate from.
  const service = createDeepCrmMcpIdentityServiceFromEnv(env(), {
    fetchImpl: async () => { throw new Error('a subject call never asks UOA for a delegation') },
    now: () => NOW_MS,
  })
  assert.ok(service)
  const headers = service.subjectToolCallHeaders(call())
  assert.deepEqual(Object.keys(headers), ['X-Nessie-Context'])
  const context = headers['X-Nessie-Context']
  assert.ok(context && verifyNessieSignature(context))
  const claims = claimsOf(context)
  assert.equal(claims.iss, 'https://api.nessie.works')
  assert.equal(claims.aud, 'https://api.deepcrm.live')
  assert.equal(claims.actor, 'subject')
  assert.equal(claims.org, 'uoa-org')
  assert.equal(claims.team, 'uoa-crm-team')
  assert.equal(claims.tool, 'crm_consent_set')
  assert.equal(claims.args_sha256, deepCrmArgumentsSha256(call().args))
  assert.equal(claims.requestId, 'request-1')
  for (const name of ['sub', 'delegation_jti', 'agentId', 'runId', 'toolCallId']) {
    assert.equal(name in claims, false, name)
  }
  assert.ok(Number(claims.exp) - Number(claims.iat) <= 300)
})

test('each subject call is bound to its own arguments and gets its own context', () => {
  const service = createDeepCrmMcpIdentityServiceFromEnv(env(), { now: () => NOW_MS })
  assert.ok(service)
  const first = claimsOf(String(service.subjectToolCallHeaders(call())['X-Nessie-Context']))
  const second = claimsOf(String(service.subjectToolCallHeaders(call({
    args: { email: 'jana@example.test', source: 'unsubscribe', state: 'declined' },
  }))['X-Nessie-Context']))
  assert.notEqual(second.args_sha256, first.args_sha256)
  assert.notEqual(second.jti, first.jti)
})

test('a subject call names its team: without one there is no tenant to act in', () => {
  const service = createDeepCrmMcpIdentityServiceFromEnv(env(), { now: () => NOW_MS })
  assert.ok(service)
  assert.throws(() => service.subjectToolCallHeaders(call({ team: '' })))
  assert.throws(() => service.subjectToolCallHeaders(call({ org: '' })))
})

test('the argument hash is DeepCRM’s canonical form: keys sorted, no space, every string NFC', () => {
  const service = createDeepCrmMcpIdentityServiceFromEnv(env(), { now: () => NOW_MS })
  assert.ok(service)
  const nfd = 'Jiří Novák'.normalize('NFD')
  assert.notEqual(nfd, 'Jiří Novák'.normalize('NFC'))
  const args = { state: 'confirmed', email: 'jiri@example.test', create: { data: { name: { full: nfd } } } }
  const canonical = `{"create":{"data":{"name":{"full":${JSON.stringify('Jiří Novák'.normalize('NFC'))}}}},`
    + '"email":"jiri@example.test","state":"confirmed"}'
  const expected = createHash('sha256').update(canonical, 'utf8').digest('hex')
  const claims = claimsOf(String(service.subjectToolCallHeaders(call({ args }))['X-Nessie-Context']))
  assert.equal(claims.args_sha256, expected)
  assert.equal(deepCrmArgumentsSha256(args), expected)
})
