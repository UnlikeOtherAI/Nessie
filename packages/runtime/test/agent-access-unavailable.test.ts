import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { AgentAccessUnavailableError, isAgentAccessibleToActor,
  resolveAgentReadEntitlements } from '../src/agent-access.js'
import { prepareActorHumanAuthority } from '../src/actor-human-authority.js'
import type {
  HumanAuthorityAdmission, HumanAuthorityDecision, HumanAuthorityReceipt,
} from '../src/uoa-human-admission.js'

/**
 * Agents vanished from Channels and Settings › Agents right after loading on a
 * slow connection. The list read needs no live UOA call, but every per-agent
 * read (status, documents, conversation summaries…) asks this predicate, and
 * it used to answer `false` — "agent not found" — whenever UOA could not be
 * reached. The admin's read cache treats a 404 on any `['agents', …]` read as
 * a revocation of the whole family, so one failed status read blanked the
 * list the person was looking at. Unavailable must stay unavailable.
 */

const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const privateKeyPem = pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString()

const UOA_ENV = {
  // `.invalid` never resolves: the read fails in transport, exactly as a
  // dropped or timed-out connection to UOA does.
  UOA_BASE_URL: 'https://uoa.agent-access.invalid',
  UOA_CLIENT_SECRET: 'secret',
  UOA_CONFIG_JWT_KID: 'kid-1',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.example.test/config',
  UOA_DOMAIN: 'nessie.example.test',
}

const uoaIdentity = { organizationId: 'uoa-org', subject: 'subject-1', teamId: 'uoa-team-a', tokenVersion: 4 }

const actorContext = {
  actionContext: { requestId: 'request-1', uoaIdentity },
  actor: { actorId: 'user-1', actorType: 'user', roles: ['member'] },
  tenant: { organizationId: 'local-org', teamId: 'team-a' },
} as never

const id = '00000000-0000-4000-8000-000000000001'
const admittedContext = AuthorizedActionContextSchema.parse({
  actionContext: { requestId: 'request-2', uoaIdentity: { ...uoaIdentity, assuranceCredentialId: id } },
  actor: { actorId: id, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: id, teamId: id },
})

/** An actor carrying original admitted authority whose live recheck answers `current`. */
const preparedActor = async (current: HumanAuthorityDecision) => {
  const receipt = Object.freeze({}) as HumanAuthorityReceipt
  const admitted = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, organizationRole: 'member', teamIds: [id],
    teamRoles: { 'uoa-team-a': 'member' }, userId: id,
  } }
  const admission = Object.assign(async () => admitted, {
    prepare: async () => ({ decision: admitted, receipt }),
    consume: async (_db: unknown, _scope: unknown, original: HumanAuthorityReceipt) => {
      assert.equal(original, receipt)
      return current
    },
  }) as HumanAuthorityAdmission
  const prepared = await prepareActorHumanAuthority(admission, admittedContext)
  assert.ok(prepared.actorContext)
  return prepared.actorContext
}

test('a UOA outage is neither a yes nor a no for an agent read', async (t) => {
  const previous = Object.fromEntries(Object.keys(UOA_ENV).map((key) => [key, process.env[key]]))
  Object.assign(process.env, UOA_ENV)
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  let agentQueries = 0
  const prisma = {
    agent: { count: async () => { agentQueries += 1; return 1 } },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    user: { findUnique: async () => ({ uoaSub: 'subject-1' }) },
  } as never

  await assert.rejects(
    resolveAgentReadEntitlements(prisma, { organizationId: 'local-org', userId: 'user-1', uoaIdentity }),
    (error) => error instanceof AgentAccessUnavailableError,
  )
  assert.equal(agentQueries, 0, 'nothing is decided from the database without a live answer')
})

test('an admitted actor whose live recheck is unavailable stays unavailable', async () => {
  let agentQueries = 0
  const prisma = { agent: { count: async () => { agentQueries += 1; return 1 } } } as never
  const actor = await preparedActor({ status: 'unavailable' })
  await assert.rejects(isAgentAccessibleToActor(prisma, actor, id),
    error => error instanceof AgentAccessUnavailableError)
  assert.equal(agentQueries, 0, 'no agent lookup is decided without a current authority answer')
})

test('identity fields without original custody cannot decide an agent read', async () => {
  await assert.rejects(isAgentAccessibleToActor({} as never, actorContext, 'agent-1'),
    error => error instanceof AgentAccessUnavailableError)
  const actor = await preparedActor({ status: 'unavailable' })
  await assert.rejects(isAgentAccessibleToActor({} as never, JSON.parse(JSON.stringify(actor)), id),
    error => error instanceof AgentAccessUnavailableError, 'serialized transport claims carry no custody')
})

test('an authoritative refusal still answers false', async () => {
  const result = await isAgentAccessibleToActor({
    agent: { count: async () => { assert.fail('a refused read never queries agents') } },
  } as never, actorContext, 'agent-1', { kind: 'denied' })
  assert.equal(result, false)
  const actor = await preparedActor({ status: 'denied', interactionRequired: true })
  assert.equal(await isAgentAccessibleToActor({
    agent: { count: async () => { assert.fail('a refused reader must not query agents') } },
  } as never, actor, id), false)
})

test('a source actor answers a conversation read only for the reader it names', async () => {
  const actor = await preparedActor({ status: 'unavailable' })
  assert.deepEqual(await resolveAgentReadEntitlements({} as never, {
    organizationId: id, userId: 'someone-else', sourceActor: actor,
  }), { kind: 'denied' })
  await assert.rejects(resolveAgentReadEntitlements({} as never, {
    organizationId: id, userId: id, teamId: id, sourceActor: actor,
  }), error => error instanceof AgentAccessUnavailableError)
})
