import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import {
  createDeepCrmMcpIdentityServiceFromEnv,
  deepCrmArgumentsSha256,
  deepCrmToolArguments,
  DeepCrmMcpIdentityError,
  type DeepCrmHumanToolCall,
} from '../src/deepcrm-mcp-identity.js'
import { UoaDelegatedIdentityError } from '../src/uoa-delegation-exchange.js'
import { claimsOf, env as signerEnv, verifyNessieSignature } from './deepsignal-mcp-identity-fixture.js'

const appKey = `dck_${'k'.repeat(43)}`
const NOW_MS = 2_000_000_000_000
const NOW_SECONDS = NOW_MS / 1000

const env = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv =>
  signerEnv({ DEEPSIGNAL_MCP_APP_KEY: undefined, DEEPCRM_MCP_APP_KEY: appKey, ...overrides })

const delegation = (jti: string, tv = 7): string => {
  const payload = Buffer.from(JSON.stringify({ jti, tv, iat: NOW_SECONDS, exp: NOW_SECONDS + 300 }))
    .toString('base64url')
  return `header.${payload}.signature`
}

type Exchange = { url: URL; headers: Record<string, string>; body: Record<string, unknown> }

const exchanging = (answer: (count: number) => Response) => {
  const exchanges: Exchange[] = []
  const fetchImpl = (async (url: URL, init: RequestInit) => {
    exchanges.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    })
    return answer(exchanges.length)
  }) as unknown as typeof fetch
  return { exchanges, fetchImpl }
}

const call = (overrides: Partial<DeepCrmHumanToolCall> = {}): DeepCrmHumanToolCall => ({
  identity: { subject: 'uoa-user', tokenVersion: 7 },
  team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-crm-team' },
  audience: 'https://api.deepcrm.live/mcp',
  tool: 'crm_records_query',
  args: { object_type: 'person', limit: 25 },
  requestId: 'request-1',
  ...overrides,
})

test('no DeepCRM app key or no UOA signer leaves DeepCRM unavailable rather than failing startup', () => {
  assert.equal(createDeepCrmMcpIdentityServiceFromEnv(env({ DEEPCRM_MCP_APP_KEY: undefined })), null)
  assert.equal(createDeepCrmMcpIdentityServiceFromEnv(env({ UOA_CLIENT_SECRET: undefined })), null)
})

test('a malformed or reused DeepCRM app key refuses startup', () => {
  assert.throws(
    () => createDeepCrmMcpIdentityServiceFromEnv(env({ DEEPCRM_MCP_APP_KEY: 'dck_short' })),
    (error: unknown) => error instanceof DeepCrmMcpIdentityError && error.code === 'DEEPCRM_MCP_APP_KEY_INVALID',
  )
  assert.throws(
    () => createDeepCrmMcpIdentityServiceFromEnv(env({ LEDGER_PROXY_TOKEN: appKey })),
    (error: unknown) => error instanceof DeepCrmMcpIdentityError && error.code === 'DEEPCRM_MCP_APP_KEY_REUSED',
  )
})

test('a person\'s call carries the app key, their UOA delegation for the CRM team, and a human context', async () => {
  const { exchanges, fetchImpl } = exchanging(() => Response.json({ access_token: delegation('delegation-1') }))
  const service = createDeepCrmMcpIdentityServiceFromEnv(env(), { fetchImpl, now: () => NOW_MS })
  assert.ok(service)
  assert.deepEqual(service.appCredentialHeaders(), { Authorization: `Bearer ${appKey}` })

  const headers = await service.humanToolCallHeaders(call())
  assert.equal(headers['X-UOA-Delegation'], delegation('delegation-1'))
  assert.equal(Object.keys(headers).some((name) => name.toLowerCase() === 'authorization'), false)

  // One confidential exchange for exactly DeepCRM's origin, on the person's
  // current epoch, naming the authority's UOA team — not the session's.
  assert.equal(exchanges.length, 1)
  const [exchange] = exchanges
  assert.ok(exchange)
  assert.equal(exchange.url.origin + exchange.url.pathname, 'https://authentication.unlikeotherai.com/auth/token')
  assert.equal(exchange.body.resource, 'https://api.deepcrm.live')
  assert.equal(exchange.body.scope, 'ai.invoke')
  assert.equal(exchange.body.product, 'nessie')
  const assertion = claimsOf(String(exchange.body.subject_token))
  assert.equal(assertion.sub, 'uoa-user')
  assert.equal(assertion.tv, 7)
  assert.deepEqual(assertion.active, { orgId: 'uoa-org', teamId: 'uoa-crm-team' })

  const context = headers['X-Nessie-Context']
  assert.ok(context && verifyNessieSignature(context))
  const claims = claimsOf(context)
  assert.equal(claims.iss, 'https://api.nessie.works')
  assert.equal(claims.aud, 'https://api.deepcrm.live')
  assert.equal(claims.sub, 'uoa-user')
  assert.equal(claims.actor, 'human')
  assert.equal(claims.requestId, 'request-1')
  assert.equal(claims.delegation_jti, 'delegation-1')
  assert.equal(claims.tool, 'crm_records_query')
  assert.equal(claims.args_sha256, deepCrmArgumentsSha256({ object_type: 'person', limit: 25 }))
  // A click is never dressed up as agent work.
  for (const name of ['agentId', 'runId', 'toolCallId']) assert.equal(name in claims, false, name)
  assert.ok(Number(claims.exp) - Number(claims.iat) <= 300)
})

test('the delegation is reused while fresh and each call gets its own bound context', async () => {
  const { exchanges, fetchImpl } = exchanging((count) => Response.json({ access_token: delegation(`delegation-${count}`) }))
  let now = NOW_MS
  const service = createDeepCrmMcpIdentityServiceFromEnv(env(), { fetchImpl, now: () => now })
  assert.ok(service)

  const first = claimsOf(String((await service.humanToolCallHeaders(call()))['X-Nessie-Context']))
  const second = claimsOf(String((await service.humanToolCallHeaders(call({
    tool: 'crm_record_get', args: { id: 'record-1' },
  })))['X-Nessie-Context']))
  assert.equal(exchanges.length, 1, 'a fresh delegation is not exchanged again')
  assert.equal(second.delegation_jti, first.delegation_jti)
  assert.equal(second.tool, 'crm_record_get')
  assert.notEqual(second.jti, first.jti)

  await service.humanToolCallHeaders(call({ team: { externalOrgId: 'uoa-org', externalTeamId: 'other-team' } }))
  assert.equal(exchanges.length, 2, 'another team is another delegation')

  now += 280_000
  const renewed = claimsOf(String((await service.humanToolCallHeaders(call()))['X-Nessie-Context']))
  assert.equal(exchanges.length, 3, 'a delegation about to expire is exchanged again')
  assert.equal(renewed.delegation_jti, 'delegation-3')
})

test('UOA refusing the exchange reaches the caller classified', async () => {
  const { fetchImpl } = exchanging(() => Response.json(
    { error: 'Request failed', code: 'TOKEN_EXCHANGE_SUBJECT_FORBIDDEN' }, { status: 403 },
  ))
  const service = createDeepCrmMcpIdentityServiceFromEnv(env(), { fetchImpl, now: () => NOW_MS })
  assert.ok(service)
  await assert.rejects(service.humanToolCallHeaders(call()), (error: unknown) =>
    error instanceof UoaDelegatedIdentityError
    && error.exchangeFailure?.kind === 'refused'
    && error.exchangeFailure.code === 'TOKEN_EXCHANGE_SUBJECT_FORBIDDEN')
})

test('the argument hash is DeepCRM\'s canonical JSON: sorted keys, NFC strings, no whitespace', () => {
  const args = deepCrmToolArguments({ b: 1, a: { d: 'é', c: [2, 1] }, skipped: undefined })
  assert.deepEqual(args, { b: 1, a: { d: 'é', c: [2, 1] } })
  const expected = crypto.createHash('sha256').update('{"a":{"c":[2,1],"d":"é"},"b":1}', 'utf8').digest('hex')
  assert.equal(deepCrmArgumentsSha256(args), expected)
})
