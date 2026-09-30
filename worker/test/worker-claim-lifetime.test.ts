import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  createTeamScopeAdmitter, currentAdmittedTeamScope, TeamScopeError,
  withAdmittedTeamScope, withRefreshedTeamScope, withoutAdmittedTeamScope,
  type TeamScopeAdmission,
} from '@nessie/db'
import {
  assertOutsideWorkerTransaction, inWorkerContentTransaction, lazyWorkerClaimOperation,
  runWithFreshWorkerClaim, withWorkerClaim, type FreshClaimAuthority,
} from '../src/authority/claim-context.js'
import { bindToolDispatchToWorkerClaims } from '../src/authority/tool-dispatch.js'
import { bindServiceToWorkerClaims } from '../src/authority/claim-services.js'

const harness = async () => {
  const teamId = randomUUID()
  let version = '3'
  let verified = 0
  let allowed = true
  const original: Omit<TeamScopeAdmission, 'expiresAt'> = {
    organizationId: randomUUID(), teamId, principalId: randomUUID(), principalKind: 'user',
    authorityKind: 'job_claim', authorityRef: randomUUID(), authorityFence: 'fixed-receipt-fence',
    subjectVersion: version, externalOrganizationId: 'uoa-org', externalTeamId: 'uoa-team',
  }
  const proof = Object.freeze({ token: randomUUID() })
  const admitter = createTeamScopeAdmitter({ verify: async (input) => {
    assert.equal(input, proof)
    assert.equal(currentAdmittedTeamScope(), undefined, 'The authority runs outside content ALS')
    if (!allowed) throw new TeamScopeError('Revoked original claim')
    verified += 1
    return { ...original, subjectVersion: version, expiresAt: Date.now() + 30_000 }
  } })
  const scope = await admitter.admit(proof)
  const authority: FreshClaimAuthority = {
    runWithFreshClaimAuthority: (body) => withRefreshedTeamScope(scope, () => body()),
  }
  return { authority, scope, teamId, verified: () => verified,
    revoke: () => { allowed = false }, replace: () => { version = '4' } }
}

test('worker standalone operations refresh the original proof, preserving one fixed team', async () => {
  const h = await harness()
  await withAdmittedTeamScope(h.scope, () => withWorkerClaim(h.authority, async () => {
    for (let i = 0; i < 3; i += 1) await runWithFreshWorkerClaim(async () => {
      assert.equal(currentAdmittedTeamScope()?.teamId, h.teamId)
    })
  }))
  assert.equal(h.verified(), 4)
  await assert.rejects(runWithFreshWorkerClaim(async () => undefined), TeamScopeError)
})

test('revoked and replacement proofs refuse the continuation before side effects', async () => {
  for (const action of ['revoke', 'replace'] as const) {
    const h = await harness()
    let effects = 0
    await withWorkerClaim(h.authority, async () => {
      await runWithFreshWorkerClaim(async () => undefined)
      h[action]()
      await assert.rejects(runWithFreshWorkerClaim(async () => { effects += 1 }), TeamScopeError)
    })
    assert.equal(effects, 0)
  }
})

test('lazy queries cannot execute under another claim or after their claim retires', async () => {
  const h = await harness()
  let escaped: Promise<string> | undefined
  await withWorkerClaim(h.authority, async () => {
    escaped = lazyWorkerClaimOperation(async () => 'private')
    assert.equal(h.verified(), 1, 'Creation alone performs no verification or query')
  })
  await assert.rejects(async () => escaped, TeamScopeError)
  await withWorkerClaim(h.authority, async () => {
    await assert.rejects(async () => escaped, TeamScopeError)
  })
})

test('one callback transaction keeps its admission and cannot send provider work', async () => {
  const h = await harness()
  await withWorkerClaim(h.authority, () => runWithFreshWorkerClaim(() => inWorkerContentTransaction(async () => {
    const entered = currentAdmittedTeamScope()
    await runWithFreshWorkerClaim(async () => assert.equal(currentAdmittedTeamScope(), entered))
    assert.throws(assertOutsideWorkerTransaction, TeamScopeError)
    assert.equal(h.verified(), 2, 'Only transaction entry renews the admission')
    await assert.rejects(withoutAdmittedTeamScope(() => runWithFreshWorkerClaim(async () => undefined)), TeamScopeError)
  })))
})

test('service results and stream chunks are rechecked after awaited provider work', async () => {
  const h = await harness()
  let closed = false
  const service = bindServiceToWorkerClaims({
    request: async () => { h.revoke(); return 'private-provider-result' },
    stream: async function* () { yield 'first'; h.revoke(); yield 'forbidden' },
    close: () => { closed = true },
  }, { lifecycleMethods: ['close'], network: true, streamMethods: ['stream'] })
  await withWorkerClaim(h.authority, async () => assert.rejects(service.request(), TeamScopeError))
  service.close()
  assert.equal(closed, true, 'Lifecycle keeps its synchronous contract')
  const second = await harness()
  const stream = bindServiceToWorkerClaims({
    stream: async function* () { yield 'first'; second.revoke(); yield 'forbidden' },
  }, { streamMethods: ['stream'], network: true })
  await withWorkerClaim(second.authority, async () => {
    const iterator = stream.stream()
    assert.equal((await iterator.next()).value, 'first')
    await assert.rejects(iterator.next(), TeamScopeError)
  })
})

test('an inherited timer cannot use a retired worker frame', async () => {
  const h = await harness()
  let continueTimer: (() => Promise<void>) | undefined
  await withWorkerClaim(h.authority, async () => {
    continueTimer = () => runWithFreshWorkerClaim(async () => undefined)
  })
  await assert.rejects(continueTimer!(), TeamScopeError)
})


test('a prepared tool cannot dispatch after its original authorizer is revoked', async () => {
  const h = await harness()
  let dispatched = 0
  const result = { inputSummary: 'prepared', output: 'private-result', success: true }
  const tools = bindToolDispatchToWorkerClaims({
    executeTool: async () => { dispatched += 1; return result },
    prepareTool: async () => ({ kind: 'execute', execute: async () => { dispatched += 1; return result } }),
  })
  await withWorkerClaim(h.authority, async () => {
    const prepared = await tools.prepareTool!('mailbox_send', {}, 'original-call')
    assert.equal(prepared.kind, 'execute')
    h.revoke()
    if (prepared.kind === 'execute') await assert.rejects(prepared.execute(), TeamScopeError)
    await assert.rejects(tools.executeTool('mailbox_send', {}, 'later-call'), TeamScopeError)
  })
  assert.equal(dispatched, 0)
})

test('a tool result produced after original authority changes cannot enter the next model turn', async () => {
  const h = await harness()
  const tools = bindToolDispatchToWorkerClaims({
    executeTool: async () => { h.replace(); return { inputSummary: 'read', output: 'private-result', success: true } },
  })
  await withWorkerClaim(h.authority, () => assert.rejects(tools.executeTool('clients_read', {}, 'call'), TeamScopeError))
})
