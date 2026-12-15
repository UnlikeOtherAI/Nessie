import assert from 'node:assert/strict'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { captureHumanAuthorityReference, consumeActorHumanAuthority,
  type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { prepareCapturedExecutorBindingAuthority } from '../src/executor-binding-authority.js'

const id = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'creating-binding',
    uoaIdentity: { subject: 'original', organizationId: 'org', teamId: 'team', tokenVersion: 1,
      assuranceCredentialId: id } } })

test('computer bindings prepare only one original creating proof and refuse missing or mixed sources', async () => {
  let current: 'allowed' | 'denied' | 'unavailable' = 'allowed'
  let prepared = 0
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 30_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, userId: id, organizationRole: 'member', teamIds: [id], teamRoles: {} } }
  const admission = Object.assign(async () => allowed, { prepare: async (scope: { uoaIdentity?: unknown }) => {
    prepared++
    assert.deepEqual(scope.uoaIdentity, source.actionContext.uoaIdentity)
    return current === 'allowed' ? { decision: allowed, receipt: {} as HumanAuthorityReceipt }
      : { decision: current === 'denied' ? { status: current, interactionRequired: true } : { status: current } }
  }, consume: async () => current === 'allowed' ? allowed : { status: 'denied' as const, interactionRequired: true },
  }) as HumanAuthorityAdmission
  const binding = { actorUserId: id, humanAuthority: captureHumanAuthorityReference(source) }
  const scope = { organizationId: id, teamId: id }
  const result = await prepareCapturedExecutorBindingAuthority([binding, binding], scope, admission)
  assert.equal(result.status, 'allowed')
  if (result.status !== 'allowed') throw new Error('expected original admission')
  assert.equal((await consumeActorHumanAuthority({} as never, result.actorContext)).status, 'allowed')
  current = 'denied'
  assert.equal((await consumeActorHumanAuthority({} as never, result.actorContext)).status, 'denied')
  for (const state of ['denied', 'unavailable'] as const) {
    current = state
    assert.equal((await prepareCapturedExecutorBindingAuthority([binding], scope, admission)).status, state)
  }
  const count = prepared
  const replacement = structuredClone(source)
  replacement.actionContext.uoaIdentity!.assuranceCredentialId = other
  for (const bindings of [[], [{ ...binding, humanAuthority: null }],
    [binding, { ...binding, humanAuthority: captureHumanAuthorityReference(replacement) }]]) {
    assert.equal((await prepareCapturedExecutorBindingAuthority(bindings, scope, admission)).status, 'denied')
  }
  for (const altered of [{ ...scope, teamId: other }, { ...scope, organizationId: other }]) {
    assert.equal((await prepareCapturedExecutorBindingAuthority([binding], altered, admission)).status, 'denied')
  }
  assert.equal(prepared, count)
})
