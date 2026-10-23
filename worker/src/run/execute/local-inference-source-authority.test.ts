import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareRunLocalInferenceSource, deferUnavailablePersonalAuthority } from './local-inference-source-authority.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const fixture = () => {
  const organizationId = randomUUID(), teamId = randomUUID(), ownerUserId = randomUUID()
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: ownerUserId },
    tenant: { organizationId, teamId }, actionContext: { requestId: 'original-run', uoaIdentity: {
      subject: randomUUID(), organizationId: 'original-org', teamId: 'original-team', tokenVersion: 2,
      assuranceCredentialId: randomUUID(),
    } } })
  const context = { channel: { organizationId }, originalHumanActor: actor } as RunContext
  const deps = { prisma: new Proxy({}, { get() {
    throw new Error('Database must not authorize missing run proof')
  } }) } as ExecutionDependencies
  const input = { bindingId: randomUUID(), ownerUserId, teamId, policyVersion: 1, editorWasBound: true }
  return { deps, context, input }
}

test('a bound legacy run cannot borrow the host or selecting editor proof', async () => {
  const f = fixture()
  delete f.context.originalHumanActor
  await assert.rejects(prepareRunLocalInferenceSource(f.deps, f.context, f.input), /PERSONAL_RUN_PROOF_REQUIRED/u)
})

test('a captured run proof requires its own app admission factory', async () => {
  const f = fixture()
  await assert.rejects(prepareRunLocalInferenceSource(f.deps, f.context, f.input), /AUTHORITY_UNAVAILABLE/u)
})

test('a different original requester or selected team is rejected before source reads', async () => {
  for (const field of ['ownerUserId', 'teamId'] as const) {
    const f = fixture()
    await assert.rejects(prepareRunLocalInferenceSource(f.deps, f.context,
      { ...f.input, [field]: randomUUID() }), /PERSONAL_RUN_ORIGIN_MISMATCH/u)
  }
})

test('a bound run with a bare subject cannot borrow the editor proof', async () => {
  const f = fixture()
  delete f.context.originalHumanActor!.actionContext.uoaIdentity
  await assert.rejects(prepareRunLocalInferenceSource(f.deps, f.context, f.input), /PERSONAL_RUN_PROOF_REQUIRED/u)
})

test('an upstream authority outage defers the original work instead of asking for source repair', () => {
  assert.throws(() => deferUnavailablePersonalAuthority(new Error('CHATGPT_AUTHORITY_UNAVAILABLE')),
    (error: unknown) => error instanceof Error && 'authorityStatus' in error && error.authorityStatus === 'unavailable')
  assert.doesNotThrow(() => deferUnavailablePersonalAuthority(new Error('CHATGPT_EDITOR_PROOF_REQUIRED')))
})
