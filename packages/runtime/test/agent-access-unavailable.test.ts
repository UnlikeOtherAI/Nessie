import assert from 'node:assert/strict'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { AgentAccessUnavailableError, isAgentAccessibleToActor } from '../src/agent-access.js'
import { prepareActorHumanAuthority } from '../src/actor-human-authority.js'
import type {
  HumanAuthorityAdmission, HumanAuthorityDecision, HumanAuthorityReceipt,
} from '../src/uoa-human-admission.js'

const id = '00000000-0000-4000-8000-000000000001'
const actorContext = AuthorizedActionContextSchema.parse({
  actionContext: { requestId: 'request-1', uoaIdentity: {
    organizationId: 'uoa-org', subject: 'subject-1', teamId: 'uoa-team-a', tokenVersion: 4,
    assuranceCredentialId: id,
  } },
  actor: { actorId: id, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: id, teamId: id },
})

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
  const prepared = await prepareActorHumanAuthority(admission, actorContext)
  assert.ok(prepared.actorContext)
  return prepared.actorContext
}

// A 404 revokes the client's agent cache. Lost live authority must remain
// unavailable; it must not hide the whole list or fall back to transport claims.
test('a UOA outage is neither a yes nor a no for an admitted agent read', async () => {
  let agentQueries = 0
  const prisma = { agent: { count: async () => { agentQueries += 1; return 1 } } } as never
  const actor = await preparedActor({ status: 'unavailable' })
  await assert.rejects(isAgentAccessibleToActor(prisma, actor, id),
    error => error instanceof AgentAccessUnavailableError)
  assert.equal(agentQueries, 0, 'no agent lookup is decided without a current authority answer')
})

test('an authoritative refusal still answers false', async () => {
  const actor = await preparedActor({ status: 'denied', interactionRequired: true })
  assert.equal(await isAgentAccessibleToActor({
    agent: { count: async () => { assert.fail('a refused reader must not query agents') } },
  } as never, actor, id), false)
})

test('serialized transport claims cannot replace the original admitted actor', async () => {
  const actor = await preparedActor({ status: 'unavailable' })
  assert.equal(await isAgentAccessibleToActor({
    agent: { count: async () => { assert.fail('transport claims must not query agents') } },
  } as never, JSON.parse(JSON.stringify(actor)), id), false)
})
