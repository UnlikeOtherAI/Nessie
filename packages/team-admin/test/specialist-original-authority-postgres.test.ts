import type { Prisma, PrismaClient } from '@prisma/client'
import { stopOutcomeJob } from '../src/outcome-job-lifecycle.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { specialistAuthorityFixture as fixture } from './specialist-authority-fixture.js'
import { assertAgentSpecialistInvocation, resolveSpecialistViewer } from '../src/agent-specialist-access.js'
import { upsertAgentSpecialist } from '../src/agent-specialists.js'
import { prepareSpecialistAuthorizer } from '../src/saved-specialist-authority.js'
import { assertOutcomeJobSpecialistInvocation } from '../src/outcome-job-specialists.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('saved specialist editor and current requester consume separate original proofs with no identity mirrors', async t => {
  const f = await fixture(t), editorProof = await f.identity(), requesterProof = await f.identity()
  const editor = await f.carried(editorProof), requester = await f.carried(requesterProof)
  await upsertAgentSpecialist(f.prisma, editor, f.coordinator.id, f.target.id, { purpose: 'Review source', enabled: true })
  const row = await f.prisma.agentSpecialist.findUniqueOrThrow({ where: {
    coordinatorAgentId_specialistAgentId: { coordinatorAgentId: f.coordinator.id, specialistAgentId: f.target.id } } })
  const binding = JSON.stringify([row.id, row.revision, row.enlistmentActorContext])
  const prepared = await prepareSpecialistAuthorizer(f.prisma, row.enlistmentActorContext, binding, f.admission)
  const input = { actorContext: requester, coordinatorAgentId: f.coordinator.id, specialistAgentId: f.target.id }
  const before = f.requests()
  await f.tx(tx => assertAgentSpecialistInvocation(tx, input, { prepared }))
  assert.equal(f.requests(), before)
  await assert.rejects(f.tx(tx => assertAgentSpecialistInvocation(tx, input,
    { prepared, humanAuthority: f.makeAdmission() })), /enlisted/)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: editorProof.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(f.tx(tx => assertAgentSpecialistInvocation(tx, input, { prepared })), /enlisted/)
  await assert.rejects(assertAgentSpecialistInvocation(f.prisma, input, { humanAuthority: f.admission }))
  assert.ok(await resolveSpecialistViewer(f.prisma, requester), 'A healthy replacement cannot renew old consent')
})

dbTest('prepared enlistments bind exact revision and selected team; outage creates no replacement consent', async t => {
  const f = await fixture(t), proof = await f.identity(), actor = await f.carried(proof)
  await upsertAgentSpecialist(f.prisma, actor, f.coordinator.id, f.target.id, { purpose: 'Review source', enabled: true })
  const row = await f.prisma.agentSpecialist.findFirstOrThrow({ where: { organizationId: f.org.id } })
  const prepared = await prepareSpecialistAuthorizer(f.prisma, row.enlistmentActorContext,
    JSON.stringify([row.id, row.revision, row.enlistmentActorContext]), f.admission)
  await f.prisma.agentSpecialist.update({ where: { id: row.id }, data: { revision: { increment: 1 } } })
  await assert.rejects(f.tx(tx => assertAgentSpecialistInvocation(tx, { actorContext: actor,
    coordinatorAgentId: f.coordinator.id, specialistAgentId: f.target.id }, { prepared })), /enlisted/)
  const sibling = { ...actor, tenant: { ...actor.tenant, teamId: randomUUID() as typeof actor.tenant.teamId } }
  await assert.rejects(resolveSpecialistViewer(f.prisma, sibling))
  f.outage()
  await assert.rejects(prepareSpecialistAuthorizer(f.prisma, row.enlistmentActorContext, 'exact-source', f.makeAdmission()),
    /temporarily unavailable/)
})

dbTest('outcome approval source is immutable, legacy bound null cannot adopt a new proof', async t => {
  const f = await fixture(t), proof = await f.identity(), actor = await f.carried(proof)
  const channel = await f.prisma.channel.create({ data: { organizationId: f.org.id, projectId: f.project.id,
    teamId: f.team.id, slug: randomUUID(), label: 'Work', visibility: 'public' } })
  const thread = await f.prisma.thread.create({ data: { channelId: channel.id } })
  const job = await f.prisma.outcomeJob.create({ data: { organizationId: f.org.id, requesterUserId: f.user.id,
    leadAgentId: f.coordinator.id, originThreadId: thread.id, title: 'Review', outcome: 'Cited findings', status: 'working' } })
  const revision = await f.prisma.outcomeJobSetupRevision.create({ data: { outcomeJobId: job.id, revision: 1,
    proposal: {}, approvedAt: new Date(), approvedByUserId: f.user.id } })
  await f.prisma.outcomeJob.update({ where: { id: job.id }, data: { approvedSetupRevisionId: revision.id } })
  await f.prisma.outcomeJobSpecialist.create({ data: { outcomeJobId: job.id, organizationId: f.org.id,
    coordinatorAgentId: f.coordinator.id, specialistAgentId: f.target.id, setupRevisionId: revision.id,
    purpose: 'Review', lifetime: 'job', targetOwnerUserId: f.user.id } })
  await assert.rejects(f.prisma.outcomeJobSetupRevision.update({ where: { id: revision.id },
    data: { approvedActorContext: captureHumanAuthorityReference(actor) } }), /immutable/)
  await assert.rejects(assertOutcomeJobSpecialistInvocation(f.prisma, { actorContext: actor,
    outcomeJobId: job.id, coordinatorAgentId: f.coordinator.id, specialistAgentId: f.target.id },
  { humanAuthority: f.admission }), /approved again/)
  const approvalProof = await f.identity()
  const current = await f.prisma.outcomeJobSetupRevision.create({ data: { outcomeJobId: job.id, revision: 2,
    proposal: {}, approvedAt: new Date(), approvedByUserId: f.user.id,
    approvedActorContext: captureHumanAuthorityReference(f.actor(approvalProof)) } })
  await f.prisma.outcomeJob.update({ where: { id: job.id }, data: { approvedSetupRevisionId: current.id } })
  await f.prisma.outcomeJobSpecialist.updateMany({ where: { outcomeJobId: job.id },
    data: { setupRevisionId: current.id } })
  const input = { actorContext: actor, outcomeJobId: job.id,
    coordinatorAgentId: f.coordinator.id, specialistAgentId: f.target.id }
  const invocation = await assertOutcomeJobSpecialistInvocation(f.prisma, input, { humanAuthority: f.admission })
  assert.ok(invocation.prepared)
  await f.tx(tx => assertOutcomeJobSpecialistInvocation(tx, input, { prepared: invocation.prepared }))
  const sibling = await f.prisma.team.create({ data: { projectId: f.project.id,
    externalOrgId: f.org.externalOrgId, externalTeamId: randomUUID(), name: null } })
  await f.prisma.agent.update({ where: { id: f.coordinator.id }, data: { teamId: sibling.id } })
  await assert.rejects(assertOutcomeJobSpecialistInvocation(f.prisma, input,
    { prepared: invocation.prepared }), /enlistment/)
  await f.prisma.agent.update({ where: { id: f.coordinator.id }, data: { teamId: f.team.id } })
  await f.prisma.uoaAssuranceCredential.update({ where: { id: approvalProof.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(f.tx(tx => assertOutcomeJobSpecialistInvocation(tx, input,
    { prepared: invocation.prepared })), /enlisted/)
  assert.ok(await resolveSpecialistViewer(f.prisma, actor))
  const erased = await f.prisma.user.create({ data: { email: null, displayName: null } })
  const historical = await f.prisma.outcomeJobSetupRevision.create({ data: {
    outcomeJobId: job.id, revision: 3, proposal: {}, approvedAt: new Date(), approvedByUserId: erased.id,
    approvedActorContext: captureHumanAuthorityReference(actor) } })
  await f.prisma.outcomeJob.update({ where: { id: job.id }, data: { approvedSetupRevisionId: historical.id } })
  await f.prisma.outcomeJobSpecialist.updateMany({ where: { outcomeJobId: job.id },
    data: { setupRevisionId: historical.id } })
  await f.prisma.user.delete({ where: { id: erased.id } })
  const retained = await f.prisma.outcomeJobSetupRevision.findUniqueOrThrow({ where: { id: historical.id } })
  assert.equal(retained.approvedByUserId, null)
  assert.deepEqual(retained.approvedActorContext, historical.approvedActorContext)
  assert.deepEqual(retained.approvedAt, historical.approvedAt)
  await assert.rejects(f.prisma.outcomeJobSetupRevision.update({ where: { id: historical.id },
    data: { approvedByUserId: f.user.id } }), /immutable/)
  await assert.rejects(assertOutcomeJobSpecialistInvocation(f.prisma, input,
    { humanAuthority: f.admission }), /approved again/)
})

dbTest('a withdrawn original requester cannot stop a job after the outside read but before its transaction', async t => {
  const f = await fixture(t), proof = await f.identity(), actor = await f.carried(proof)
  const channel = await f.prisma.channel.create({ data: { organizationId: f.org.id, projectId: f.project.id,
    teamId: f.team.id, slug: randomUUID(), label: 'Work', visibility: 'public' } })
  const thread = await f.prisma.thread.create({ data: { channelId: channel.id } })
  const job = await f.prisma.outcomeJob.create({ data: { organizationId: f.org.id, requesterUserId: f.user.id,
    leadAgentId: f.coordinator.id, originThreadId: thread.id, title: 'Review', outcome: 'Cited findings', status: 'working' } })
  const boundary = new Proxy(f.prisma, { get(target, key) {
    if (key === '$transaction') return async (write: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
      await f.prisma.uoaAssuranceCredential.update({ where: { id: proof.assuranceCredentialId },
        data: { revokedAt: new Date() } })
      return f.tx(write)
    }
    return Reflect.get(target, key)
  } }) as PrismaClient
  await assert.rejects(stopOutcomeJob(boundary, actor, job.id), /access/)
  assert.equal((await f.prisma.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'working')
})
