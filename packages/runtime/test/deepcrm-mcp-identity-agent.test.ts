import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  createDeepCrmMcpIdentityServiceFromEnv,
  deepCrmArgumentsSha256,
  resolveDeepCrmPerson,
  type DeepCrmAgentToolCall,
  type DeepCrmListCall,
} from '../src/deepcrm-mcp-identity.js'
import { claimsOf, env as signerEnv, verifyNessieSignature } from './deepsignal-mcp-identity-fixture.js'

/**
 * Who a DeepCRM call acts for, and what an agent's call and a listing sign
 * (docs/plans/2026-09-28-deepcrm-agent-tools/identity-and-forwarding.md).
 */

const appKey = `dck_${'k'.repeat(43)}`
const NOW_MS = 2_000_000_000_000
const NOW_SECONDS = NOW_MS / 1000
const TEAM = { externalOrgId: 'uoa-org', externalTeamId: 'uoa-crm-team' }
const PERSON = '00000000-0000-4000-8000-000000000009'
const OTHER = '00000000-0000-4000-8000-00000000000a'
const AGENT = '00000000-0000-4000-8000-000000000008'

const identity = (overrides: Partial<NonNullable<AuthorizedActionContext['actionContext']['uoaIdentity']>> = {}) => ({
  subject: 'uoa-user', organizationId: 'uoa-org', teamId: 'uoa-crm-team', tokenVersion: 7,
  assuranceCredentialId: '00000000-0000-4000-8000-00000000000b', ...overrides,
})

const context = (input: {
  actor: 'user' | 'agent' | 'service'
  actorId?: string
  effectiveUserId?: string
  uoaIdentity?: ReturnType<typeof identity> | null
}): AuthorizedActionContext => ({
  actor: { actorType: input.actor, actorId: input.actorId ?? (input.actor === 'agent' ? AGENT : PERSON) },
  tenant: { organizationId: '00000000-0000-4000-8000-000000000001' },
  actionContext: {
    requestId: 'request-1',
    ...(input.effectiveUserId ? { effectiveUserId: input.effectiveUserId } : {}),
    ...(input.uoaIdentity === null ? {} : { uoaIdentity: input.uoaIdentity ?? identity() }),
  },
}) as AuthorizedActionContext

test('resolveDeepCrmPerson: a person acting as themselves is the person', () => {
  assert.deepEqual(resolveDeepCrmPerson(context({ actor: 'user' }), TEAM), {
    person: { userId: PERSON, identity: identity() },
  })
  // An effective user naming the actor themselves is the same person.
  assert.ok('person' in resolveDeepCrmPerson(context({ actor: 'user', effectiveUserId: PERSON }), TEAM))
})

test('resolveDeepCrmPerson: a user actor acting for someone else is a mismatch', () => {
  // A Personal Assistant presence answering a non-principal: the identity is
  // the poster's, the run acts as the principal.
  assert.deepEqual(
    resolveDeepCrmPerson(context({ actor: 'user', effectiveUserId: OTHER }), TEAM),
    { refusal: 'person_mismatch' },
  )
})

test('resolveDeepCrmPerson: an agent with a captured origin acts for that person', () => {
  assert.deepEqual(
    resolveDeepCrmPerson(context({ actor: 'agent', effectiveUserId: PERSON }), TEAM),
    { person: { userId: PERSON, identity: identity() } },
  )
})

test('resolveDeepCrmPerson: an agent with no person has none, whatever identity rides along', () => {
  // Ticket work, document review, an event fire: no effective user.
  assert.deepEqual(resolveDeepCrmPerson(context({ actor: 'agent' }), TEAM), { refusal: 'no_person' })
  assert.deepEqual(resolveDeepCrmPerson(context({ actor: 'agent', uoaIdentity: null }), TEAM), { refusal: 'no_person' })
  assert.deepEqual(resolveDeepCrmPerson(context({ actor: 'service' }), TEAM), { refusal: 'no_person' })
})

test('resolveDeepCrmPerson: a person without a usable UOA identity is not signed in', () => {
  assert.deepEqual(resolveDeepCrmPerson(context({ actor: 'user', uoaIdentity: null }), TEAM), { refusal: 'not_signed_in' })
  assert.deepEqual(
    resolveDeepCrmPerson(context({ actor: 'user', uoaIdentity: identity({ tokenVersion: null }) }), TEAM),
    { refusal: 'not_signed_in' },
  )
  assert.deepEqual(
    resolveDeepCrmPerson(context({ actor: 'agent', effectiveUserId: PERSON, uoaIdentity: null }), TEAM),
    { refusal: 'not_signed_in' },
  )
})

test('resolveDeepCrmPerson: an identity for another UOA organisation or team is the wrong team', () => {
  assert.deepEqual(
    resolveDeepCrmPerson(context({ actor: 'user', uoaIdentity: identity({ teamId: 'other-team' }) }), TEAM),
    { refusal: 'wrong_team' },
  )
  assert.deepEqual(
    resolveDeepCrmPerson(context({ actor: 'agent', effectiveUserId: PERSON, uoaIdentity: identity({ organizationId: 'other-org' }) }), TEAM),
    { refusal: 'wrong_team' },
  )
})

const env = (): NodeJS.ProcessEnv =>
  signerEnv({ DEEPSIGNAL_MCP_APP_KEY: undefined, DEEPCRM_MCP_APP_KEY: appKey })

const delegation = (jti: string, tv = 7): string => {
  const payload = Buffer.from(JSON.stringify({ jti, tv, iat: NOW_SECONDS, exp: NOW_SECONDS + 300 }))
    .toString('base64url')
  return `header.${payload}.signature`
}

const service = () => {
  const exchanges: Array<Record<string, unknown>> = []
  // UOA answers on the credential epoch the subject assertion names.
  const fetchImpl = async (_url: URL, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    exchanges.push(body)
    const tv = Number(claimsOf(String(body.subject_token)).tv)
    return Response.json({ access_token: delegation(`delegation-${exchanges.length}`, tv) })
  }
  const identityService = createDeepCrmMcpIdentityServiceFromEnv(env(), { fetchImpl, now: () => NOW_MS })
  assert.ok(identityService)
  return { exchanges, identityService }
}

const agentCall = (overrides: Partial<DeepCrmAgentToolCall> = {}): DeepCrmAgentToolCall => ({
  identity: { subject: 'uoa-user', tokenVersion: 7 },
  team: TEAM,
  audience: 'https://api.deepcrm.live/mcp',
  tool: 'crm_record_get',
  args: { id: 'rec_1', include_links: true },
  requestId: 'request-1:call-1',
  provenance: { agentId: AGENT, runId: 'run-1', toolCallId: 'call-1' },
  ...overrides,
})

test('an agent\'s call names the agent, its run and tool call, acts for the person, and binds tool and arguments', async () => {
  const { identityService } = service()
  const headers = await identityService.agentToolCallHeaders(agentCall())
  assert.equal(headers['X-UOA-Delegation'], delegation('delegation-1'))
  const token = headers['X-Nessie-Context']
  assert.ok(token && verifyNessieSignature(token))
  const claims = claimsOf(token)
  assert.equal(claims.sub, 'uoa-user')
  assert.equal(claims.aud, 'https://api.deepcrm.live')
  assert.equal(claims.agentId, AGENT)
  assert.equal(claims.runId, 'run-1')
  assert.equal(claims.toolCallId, 'call-1')
  assert.equal(claims.requestId, 'request-1:call-1')
  assert.equal(claims.delegation_jti, 'delegation-1')
  assert.equal(claims.tool, 'crm_record_get')
  // Over the arguments alone, in DeepCRM's canonical form.
  assert.equal(claims.args_sha256, deepCrmArgumentsSha256({ include_links: true, id: 'rec_1' }))
  assert.equal('actor' in claims, false, 'an agent context carries no actor claim')
  assert.ok(Number(claims.exp) - Number(claims.iat) <= 120)
})

test('a listing carries no tool binding; a person\'s is human, an agent\'s names its provenance', async () => {
  const { identityService } = service()
  const list: DeepCrmListCall = {
    identity: { subject: 'uoa-user', tokenVersion: 7 },
    team: TEAM,
    audience: 'https://api.deepcrm.live/mcp',
    requestId: 'sync-1',
  }
  const human = claimsOf(String((await identityService.listCallHeaders({ ...list, actor: 'human' }))['X-Nessie-Context']))
  assert.equal(human.actor, 'human')
  for (const name of ['tool', 'args_sha256', 'agentId', 'runId', 'toolCallId']) assert.equal(name in human, false, name)
  assert.equal(human.delegation_jti, 'delegation-1')

  const provenance = { agentId: AGENT, runId: 'run-1', toolCallId: 'call-9' }
  const agent = claimsOf(String((await identityService.listCallHeaders({ ...list, actor: 'agent', provenance }))['X-Nessie-Context']))
  assert.equal('actor' in agent, false)
  assert.equal(agent.toolCallId, 'call-9')
  for (const name of ['tool', 'args_sha256']) assert.equal(name in agent, false, name)

  await assert.rejects(identityService.listCallHeaders({ ...list, actor: 'agent' }), /names its agent, run and tool call/)
  await assert.rejects(identityService.listCallHeaders({ ...list, actor: 'human', provenance }), /names no agent or run/)
})

test('the delegation cache keeps persons and teams apart and reuses one per person and team', async () => {
  const { exchanges, identityService } = service()
  await identityService.agentToolCallHeaders(agentCall())
  await identityService.agentToolCallHeaders(agentCall({ tool: 'crm_search', args: { query: 'Anna' } }))
  assert.equal(exchanges.length, 1, 'the same person and team reuse the delegation')

  const other = await identityService.agentToolCallHeaders(agentCall({ identity: { subject: 'uoa-approver', tokenVersion: 3 } }))
  assert.equal(exchanges.length, 2, 'another person is another delegation')
  assert.equal(claimsOf(String(other['X-Nessie-Context'])).sub, 'uoa-approver')
  assert.equal(claimsOf(String(exchanges[1]?.subject_token)).sub, 'uoa-approver')

  await identityService.agentToolCallHeaders(agentCall({ team: { externalOrgId: 'uoa-org', externalTeamId: 'other-team' } }))
  assert.equal(exchanges.length, 3, 'another team is another delegation')

  // A listing for the first person and team shares their delegation.
  await identityService.listCallHeaders({
    identity: { subject: 'uoa-user', tokenVersion: 7 }, team: TEAM,
    audience: 'https://api.deepcrm.live', requestId: 'sync-2', actor: 'human',
  })
  assert.equal(exchanges.length, 3)
})
