import assert from 'node:assert/strict'
import { LedgerScopeResultSchema } from '@nessie/schemas'
import { createDeepWaterRunBinder } from '../../src/run/deepwater-run-binder.js'
import { withBinderFixture } from './deep-water-run-binder-fixture.js'
import { researchId, wireScope } from './deep-water-watch-fixture.js'

for (const tool of ['research_scope_reply', 'research_scope_launch', 'research_cancel']) {
  for (const revoked of [false, true]) {
    withBinderFixture(`${tool} independently consumes creator custody with an admitted successor (${revoked})`, async f => {
      const run = await f.insert('agent'), id = researchId()
      await f.attach(run.id, LedgerScopeResultSchema.parse(wireScope({ id, revision: 1 })))
      const before = await f.prisma.productIntegrationRun.findUniqueOrThrow({ where: { id: run.id } })
      if (revoked) await f.prisma.uoaAssuranceCredential.update({
        where: { id: f.sourceActor.actionContext.uoaIdentity!.assuranceCredentialId! },
        data: { revokedAt: new Date() },
      })
      const successor = await f.successorActor()
      const binder = createDeepWaterRunBinder({ ...f.context, sourceActor: successor,
        uoaIdentity: successor.actionContext.uoaIdentity })
      f.sink.add({ scopeType: 'user', scopeId: f.ids.requester })
      f.answer(tool === 'research_scope_reply' ? wireScope({ id, revision: 2 })
        : tool === 'research_scope_launch' ? { id, job_id: id, status: 'running' } : { id, status: 'cancelled' })
      const result = await binder.dispatch(tool, 'call_mutate', {
        id, revision: 1, message: 'Doplň prosím náklady', pillars: ['Costs'],
      }, f.send)
      assert.equal(result.transportInvoked, !revoked)
      assert.equal(result.result.success, !revoked)
      assert.equal(f.sent.length, revoked ? 0 : 1)
      const after = await f.prisma.productIntegrationRun.findUniqueOrThrow({ where: { id: run.id } })
      assert.deepEqual(after.authorityActorContext, before.authorityActorContext)
      assert.deepEqual(after.uoaIdentity, before.uoaIdentity)
      if (revoked) assert.deepEqual(after, before, 'denied mutation must not accumulate sources or rewrite the run')
    }, true)
  }
}

withBinderFixture('replayed bound start cannot union sources or dispatch using a successor login', async f => {
  const run = await f.insert('agent', { toolCallId: 'call_replay' })
  const before = await f.prisma.productIntegrationRun.findUniqueOrThrow({ where: { id: run.id } })
  await f.prisma.uoaAssuranceCredential.update({
    where: { id: f.sourceActor.actionContext.uoaIdentity!.assuranceCredentialId! }, data: { revokedAt: new Date() },
  })
  const successor = await f.successorActor()
  const binder = createDeepWaterRunBinder({ ...f.context, sourceActor: successor,
    uoaIdentity: successor.actionContext.uoaIdentity })
  f.sink.add({ scopeType: 'user', scopeId: f.ids.requester })
  const result = await binder.dispatch('research_scope_start', 'call_replay', {
    topic: 'Heat pumps in older houses', settings: { depth: 'light' },
  }, f.send)
  assert.equal(result.transportInvoked, false)
  assert.equal(f.sent.length, 0)
  assert.deepEqual(await f.prisma.productIntegrationRun.findUniqueOrThrow({ where: { id: run.id } }), before)
}, true)

withBinderFixture('launch checks existing source access before adding edited launch sources', async f => {
  const run = await f.insert('agent'), id = researchId()
  await f.attach(run.id, LedgerScopeResultSchema.parse(wireScope({ id, revision: 1 })))
  await f.prisma.productIntegrationRun.update({ where: { id: run.id }, data: {
    sourceScopes: [{ scopeType: 'user', scopeId: '00000000-0000-0000-0000-000000000001' }],
  } })
  const before = await f.prisma.productIntegrationRun.findUniqueOrThrow({ where: { id: run.id } })
  f.sink.add({ scopeType: 'user', scopeId: f.ids.requester })
  const result = await f.binder.dispatch('research_scope_launch', 'call_sources', {
    id, revision: 1, pillars: ['Costs'],
  }, f.send)
  assert.equal(result.transportInvoked, false)
  assert.equal(f.sent.length, 0)
  assert.deepEqual(await f.prisma.productIntegrationRun.findUniqueOrThrow({ where: { id: run.id } }), before)
})
