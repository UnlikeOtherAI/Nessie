import assert from 'node:assert/strict'
import test from 'node:test'
import { LearningTokenTypes, verifyLearningToken } from '@remember-ninja/learning'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createRememberClient, MEMORY_PAIRING_PROBE, RememberRequestError } from '../src/remember/client.js'
import { loadRememberConnection, RememberConfigurationError } from '../src/remember/connection.js'
import { rememberRequestHash } from '../src/remember/hash.js'
import { checkRememberPairing } from '../src/remember/pairing-check.js'

const SECRET = 'the-secret-nessie-and-the-memory-service-share'
const complete = {
  NESSIE_API_PUBLIC_URL: 'https://api.nessie.test',
  NESSIE_REMEMBER_SECRET: SECRET,
  NESSIE_REMEMBER_URL: 'https://remember.test',
}

test('the address is the one switch: unset, this Nessie has no memory service', () => {
  assert.equal(loadRememberConnection({}), null)
  assert.equal(loadRememberConnection({ NESSIE_REMEMBER_URL: '  ' }), null)
  // The other two settings alone connect nothing.
  assert.equal(loadRememberConnection({ NESSIE_API_PUBLIC_URL: complete.NESSIE_API_PUBLIC_URL,
    NESSIE_REMEMBER_SECRET: SECRET }), null)
  const connection = loadRememberConnection(complete)
  assert.deepEqual([connection?.origin, connection?.nessieIssuer], ['https://remember.test', 'https://api.nessie.test'])
})

test('with an address set, a missing or malformed setting stops the process and names the variable, never its value', () => {
  for (const [variable, value] of [
    ['NESSIE_REMEMBER_URL', 'http://remember.test'], ['NESSIE_REMEMBER_URL', 'https://remember.test/v1'],
    ['NESSIE_REMEMBER_URL', 'https://user:password@remember.test'], ['NESSIE_REMEMBER_URL', 'not an address'],
    ['NESSIE_API_PUBLIC_URL', undefined], ['NESSIE_API_PUBLIC_URL', 'http://api.nessie.test'],
    ['NESSIE_REMEMBER_SECRET', undefined], ['NESSIE_REMEMBER_SECRET', '   '], ['NESSIE_REMEMBER_SECRET', 'too-short'],
  ] as const) {
    assert.throws(() => loadRememberConnection({ ...complete, [variable]: value }), (error: unknown) => {
      assert.ok(error instanceof RememberConfigurationError)
      assert.equal(error.variable, variable)
      assert.match(error.message, new RegExp(`^${variable} `, 'u'))
      if (value?.trim()) assert.equal(error.message.includes(value), false)
      return true
    })
  }
  // A local stand-in may be plain HTTP on a loopback host, and nowhere else.
  assert.ok(loadRememberConnection({ ...complete, NESSIE_REMEMBER_URL: 'http://127.0.0.1:8080',
    NESSIE_API_PUBLIC_URL: 'http://localhost:5454' }))
})

const person = (identity: Record<string, unknown> | null) => ({
  actor: {
    actionContext: { requestId: 'request', ...(identity ? { uoaIdentity: identity } : {}) },
    actor: { actorId: 'local-user', actorType: 'user', roles: [] },
    tenant: { organizationId: 'local-org', teamId: 'local-team' },
  } as unknown as AuthorizedActionContext,
  agentId: 'agent-one',
  destinationId: 'knowledge:agent-one',
})
const identity = { assuranceCredentialId: '00000000-0000-4000-8000-000000000001', organizationId: 'external-org',
  subject: 'person', teamId: 'external-team', tokenVersion: 4 }

test('a person\'s request carries one signed context naming the person, their team and the agent, and no other credential', async () => {
  const connection = loadRememberConnection(complete)!
  const now = 1_800_000_000_000
  const sent: Headers[] = []
  const client = createRememberClient({ connection, now: () => now, fetch: async (url, init) => {
    assert.equal(url, 'https://remember.test/v1/learning/discover')
    sent.push(new Headers(init.headers))
    return Response.json({ data: { descriptors: [], nextOffset: null,
      retrieval: { mode: 'list', queryProfile: null, queryVector: 'not_requested' } }, status: 'success' })
  } })
  const body = { filters: { scopeKeys: ['channel:general'] }, limit: 10, mode: 'inspection', query: '' }
  await client.human('discover', body, person(identity))
  assert.deepEqual([...sent[0]!.keys()].filter((name) => name.startsWith('x-')), ['x-nessie-memory-context'])
  const claims = verifyLearningToken(connection.key, sent[0]!.get('x-nessie-memory-context'), {
    audience: connection.origin, issuer: connection.nessieIssuer, maxLifetimeSeconds: 60, now: () => now,
    type: LearningTokenTypes.context,
  })
  const binding = claims.binding as Record<string, unknown>
  assert.equal(claims.sub, 'person')
  // Retrieval is for one agent, by its ID, inside one team: both travel signed on every request.
  assert.deepEqual([binding.agentId, binding.teamId, binding.organizationId, binding.localTeamId, binding.subject],
    ['agent-one', 'external-team', 'external-org', 'local-team', 'person'])
  assert.equal(binding.operation, 'memory.read')
  assert.equal(binding.bodyHash, rememberRequestHash({ body, endpoint: 'discover' }))
  assert.equal(claims.exp - claims.iat, 35)

  // No sign-in to speak for: nothing is signed and nothing is sent.
  await assert.rejects(client.human('discover', body, person(null)),
    (error: unknown) => error instanceof RememberRequestError && error.failure === 'identity_required')
  await assert.rejects(client.human('discover', body, person({ ...identity, tokenVersion: null })),
    (error: unknown) => error instanceof RememberRequestError && error.failure === 'identity_required')
  assert.equal(sent.length, 1)
})

test('the deploy\'s pairing check reports off, misconfigured, paired or the failure, and never throws on a refusal', async () => {
  const answer = (status: number, body: unknown): typeof fetch => async () => Response.json(body, { status })
  assert.deepEqual(await checkRememberPairing({}), { state: 'off' })
  const misconfigured = await checkRememberPairing({ NESSIE_REMEMBER_URL: complete.NESSIE_REMEMBER_URL })
  assert.equal(misconfigured.state, 'misconfigured')
  assert.match(misconfigured.state === 'misconfigured' ? misconfigured.detail : '', /^NESSIE_API_PUBLIC_URL /u)
  assert.deepEqual(await checkRememberPairing(complete, answer(200, { data: { acknowledged: true }, status: 'success' }) as never),
    { service: 'https://remember.test', state: 'paired' })
  assert.deepEqual(await checkRememberPairing(complete, answer(503, { error: { code: 'learning_setup_required' } }) as never),
    { detail: 'learning_setup_required', service: 'https://remember.test', state: 'not_paired' })
  assert.deepEqual(await checkRememberPairing(complete, answer(403, { error: { code: 'learning_source_denied' } }) as never),
    { detail: 'learning_source_denied', service: 'https://remember.test', state: 'refused' })
  assert.deepEqual(await checkRememberPairing(complete, (async () => { throw new Error('down') }) as never),
    { detail: 'memory_service_unreachable', service: 'https://remember.test', state: 'unavailable' })
})

test('the pairing check asks as Nessie itself, and every answer names what is wrong', async () => {
  const connection = loadRememberConnection(complete)!
  let answer: () => Response | Promise<Response> = () => Response.json({ data: { acknowledged: true }, status: 'success' })
  const client = createRememberClient({ connection, fetch: async (url, init) => {
    assert.equal(url, 'https://remember.test/v1/learning/health')
    const claims = verifyLearningToken(connection.key, new Headers(init.headers).get('x-nessie-memory-context'), {
      audience: connection.origin, issuer: connection.nessieIssuer, maxLifetimeSeconds: 60, type: LearningTokenTypes.context,
    })
    const binding = claims.binding as Record<string, unknown>
    assert.deepEqual([claims.sub, binding.subject, binding.operation, binding.runId],
      [MEMORY_PAIRING_PROBE, MEMORY_PAIRING_PROBE, 'memory.read', null])
    assert.match(String(binding.grantId), /^probe\.[0-9a-f-]{36}$/u)
    return answer()
  } })
  await client.probe()
  const refused = (status: number, code: string) => () => Response.json({ error: { code }, status: 'forbidden' }, { status })
  const failure = async () => client.probe().then(() => null, (error: RememberRequestError) => error.failure)
  for (const [response, expected] of [
    [refused(503, 'learning_setup_required'), 'not_paired'],
    [refused(403, 'learning_authority_denied'), 'not_paired'],
    [refused(403, 'learning_maintenance_denied'), 'not_paired'],
    [refused(403, 'learning_source_denied'), 'refused'],
    [refused(503, 'learning_authority_unavailable'), 'unavailable'],
    [() => { throw new Error('unreachable') }, 'unavailable'],
  ] as const) {
    answer = response
    assert.equal(await failure(), expected)
  }
})
