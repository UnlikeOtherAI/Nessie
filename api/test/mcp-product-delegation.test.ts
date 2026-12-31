import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { taskEventOriginFor } from '../src/lib/task-event-origin.js'
import { parseProductRegistry } from '../src/services/product-delegation/registry.js'
import {
  createProductDelegationService, createProductDelegationServiceFromEnv,
} from '../src/services/product-delegation/service.js'
import type { UoaRequestAuthorization } from '../src/services/uoa-request-authorization.js'
import {
  AUDIENCE, DEEPTEST_KEY, keyServer, proofsFor, registration, registry, rpc, sha256, strangerKey, UOA_ISSUER,
  type Tampering,
} from './support/product-delegation.js'

const ORG = '73000000-0000-4000-8000-000000000001'
const PROJECT = '73000000-0000-4000-8000-000000000002'
const TEAM = '73000000-0000-4000-8000-000000000003'
const USER = '73000000-0000-4000-8000-000000000004'
const person = { subject: 'uoa-person', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 4 }
const call = { name: 'nessie_board_list', arguments: { projectId: PROJECT, note: 'e\u0301', nested: { b: 1, a: [true, null] } } }

/** The real gate in front of a route that says whom it let in. The rows and UnlikeOtherAI are stand-ins. */
const gate = async (t: TestContext) => {
  const taken = new Set<string>()
  const state = {
    authority: { status: 'allowed', role: 'member', teamRoles: { 'uoa-team': 'member' },
      externalTeamIds: ['uoa-team'] } as UoaRequestAuthorization,
    pairing: null as boolean | null,
    team: { id: TEAM, name: 'Orders', projectId: PROJECT, externalTeamId: 'uoa-team' } as object | null,
    userKnown: true,
  }
  const asked: unknown[] = []
  const writes: string[] = []
  const write = (table: string) => async () => { writes.push(table); throw new Error(`${table} must not be created`) }
  const prisma = {
    $executeRaw: async () => 0,
    productDelegationReceipt: { createMany: async ({ data: [row] }: {
      data: [{ product: string; requestIdHash: string; expiresAt: Date }] }) => {
      const key = `${row.product}:${row.requestIdHash}`
      if (taken.has(key)) return { count: 0 }
      taken.add(key)
      return { count: 1 }
    } },
    user: { create: write('user'), upsert: write('user'), findUnique: async ({ where }: { where: { uoaSub: string } }) =>
      state.userKnown && where.uoaSub === person.subject ? { id: USER } : null },
    organization: { create: write('organization'), findUnique: async ({ where }: { where: { externalOrgId: string } }) =>
      where.externalOrgId === person.organizationId ? { id: ORG } : null },
    team: { create: write('team'), findFirst: async ({ where }: { where: { externalOrgId: string; externalTeamId?: string } }) =>
      where.externalOrgId === person.organizationId && (where.externalTeamId ?? 'uoa-team') === 'uoa-team' ? state.team : null },
    scopedSetting: { findMany: async ({ where }: { where: { key: { in: string[] } } }) => state.pairing === null ? []
      : where.key.in.map((key) => ({ key, scope: 'organization', value: { allowed: state.pairing }, locked: false,
        organizationId: ORG, teamId: null, userId: null })) },
  } as unknown as PrismaClient

  const keys = keyServer()
  const productDelegation = createProductDelegationService(prisma, {
    authorize: async (organizationId, identity) => { asked.push({ organizationId, identity }); return state.authority },
    fetchKeys: keys.fetchKeys, registry, uoaIssuer: UOA_ISSUER,
  })
  const sessions: (string | undefined)[] = []
  const app = Fastify()
  registerGlobalAuthHook(app, {
    authenticateRequest: (async (request: { headers: { authorization?: string } }) => {
      sessions.push(request.headers.authorization)
      return null
    }) as never,
    config: { mode: 'selfHosted', api: { publicUrl: AUDIENCE, mcpAliasOrigins: [], rateLimit: {} } } as never,
    prisma, productDelegation, rateLimiter: {} as never,
  })
  app.post('/mcp', { config: { agentCredential: true, productDelegation: true } }, async (request) => ({
    actor: request.actorContext, delegation: request.productDelegation, origin: taskEventOriginFor(request),
    credential: request.agentCredential ?? null, session: request.authenticatedWith ?? null }))
  for (const url of ['/mcp/teams/:teamId', '/mcp/chatgpt', '/api/v1/tasks']) {
    app.post(url, { config: { agentCredential: url.startsWith('/mcp') } }, async () => ({ reached: true }))
  }
  await app.ready()
  t.after(() => app.close())
  const send = async (headers: Record<string, string>, body: unknown = rpc(call), url = '/mcp') => {
    const response = await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', ...headers },
      payload: JSON.stringify(body) })
    const answer = response.json()
    return { status: response.statusCode, code: answer.error?.code as string | undefined,
      message: answer.error?.message as string | undefined, answer }
  }
  return { asked, keys, send, sessions, state, writes }
}

test('a call with all three proofs runs as that person, in that team, and names the product', async (t) => {
  const g = await gate(t)
  const { status, answer } = await g.send(await proofsFor(person, call))
  assert.equal(status, 200, JSON.stringify(answer))
  assert.deepEqual(answer.actor.actor, { actorId: USER, actorType: 'user', roles: ['member'] })
  assert.deepEqual(answer.actor.tenant, { organizationId: ORG, projectId: PROJECT, teamId: TEAM })
  assert.equal(answer.actor.actionContext.agentCredentialId, 'product:deeptest')
  assert.equal(answer.actor.actionContext.effectiveUserId, USER)
  assert.deepEqual(answer.actor.actionContext.uoaIdentity, person)
  assert.deepEqual(answer.delegation.scopes, ['boards_read', 'boards_write'])
  assert.deepEqual([answer.delegation.product, answer.delegation.team.publicId], ['deeptest', 'uoa-team'])
  assert.deepEqual(answer.origin, { kind: 'token', keyId: 'product:deeptest' })
  assert.deepEqual([answer.credential, answer.session], [null, null], 'neither a paired program nor a session')
  assert.deepEqual(g.asked, [{ organizationId: 'uoa-org', identity: person }], 'the token version goes to UnlikeOtherAI')
  await g.send(await proofsFor(person, call))
  assert.equal(g.asked.length, 2, 'membership is asked on every call')
  assert.equal(g.keys.reads.length, 2, 'the key sets are kept')
})

test('the key opens nothing but POST /mcp, and any other bearer is handled as before', async (t) => {
  const g = await gate(t)
  const headers = await proofsFor(person, call)
  for (const url of ['/api/v1/tasks', '/mcp/teams/uoa-team', '/mcp/chatgpt']) {
    const { code, status } = await g.send(headers, rpc(call), url)
    assert.deepEqual([status, code], [403, 'PRODUCT_KEY_OUT_OF_SCOPE'], url)
  }
  assert.deepEqual(g.sessions, [])
  const other = await g.send({ ...headers, authorization: 'Bearer some-other-token' })
  assert.deepEqual([other.status, other.code], [401, 'UNAUTHORIZED'])
  assert.deepEqual(g.sessions, ['Bearer some-other-token'], 'the proofs mean nothing without the key')
  assert.deepEqual(g.asked, [])
})

const missing = (name: string) => async (g: Awaited<ReturnType<typeof gate>>) => {
  const headers = await proofsFor(person, call)
  delete headers[name]
  return g.send(headers)
}
const bad = (change: Tampering) => async (g: Awaited<ReturnType<typeof gate>>) => g.send(await proofsFor(person, call, change))
const past = Math.floor(Date.now() / 1000)
const DELEGATION = 'PRODUCT_DELEGATION_INVALID'
const CONTEXT = 'PRODUCT_CONTEXT_INVALID'

const REFUSED: [string, string, (g: Awaited<ReturnType<typeof gate>>) => ReturnType<typeof g.send>][] = [
  ['no delegation', 'PRODUCT_DELEGATION_REQUIRED', missing('x-uoa-delegation')],
  ['no signed context', 'PRODUCT_CONTEXT_REQUIRED', missing('x-app-context')],
  ['proofs that are not tokens', DELEGATION, async (g) => g.send({ ...await proofsFor(person, call), 'x-uoa-delegation': 'nonsense' })],
  ['an expired delegation', DELEGATION, bad({ shift: -400 })],
  ['a delegation from the future', DELEGATION, bad({ delegation: { iat: past + 200, exp: past + 400 } })],
  ['a delegation that lives too long', DELEGATION, bad({ delegation: { exp: past + 3600 } })],
  ['a delegation without an end', DELEGATION, bad({ delegation: { exp: undefined } })],
  ['a delegation UnlikeOtherAI did not sign', DELEGATION, bad({ delegationKey: strangerKey.privateKey })],
  ['a delegation from another issuer', DELEGATION, bad({ delegation: { iss: 'https://other.test' } })],
  ['a delegation for another product', DELEGATION, bad({ delegation: { product: 'deepcrm' } })],
  ['a delegation another product asked for', DELEGATION, bad({ delegation: { source_domain: 'api.deepcrm.test' } })],
  ['a delegation meant for somebody else', DELEGATION, bad({ delegation: { aud: 'https://api.deepcrm.test' } })],
  ['a delegation without the right to call', DELEGATION, bad({ delegation: { scope: 'openid ai.invoked' } })],
  ['a delegation whose organisations differ', DELEGATION, bad({ delegation: { active: { orgId: 'uoa-other', teamId: 'uoa-team' } } })],
  ['a delegation without a team', DELEGATION, bad({ delegation: { active: { orgId: 'uoa-org' } } })],
  ['a delegation without a token version', DELEGATION, bad({ delegation: { tv: undefined } })],
  ['a context the product did not sign', CONTEXT, bad({ contextKey: strangerKey.privateKey })],
  ['a context from another issuer', CONTEXT, bad({ context: { iss: 'https://api.deepcrm.test' } })],
  ['a context meant for somebody else', CONTEXT, bad({ context: { aud: 'https://api.deepcrm.test' } })],
  ['a context for another person', CONTEXT, bad({ context: { sub: 'uoa-colleague' } })],
  ['a context for another delegation', CONTEXT, bad({ context: { delegation_jti: 'another' } })],
  ['a context for another tool', CONTEXT, bad({ context: { tool: 'nessie_task_create' } })],
  ['a context for other arguments', CONTEXT, bad({ context: { args_sha256: sha256('{}') } })],
  ['a context of an agent', CONTEXT, bad({ context: { actor: 'agent' } })],
  ['a context naming an agent’s run', CONTEXT, bad({ context: { runId: 'run-1' } })],
  ['a context that lives too long', CONTEXT, bad({ context: { exp: past + 300 } })],
  ['an expired context', CONTEXT, bad({ context: { iat: past - 200, exp: past - 90 } })],
  ['a context without a request id', CONTEXT, bad({ context: { requestId: undefined } })],
  ['arguments changed on the way', CONTEXT, async (g) => g.send(await proofsFor(person, call),
    rpc({ ...call, arguments: { ...call.arguments, projectId: TEAM } }))],
  ['a tool outside the register', 'PRODUCT_TOOL_NOT_ALLOWED', async (g) => {
    const other = { name: 'nessie_task_delete', arguments: {} }
    return g.send(await proofsFor(person, other), rpc(other))
  }],
  ['a runner carrying another tool', 'PRODUCT_TOOL_NOT_ALLOWED', async (g) => {
    const other = { name: 'nessie_tool_run_write', arguments: { name: 'nessie_task_create', arguments: {} } }
    return g.send(await proofsFor(person, other), rpc(other))
  }],
  ['several calls at once', 'PRODUCT_CALL_INVALID', async (g) => g.send(await proofsFor(person, call), [rpc(call)])],
  ['another method', 'PRODUCT_CALL_INVALID', async (g) =>
    g.send(await proofsFor(person, call), { jsonrpc: '2.0', id: 1, method: 'tools/list' })],
  ['no body', 'PRODUCT_CALL_INVALID', async (g) => g.send(await proofsFor(person, call), null)],
]
for (const [name, expected, attempt] of REFUSED) {
  test(`refused before anything is read about a person: ${name}`, async (t) => {
    const g = await gate(t)
    const { code, status } = await attempt(g)
    assert.deepEqual([status, code], [401, expected])
    assert.deepEqual([g.asked, g.sessions], [[], []])
    assert.equal((await g.send(await proofsFor(person, call))).status, 200, 'and the next good call is taken')
  })
}

test('a signed call is taken once', async (t) => {
  const g = await gate(t)
  const headers = await proofsFor(person, call)
  assert.equal((await g.send(headers)).status, 200)
  const again = await g.send(headers)
  assert.deepEqual([again.status, again.code], [401, 'PRODUCT_REQUEST_REPLAYED'])
  const renamed = await proofsFor(person, call, { context: { requestId: 'fixed' } })
  assert.equal((await g.send(renamed)).status, 200)
  const reused = await g.send(await proofsFor(person, call, { context: { requestId: 'fixed' } }))
  assert.equal(reused.code, 'PRODUCT_REQUEST_REPLAYED', 'a new signature does not renew a request id')
})

test('a person or team Nessie does not know is told what to do, and never created', async (t) => {
  const g = await gate(t)
  const as = async (change: Partial<typeof person>) => g.send(await proofsFor({ ...person, ...change }, call))
  const stranger = await as({ subject: 'uoa-stranger' })
  assert.deepEqual([stranger.status, stranger.code], [403, 'PRODUCT_PERSON_UNKNOWN'])
  assert.match(stranger.message!, /Open Nessie/)
  for (const change of [{ teamId: 'uoa-new-team' }, { organizationId: 'uoa-new-org' }]) {
    const unknown = await as(change)
    assert.deepEqual([unknown.status, unknown.code], [403, 'PRODUCT_TEAM_UNKNOWN'])
    assert.match(unknown.message!, /Open the team in Nessie/)
  }
  assert.deepEqual([g.writes, g.asked], [[], []])
})

test('membership is UnlikeOtherAI’s live answer, not the delegation’s', async (t) => {
  const g = await gate(t)
  const answer = async (authority: UoaRequestAuthorization) => {
    g.state.authority = authority
    const { code, status } = await g.send(await proofsFor(person, call))
    return [status, code]
  }
  const denied = [403, 'PRODUCT_TEAM_ACCESS_DENIED']
  assert.deepEqual(await answer({ status: 'forbidden' }), denied, 'removed, or signed out everywhere')
  assert.deepEqual(await answer({ status: 'allowed', role: 'admin', teamRoles: { 'uoa-other': 'admin' },
    externalTeamIds: ['uoa-other'] }), denied, 'an organisation admin outside the team')
  assert.deepEqual(await answer({ status: 'unavailable' }), [503, 'UOA_AUTHORIZATION_UNAVAILABLE'])
})

test('an organisation that keeps programs out keeps products out', async (t) => {
  const g = await gate(t)
  g.state.pairing = false
  const { code, status } = await g.send(await proofsFor(person, call))
  assert.deepEqual([status, code], [403, 'PRODUCT_ACCESS_DISABLED'])
})

test('a key set that does not answer is an outage, not a refusal', async (t) => {
  for (const down of ['uoa', 'deeptest'] as const) {
    const g = await gate(t)
    g.keys.down.add(down)
    const { code, status } = await g.send(await proofsFor(person, call))
    assert.deepEqual([status, code], [503, 'PRODUCT_KEYS_UNAVAILABLE'])
    assert.deepEqual(g.asked, [])
  }
})

test('the register is absent by default and refused when it is wrong', () => {
  const fromEnv = (value?: string) => createProductDelegationServiceFromEnv({} as never, { authorize: (async () => ({
    status: 'forbidden' })) as never }, { NESSIE_PRODUCT_DELEGATIONS: value })
  assert.equal(fromEnv(), null)
  assert.equal(fromEnv('  '), null)
  const service = fromEnv(JSON.stringify({ deeptest: registration() }))!
  assert.equal(service.registrationFor(DEEPTEST_KEY)?.name, 'deeptest')
  assert.equal(service.registrationFor(sha256(DEEPTEST_KEY)), null, 'the stored hash is not a key')

  const wrong = (over: Record<string, unknown>, pattern: RegExp) => assert.throws(
    () => parseProductRegistry(JSON.stringify({ deeptest: registration(over) })), pattern)
  assert.throws(() => parseProductRegistry('{'), /not valid JSON/)
  wrong({ keyHashes: [DEEPTEST_KEY] }, /deeptest\.keyHashes/)
  wrong({ keyHashes: [] }, /deeptest\.keyHashes/)
  wrong({ contextJwksUrl: 'http://api.deeptest.test/jwks.json' }, /https/)
  wrong({ tools: [] }, /deeptest\.tools/)
  wrong({ tools: ['nessie_tool_run_write'] }, /runner/)
  wrong({ secret: 'x' }, /Unrecognized key/)
  assert.throws(() => parseProductRegistry(JSON.stringify({ deeptest: registration(), other: registration() })),
    /same key/)
  const rotating = parseProductRegistry(JSON.stringify({ deeptest: registration({
    keyHashes: [sha256('old').toUpperCase(), sha256('new')] }) }))
  assert.equal(rotating[0]!.keyHashes[0], sha256('old'))
  assert.throws(() => fromEnv('{'), (error: Error) => !error.message.includes(DEEPTEST_KEY))
})
