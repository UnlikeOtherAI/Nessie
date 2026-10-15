import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { executorCodingSessionOwnerKey } from '@nessie/executor-manage'
import { ticketWorkCodingSessionContext } from '@nessie/schemas'
import {
  HistoricalPeopleReadError, listExecutorStandingPolicies, loadTriggerMachineAccess,
  UoaRosterRejectedError, type HistoricalPeopleDeps,
} from '@nessie/team-admin'
import { loadTicketSessionOwners } from '../src/services/executor-coding-session-tickets.js'
import { seedStandingPolicyRoutes } from './standing-policy-routes-fixture.js'

const organizationId = randomUUID()
const viewerId = randomUUID()
const authorId = randomUUID()
const enderId = randomUUID()
const triggerId = randomUUID()
const policyId = randomUUID()
const executorId = randomUUID()
const agentId = randomUUID()
const taskId = randomUUID()
const sessionId = randomUUID()
const identity = { subject: 'original-viewer', organizationId: 'original-org', teamId: 'original-team', tokenVersion: 4 }
const viewer = { organizationId, viewerUserId: viewerId, uoaIdentity: identity, isOrganizationAdmin: true }
const deps = (name: string | null): HistoricalPeopleDeps => ({ readDisplay: async (input) => {
  assert.deepEqual(input.identity, identity)
  assert.equal(input.externalOrgId, identity.organizationId)
  return { id: input.subject, name, deleted: false }
} })

const fake = (local = false, foreignPolicy = false): PrismaClient => ({
  organization: { findUnique: async () => ({ externalOrgId: local ? null : identity.organizationId }) },
  user: { findMany: async ({ where, select }: {
    where: { id: { in: string[] } }; select: Record<string, boolean>
  }) => {
    if (!local) assert.deepEqual(Object.keys(select).sort(), ['id', 'uoaSub'])
    return where.id.in.map((id) => ({ id, displayName: 'Legacy person', avatarUrl: null, avatarAttachmentId: null,
      uoaSub: local ? null : id === viewerId ? identity.subject : `original-${id}` }))
  } },
  agentTrigger: { findFirst: async () => ({ id: triggerId, type: 'ticket_changed', config: { authorUserId: authorId } }) },
  executorStandingPolicy: { findMany: async ({ select }: { select: Record<string, unknown> }) => {
    assert.equal(Object.hasOwn(select, 'author'), false)
    assert.equal(Object.hasOwn(select, 'endedBy'), false)
    return [{ id: policyId, authorUserId: authorId, endedByUserId: enderId, status: 'ended',
      endedReason: 'person', endedAt: new Date('2026-10-14T12:00:00Z'),
      createdAt: new Date('2026-10-13T12:00:00Z'), confirmedAt: null, executors: [],
      agent: { name: 'Agent' }, trigger: { id: triggerId, name: 'Trigger' }, _count: { ticketWork: 0 } }]
  } },
  executor: { findMany: async () => [] },
  agentCard: { findFirst: async () => null },
  project: { findUnique: async () => null },
  agentTicketWork: { findMany: async ({ where }: { where: { triggerId?: string } }) => where.triggerId ? []
    : [{ agentId, policyId, projectId: randomUUID(), taskId,
    sessionIds: [sessionId], policy: { authorUserId: authorId,
      organizationId: foreignPolicy ? randomUUID() : organizationId }, task: { title: 'Original ticket', externalLink: null } }] },
  productAccountLink: { findUnique: async () => { assert.fail('cannot borrow a latest account link') } },
}) as unknown as PrismaClient

test('trigger author and ended-by names share canonical display without changing IDs or eligibility', async () => {
  const view = await loadTriggerMachineAccess(fake(), { ...viewer, triggerId }, deps('Přejmenovaný člověk'))
  assert.deepEqual(view?.author, { userId: authorId, name: 'Přejmenovaný člověk' })
  assert.equal(view?.policy?.endedByName, 'Přejmenovaný člověk')
  assert.equal(view?.policy?.id, policyId)
  assert.equal(view?.viewerIsAuthor, false)
  assert.equal(view?.policy?.viewerCanEnd, false)
  const nullable = await loadTriggerMachineAccess(fake(), { ...viewer, triggerId }, deps(null))
  assert.deepEqual(nullable?.author, { userId: authorId, name: null })
  assert.equal(nullable?.policy?.endedByName, null)
})

test('unadmitted trigger viewer cannot provoke an external display read', async () => {
  const view = await loadTriggerMachineAccess(fake(), { ...viewer, triggerId, isOrganizationAdmin: false },
    { readDisplay: async () => { assert.fail('route refusal must precede profile I/O') } })
  assert.equal(view?.author?.name, null)
  assert.equal(view?.viewerIsAuthor, false)
})

test('standing policy rows retain product facts with canonical, missing and local labels', async () => {
  const input = { executorId, organizationId, userId: viewerId, uoaIdentity: identity }
  const [canonical] = await listExecutorStandingPolicies(fake(), input, deps('Former member'))
  assert.equal(canonical?.authorName, 'Former member')
  assert.equal(canonical?.id, policyId)
  assert.equal(canonical?.viewerCanEnd, true)
  const [missing] = await listExecutorStandingPolicies(fake(), input,
    { readDisplay: async () => { throw new UoaRosterRejectedError('target missing', 404) } })
  assert.equal(missing?.authorName, null)
  const [local] = await listExecutorStandingPolicies(fake(true), input,
    { readDisplay: async () => { assert.fail('no-IdP people remain local') } })
  assert.equal(local?.authorName, 'Legacy person')
})

test('ticket session attribution preserves owner keys and refuses foreign policy provenance', async () => {
  const ownerKey = executorCodingSessionOwnerKey(executorId, { actorUserId: authorId, agentId,
    contextId: ticketWorkCodingSessionContext(policyId, taskId) })
  const input = { ...viewer, executorId, sessions: [{ ownerKey, sessionId }] }
  const owners = await loadTicketSessionOwners(fake(), input, deps(null))
  assert.deepEqual(owners.get(sessionId), { agentId, ticketWork: { authorName: null, ticket: null } })
  assert.equal((await loadTicketSessionOwners(fake(), { ...input,
    sessions: [{ sessionId, ownerKey: 'wrong-owner' }] }, deps('Canonical'))).size, 0)
  assert.equal((await loadTicketSessionOwners(fake(false, true), input, deps('Canonical'))).size, 0)
})

test('machine people reject missing/replaced viewer proof, refusal and outages without copied-name success', async () => {
  const input = { executorId, organizationId, userId: viewerId, uoaIdentity: identity }
  for (const status of [403, 503] as const) {
    await assert.rejects(listExecutorStandingPolicies(fake(), input,
      { readDisplay: async () => { throw new UoaRosterRejectedError('sensitive detail', status) } }),
    (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === status
      && !error.message.includes('sensitive'))
  }
  for (const proof of [undefined, { ...identity, organizationId: 'other-org' }, { ...identity, subject: 'other-subject' }]) {
    await assert.rejects(listExecutorStandingPolicies(fake(), { ...input, uoaIdentity: proof }, deps('Canonical')),
      (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
  }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('real legacy machine-access rows retain author/history while canonical labels change', async () => {
  const prisma = new PrismaClient()
  const fixtureId = randomUUID()
  let seed: Awaited<ReturnType<typeof seedStandingPolicyRoutes>> | undefined
  let retainedPolicyId: string | undefined
  let passed = false
  try {
    seed = await seedStandingPolicyRoutes(prisma, fixtureId)
    const policy = await prisma.executorStandingPolicy.create({ data: {
      organizationId: seed.organizationId, authorUserId: seed.authorId, agentId: seed.agentId,
      triggerId: seed.triggerId, hostProfile: {}, triggerDigest: 'historical-display-fixture',
      executors: { create: { executorId: seed.minis, position: 0,
        descriptorConfigDigest: 'fixture', localPolicyDigest: 'fixture' } },
    } })
    retainedPolicyId = policy.id
    const proof = { ...identity, subject: `machine-author-${seed.authorId}`,
      organizationId: `machine-org-${seed.organizationId}` }
    await prisma.organization.update({ where: { id: seed.organizationId },
      data: { externalOrgId: proof.organizationId } })
    await prisma.user.update({ where: { id: seed.authorId },
      data: { uoaSub: proof.subject, displayName: 'Legacy author' } })
    const peopleDeps: HistoricalPeopleDeps = { readDisplay: async (input) => {
      assert.deepEqual(input.identity, proof)
      assert.equal(input.externalOrgId, proof.organizationId)
      return { id: input.subject, name: null, deleted: false }
    } }
    const view = await loadTriggerMachineAccess(prisma, {
      organizationId: seed.organizationId, triggerId: seed.triggerId,
      viewerUserId: seed.authorId, uoaIdentity: proof }, peopleDeps)
    assert.deepEqual(view?.author, { userId: seed.authorId, name: null })
    assert.equal(view?.viewerIsAuthor, true)
    assert.equal(view?.policy?.id, policy.id)
    const [row] = await listExecutorStandingPolicies(prisma, { executorId: seed.minis,
      organizationId: seed.organizationId, userId: seed.authorId, uoaIdentity: proof }, peopleDeps)
    assert.equal(row?.authorName, null)
    assert.equal(row?.id, policy.id)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: seed.authorId } })).displayName, 'Legacy author')
    const retained = await prisma.executorStandingPolicy.findUniqueOrThrow({ where: { id: policy.id } })
    assert.equal(retained.authorUserId, seed.authorId)
    assert.equal(retained.triggerDigest, 'historical-display-fixture')
    assert.equal(retained.status, 'preparing')
    passed = true
  } finally {
    try {
      if (passed && seed) {
        const executorIds = [seed.minis, seed.bare]
        await prisma.executorContinuation.deleteMany({ where: { executorId: { in: executorIds } } })
        await prisma.executorPrivateAssignment.deleteMany({ where: { executorId: { in: executorIds } } })
        await prisma.executorAgentOperationGrant.deleteMany({ where: { executorId: { in: executorIds } } })
        await prisma.executorStandingPolicy.deleteMany({ where: { organizationId: seed.organizationId } })
        await prisma.executor.deleteMany({ where: { id: { in: executorIds } } })
        await prisma.organization.delete({ where: { id: seed.organizationId } })
        await prisma.user.deleteMany({ where: { id: { in: [seed.authorId, seed.colleagueId] } } })
      } else {
        console.warn('Failed machine-access people fixture retained', {
          fixtureId, organizationId: seed?.organizationId, policyId: retainedPolicyId,
          authorId: seed?.authorId, colleagueId: seed?.colleagueId,
          executorIds: seed ? [seed.minis, seed.bare] : undefined,
        })
      }
    } finally {
      await prisma.$disconnect()
    }
  }
})
