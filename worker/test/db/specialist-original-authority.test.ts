import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { captureHumanAuthorityReference, type HumanAuthorityAdmission } from '@nessie/runtime'
import { specialistAuthorityFixture } from '../../../packages/team-admin/test/specialist-authority-fixture.js'
import { prepareDelegationAuthority, consumeDelegationAuthority } from '../../src/run/delegation/specialist-authority.js'
import { revalidateSpecialist } from '../../src/run/delegation/dispatch.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
async function seed(t: Parameters<typeof specialistAuthorityFixture>[0]) {
  const f = await specialistAuthorityFixture(t), editorProof = await f.identity(), requesterProof = await f.identity()
  const row = await f.prisma.agentSpecialist.create({ data: { organizationId: f.org.id,
    coordinatorAgentId: f.coordinator.id, specialistAgentId: f.target.id, createdByUserId: f.user.id,
    targetOwnerUserId: f.user.id, enlistmentActorContext: captureHumanAuthorityReference(f.actor(editorProof)),
    purpose: 'Review source' } })
  const channel = await f.prisma.channel.create({ data: { organizationId: f.org.id, projectId: f.project.id,
    teamId: f.team.id, slug: randomUUID(), label: 'Work', visibility: 'public' } })
  const thread = await f.prisma.thread.create({ data: { channelId: channel.id } })
  const run = await f.prisma.run.create({ data: { agentId: f.coordinator.id, threadId: thread.id, status: 'running' } })
  const record = await f.prisma.agentDelegation.create({ data: { organizationId: f.org.id, rootRunId: run.id,
    parentRunId: run.id, coordinatorAgentId: f.coordinator.id, targetAgentId: f.target.id, requestingUserId: f.user.id,
    relationshipId: row.id, kind: 'specialist', correlationKey: randomUUID(), depth: 1, brief: 'Review source',
    actorContext: captureHumanAuthorityReference(f.actor(requesterProof)), returnThreadId: thread.id } })
  f.queuedKeys.push(`specialist-assignment:${record.id}`)
  return { ...f, record, requesterProof, editorProof }
}

dbTest('queued specialist binds original requester and editor receipts under locks without HTTP or mirrors', async t => {
  const f = await seed(t)
  const prepared = await prepareDelegationAuthority(f.prisma, f.record, f.admission)
  const before = f.requests()
  await f.tx(tx => revalidateSpecialist(tx as PrismaClient, f.record, { prepared }))
  assert.equal(f.requests(), before)
  await assert.rejects(f.tx(tx => consumeDelegationAuthority(tx, { ...f.record, parentRunId: randomUUID() }, prepared)))
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.editorProof.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(f.tx(tx => revalidateSpecialist(tx as PrismaClient, f.record, { prepared })))
  await assert.rejects(prepareDelegationAuthority(f.prisma, f.record, f.makeAdmission()))
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
})

dbTest('an authority outage holds the original queued assignment for a later successful sweep', async t => {
  const f = await seed(t)
  f.outage()
  await sweepAgentDelegations(f.prisma, 32, f.makeAdmission())
  const held = await f.prisma.agentDelegation.findUniqueOrThrow({ where: { id: f.record.id } })
  assert.equal(held.status, 'queued')
  assert.equal(held.targetRunId, null)
  assert.deepEqual(held.actorContext, f.record.actorContext)
  f.outage(false)
  await sweepAgentDelegations(f.prisma, 32, f.makeAdmission())
  const recovered = await f.prisma.agentDelegation.findUniqueOrThrow({ where: { id: f.record.id } })
  assert.equal(recovered.status, 'working')
  assert.ok(recovered.targetRunId)
  assert.deepEqual(recovered.actorContext, f.record.actorContext)
})

dbTest('held assignments rotate past a full sweep batch without starving another tenant', async t => {
  const held = await seed(t), healthy = await seed(t)
  const ids = [held.record.id]
  for (let index = 1; index < 32; index += 1) {
    const record = await held.prisma.agentDelegation.create({ data: {
      organizationId: held.org.id, rootRunId: held.record.rootRunId, parentRunId: held.record.parentRunId,
      coordinatorAgentId: held.record.coordinatorAgentId, targetAgentId: held.record.targetAgentId,
      requestingUserId: held.user.id, relationshipId: held.record.relationshipId,
      kind: 'specialist', correlationKey: randomUUID(), depth: 1, brief: 'Review source',
      actorContext: held.record.actorContext!, returnThreadId: held.record.returnThreadId,
    } })
    ids.push(record.id)
    held.queuedKeys.push(`specialist-assignment:${record.id}`)
  }
  await held.prisma.agentDelegation.updateMany({ where: { id: { in: ids } },
    data: { updatedAt: new Date('2020-01-01') } })
  await healthy.prisma.agentDelegation.update({ where: { id: healthy.record.id },
    data: { updatedAt: new Date('2020-01-02') } })
  const admissionFor = (organizationId: string) => organizationId === held.org.id ? heldAdmission : healthy.admission
  let heldAdmission = held.makeAdmission()
  const prepare: HumanAuthorityAdmission['prepare'] = (scope, options) =>
    admissionFor(scope.organizationId).prepare(scope, options)
  const consume: HumanAuthorityAdmission['consume'] = (tx, scope, receipt) =>
    admissionFor(scope.organizationId).consume(tx, scope, receipt)
  const admission: HumanAuthorityAdmission = Object.assign(
    ((scope) => admissionFor(scope.organizationId)(scope)) as HumanAuthorityAdmission,
    { prepare, consume })
  held.outage()
  await Promise.all([held.prisma, healthy.prisma].map(prisma => sweepAgentDelegations(prisma, 32, admission)))
  await sweepAgentDelegations(held.prisma, 32, admission)
  const progressed = await healthy.prisma.agentDelegation.findUniqueOrThrow({ where: { id: healthy.record.id } })
  assert.equal(progressed.status, 'working')
  assert.ok(progressed.targetRunId)
  const waiting = await held.prisma.agentDelegation.findMany({ where: { id: { in: ids } } })
  assert.ok(waiting.every(row => row.status === 'queued' && row.targetRunId === null))
  assert.ok(waiting.every(row => row.updatedAt > new Date('2020-01-02')))
  held.outage(false)
  heldAdmission = held.makeAdmission()
  await sweepAgentDelegations(held.prisma, 33, admission)
  const recovered = await held.prisma.agentDelegation.findUniqueOrThrow({ where: { id: held.record.id } })
  assert.equal(recovered.status, 'working')
  assert.deepEqual(recovered.actorContext, held.record.actorContext)
})
